import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {UserAccess,PERMISSIONS} from '../server/user-access.mjs';
/** 功能：验证用户会话和账号设备多归属；参数：测试上下文；返回值：无。 */
test('身份、即时权限与多归属隔离',t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec('CREATE TABLE quota_snapshot(account_id TEXT);CREATE TABLE account_alias(account_id TEXT);CREATE TABLE machine(machine_id INTEGER PRIMARY KEY);INSERT INTO quota_snapshot VALUES(\'acct\');INSERT INTO machine VALUES(1)');
 const access=new UserAccess(db);const admin=access.bootstrap({username:'admin',name:'管理员',password:'synthetic-admin-password'});
 assert.throws(()=>access.bootstrap({}),{publicCode:'already_initialized'});
 const user=access.saveUser(admin.id,{username:'alice',name:'甲',password:'synthetic-user-password',enabled:true,permissions:['accounts.public']});
 const second=access.saveUser(admin.id,{username:'bob',name:'乙',password:'synthetic-user-password',enabled:true,permissions:[]});
 const login=access.login('alice','synthetic-user-password');assert.equal(access.authenticate(login.token).id,user.id);
 assert.ok(!JSON.stringify(access.listUsers()).includes('password'));assert.ok(!JSON.stringify(db.prepare('SELECT * FROM user_sessions').all()).includes(login.token));
 assert.equal(access.canViewAccount(user,'acct'),true);
 access.saveAccountProfile(admin.id,'acct',{pool:'private',user_ids:[user.id,second.id]});
 assert.equal(access.canViewAccount(second,'acct'),true);
 assert.throws(()=>access.saveAccountProfile(admin.id,'acct',{pool:'private',user_ids:[]}),{publicCode:'bad_pool'});
 assert.deepEqual(access.accountProfile('acct').user_ids,[user.id,second.id]);
 access.saveAccountProfile(admin.id,'acct',{pool:'private',user_ids:[second.id]});assert.equal(access.canViewAccount(access.authenticate(login.token),'acct'),false);
 access.saveDeviceProfile(admin.id,1,{name:'共享设备',user_ids:[user.id,second.id]});assert.equal(access.canViewDevice(user,1),true);assert.equal(access.ownDevice(user,1),false);assert.equal(access.canViewAccount(user,'acct'),false);
 access.saveUser(admin.id,{...user,permissions:[]});assert.deepEqual(access.authenticate(login.token).permissions,[]);
 const mcp=access.issueMcpToken(user.id).token;assert.equal(access.authenticateMcp(mcp).id,user.id);assert.equal(access.authenticate(mcp),null);
 access.saveUser(admin.id,{...user,enabled:false});assert.equal(access.authenticate(login.token),null);assert.equal(access.authenticateMcp(mcp),null);
 assert.throws(()=>access.saveUser(admin.id,{...admin,enabled:false}),{publicCode:'last_system_admin'});
 assert.equal(access.listMenus(admin).length,13);assert.deepEqual(access.listMenus(user),[]);
 assert.ok(access.saveUser(admin.id,{...admin,permissions:[]}).permissions.includes('menu.users'));
 const menu=access.saveMenu(admin.id,{key:'accounts',label:'账号池',sort_order:30,enabled:false,path:'/changed',permission:'changed'});assert.equal(menu.path,'/accounts');assert.equal(menu.permission,'menu.accounts');assert.equal(access.listMenus(admin).length,12);
 access.saveMenu(admin.id,{key:'monitor',label:'运行监控',sort_order:0,enabled:false,parent_key:null});assert.ok(!access.listMenus(admin).some(row=>row.parent_key==='monitor'));
 assert.throws(()=>access.saveMenu(admin.id,{key:'system',label:'系统管理',sort_order:2,enabled:false,parent_key:null}),{publicCode:'last_permission_manager'});
 assert.throws(()=>access.saveMenu(admin.id,{key:'menus',label:'菜单',sort_order:1,enabled:false}),{publicCode:'last_permission_manager'});
 const b=access.login('bob','synthetic-user-password');access.changePassword(second.id,'synthetic-user-password','synthetic-new-password');assert.equal(access.authenticate(b.token),null);
 assert.throws(()=>access.login('bob','synthetic-user-password'),{publicCode:'invalid_login'});
 assert.equal(access.login('bob','synthetic-new-password').user.id,second.id);
 const expired=access.login('bob','synthetic-new-password');db.prepare('UPDATE user_sessions SET expires_at=0 WHERE user_id=?').run(second.id);assert.equal(access.authenticate(expired.token),null);
});
/** 功能：验证旧单层菜单无损升级；参数：测试上下文；返回值：无。 */
test('旧菜单配置兼容二级分组',t=>{const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec("CREATE TABLE system_menus(key TEXT PRIMARY KEY,label TEXT NOT NULL,path TEXT UNIQUE NOT NULL,sort_order INTEGER NOT NULL,enabled INTEGER NOT NULL,permission TEXT UNIQUE NOT NULL);INSERT INTO system_menus VALUES('accounts','原有标题','/accounts',77,0,'menu.accounts')");const access=new UserAccess(db);const rows=access.listMenus(null,true);assert.equal(rows.length,13);assert.deepEqual({...rows.find(row=>row.key==='accounts')},{key:'accounts',label:'原有标题',path:'/accounts',sort_order:77,enabled:false,permission:'menu.accounts',parent_key:'monitor'});assert.equal(rows.find(row=>row.key==='monitor').path,null);});

