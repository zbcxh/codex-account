import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {OtaPollingConfig} from '../server/ota-polling.mjs';
/** 功能：验证独立领取周期配置与确认不依赖采集周期；参数：无；返回值：无。 */
test('默认五分钟、设备覆盖继承及未知实际周期',()=>{
 const db=new DatabaseSync(':memory:');const c=new OtaPollingConfig(db);
 assert.equal(c.policy().default_interval_minutes,5);assert.equal(c.describe(1).applied_interval_minutes,null);
 c.set(null,15);c.set(1,3);assert.equal(c.describe(1).desired_interval_minutes,3);assert.equal(c.describe(2).desired_interval_minutes,15);
 c.set(1,null);assert.equal(c.describe(1).desired_interval_minutes,15);
 const version=c.policy().version;c.set(null,15);assert.equal(c.policy().version,version);
 for(const n of [0,1441,1.5,'5',true])assert.throws(()=>c.set(null,n));db.close();
});
/** 功能：验证实际确认、迟到及应用错误隔离；参数：无；返回值：无。 */
test('配置确认只接受当前版本和真实周期，错误不伪造生效',()=>{
 const db=new DatabaseSync(':memory:');const c=new OtaPollingConfig(db);c.set(null,10);let v=c.policy().version;
 assert.throws(()=>c.observe(1,{version:v,interval_minutes:5}));assert.equal(c.describe(1).applied_interval_minutes,null);
 c.observe(1,{version:v,interval_minutes:5,error:'task_changed'});assert.equal(c.describe(1).pending,true);assert.equal(c.describe(1).apply_error,'task_changed');
 c.observe(1,{version:v,interval_minutes:10});assert.equal(c.describe(1).pending,false);
 c.set(null,20);c.observe(1,{version:v,interval_minutes:10});assert.equal(c.describe(1).pending,true);
 v=c.policy().version;c.observe(1,{version:v,interval_minutes:20});assert.equal(c.describe(1).pending,false);
 assert.throws(()=>c.observe(1,{version:v,interval_minutes:20,error:'secret@example.invalid'}));db.close();
});
