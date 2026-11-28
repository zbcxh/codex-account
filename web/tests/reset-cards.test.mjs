import test from 'node:test';
import assert from 'node:assert/strict';
import {resetCardUrgency} from '../src/reset-cards.ts';
/** 功能：验证重置卡到期颜色及未知边界；参数：无；返回值：无。 */
test('两天含边界标红，五天含边界标黄，未知和不可用卡不误报',()=>{
 const now=1000000,day=86400;
 const summary=days=>({available_count:1,credits:[{status:'available',expires_at:now+days*day}]});
 assert.equal(resetCardUrgency(summary(2),now),'danger');assert.equal(resetCardUrgency(summary(5),now),'warning');assert.equal(resetCardUrgency(summary(5.01),now),null);
 assert.equal(resetCardUrgency(summary(0),now),null);assert.equal(resetCardUrgency(summary(-1),now),null);
 assert.equal(resetCardUrgency({...summary(1),available_count:0},now),null);
 assert.equal(resetCardUrgency({available_count:1,credits:null},now),null);
 assert.equal(resetCardUrgency({available_count:1,credits:[{status:'redeemed',expires_at:now+day}]},now),null);
 assert.equal(resetCardUrgency({available_count:2,credits:[...summary(4).credits,...summary(1).credits]},now),'danger');
 assert.equal(resetCardUrgency(undefined,now),null);
});
