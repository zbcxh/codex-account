import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {Ota} from '../server/ota.mjs';

/** 功能：验证恢复指令能力门禁与幂等和身份隔离；参数：无；返回值：无。 */
test('独立恢复只向新能力投递，重复创建和回执幂等且不升级',()=>{
 const db=new DatabaseSync(':memory:');let now=100;const ota=new Ota(db,()=>now),r=ota.recovery;
 try{
  assert.throws(()=>r.create(1,'device'));
  r.observe(1,'device',{independent_poll:1,restore_protocol:1},{sha256:'a'.repeat(64)});
  const command=r.create(1,'device');assert.equal(r.create(1,'device').command_id,command.command_id);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM ota_job').get().n,0);
  assert.equal(r.claim(1,'device',{independent_poll:1}),null);
  assert.equal(r.claim(1,'other',{independent_poll:1,restore_protocol:1}),null);
  assert.equal(r.claim(1,'device',{independent_poll:1,restore_protocol:1}).command_id,command.command_id);
  assert.throws(()=>r.ack(2,'device',{command_id:command.command_id,state:'start_requested'}));
  r.ack(1,'device',{command_id:command.command_id,state:'disabled_preserved'});
  r.ack(1,'device',{command_id:command.command_id,state:'disabled_preserved'});
  assert.throws(()=>r.ack(1,'device',{command_id:command.command_id,state:'start_requested'}));
  assert.equal(r.claim(1,'device',{independent_poll:1,restore_protocol:1}),null);
  const next=r.create(1,'device');now+=86401;
  assert.equal(r.claim(1,'device',{independent_poll:1,restore_protocol:1}),null);
  assert.equal(db.prepare('SELECT error FROM collector_recovery_command WHERE command_id=?').get(next.command_id).error,'command_expired');
 }finally{db.close();}
});
/** 功能：验证故障遥测白名单及重放不回退，不伪造额度上报；参数：无；返回值：无。 */
test('故障快照只收独立联系且脱敏、不被旧快照覆盖',()=>{
 const db=new DatabaseSync(':memory:');const ota=new Ota(db,()=>1000),r=ota.recovery;
 try {
  const cap={independent_poll:1},f={reason:'process_tree_cleanup_failed',state:'cleanup_wait',consecutive_failures:3,observed_at:900,retry_at:2700,secret:'canary'};
  r.observeFault(1,'device',{},f);assert.equal(db.prepare('SELECT COUNT(*) n FROM collector_fault_status').get().n,0);
  r.observeFault(1,'device',cap,f);r.observeFault(1,'device',cap,{...f,observed_at:800,reason:'rpc_error'});
  const row=db.prepare('SELECT * FROM collector_fault_status').get();assert.equal(row.reason,f.reason);assert.equal(row.secret,undefined);
  r.observeFault(1,'device',cap,{...f,reason:'secret-canary'});assert.equal(db.prepare('SELECT reason FROM collector_fault_status').get().reason,f.reason);
 }finally{db.close();}
});
