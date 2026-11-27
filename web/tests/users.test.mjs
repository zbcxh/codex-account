import test from 'node:test';
import assert from 'node:assert/strict';
import {filterUsers,canDeleteUser} from '../src/users.ts';

const user={id:2,username:'Alice',name:'张三',enabled:true,is_admin:false,wecom_userid:null,permissions:['users.self']};
const manager={...user,id:1,permissions:['users.directory','users.manage','users.self']};
test('用户筛选按姓名用户名忽略大小写并合并状态条件',()=>{
 assert.deepEqual(filterUsers([user,{...user,id:3,username:'Bob',name:'李四',enabled:false}],' ALI ','enabled'),[user]);
 assert.deepEqual(filterUsers([user],'张三','all'),[user]);
 assert.deepEqual(filterUsers([user],'','disabled'),[]);
});
test('删除需要目录及用户管理权限且不能删除自己与系统身份',()=>{
 assert.equal(canDeleteUser(manager,user),true);
 assert.equal(canDeleteUser(manager,manager),false);
 assert.equal(canDeleteUser(manager,{...user,id:0}),false);
 assert.equal(canDeleteUser(manager,{...user,is_system:true}),false);
 assert.equal(canDeleteUser({...manager,permissions:['permissions.manage','users.directory']},user),false);
 assert.equal(canDeleteUser({...manager,permissions:['users.manage']},user),false);
 assert.equal(canDeleteUser(null,user),false);
 assert.equal(canDeleteUser({...manager,enabled:false},user),false);
 assert.equal(canDeleteUser({...manager,enabled:false,is_admin:true},user),false);
});
test('普通管理员不能删除系统管理员或具备其没有的权限的用户',()=>{
 assert.equal(canDeleteUser(manager,{...user,is_admin:true}),false);
 assert.equal(canDeleteUser(manager,{...user,permissions:['permissions.manage']}),false);
 assert.equal(canDeleteUser({...manager,is_admin:true},{...user,is_admin:true}),true);
});
