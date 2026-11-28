import test from 'node:test';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';import {UserAccess,PERMISSIONS} from '../server/user-access.mjs';
/** 功能：验证显式管理员自动全权与最后管理员保护；参数：测试上下文；返回值：无，使用内存库。 */
test('管理员拥有全部权限且不能被普通管理人员提升或删除最后管理员',t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());const access=new UserAccess(db);
 const admin=access.bootstrap({username:'admin',name:'管理员',password:'synthetic-admin-password'});
 assert.equal(admin.is_admin,true);assert.deepEqual(access.saveUser(admin.id,{...admin,permissions:[]}).permissions,PERMISSIONS.map(row=>row.key));
 const user=access.saveUser(admin.id,{username:'manager',name:'普通管理',password:'synthetic-user-password',enabled:true,permissions:['users.manage','users.directory','menu.users']});
 assert.throws(()=>access.saveUser(user.id,{...user,is_admin:true}),{publicCode:'permission_denied'});
 assert.throws(()=>access.saveUser(admin.id,{...admin,is_admin:false}),{publicCode:'last_system_admin'});
 const second=access.saveUser(admin.id,{...user,is_admin:true});assert.equal(second.is_admin,true);
 assert.equal(access.saveUser(admin.id,{...admin,is_admin:false}).is_admin,false);
 assert.throws(()=>access.saveUser(second.id,{...second,enabled:false}),{publicCode:'last_system_admin'});
});
/** 功能：验证成员ID显式配置、唯一及禁止广播注入；参数：测试上下文；返回值：无。 */
test('企业微信成员映射禁止广播和跨用户复用',t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());const access=new UserAccess(db),admin=access.bootstrap({username:'admin',name:'管理员',password:'synthetic-admin-password'});
 const body={username:'member',name:'人员',password:'synthetic-user-password',enabled:true};
 assert.throws(()=>access.saveUser(admin.id,{...body,wecom_userid:'@all'}),{publicCode:'bad_wecom_userid'});
 assert.throws(()=>access.saveUser(admin.id,{...body,wecom_userid:'member1|member2'}),{publicCode:'bad_wecom_userid'});
 const user=access.saveUser(admin.id,{...body,wecom_userid:'Member_1'});assert.equal(user.wecom_userid,'Member_1');
 assert.throws(()=>access.saveUser(admin.id,{...body,username:'other',wecom_userid:'member_1'}),{publicCode:'wecom_userid_exists'});
});
