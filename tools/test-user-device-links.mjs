import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {UserAccess} from '../server/user-access.mjs';

/** 功能：验证单一关联设备和可见设备列表分离，关联设备自动可见；参数：测试上下文；返回值：无。 */
test('每人一台关联设备，允许多人同台，设备列表独立控制可见范围',t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec('CREATE TABLE machine(machine_id INTEGER PRIMARY KEY,label TEXT);INSERT INTO machine VALUES(1,\'设备甲\'),(2,\'设备乙\'),(3,\'设备丙\');CREATE TABLE quota_snapshot(account_id TEXT);CREATE TABLE account_alias(account_id TEXT)');
 const access=new UserAccess(db),admin=access.bootstrap({username:'admin',name:'管理员',password:'synthetic-admin-password'});
 const alice=access.saveUser(admin.id,{username:'alice',name:'甲',enabled:true,password:'synthetic-user-password',permissions:[],linked_device_id:1,device_ids:[2]});
 const bob=access.saveUser(admin.id,{username:'bob',name:'乙',enabled:true,password:'synthetic-user-password',permissions:[],linked_device_id:1,device_ids:[]});
 assert.equal(alice.linked_device_id,1);assert.deepEqual(alice.device_ids,[1,2]);assert.equal(bob.linked_device_id,1);
 assert.equal(access.ownDevice(alice,1),true);assert.equal(access.ownDevice(alice,2),false);
 assert.equal(access.canViewDevice(alice,2),true);assert.equal(access.canViewDevice(alice,3),false);assert.equal(access.canViewDevice(admin,3),true);
 const before=db.prepare('SELECT * FROM machine WHERE machine_id=1').get();
 const removed=access.setDeviceDeleted(admin.id,1,true);assert.ok(removed.deleted_at>0);
 assert.equal(access.setDeviceDeleted(admin.id,1,true).deleted_at,removed.deleted_at);
 assert.equal(new UserAccess(db).deviceDeletedAt(1),removed.deleted_at);
 assert.deepEqual(db.prepare('SELECT * FROM machine WHERE machine_id=1').get(),before);
 assert.deepEqual(access.getUser(alice.id).device_ids,[1,2]);assert.equal(access.getUser(alice.id).linked_device_id,1);
 assert.throws(()=>access.setDeviceDeleted(alice.id,1,true),{publicCode:'permission_denied'});
 assert.throws(()=>access.setDeviceDeleted(admin.id,1,'true'),{publicCode:'bad_device_deleted'});
 assert.equal(access.setDeviceDeleted(admin.id,1,false).deleted_at,null);
 assert.throws(()=>access.saveUser(admin.id,{...alice,linked_device_id:[1,2]}),{publicCode:'bad_linked_device'});
 assert.throws(()=>access.saveUser(admin.id,{...alice,linked_device_id:999}),{publicCode:'unknown_machine'});
 assert.equal(access.getUser(alice.id).linked_device_id,1);
 assert.throws(()=>access.saveDeviceProfile(admin.id,1,{user_ids:[bob.id]}),{publicCode:'device_is_linked'});
 const changed=access.saveUser(admin.id,{...alice,linked_device_id:2,device_ids:[3]});assert.deepEqual(changed.device_ids,[2,3]);assert.equal(access.ownDevice(changed,1),false);
 const restarted=new UserAccess(db);assert.equal(restarted.getUser(alice.id).linked_device_id,2);assert.deepEqual(restarted.getUser(alice.id).device_ids,[2,3]);
});

/** 功能：验证旧单关联兼容迁移，多关联保留可见范围且显式清除后不重建；参数：测试上下文；返回值：无。 */
test('旧设备关系迁移不猜选多台归属，清除关联后重启不复活',t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec("CREATE TABLE machine(machine_id INTEGER PRIMARY KEY,label TEXT);INSERT INTO machine VALUES(1,'甲'),(2,'乙');CREATE TABLE quota_snapshot(account_id TEXT);CREATE TABLE account_alias(account_id TEXT)");
 const access=new UserAccess(db),admin=access.bootstrap({username:'admin',name:'管理员',password:'synthetic-admin-password'});
 const one=access.saveUser(admin.id,{username:'one',name:'单台',password:'synthetic-user-password',enabled:true,permissions:[]});
 const many=access.saveUser(admin.id,{username:'many',name:'多台',password:'synthetic-user-password',enabled:true,permissions:[]});
 // 只删除合成库的一次性迁移标记，模拟升级前已有的设备人员关系。
 db.prepare('INSERT INTO device_user_memberships VALUES(?,?,1,?)').run(1,one.id,admin.id);
 for(const id of [1,2])db.prepare('INSERT INTO device_user_memberships VALUES(?,?,1,?)').run(id,many.id,admin.id);
 db.exec("DELETE FROM user_access_migrations WHERE key='device-lists-v1'");
 const migrated=new UserAccess(db);assert.equal(migrated.getUser(one.id).linked_device_id,1);assert.equal(migrated.getUser(many.id).linked_device_id,null);assert.deepEqual(migrated.getUser(many.id).device_ids,[1,2]);
 migrated.saveUser(admin.id,{...migrated.getUser(one.id),linked_device_id:null});
 assert.equal(new UserAccess(db).getUser(one.id).linked_device_id,null);
});
