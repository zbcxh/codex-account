import test from 'node:test';
import assert from 'node:assert/strict';
import {filterUsers,canDeleteUser,groupDeviceNames,expandDeviceNames} from '../src/users.ts';

/** 功能：验证同名候选单项展示并展开全部硬件，原数据和候选外授权保持；参数：无；返回值：无。 */
test('设备名称分组选择展开全部同名硬件，取消只移除对应候选',()=>{
 const devices=[{machine_id:1,label:'陈祚'},{machine_id:2,label:'吴春宇'},{machine_id:3,label:'陈祚'},{machine_id:4,label:'吴春宇'}];
 const groups=groupDeviceNames(devices);
 assert.deepEqual(groups,[{label:'陈祚',machine_ids:[1,3]},{label:'吴春宇',machine_ids:[2,4]}]);
 assert.deepEqual(expandDeviceNames(groups,['陈祚'],[1,99]),[99,1,3]);
 assert.deepEqual(expandDeviceNames(groups,['吴春宇'],[1,3]),[2,4]);
 assert.deepEqual(expandDeviceNames(groups,[],[1,99]),[99]);
 assert.equal(devices.length,4);
});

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
