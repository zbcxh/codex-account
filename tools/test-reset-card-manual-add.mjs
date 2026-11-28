import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {ResetCards} from '../server/reset-cards.mjs';

test('补录增量幂等、旧报告不接管、新官方数量接管且历史保留',()=>{
 const db=new DatabaseSync(':memory:');let now=200;const cards=new ResetCards(db,()=>now);
 cards.observe('a',{available_count:2,credits:null},'r1',100,101);
 cards.addManual('a',{request_id:'manual-request-0001',quantity:3},7);
 assert.equal(cards.summary('a').available_count,5);assert.equal(cards.summary('a').manual_pending_count,3);
 now=210;cards.addManual('a',{request_id:'manual-request-0001',quantity:3},7);
 assert.equal(cards.summary('a').available_count,5);assert.equal(cards.describe('a').history.length,1);
 assert.throws(()=>cards.addManual('a',{request_id:'manual-request-0001',quantity:4},7),/request_conflict/);
 cards.observe('a',{available_count:1,credits:null},'old',150,300);
 assert.equal(cards.summary('a').available_count,4);assert.equal(cards.summary('a').manual_pending_count,3);
 cards.observe('a',null,'unknown',250,301);assert.equal(cards.summary('a').manual_pending_count,3);
 cards.observe('a',{available_count:6,credits:[]},'new',300,302);
 assert.equal(cards.summary('a').available_count,6);assert.equal(cards.summary('a').manual_pending_count,0);
 assert.equal(cards.describe('a').history[0].actor_id,7);
 cards.observe('a',null,'later-unknown',400,401);
 assert.equal(cards.summary('a').available_count,null);assert.equal(cards.summary('a').manual_pending_count,0);
 assert.equal(new ResetCards(db).describe('a').history.length,1);db.close();
});
test('未知官方仅计已知补录，同秒采集保守保留，旧人工记录不复活',()=>{
 const db=new DatabaseSync(':memory:');const cards=new ResetCards(db,()=>200);
 cards.record('b',{request_id:'legacy-request-001',kind:'receive',quantity:8,occurred_at:100},1);
 assert.equal(cards.summary('b').available_count,null);
 cards.addManual('b',{request_id:'manual-request-0002',quantity:2},1);
 assert.equal(cards.summary('b').available_count,2);assert.equal(cards.summary('b').official_available_count,null);
 cards.observe('b',{available_count:2,credits:null},'same-second',200,201);
 assert.equal(cards.summary('b').manual_pending_count,2);
 cards.observe('b',{available_count:2,credits:null},'fresh',201,202);
 assert.equal(cards.summary('b').available_count,2);assert.equal(cards.summary('b').manual_pending_count,0);
 assert.equal(cards.summary('unrelated').available_count,null);
 for(const quantity of [0,-1,1.5,10001,'2'])assert.throws(()=>cards.addManual('b',{request_id:'manual-request-invalid',quantity},1),/bad_reset_card/);
 db.close();
});
