import crypto from 'node:crypto';
const MENU_SEEDS=[['overview','概览','/'],['accounts','账号','/accounts'],['devices','设备','/devices'],['mapping','映射','/mapping'],['access','接入','/access'],['ota','升级采集器','/ota'],['settings','系统配置','/settings'],['users','用户管理','/users'],['menus','菜单','/menus'],['notifications','消息推送配置','/notifications']];
export const PERMISSIONS=Object.entries({'accounts.public':'查看公共账号','accounts.all':'查看全部账号','accounts.edit':'编辑账号','accounts.assign':'分配账号','accounts.hide':'隐藏账号','accounts.delete':'删除账号','devices.manage':'管理设备','devices.assign':'关联设备人员','pairing.manage':'管理配对','settings.reporting':'配置上报周期','settings.migration':'配置服务器迁移','settings.cleanup':'管理历史清理','notifications.manage':'配置企业微信机器人','mcp.access':'使用个人MCP接入','ota.manage':'管理升级','users.self':'修改自己的密码','users.directory':'查看用户管理目录','users.manage':'管理用户','permissions.manage':'分配权限','menus.manage':'管理菜单',...Object.fromEntries(MENU_SEEDS.map(([key,label])=>[`menu.${key}`,`访问${label}菜单`]))}).map(([key,label])=>({key,label}));
const CONFIG_ADMIN_PERMISSIONS=['permissions.manage','users.directory','menu.users','menus.manage','menu.menus'];
const MENU_ACTIONS={access:['pairing.manage'],users:['users.self','users.directory'],menus:['menus.manage'],settings:['settings.reporting','settings.migration','settings.cleanup'],notifications:['notifications.manage','mcp.access']};
/** 功能：生成受控异常；参数：错误码和可选HTTP状态，默认400；返回值：抛出受控异常。 */
function reject(code,status=400){throw Object.assign(new Error(code),{publicCode:code,status});}
/** 功能：计算秘密摘要；参数：文本；返回值：摘要。 */
function hash(value){return crypto.createHash('sha256').update(value).digest('hex');}
/** 功能：管理用户、会话与归属；参数：数据库；返回值：实例。 */
export class UserAccess {
 /** 功能：初始化身份归属、菜单及不复用的用户编号存储；参数：数据库；返回值：实例。 */
 constructor(db){this.db=db;db.exec(`CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,username TEXT UNIQUE NOT NULL,name TEXT NOT NULL,password_hash TEXT NOT NULL,salt TEXT NOT NULL,enabled INTEGER NOT NULL,created_at INTEGER NOT NULL);CREATE TABLE IF NOT EXISTS user_sessions(digest TEXT PRIMARY KEY,user_id INTEGER NOT NULL,kind TEXT NOT NULL,expires_at INTEGER NOT NULL);CREATE TABLE IF NOT EXISTS user_permissions(user_id INTEGER NOT NULL,permission TEXT NOT NULL,PRIMARY KEY(user_id,permission));CREATE TABLE IF NOT EXISTS account_profiles(account_id TEXT PRIMARY KEY,pool TEXT NOT NULL);CREATE TABLE IF NOT EXISTS account_user_memberships(account_id TEXT NOT NULL,user_id INTEGER NOT NULL,PRIMARY KEY(account_id,user_id));CREATE TABLE IF NOT EXISTS device_profiles(machine_id INTEGER PRIMARY KEY,asset_code TEXT,name TEXT,note TEXT);CREATE TABLE IF NOT EXISTS device_user_memberships(machine_id INTEGER NOT NULL,user_id INTEGER NOT NULL,created_at INTEGER NOT NULL,created_by INTEGER NOT NULL,PRIMARY KEY(machine_id,user_id));CREATE TABLE IF NOT EXISTS system_menus(key TEXT PRIMARY KEY,label TEXT NOT NULL,path TEXT UNIQUE,sort_order INTEGER NOT NULL,enabled INTEGER NOT NULL,permission TEXT UNIQUE);`);// 兼容已存在的单层菜单结构，保留用户配置再补充父级。
// 首次迁移即记录已有最大编号，即使迁移后先删除再新增，也不能复用该旧人员身份。
db.exec('CREATE TABLE IF NOT EXISTS user_id_sequence(id INTEGER PRIMARY KEY CHECK(id=1),last_id INTEGER NOT NULL);INSERT OR IGNORE INTO user_id_sequence SELECT 1,COALESCE(MAX(id),0) FROM users;UPDATE user_id_sequence SET last_id=MAX(last_id,(SELECT COALESCE(MAX(id),0) FROM users)) WHERE id=1');
// 新字段保留已有身份与会话，企业微信成员ID必须显式填写，不能从用户名推断。
for(const [name,type] of [['is_admin','INTEGER NOT NULL DEFAULT 0'],['wecom_userid','TEXT']])if(!db.prepare('PRAGMA table_info(users)').all().some(column=>column.name===name))db.exec(`ALTER TABLE users ADD COLUMN ${name} ${type}`);
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_wecom_userid ON users(wecom_userid COLLATE NOCASE) WHERE wecom_userid IS NOT NULL');
if(!db.prepare('PRAGMA table_info(user_sessions)').all().some(column=>column.name==='auth_generation'))db.exec('ALTER TABLE user_sessions ADD COLUMN auth_generation TEXT');
// 永久标记仅用于MCP；不重建旧表或改变现有会话的到期时间。
if(!db.prepare('PRAGMA table_info(user_sessions)').all().some(column=>column.name==='permanent'))db.exec('ALTER TABLE user_sessions ADD COLUMN permanent INTEGER NOT NULL DEFAULT 0');
const columns=db.prepare('PRAGMA table_info(system_menus)').all();
if(!columns.some(column=>column.name==='parent_key'))db.exec('ALTER TABLE system_menus ADD COLUMN parent_key TEXT');
if(columns.some(column=>column.name==='path'&&column.notnull)){db.exec('BEGIN IMMEDIATE;ALTER TABLE system_menus RENAME TO system_menus_old;CREATE TABLE system_menus(key TEXT PRIMARY KEY,label TEXT NOT NULL,path TEXT UNIQUE,sort_order INTEGER NOT NULL,enabled INTEGER NOT NULL,permission TEXT UNIQUE,parent_key TEXT);INSERT INTO system_menus SELECT key,label,path,sort_order,enabled,permission,parent_key FROM system_menus_old;DROP TABLE system_menus_old;COMMIT;');}
for(const [index,[key,label,path]] of MENU_SEEDS.entries())db.prepare('INSERT OR IGNORE INTO system_menus(key,label,path,sort_order,enabled,permission,parent_key) VALUES(?,?,?,?,?,?,?)').run(key,label,path,index,1,`menu.${key}`,['overview','accounts','devices'].includes(key)?'monitor':['mapping','access','ota'].includes(key)?'account_admin':'system');
for(const [index,[key,label]] of [['monitor','运行监控'],['account_admin','账号管理'],['system','系统管理']].entries())db.prepare('INSERT OR IGNORE INTO system_menus(key,label,path,sort_order,enabled,permission,parent_key) VALUES(?,?,NULL,?,1,NULL,NULL)').run(key,label,index);
for(const [key] of MENU_SEEDS)db.prepare('UPDATE system_menus SET parent_key=? WHERE key=? AND parent_key IS NULL').run(['overview','accounts','devices'].includes(key)?'monitor':['mapping','access','ota'].includes(key)?'account_admin':'system',key);
db.exec('CREATE TABLE IF NOT EXISTS user_device_links(user_id INTEGER PRIMARY KEY,machine_id INTEGER NOT NULL)');
db.exec('CREATE TABLE IF NOT EXISTS device_soft_deletions(machine_id INTEGER PRIMARY KEY,deleted_at INTEGER NOT NULL,deleted_by INTEGER NOT NULL)');
this.migrateSettingsMenus();this.consolidateSettingsMenus();this.migrateDeviceLinks();this.migrateSystemAdmin();this.migrateOtaMenu();}
 /** 功能：为已有设备页升级权限迁移独立升级菜单；参数：无；返回值：无，一次迁移且不重授撤销权限。 */
 migrateOtaMenu(){this.transaction(()=>{
  if(this.db.prepare("SELECT 1 FROM user_access_migrations WHERE key='ota-menu-v1'").get())return;
  // 只延续原本同时拥有设备菜单和升级操作的人员，不给普通设备查看者新增升级能力。
  this.db.exec("INSERT OR IGNORE INTO user_permissions(user_id,permission) SELECT a.user_id,'menu.ota' FROM user_permissions a JOIN user_permissions b ON a.user_id=b.user_id WHERE a.permission='ota.manage' AND b.permission='menu.devices'");
  this.db.prepare("INSERT INTO user_access_migrations VALUES('ota-menu-v1')").run();
 });}
 /** 功能：迁移旧设备关联为可见列表，唯一旧关联兼容为我的设备；参数：无；返回值：无，多条旧关联不猜选归属。 */
 migrateDeviceLinks(){this.transaction(()=>{
  if(this.db.prepare("SELECT 1 FROM user_access_migrations WHERE key='device-lists-v1'").get())return;
  // 只有原来恰好一条明确关联时沿用归属，多条关系全部保留为可见范围等待人工选择。
  for(const row of this.db.prepare('SELECT user_id,MIN(machine_id) AS machine_id FROM device_user_memberships GROUP BY user_id HAVING COUNT(*)=1').all())this.db.prepare('INSERT OR IGNORE INTO user_device_links VALUES(?,?)').run(row.user_id,row.machine_id);
  this.db.prepare("INSERT INTO user_access_migrations VALUES('device-lists-v1')").run();
 });}
 /** 功能：读取单一关联设备和全部可见设备列表；参数：用户编号；返回值：设备编号及最小名称摘要。 */
 deviceSelection(id){
  const device_ids=this.db.prepare('SELECT machine_id FROM device_user_memberships WHERE user_id=? ORDER BY machine_id').all(id).map(row=>row.machine_id);
  const linked_device_id=this.db.prepare('SELECT machine_id FROM user_device_links WHERE user_id=?').get(id)?.machine_id??null;
  const device_list=device_ids.map(machine_id=>{const row=this.db.prepare('SELECT * FROM machine WHERE machine_id=?').get(machine_id);return {machine_id,label:this.db.prepare('SELECT name FROM device_profiles WHERE machine_id=?').get(machine_id)?.name||row?.label||row?.hostname||`设备 #${machine_id}`};});
  return {linked_device_id,device_ids,device_list};
 }
 /** 功能：为既有首位配置管理员建立显式系统管理员身份；参数：无；返回值：无，一次迁移且不反复恢复被撤身份。 */
 migrateSystemAdmin(){this.transaction(()=>{
  if(this.db.prepare("SELECT 1 FROM user_access_migrations WHERE key='system-admin-v1'").get())return;
  const previous=this.listUsers().find(user=>user.enabled&&CONFIG_ADMIN_PERMISSIONS.every(permission=>this.has(user,permission)));
  if(previous)this.db.prepare('UPDATE users SET is_admin=1 WHERE id=?').run(previous.id);
  this.db.prepare("INSERT INTO user_access_migrations VALUES('system-admin-v1')").run();
 });}
 /** 功能：一次性合并配置菜单并按旧功能访问范围转换细粒度权限；参数：无；返回值：无，不因共享菜单开放其他功能。 */
 consolidateSettingsMenus(){this.transaction(()=>{
  if(this.db.prepare("SELECT 1 FROM user_access_migrations WHERE key='settings-groups-v2'").get())return;
  const menus=this.db.prepare('SELECT * FROM system_menus').all(),byKey=new Map(menus.map(menu=>[menu.key,menu]));
  /** 功能：核对旧功能菜单是否启用；参数：菜单标识；返回值：布尔，包含父组状态。 */
  const enabled=key=>Boolean(byKey.get(key)?.enabled&&byKey.get(byKey.get(key)?.parent_key)?.enabled);
  // 仅把旧菜单与旧操作权限共同允许的能力迁到合并页，防止共享入口造成横向提权。
  for(const user of this.listUsers()){
   const has=permission=>user.permissions.includes(permission),use=key=>has('menu.'+key)&&enabled(key),grants=[];
   if(use('settings'))grants.push('menu.users','users.self');
   if(use('users')&&(has('users.manage')||has('permissions.manage')))grants.push('menu.users','users.directory');
   // 原配置管理员本来就能恢复停用菜单，保留其目录恢复能力，避免升级锁死。
   if(['permissions.manage','menu.users','menus.manage','menu.menus'].every(has))grants.push('menu.users','users.directory');
   if(use('mcp'))grants.push('menu.notifications','mcp.access');
   if(use('notifications')&&has('settings.manage'))grants.push('menu.notifications','notifications.manage');
   for(const key of ['reporting','migration','cleanup'])if(use(key)&&has('settings.manage'))grants.push('menu.settings','settings.'+key);
   this.db.prepare("DELETE FROM user_permissions WHERE user_id=? AND permission IN ('settings.manage','menu.settings','menu.users','menu.notifications','menu.mcp','menu.reporting','menu.migration','menu.cleanup')").run(user.id);
   for(const permission of new Set(grants))this.db.prepare('INSERT OR IGNORE INTO user_permissions VALUES(?,?)').run(user.id,permission);
  }
  for(const [key,label,sources] of [['users','用户管理',['users','settings']],['notifications','消息推送配置',['notifications','mcp']],['settings','系统配置',['reporting','migration','cleanup']]]){
   const source=sources.map(name=>byKey.get(name)).find(menu=>menu&&enabled(menu.key));
   this.db.prepare('UPDATE system_menus SET label=?,enabled=?,parent_key=? WHERE key=?').run(label,source?1:0,source?.parent_key??'system',key);
  }
  this.db.prepare("DELETE FROM system_menus WHERE key IN ('mcp','reporting','migration','cleanup')").run();
  // 新空库由bootstrap分配当前全部权限，合并菜单保持默认启用。
  if(!this.initialized())this.db.prepare("UPDATE system_menus SET enabled=1 WHERE key IN ('users','notifications','settings')").run();
  this.db.prepare("INSERT INTO user_access_migrations VALUES('settings-groups-v2')").run();
 });}
 /** 功能：一次性迁移旧设置页的菜单访问权并保留用户自定义名称；参数：无；返回值：无，后续重启不重新授予被撤销权限。 */
 migrateSettingsMenus(){
  this.db.exec('CREATE TABLE IF NOT EXISTS user_access_migrations(key TEXT PRIMARY KEY)');
  this.transaction(()=>{
   if(this.db.prepare("SELECT 1 FROM user_access_migrations WHERE key='settings-menus-v1'").get())return;
   const previous=this.db.prepare("SELECT enabled,parent_key FROM system_menus WHERE key='settings'").get();
   // 仅复制旧设置菜单已有访问者，管理动作仍需settings.manage，不扩大其原功能权限。
   for(const key of ['mcp','reporting','notifications','migration','cleanup']){
    // 从更早的单页设置直接升级时，临时补齐旧功能证据，再由合并迁移统一转换和移除。
    const legacy={mcp:['MCP接入','/mcp-access'],reporting:['上报周期','/reporting'],notifications:['企业微信通知','/notifications'],migration:['服务器迁移','/migration'],cleanup:['历史清理','/history-cleanup']}[key];
    this.db.prepare('INSERT OR IGNORE INTO system_menus(key,label,path,sort_order,enabled,permission,parent_key) VALUES(?,?,?,?,?,?,?)').run(key,legacy[0],legacy[1],20,previous.enabled,'menu.'+key,previous.parent_key);
    this.db.prepare("INSERT OR IGNORE INTO user_permissions(user_id,permission) SELECT user_id,? FROM user_permissions WHERE permission='menu.settings'").run(`menu.${key}`);
    // 继承原菜单的启停及父组，避免拆分绕过管理员此前设置的停用边界。
    this.db.prepare('UPDATE system_menus SET enabled=?,parent_key=? WHERE key=?').run(previous.enabled,previous.parent_key,key);
   }
   this.db.prepare("UPDATE system_menus SET label='个人安全' WHERE key='settings' AND label IN ('设置','系统设置')").run();
   this.db.prepare("INSERT INTO user_access_migrations VALUES('settings-menus-v1')").run();
  });
 }
 /** 功能：判断初始化；参数：无；返回值：布尔。 */
 initialized(){return !!this.db.prepare("SELECT 1 FROM users UNION SELECT 1 FROM user_access_migrations WHERE key='system-login-active' LIMIT 1").get();}
 /** 功能：读取菜单，先筛选获准且父组启用的页面，再带回有可见子项的父组，避免空组和禁用组绕过；参数：用户及是否读取全部；返回值：按顺序排列且携带parent_key的扁平菜单数组。 */
 listMenus(user=null,all=false){
  const rows=this.db.prepare('SELECT * FROM system_menus ORDER BY sort_order,key').all().map(row=>({...row,enabled:!!row.enabled}));if(all)return rows;
  // 菜单与功能权限同时满足才生成入口，避免展示点开后必然无权的空页面。
  const pages=rows.filter(row=>row.parent_key&&row.enabled&&this.has(user,row.permission)&&(!MENU_ACTIONS[row.key]||MENU_ACTIONS[row.key].some(permission=>this.has(user,permission)&&(row.key!=='users'||permission==='users.self'||this.has(user,'users.manage')||this.has(user,'permissions.manage'))))&&rows.some(parent=>parent.key===row.parent_key&&parent.enabled));
  return rows.filter(row=>pages.includes(row)||(!row.parent_key&&pages.some(page=>page.parent_key===row.key)));
 }
 /** 功能：更新菜单展示和页面父组，保留固定路由权限，并保护菜单配置页及其父组；参数：操作人及key、label、sort_order、enabled、可选parent_key正文；返回值：更新后的菜单。 */
 saveMenu(actorId,body){if(!body||typeof body.key!=='string'||typeof body.label!=='string'||!body.label.trim()||body.label.length>80||!Number.isSafeInteger(body.sort_order)||typeof body.enabled!=='boolean')reject('bad_menu');const old=this.db.prepare('SELECT * FROM system_menus WHERE key=?').get(body.key);if(!old)reject('unknown_menu');const parent=body.parent_key===undefined?old.parent_key:body.parent_key;const roots=['monitor','account_admin','system'];if(old.path?!roots.includes(parent):parent!==null)reject('bad_menu');const menus=this.db.prepare("SELECT parent_key FROM system_menus WHERE key='menus'").get();if(!body.enabled&&(body.key==='menus'||body.key===menus.parent_key))reject('last_permission_manager');if(body.key==='menus'&&!this.db.prepare('SELECT enabled FROM system_menus WHERE key=?').get(parent)?.enabled)reject('last_permission_manager');this.db.prepare('UPDATE system_menus SET label=?,sort_order=?,enabled=?,parent_key=? WHERE key=?').run(body.label.trim(),body.sort_order,+body.enabled,parent,body.key);return this.listMenus(null,true).find(row=>row.key===body.key);}
 /** 功能：运行事务；参数：回调；返回值：结果。 */
 transaction(action){this.db.exec('BEGIN IMMEDIATE');try{const r=action();this.db.exec('COMMIT');return r;}catch(e){this.db.exec('ROLLBACK');throw e;}}
 /** 功能：读取安全用户及设备配置；参数：编号；返回值：含linked_device_id、device_ids和最小设备名称列表的用户或空，不含凭据。 */
 getUser(id){if(id===0)return {id:0,username:'admin',name:'系统管理员',enabled:true,is_admin:true,is_system:true,wecom_userid:null,permissions:PERMISSIONS.map(permission=>permission.key),...this.deviceSelection(id)};const row=this.db.prepare('SELECT id,username,name,enabled,is_admin,wecom_userid FROM users WHERE id=?').get(id);return row?{...row,enabled:!!row.enabled,is_admin:!!row.is_admin,permissions:row.is_admin?PERMISSIONS.map(permission=>permission.key):this.db.prepare('SELECT permission FROM user_permissions WHERE user_id=?').all(id).map(x=>x.permission),...this.deviceSelection(id)}:null;}
 /** 功能：列出用户；参数：无；返回值：列表。 */
 listUsers(){return this.db.prepare('SELECT id FROM users ORDER BY id').all().map(x=>this.getUser(x.id));}
 /** 功能：检查权限；参数：用户与权限；返回值：布尔。 */
 has(user,key){return !!user?.enabled&&user.permissions.includes(key);}
 /** 功能：原子保存用户及设备配置，关联设备自动加入可见列表；参数：操作人及可选linked_device_id、device_ids正文；返回值：安全用户。 */
 saveUser(actorId,body){return this.transaction(()=>{
  const previous=body?.id?this.getUser(body.id):null;
  if(body?.is_admin!==undefined&&body.is_admin!==(previous?.is_admin??false)&&!this.getUser(actorId)?.is_admin)reject('permission_denied');
  const saved=this.writeUser(body);
  if(body.linked_device_id!==undefined||body.device_ids!==undefined){
   const actor=this.getUser(actorId);if(!this.has(actor,'devices.assign'))reject('permission_denied',403);
   if(!actor.is_admin&&saved.device_ids.some(id=>!this.canViewDevice(actor,id)))reject('permission_denied',403);
   const linked=body.linked_device_id===undefined?saved.linked_device_id:body.linked_device_id;
   if(linked!==null&&(!Number.isSafeInteger(linked)||linked<1))reject('bad_linked_device');
   const requested=body.device_ids??saved.device_ids;
   if(!Array.isArray(requested)||requested.length>1000||requested.some(id=>!Number.isSafeInteger(id)||id<1))reject('bad_device_list');
   const ids=[...new Set([...requested,...(linked===null?[]:[linked])])].sort((a,b)=>a-b);
   for(const id of ids){if(!this.db.prepare('SELECT 1 FROM machine WHERE machine_id=?').get(id))reject('unknown_machine');if(!this.canViewDevice(actor,id))reject('permission_denied',403);}
   this.db.prepare('DELETE FROM user_device_links WHERE user_id=?').run(saved.id);
   if(linked!==null)this.db.prepare('INSERT INTO user_device_links VALUES(?,?)').run(saved.id,linked);
   this.db.prepare('DELETE FROM device_user_memberships WHERE user_id=?').run(saved.id);
   for(const id of ids)this.db.prepare('INSERT INTO device_user_memberships VALUES(?,?,unixepoch(),?)').run(id,saved.id,actorId);
  }
  return this.getUser(saved.id);
 });}
 /** 功能：事务删除用户并清理会话权限与人员关联，保留设备和采集历史；参数：操作人编号、目标编号和确认的当前用户名；返回值：含deleted_user_id的对象，目标不存在404、已改名或仍有唯一专属归属409、越权403。 */
 deleteUser(actorId,id,username){return this.transaction(()=>{
  const actor=this.getUser(actorId);
  if(!this.has(actor,'users.manage')||!this.has(actor,'users.directory'))reject('permission_denied',403);
  if(id===0)reject('protected_user');
  if(!Number.isSafeInteger(id)||id<1||typeof username!=='string'||!username)reject('bad_user');
  if(id===actorId)reject('self_delete_forbidden');
  const target=this.getUser(id);if(!target)reject('unknown_user',404);
  if(target.username!==username)reject('user_changed',409);
  // 删除不能绕过编辑时的权限上限，系统管理员身份也不能由普通管理人员移除。
  if((target.is_admin&&!actor.is_admin)||target.permissions.some(permission=>!this.has(actor,permission)))reject('permission_denied',403);
  const systemLogin=this.db.prepare("SELECT 1 FROM user_access_migrations WHERE key='system-login-active'").get();
  if(!systemLogin&&target.enabled&&target.is_admin&&this.listUsers().filter(user=>user.enabled&&user.is_admin).length<=1)reject('last_system_admin');
  if(!systemLogin&&CONFIG_ADMIN_PERMISSIONS.every(permission=>this.has(target,permission))&&this.listUsers().filter(user=>CONFIG_ADMIN_PERMISSIONS.every(permission=>this.has(user,permission))).length<=1)reject('last_permission_manager');
  // 专属账号必须仍有其他启用人员承接，不能因删除人员而成为无人可用的专属账号。
  const sole=this.db.prepare(`SELECT 1 FROM account_user_memberships owned JOIN account_profiles profile ON profile.account_id=owned.account_id
   WHERE owned.user_id=? AND profile.pool='private' AND NOT EXISTS(
    SELECT 1 FROM account_user_memberships other JOIN users person ON person.id=other.user_id
    WHERE other.account_id=owned.account_id AND other.user_id<>? AND person.enabled=1) LIMIT 1`).get(id,id);
  if(sole)reject('user_has_private_accounts',409);
  // 只移除人员关系和登录能力；设备资料、额度记录和通知历史不属于用户删除范围。
  for(const table of ['user_sessions','user_permissions','account_user_memberships','device_user_memberships','user_device_links'])this.db.prepare(`DELETE FROM ${table} WHERE user_id=?`).run(id);
  this.db.prepare('DELETE FROM users WHERE id=?').run(id);
  return {deleted_user_id:id};
 });}
 /** 功能：在人员写入事务中分配持久递增编号，兼容已有用户表；参数：无；返回值：安全整数编号，不复用经本分配器签发过的编号。 */
 allocateUserId(){
  // 同时避开保留的会话、关联及历史操作人员编号，避免旧库中的孤立引用被归给新人员。
  let maximum=this.db.prepare(`SELECT MAX(value) AS value FROM (
   SELECT COALESCE(MAX(id),0) AS value FROM users UNION ALL SELECT last_id FROM user_id_sequence WHERE id=1
   UNION ALL SELECT COALESCE(MAX(user_id),0) FROM user_sessions UNION ALL SELECT COALESCE(MAX(user_id),0) FROM user_permissions
   UNION ALL SELECT COALESCE(MAX(user_id),0) FROM account_user_memberships UNION ALL SELECT COALESCE(MAX(user_id),0) FROM device_user_memberships
   UNION ALL SELECT COALESCE(MAX(created_by),0) FROM device_user_memberships)`).get().value;
  if(this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='wecom_delivery'").get()&&this.db.prepare('PRAGMA table_info(wecom_delivery)').all().some(column=>column.name==='user_id'))maximum=Math.max(maximum,this.db.prepare('SELECT COALESCE(MAX(user_id),0) AS value FROM wecom_delivery').get().value);
  const id=maximum+1;if(!Number.isSafeInteger(id)||id<1)reject('user_id_exhausted',409);
  this.db.prepare('UPDATE user_id_sequence SET last_id=? WHERE id=1').run(id);return id;
 }
 /** 功能：事务内保存身份和权限；参数：正文；返回值：安全用户。 */
 writeUser(b){
  if(!b||typeof b!=='object'||Array.isArray(b)||(b.id!==undefined&&(!Number.isSafeInteger(b.id)||b.id<=0)))reject('bad_user');
  const old=b.id?this.getUser(b.id):null;if(b.id&&!old)reject('unknown_user');
  if(typeof b.username!=='string'||!b.username.trim()||b.username.length>80||typeof b.name!=='string'||!b.name.trim()||b.name.length>120||typeof b.enabled!=='boolean')reject('bad_user');
  if(b.is_admin!==undefined&&typeof b.is_admin!=='boolean')reject('bad_user');
  const isAdmin=b.is_admin??old?.is_admin??false;
  const permissions=isAdmin?PERMISSIONS.map(permission=>permission.key):b.permissions??old?.permissions??[];
  if(!Array.isArray(permissions)||permissions.some(p=>!PERMISSIONS.some(x=>x.key===p)))reject('bad_permissions');
  let wecomUserId=b.wecom_userid===undefined?old?.wecom_userid??null:b.wecom_userid;
  if(wecomUserId!==null){
   if(typeof wecomUserId!=='string')reject('bad_wecom_userid');wecomUserId=wecomUserId.trim()||null;
   // 成员ID只允许单个明确对象，不接收广播、分隔符或控制字符。
   if(wecomUserId!==null&&(!/^[A-Za-z0-9_@.-]{1,64}$/.test(wecomUserId)||wecomUserId.toLowerCase()==='@all'))reject('bad_wecom_userid');
   if(wecomUserId!==null&&this.db.prepare('SELECT 1 FROM users WHERE wecom_userid=? COLLATE NOCASE AND id<>?').get(wecomUserId,old?.id??-1))reject('wecom_userid_exists');
  }
  if(old?.is_admin&&(!isAdmin||!b.enabled)&&!this.db.prepare("SELECT 1 FROM user_access_migrations WHERE key='system-login-active'").get()&&this.listUsers().filter(user=>user.enabled&&user.is_admin).length<=1)reject('last_system_admin');
  // 保留至少一名有效权限管理员，避免通过禁用或撤权锁死系统。
  if(old&&CONFIG_ADMIN_PERMISSIONS.every(p=>this.has(old,p))&&(!b.enabled||!CONFIG_ADMIN_PERMISSIONS.every(p=>permissions.includes(p)))&&!this.db.prepare("SELECT 1 FROM user_access_migrations WHERE key='system-login-active'").get()&&this.listUsers().filter(u=>CONFIG_ADMIN_PERMISSIONS.every(p=>this.has(u,p))).length<=1)reject('last_permission_manager');
  let salt,passwordHash;
  if(b.password!==undefined||!old){if(typeof b.password!=='string'||b.password.length<12||b.password.length>256)reject('bad_password');salt=crypto.randomBytes(16).toString('hex');passwordHash=crypto.scryptSync(b.password,salt,32).toString('hex');}
  let id=b.id;
  try{if(old){this.db.prepare('UPDATE users SET username=?,name=?,enabled=?,is_admin=?,wecom_userid=? WHERE id=?').run(b.username.trim(),b.name.trim(),+b.enabled,+isAdmin,wecomUserId,id);if(passwordHash)this.db.prepare('UPDATE users SET salt=?,password_hash=? WHERE id=?').run(salt,passwordHash,id);}else{id=this.allocateUserId();this.db.prepare('INSERT INTO users(id,username,name,enabled,salt,password_hash,created_at,is_admin,wecom_userid) VALUES(?,?,?,?,?,?,unixepoch(),?,?)').run(id,b.username.trim(),b.name.trim(),+b.enabled,salt,passwordHash,+isAdmin,wecomUserId);}}catch(e){if(e.message.includes('UNIQUE'))reject('username_exists');throw e;}
  this.db.prepare('DELETE FROM user_permissions WHERE user_id=?').run(id);
  for(const permission of new Set(permissions))this.db.prepare('INSERT INTO user_permissions VALUES(?,?)').run(id,permission);
  if(!b.enabled||passwordHash)this.db.prepare('DELETE FROM user_sessions WHERE user_id=?').run(id);
  return this.getUser(id);
 }
 /** 功能：创建首用户；参数：用户正文；返回值：全权限用户。 */
 bootstrap(body){return this.transaction(()=>{if(this.initialized())reject('already_initialized');return this.writeUser({...body,enabled:true,is_admin:true,permissions:PERMISSIONS.map(x=>x.key)});});}
 /** 功能：核对密码；参数：记录及密码；返回值：布尔。 */
 validPassword(row,password){return typeof password==='string'&&password.length<=256&&crypto.timingSafeEqual(crypto.scryptSync(password,row.salt,32),Buffer.from(row.password_hash,'hex'));}
 /** 功能：签发会话；参数：用户及类型；返回值：令牌。 */
 issue(id,kind,generation=null){if(!this.getUser(id)?.enabled||(id===0&&typeof generation!=='string'))reject('unknown_user');const token=crypto.randomBytes(32).toString('base64url');this.db.prepare('INSERT INTO user_sessions(digest,user_id,kind,expires_at,auth_generation) VALUES(?,?,?,?,?)').run(hash(token),id,kind,Math.floor(Date.now()/1000)+(kind==='mcp'?2592000:43200),id===0?generation:null);return {token};}
 /** 功能：为已验证系统授权码签发虚拟admin会话；参数：当前授权码代际；返回值：会话和虚拟身份，不写入用户表。 */
 loginSystem(generation){return this.transaction(()=>{this.db.prepare("INSERT OR IGNORE INTO user_access_migrations VALUES('system-login-active')").run();return {...this.issue(0,'web',generation),user:this.getUser(0)};});}
 /** 功能：登录；参数：用户名及密码；返回值：用户和会话。 */
 login(username,password){const row=this.db.prepare('SELECT * FROM users WHERE username=?').get(typeof username==='string'?username:'');if(!row||!row.enabled||!this.validPassword(row,password))reject('invalid_login');return {...this.issue(row.id,'web'),user:this.getUser(row.id)};}
 /** 功能：认证会话并仅对MCP接受永久标记；参数：令牌、类型及系统身份代际；返回值：当前启用用户或空，网页始终校验到期。 */
 session(token,kind,generation=null){if(typeof token!=='string'||token.length>256)return null;const row=this.db.prepare("SELECT user_id,auth_generation FROM user_sessions WHERE digest=? AND kind=? AND (expires_at>unixepoch() OR (kind='mcp' AND permanent=1))").get(hash(token),kind);if(row?.user_id===0&&(!generation||row.auth_generation!==generation))return null;const user=row?this.getUser(row.user_id):null;return user?.enabled?user:null;}
 /** 功能：认证网页；参数：令牌；返回值：用户。 */
 authenticate(token,generation=null){return this.session(token,'web',generation);}
 /** 功能：退出会话；参数：令牌；返回值：无。 */
 logout(token){if(typeof token==='string')this.db.prepare('DELETE FROM user_sessions WHERE digest=?').run(hash(token));}
 /** 功能：修改密码并撤销会话；参数：用户、原密码、新密码；返回值：无。 */
 changePassword(id,current,next){const row=this.db.prepare('SELECT * FROM users WHERE id=?').get(id);if(!row||!this.validPassword(row,current))reject('invalid_login');this.saveUser(id,{...this.getUser(id),password:next,linked_device_id:undefined,device_ids:undefined});}
 /** 功能：签发限时或永久MCP会话；参数：用户ID、系统身份代际、kind及Unix秒expires_at；返回值：仅本次可见令牌、类型、到期秒时间或null。 */
 issueMcpToken(id,generation=null,options={}){
  const now=Math.floor(Date.now()/1000),kind=options.kind??'timed',expires=kind==='permanent'?null:options.expires_at??now+2592000;
  if(!['timed','permanent'].includes(kind)||(kind==='permanent'&&options.expires_at!=null)||(kind==='timed'&&(!Number.isSafeInteger(expires)||expires<=now||expires>253402300799)))reject('bad_mcp_expiry');
  // 沿用会话签发的用户与系统代际核验，再设置独立MCP期限；网页认证不接受永久标记。
  const result=this.issue(id,'mcp',generation);this.db.prepare('UPDATE user_sessions SET expires_at=?,permanent=? WHERE digest=? AND kind=\'mcp\'').run(expires??0,kind==='permanent'?1:0,hash(result.token));
  return {...result,kind,expires_at:expires};
 }
 /** 功能：认证MCP；参数：令牌；返回值：用户。 */
 authenticateMcp(token,generation=null){return this.session(token,'mcp',generation);}
 /** 功能：撤销MCP；参数：用户；返回值：无。 */
 revokeMcpTokens(id){this.db.prepare("DELETE FROM user_sessions WHERE user_id=? AND kind='mcp'").run(id);}
 /** 功能：读取账号资料；参数：账号；返回值：池和人员。 */
 accountProfile(id){return {pool:this.db.prepare('SELECT pool FROM account_profiles WHERE account_id=?').get(id)?.pool??'public',user_ids:this.db.prepare('SELECT user_id FROM account_user_memberships WHERE account_id=?').all(id).map(x=>x.user_id)};}
 /** 功能：读取专属池已配置人员的展示名称；参数：账号ID；返回值：按人员ID排序的名称数组，不包含用户名、权限或凭据，公共池返回空数组。 */
 accountOwnerNames(id){return this.db.prepare("SELECT u.name FROM account_user_memberships m JOIN users u ON u.id=m.user_id JOIN account_profiles p ON p.account_id=m.account_id WHERE m.account_id=? AND p.pool='private' ORDER BY u.id").all(id).map(row=>row.name);}
 /** 功能：判断账号可见；参数：用户及账号；返回值：布尔。 */
 canViewAccount(user,id){if(!user?.enabled||!id)return false;const p=this.accountProfile(id);return this.has(user,'accounts.all')||this.has(user,'accounts.assign')||(p.pool==='public'?this.has(user,'accounts.public'):p.user_ids.includes(user.id));}
 /** 功能：验证人员集合；参数：编号数组；返回值：去重数组。 */
 members(ids){if(!Array.isArray(ids)||ids.some(id=>!Number.isSafeInteger(id)||id<1||!this.getUser(id)))reject('bad_members');return [...new Set(ids)];}
 /** 功能：保存账号池及人员；参数：操作人、账号及正文；返回值：资料。 */
 saveAccountProfile(actor,id,b){const ids=this.members(b.user_ids);if(!['public','private'].includes(b.pool)||(b.pool==='private'&&!ids.length))reject('bad_pool');if(typeof id!=='string'||!this.db.prepare('SELECT 1 FROM quota_snapshot WHERE account_id=? UNION SELECT 1 FROM account_alias WHERE account_id=? LIMIT 1').get(id,id))reject('unknown_account');return this.transaction(()=>{this.db.prepare('INSERT INTO account_profiles VALUES(?,?) ON CONFLICT(account_id) DO UPDATE SET pool=excluded.pool').run(id,b.pool);this.db.prepare('DELETE FROM account_user_memberships WHERE account_id=?').run(id);for(const uid of b.pool==='private'?ids:[])this.db.prepare('INSERT INTO account_user_memberships VALUES(?,?)').run(id,uid);return this.accountProfile(id);});}
 /** 功能：读取设备软删除状态；参数：设备编号；返回值：Unix秒删除时间或null，不影响上报身份。 */
 deviceDeletedAt(id){return this.db.prepare('SELECT deleted_at FROM device_soft_deletions WHERE machine_id=?').get(id)?.deleted_at??null;}
 /** 功能：软删除或恢复设备；参数：操作人编号、设备编号及删除布尔值；返回值：设备编号及Unix秒删除时间，保留配对配置历史。 */
 setDeviceDeleted(actorId,id,deleted){return this.transaction(()=>{
  const actor=this.getUser(actorId);
  if(!this.has(actor,'devices.manage')||!this.canViewDevice(actor,id))reject('permission_denied',403);
  if(!Number.isSafeInteger(id)||!this.db.prepare('SELECT 1 FROM machine WHERE machine_id=?').get(id))reject('unknown_machine',404);
  if(typeof deleted!=='boolean')reject('bad_device_deleted');
  // 独立标记不改machine或快照；重复删除保留第一次时间，正常上报不会清除此标记。
  if(deleted)this.db.prepare('INSERT OR IGNORE INTO device_soft_deletions VALUES(?,unixepoch(),?)').run(id,actorId);
  else this.db.prepare('DELETE FROM device_soft_deletions WHERE machine_id=?').run(id);
  return {machine_id:id,deleted_at:this.deviceDeletedAt(id)};
 });}
 /** 功能：读取设备资料；参数：设备；返回值：资料。 */
 deviceProfile(id){return {machine_id:id,asset_code:null,name:null,note:null,...this.db.prepare('SELECT * FROM device_profiles WHERE machine_id=?').get(id),user_ids:this.db.prepare('SELECT user_id FROM device_user_memberships WHERE machine_id=?').all(id).map(x=>x.user_id)};}
 /** 功能：保存设备资料人员；参数：操作人、设备及正文；返回值：资料。 */
 saveDeviceProfile(actor,id,b){if(!Number.isSafeInteger(id)||!this.db.prepare('SELECT 1 FROM machine WHERE machine_id=?').get(id))reject('unknown_machine');const ids=this.members(b.user_ids);for(const field of ['asset_code','name','note'])if(b[field]!=null&&(typeof b[field]!=='string'||b[field].length>500))reject('bad_device_profile');return this.transaction(()=>{
  // 我的设备必须同时可见，设备侧移除人员前应先在用户管理中调整单一关联。
  if(this.db.prepare('SELECT user_id FROM user_device_links WHERE machine_id=?').all(id).some(row=>!ids.includes(row.user_id)))reject('device_is_linked',409);
  this.db.prepare('INSERT INTO device_profiles VALUES(?,?,?,?) ON CONFLICT(machine_id) DO UPDATE SET asset_code=excluded.asset_code,name=excluded.name,note=excluded.note').run(id,b.asset_code??null,b.name??null,b.note??null);this.db.prepare('DELETE FROM device_user_memberships WHERE machine_id=?').run(id);for(const uid of ids)this.db.prepare('INSERT INTO device_user_memberships VALUES(?,?,unixepoch(),?)').run(id,uid,actor);return this.deviceProfile(id);
 });}
 /** 功能：判断唯一关联设备，不按可见列表推断归属；参数：用户及设备编号；返回值：布尔。 */
 ownDevice(user,id){return !!user?.enabled&&this.db.prepare('SELECT 1 FROM user_device_links WHERE user_id=? AND machine_id=?').get(user.id,id)!==undefined;}
 /** 功能：校验设备可见列表，系统管理员查看全部；参数：用户及设备编号；返回值：布尔，账号权限不授设备可见性。 */
 canViewDevice(user,id){return !!user?.enabled&&(user.is_admin||this.db.prepare('SELECT 1 FROM device_user_memberships WHERE user_id=? AND machine_id=?').get(user.id,id)!==undefined);}
}

