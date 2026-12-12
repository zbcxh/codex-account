import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {AccountQuotaReset} from '../server/account-quota-reset.mjs';

/** 功能：创建全量重置隔离夹具；参数：无；返回值：内存库及领域实例。 */
function fixture(){
 const db=new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE account_alias(account_id TEXT);CREATE TABLE account_hidden(account_id TEXT);CREATE TABLE quota_snapshot(account_id TEXT,collected_at INTEGER,reported_at INTEGER);
 INSERT INTO account_alias VALUES('old'),('fresh'),('hidden'),('empty');INSERT INTO account_hidden VALUES('hidden');
 INSERT INTO quota_snapshot VALUES('old',100,101),('fresh',900,901),('hidden',100,101);`);
 return {db,reset:new AccountQuotaReset(db,()=>1000)};
}

test('按重置时间预览并幂等执行，保留原始报告且双窗口标记暂估',async()=>{
 const {db,reset}=fixture();try{
 const p=reset.preview(800,7);assert.equal(p.affected_count,2);
 const input={reset_at:800,preview_token:p.preview_token,request_id:'synthetic-reset-001',confirmation:'全量重置'};
 const result=reset.apply(input,{id:7,name:'测试管理员'});assert.equal(result.affected_count,2);
 assert.equal(reset.apply(input,{id:7,name:'测试管理员'}).request_id,result.request_id);
 const account={account_id:'old',collected_at:100,hit_limit:'limit',windows:[{kind:'primary',used_percent:90,minutes:300,resets_at:400}],reset_cards:{available_count:3}};
 const projected=reset.project(account);assert.deepEqual(projected.windows.map(w=>w.used_percent),[0,0]);assert.equal(projected.quota_manual_reset.reset_at,800);assert.equal(projected.hit_limit,null);assert.equal(projected.windows[0].resets_at,null);assert.equal(projected.reset_cards.available_count,3);assert.equal(account.windows[0].used_percent,90);
 assert.equal(reset.project({account_id:'fresh',windows:[]}).quota_manual_reset,undefined);
 let calls=0;await reset.notify(result.request_id,async text=>{calls++;assert.match(text,/2 个账号/);assert.match(text,/测试管理员/);assert.doesNotMatch(text,/old|hidden/);return true;});await reset.notify(result.request_id,async()=>{calls++;return true;});assert.equal(calls,1);
 assert.equal(reset.status(result.request_id).notification,'sent');assert.equal(db.prepare('SELECT COUNT(*) n FROM quota_snapshot').get().n,3);
 }finally{db.close();}
});

test('新官方采集永久接管，旧报告与同秒边界不误覆盖',()=>{
 const {db,reset}=fixture();try{
 const p=reset.preview(800,7);reset.apply({reset_at:800,preview_token:p.preview_token,request_id:'synthetic-reset-002',confirmation:'全量重置'},{id:7,name:'管理员'});
 reset.observe('old',799,1001);assert.ok(reset.project({account_id:'old',windows:[]}).quota_manual_reset);
 reset.observe('old',800,1001);assert.equal(reset.project({account_id:'old',windows:[]}).quota_manual_reset,undefined);
 reset.observe('old',100,1002);assert.equal(reset.project({account_id:'old',windows:[]}).quota_manual_reset,undefined);
 }finally{db.close();}
});

test('正文值、未来时间、预览漂移与跨操作人拒绝且不产生写入',()=>{
 const {db,reset}=fixture();try{
 for(const time of [0,-1,1001,1.5,'800'])assert.throws(()=>reset.preview(time,7));
 const p=reset.preview(800,7);const input={reset_at:800,preview_token:p.preview_token,request_id:'synthetic-reset-003',confirmation:'全量重置'};
 assert.throws(()=>reset.apply(input,{id:8,name:'其他管理员'}));
 db.exec("INSERT INTO quota_snapshot VALUES('old',850,1000)");assert.throws(()=>reset.apply(input,{id:7,name:'管理员'}));
 assert.equal(db.prepare('SELECT COUNT(*) n FROM account_quota_reset_operation').get().n,0);
 }finally{db.close();}
});

test('推送失败不回滚重置且不重复发送，旧时间不能覆盖新重置',async()=>{
 const {db,reset}=fixture();try{
 const p=reset.preview(800,7);const result=reset.apply({reset_at:800,preview_token:p.preview_token,request_id:'synthetic-reset-004',confirmation:'全量重置'},{id:7,name:'管理员'});
 await reset.notify(result.request_id,async()=>{throw Error('synthetic network');});assert.equal(reset.status(result.request_id).notification,'failed');
 const later=reset.preview(700,7);assert.equal(later.affected_count,0);
 const reopened=new AccountQuotaReset(db,()=>1000);assert.ok(reopened.project({account_id:'old',windows:[]}).quota_manual_reset);
 }finally{db.close();}
});
