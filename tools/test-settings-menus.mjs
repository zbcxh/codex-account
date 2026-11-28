import test from 'node:test';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';import {UserAccess} from '../server/user-access.mjs';
/** 功能：验证独立升级菜单只延续既有升级权且重启不重授；参数：测试上下文；返回值：无。 */
test('升级菜单迁移不扩大普通设备权限，撤销后不复活',t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());let access=new UserAccess(db);
 const admin=access.bootstrap({username:'admin',name:'管理员',password:'synthetic-admin-password'});
 const upgrader=access.saveUser(admin.id,{username:'upgrader',name:'升级人员',password:'synthetic-user-password',enabled:true,permissions:['menu.devices','ota.manage']});
 const viewer=access.saveUser(admin.id,{username:'viewer',name:'查看人员',password:'synthetic-user-password',enabled:true,permissions:['menu.devices']});
 db.exec("DELETE FROM user_access_migrations WHERE key='ota-menu-v1'");access=new UserAccess(db);
 assert.ok(access.has(access.getUser(upgrader.id),'menu.ota'));assert.ok(!access.has(access.getUser(viewer.id),'menu.ota'));
 assert.equal(access.listMenus(access.getUser(upgrader.id)).find(menu=>menu.key==='ota').parent_key,'account_admin');
 db.prepare("DELETE FROM user_permissions WHERE user_id=? AND permission='menu.ota'").run(upgrader.id);
 assert.ok(!new UserAccess(db).has(access.getUser(upgrader.id),'menu.ota'));
});
/** 功能：验证合并菜单保留原功能范围并且不重授撤销权限；参数：测试上下文；返回值：无，仅使用内存旧权限夹具。 */
test('合并配置按旧功能迁移，重启不重授',t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());let access=new UserAccess(db);
 const admin=access.bootstrap({username:'admin',name:'管理员',password:'synthetic-admin-password'});
 const user=access.saveUser(admin.id,{username:'old-user',name:'旧人员',enabled:true,password:'synthetic-user-password',permissions:[]});
 // SQL仅用于构造已淘汰的旧权限和菜单，当前接口不能再分配这些键。
 db.prepare("DELETE FROM user_access_migrations WHERE key='settings-groups-v2'").run();
 for(const permission of ['menu.settings','settings.manage','menu.reporting','menu.mcp'])db.prepare('INSERT INTO user_permissions VALUES(?,?)').run(user.id,permission);
 db.prepare("UPDATE system_menus SET enabled=0 WHERE key='settings'").run();
 db.exec("INSERT INTO system_menus VALUES('reporting','原周期','/reporting',20,1,'menu.reporting','system');INSERT INTO system_menus VALUES('mcp','原MCP','/mcp-access',21,1,'menu.mcp','system')");
 access=new UserAccess(db);const permissions=access.getUser(user.id).permissions;
 for(const permission of ['menu.settings','settings.reporting','menu.notifications','mcp.access'])assert.ok(permissions.includes(permission));
 for(const permission of ['settings.migration','settings.cleanup','notifications.manage','users.directory','users.self'])assert.ok(!permissions.includes(permission));
 assert.equal(access.listMenus(null,true).length,13);
 db.prepare("DELETE FROM user_permissions WHERE user_id=? AND permission='mcp.access'").run(user.id);
 access=new UserAccess(db);assert.ok(!access.getUser(user.id).permissions.includes('mcp.access'));
});
/** 功能：验证功能权限不足隐藏菜单且本人改密不开放用户目录；参数：测试上下文；返回值：无。 */
test('合并菜单隐藏无权功能，个人安全与目录分权',t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());const access=new UserAccess(db);
 const admin=access.bootstrap({username:'admin',name:'管理员',password:'synthetic-admin-password'});
 let user=access.saveUser(admin.id,{username:'limited',name:'受限人员',enabled:true,password:'synthetic-user-password',permissions:['menu.settings','menu.notifications','menu.users','menu.menus','menu.access']});
 assert.deepEqual(access.listMenus(user),[]);
 user=access.saveUser(admin.id,{...user,permissions:['menu.settings','settings.reporting','menu.users','users.self']});
 assert.deepEqual(access.listMenus(user).filter(row=>row.path).map(row=>row.key).sort(),['settings','users']);assert.ok(!access.has(user,'users.directory'));
});

