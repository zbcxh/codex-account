import {test} from 'node:test';
import assert from 'node:assert/strict';
import {resetDays} from '../src/reset-days.ts';

test('距重置天数按86400秒计算并随当前时间变化',()=>{
 assert.equal(resetDays(1000+2.5*86400,1000),'2.5天');
 assert.equal(resetDays(1000+2.5*86400,1000+86400),'1.5天');
 assert.equal(resetDays(1000+3600,1000),'<0.1天');
});
test('未知和到期不伪造为已重置',()=>{
 for(const value of [null,undefined,NaN,Infinity,0,-1])assert.equal(resetDays(value,1000),'未知');
 assert.equal(resetDays(1000,1000),'待上报确认');
 assert.equal(resetDays(999,1000),'待上报确认');
 assert.equal(resetDays(2000,NaN),'未知');
});
