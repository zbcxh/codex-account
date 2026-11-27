import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {ResetCards} from '../server/reset-cards.mjs';

/** 功能：验证重置卡流水、余额及重复请求；参数：无；返回值：无。 */
test('领取、使用、作废保持流水且不能透支，重复请求幂等',()=>{
 const db=new DatabaseSync(':memory:');let now=1000;const cards=new ResetCards(db,()=>now);
 const grant={request_id:'grant-request-0001',kind:'receive',quantity:3,occurred_at:900,expires_at:2000,note:'补发'};
 const first=cards.record('a',grant,1);assert.equal(first.available,3);
 assert.equal(cards.record('a',grant,1).available,3);
 assert.throws(()=>cards.record('a',{...grant,quantity:4},1),/request_conflict/);
 const batch=first.batches[0].id;
 cards.record('a',{request_id:'use-request-00001',kind:'use',batch_id:batch,quantity:1,occurred_at:1000},1);
 const result=cards.record('a',{request_id:'void-request-0001',kind:'void',batch_id:batch,quantity:1,occurred_at:1000},1);
 assert.equal(result.available,1);assert.equal(result.history.length,3);
 assert.throws(()=>cards.record('a',{request_id:'over-request-0001',kind:'use',batch_id:batch,quantity:2,occurred_at:1000},1),/insufficient_cards/);
 assert.throws(()=>cards.record('b',{request_id:'cross-request-001',kind:'use',batch_id:batch,quantity:1,occurred_at:1000},1),/unknown_card_batch/);
 now=2000;assert.equal(cards.describe('a').available,0);
 assert.throws(()=>cards.record('a',{request_id:'expired-request-1',kind:'use',batch_id:batch,quantity:1,occurred_at:1000},1),/card_expired/);
 assert.equal(cards.describe('a').history.length,3);db.close();
});

/** 功能：验证输入边界与重启持久性；参数：无；返回值：无。 */
test('拒绝无效数量、未来日期及有效期，重新创建领域实例保留记录',()=>{
 const db=new DatabaseSync(':memory:');const cards=new ResetCards(db,()=>1000);
 const input={request_id:'valid-request-001',kind:'receive',quantity:1,occurred_at:900};
 for(const change of [{quantity:0},{quantity:1.5},{quantity:10001},{occurred_at:2000},{expires_at:800},{note:'x'.repeat(501)},{kind:'reset'}])assert.throws(()=>cards.record('a',{...input,...change},1),/bad_reset_card/);
 cards.record('a',input,1);assert.equal(new ResetCards(db,()=>1000).describe('a').available,1);db.close();
});
