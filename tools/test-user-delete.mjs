import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {UserAccess} from '../server/user-access.mjs';
import {createUserHttp} from '../server/user-http.mjs';

/** 功能：创建用户删除的内存数据库夹具；参数：测试上下文；返回值：领域对象及合成用户。 */
function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec("CREATE TABLE machine(machine_id INTEGER PRIMARY KEY);INSERT INTO machine VALUES(1);CREATE TABLE quota_snapshot(account_id TEXT);INSERT INTO quota_snapshot VALUES('private-account');CREATE TABLE account_alias(account_id TEXT)");
 const access=new UserAccess(db),admin=access.bootstrap({username:'admin',name:'管理员',password:'synthetic-admin-password'});
 const target=access.saveUser(admin.id,{username:'target',name:'目标用户',enabled:true,password:'synthetic-user-password',permissions:['accounts.public']});
 const other=access.saveUser(admin.id,{username:'other',name:'其他人员',enabled:true,password:'synthetic-other-password',permissions:[]});
 return {db,access,admin,target,other};
}
/** 功能：验证删除清理人员身份但保留设备和历史；参数：测试上下文；返回值：无。 */
test('删除用户撤销网页MCP并解除关联，不删除设备及采集历史',t=>{
 const {db,access,admin,target,other}=fixture(t);const web=access.login('target','synthetic-user-password').token,mcp=access.issueMcpToken(target.id).token;
 access.saveDeviceProfile(admin.id,1,{name:'共享设备',note:'保留资料',user_ids:[target.id,other.id]});access.saveAccountProfile(admin.id,'private-account',{pool:'private',user_ids:[target.id,other.id]});
 assert.deepEqual(access.deleteUser(admin.id,target.id,'target'),{deleted_user_id:target.id});
 assert.equal(access.getUser(target.id),null);assert.equal(access.authenticate(web),null);assert.equal(access.authenticateMcp(mcp),null);
 assert.equal(db.prepare('SELECT COUNT(*) AS count FROM user_permissions WHERE user_id=?').get(target.id).count,0);
 assert.deepEqual(access.deviceProfile(1).user_ids,[other.id]);assert.equal(access.deviceProfile(1).note,'保留资料');assert.deepEqual(access.accountProfile('private-account').user_ids,[other.id]);
 assert.equal(db.prepare('SELECT COUNT(*) AS count FROM machine').get().count,1);assert.equal(db.prepare('SELECT COUNT(*) AS count FROM quota_snapshot').get().count,1);
});
/** 功能：验证删除重建不会复用身份及过时确认；参数：测试上下文；返回值：无。 */
test('删除最大编号后同名重建不复用身份，旧删除确认不能命中新用户',t=>{
 const {access,admin,other}=fixture(t);access.deleteUser(admin.id,other.id,'other');
 const replacement=access.saveUser(admin.id,{username:'other',name:'新身份',enabled:true,password:'synthetic-new-password',permissions:[]});
 assert.ok(replacement.id>other.id);assert.throws(()=>access.deleteUser(admin.id,other.id,'other'),{publicCode:'unknown_user'});assert.ok(access.getUser(replacement.id));
});
/** 功能：验证迁移后先删再建仍保留既有编号高水位；参数：测试上下文；返回值：无。 */
test('旧库首次启用分配器后立即删除最大人员仍不复用编号',t=>{
 const {db,admin,other}=fixture(t);db.exec('DROP TABLE user_id_sequence');const migrated=new UserAccess(db);
 migrated.deleteUser(admin.id,other.id,'other');const next=migrated.saveUser(admin.id,{username:'other',name:'新身份',enabled:true,password:'synthetic-new-password',permissions:[]});assert.ok(next.id>other.id);
});
/** 功能：验证旧库迁移时为保留的历史人员编号留出空间；参数：测试上下文；返回值：无。 */
test('兼容原有非自增用户表并避开投递历史的人员编号',t=>{
 const {db,access,admin}=fixture(t);db.exec('CREATE TABLE wecom_delivery(user_id INTEGER);INSERT INTO wecom_delivery VALUES(99)');
 const user=access.saveUser(admin.id,{username:'new-person',name:'新人员',enabled:true,password:'synthetic-new-password',permissions:[]});assert.ok(user.id>99);
});
/** 功能：验证唯一有效专属归属阻止删除；参数：测试上下文；返回值：无。 */
test('唯一专属账号归属必须先转交，禁用的其他归属不构成有效接替',t=>{
 const {access,admin,target,other}=fixture(t);access.saveAccountProfile(admin.id,'private-account',{pool:'private',user_ids:[target.id]});
 assert.throws(()=>access.deleteUser(admin.id,target.id,'target'),{publicCode:'user_has_private_accounts'});
 access.saveAccountProfile(admin.id,'private-account',{pool:'private',user_ids:[target.id,other.id]});access.saveUser(admin.id,{...other,enabled:false});
 assert.throws(()=>access.deleteUser(admin.id,target.id,'target'),{publicCode:'user_has_private_accounts'});assert.ok(access.getUser(target.id));
});
/** 功能：验证删除保护和同编号目标重检；参数：测试上下文；返回值：无。 */
test('保护当前用户虚拟身份最后管理员及已改用户名的目标',t=>{
 const {access,admin,target}=fixture(t);
 assert.throws(()=>access.deleteUser(admin.id,admin.id,'admin'),{publicCode:'self_delete_forbidden'});
 assert.throws(()=>access.deleteUser(admin.id,0,'admin'),{publicCode:'protected_user'});
 assert.throws(()=>access.deleteUser(0,admin.id,'admin'),{publicCode:'last_system_admin'});
 assert.throws(()=>access.deleteUser(admin.id,target.id,'stale-name'),{publicCode:'user_changed'});
 assert.throws(()=>access.deleteUser(admin.id,999,'missing'),{publicCode:'unknown_user'});
});
/** 功能：验证普通管理及权限分配人员不能越级删除；参数：测试上下文；返回值：无。 */
test('权限分配者不能删除，普通管理者不能删除更高权限人员',t=>{
 const {access,admin,target,other}=fixture(t);
 const allocator=access.saveUser(admin.id,{...other,permissions:['menu.users','users.directory','permissions.manage']});assert.throws(()=>access.deleteUser(allocator.id,target.id,'target'),{publicCode:'permission_denied'});
 const manager=access.saveUser(admin.id,{...other,permissions:['menu.users','users.directory','users.manage']});assert.throws(()=>access.deleteUser(manager.id,target.id,'target'),{publicCode:'permission_denied'});assert.throws(()=>access.deleteUser(manager.id,admin.id,'admin'),{publicCode:'permission_denied'});
 access.saveUser(admin.id,{...target,permissions:[]});assert.equal(access.deleteUser(manager.id,target.id,'target').deleted_user_id,target.id);
});
/** 功能：验证删除中途失败回滚会话权限及关联；参数：测试上下文；返回值：无。 */
test('用户删除事务失败完整回滚',t=>{
 const {db,access,admin,target}=fixture(t);const token=access.login('target','synthetic-user-password').token;access.saveDeviceProfile(admin.id,1,{user_ids:[target.id]});
 db.exec("CREATE TRIGGER stop_user_delete BEFORE DELETE ON users BEGIN SELECT RAISE(ABORT,'synthetic-failure');END");
 assert.throws(()=>access.deleteUser(admin.id,target.id,'target'),/synthetic-failure/);assert.equal(access.authenticate(token)?.id,target.id);assert.deepEqual(access.deviceProfile(1).user_ids,[target.id]);assert.ok(access.getUser(target.id).permissions.includes('accounts.public'));
});
// 使用真实包装器暂停正文，分别覆盖正常删除、CSRF及等待期间撤权，避免只测领域而漏掉HTTP门禁。
for(const mode of ['success','permission','session','menu','csrf']){
 test(`删除HTTP鉴权及正文后重验：${mode}`,async t=>{
  const {access,admin,target,other}=fixture(t);const actor=access.saveUser(admin.id,{...other,permissions:['menu.users','users.directory','users.manage','accounts.public']});const token=access.login('other','synthetic-other-password').token;
  let resume,entered,response;const waiting=new Promise(resolve=>{entered=resolve;}),body=new Promise(resolve=>{resume=resolve;});
  const http=createUserHttp({access,legacySecurity:{verifyAdmin:()=>false},source:()=> '127.0.0.1',lookup:()=>({}),readBody:()=>{entered();return body;},send:(_res,status,payload)=>{response={status,payload};}});
  const execution=http.wrap(()=>{throw new Error('delete_not_handled');})({url:'/api/users/'+target.id,method:'DELETE',headers:{cookie:'codex_session='+token,...(mode==='csrf'?{}:{'x-requested-with':'CodexAccounts'})},socket:{remoteAddress:'127.0.0.1'}},{setHeader(){}});
  if(mode!=='csrf'){
   await Promise.race([waiting,execution]);
   if(!response){
    if(mode==='permission')access.saveUser(admin.id,{...actor,permissions:['menu.users','users.directory']});
    if(mode==='session')access.logout(token);
    if(mode==='menu')access.saveMenu(admin.id,{key:'users',label:'用户管理',sort_order:7,enabled:false,parent_key:'system'});
    resume(JSON.stringify({username:'target'}));
   }
  }
  await execution;
  assert.equal(response.status,mode==='success'?200:mode==='session'?401:403);
  assert.equal(Boolean(access.getUser(target.id)),mode!=='success');
 });
}
