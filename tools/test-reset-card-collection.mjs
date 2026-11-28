import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {ResetCards} from '../server/reset-cards.mjs';

/** 功能：验证官方自动采集、迟到报告保护和未知语义；参数：无；返回值：无。 */
test('自动采集按账号保留官方数量和领取明细，旧报告不倒退且消失不冒充使用',()=>{
 const db=new DatabaseSync(':memory:');const cards=new ResetCards(db,()=>2000);
 const payload={available_count:3,credits:[{card_id:'a'.repeat(64),status:'available',granted_at:900,expires_at:3000,title:'额度重置卡'}]};
 cards.observe('account-a',payload,'report-1',1000,1001);
 let view=cards.describe('account-a');assert.equal(view.official.available_count,3);assert.equal(view.official.credits.length,1);assert.equal(view.observed_cards.length,1);
 cards.observe('account-a',payload,'report-2',1001,1002);assert.equal(cards.describe('account-a').observed_cards.length,1);
 cards.observe('account-a',{available_count:0,credits:[]},'report-3',1100,1101);
 cards.observe('account-a',payload,'late-report',900,1200);
 view=cards.describe('account-a');assert.equal(view.official.available_count,0);assert.equal(view.observed_cards[0].status,'available');assert.equal(view.observed_cards[0].last_seen_at,1001);assert.equal(view.history.length,0);
 cards.observe('account-a',undefined,'old-client',1200,1201);assert.equal(cards.describe('account-a').official.available_count,0);
 cards.observe('account-a',null,'unknown-official',1200,1201);assert.equal(cards.describe('account-a').official.available_count,null);
 assert.equal(cards.describe('account-b').official.available_count,null);
 assert.equal(new ResetCards(db).describe('account-a').observed_cards.length,1);db.close();
});

/** 功能：验证自动字段严格边界和明细缺失；参数：无；返回值：无。 */
test('缺失明细不冒充空列表，拒绝不可信自动采集数据',()=>{
 const db=new DatabaseSync(':memory:');const cards=new ResetCards(db);
 assert.deepEqual(cards.validateObservation({available_count:1,credits:null}),{available_count:1,credits:null});
 for(const value of [{available_count:'1',credits:[]},{available_count:-1,credits:[]},{available_count:1,credits:{}},{available_count:1,credits:[{card_id:'raw-redeemable-id',status:'available',granted_at:1,expires_at:null,title:null}]}])assert.throws(()=>cards.validateObservation(value),/bad_reset_card_observation/);
 db.close();
});
