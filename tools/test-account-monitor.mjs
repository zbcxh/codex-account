import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {AccountMonitor} from '../server/account-monitor.mjs';
/** 功能：验证账号监控字段白名单、未知和迟到保护；参数：无；返回值：无。 */
test('监控字段持久化且仅接受白名单，旧客户端不抹除最新结果',()=>{
 const db=new DatabaseSync(':memory:');const monitor=new AccountMonitor(db);
 const value={auth_type:'chatgpt',email:'synthetic@example.invalid',user_id:'synthetic-user',workspace_name:'测试工作区',requires_openai_auth:true,backend_origin:'https://chatgpt.com',routing_region:'NO_CONSTRAINT',ordinary_usage_allowed:false,buckets:[{key:'codex',limit_id:'codex',limit_name:'Codex',normal_model_slug:'example-model',plan_type:'pro',primary:{used_percent:20,window_minutes:300,resets_at:2000},secondary:null,credits:{has_credits:false,unlimited:false,balance:'0'},individual_limit:{limit:'100',used:'10',remaining_percent:90,resets_at:2000},spend_control_reached:true,rate_limit_reached_type:null}],bucket_count:1,truncated:false,token:'must-not-copy'};
 monitor.observe('a',value,'r1',100,101);const result=monitor.describe('a');assert.equal(result.ordinary_usage_allowed,false);assert.equal(result.buckets[0].spend_control_reached,true);assert.equal(result.token,undefined);
 monitor.observe('a',undefined,'old-client',200,201);assert.equal(monitor.describe('a').collected_at,100);
 monitor.observe('a',null,'late',99,300);assert.equal(monitor.describe('a').email,'synthetic@example.invalid');
 assert.throws(()=>monitor.validate({...value,requires_openai_auth:'yes'}),/bad_account_monitor/);
 assert.throws(()=>monitor.validate({...value,backend_origin:'https://user:secret@example.invalid/path'}),/bad_account_monitor/);
 const activity=monitor.validate({...value,usage_summary:{lifetime_tokens:'9007199254740993'},daily_usage_buckets:[{start_date:'2026-11-28',tokens:'100'}]});assert.equal(activity.usage_summary.lifetime_tokens,'9007199254740993');
 assert.throws(()=>monitor.validate({...value,usage_summary:{lifetime_tokens:9007199254740993}}),/bad_account_monitor/);
 assert.throws(()=>monitor.validate({...value,daily_usage_buckets:[{start_date:'2026-02-30',tokens:'1'}]}),/bad_account_monitor/);
 monitor.observe('a',null,'unknown',300,301);assert.equal(monitor.describe('a').buckets,null);assert.equal(monitor.describe('b').collected_at,null);db.close();
});
