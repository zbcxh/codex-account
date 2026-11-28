import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {DeviceCountAlerts} from '../server/device-count-alerts.mjs';
import fs from 'node:fs';
import vm from 'node:vm';

/** 功能：验证上报入口只进入持久阈值提醒通道；参数：无；返回值：无。 */
test('成功上报不再通过旧上线提醒旁路重复投递',()=>{
  const source=fs.readFileSync(new URL('../server/server.mjs',import.meta.url),'utf8');
  const start=source.indexOf('function handleReport(');
  const end=source.indexOf('const STALE_GREY_SEC',start);
  const handler=source.slice(start,end);
  assert.equal((handler.match(/void notifyAdminDeviceCounts\(\)/g)||[]).length,1);
  assert.doesNotMatch(handler,/wecomRouting\.sendForAccount/);
});

test('正式服务检查入口使用群机器人并排除合并设备',async t=>{
  const source=fs.readFileSync(new URL('../server/server.mjs',import.meta.url),'utf8');
  const start=source.indexOf('async function notifyAdminDeviceCounts()');
  const end=source.indexOf('setInterval(notifyAdminDeviceCounts',start);
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  const rows=devices(4);const calls=[];
  const context={Q:{machines:{all:()=>rows}},deviceMerge:{isMerged:id=>id===4},
    describeMachine:machine=>machine,nowSec:()=>1000,aliasMap:()=>new Map(),
    deviceCountAlerts:new DeviceCountAlerts(db),console,
    sendWecomAlert:async (...args)=>{calls.push(args);}};
  vm.createContext(context);
  vm.runInContext(source.slice(start,end),context);
  await context.notifyAdminDeviceCounts();
  assert.equal(calls.length,1);assert.equal(calls[0][1],'device_count');assert.equal(calls[0][3],'account');
  assert.match(calls[0][0],/3 台/);assert.doesNotMatch(calls[0][0],/设备4/);
  await context.notifyAdminDeviceCounts();assert.equal(calls.length,1);
});

/** 功能：构造账号设备集合；参数：设备数量和可选账号；返回值：合成在线设备。 */
function devices(count, account='account') {
  return Array.from({length:count}, (_, index) => ({machine_id:index+1, account_id:account, stale:'green', label:`设备${index+1}`}));
}
test('三台触发一次，重复和重启不重发，跌破后重新触发',async t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  let alerts=new DeviceCountAlerts(db);const calls=[];
  const send=async (...args)=>{calls.push(args);};
  const aliases=new Map([['account',{display_name:'测试账号'}]]);
  await alerts.check(devices(2),aliases,send);assert.equal(calls.length,0);
  await alerts.check(devices(3),aliases,send);assert.equal(calls.length,1);
  assert.match(calls[0][1],/测试账号/);assert.match(calls[0][1],/设备3/);
  await alerts.check(devices(4),aliases,send);assert.equal(calls.length,1);
  alerts=new DeviceCountAlerts(db);
  await alerts.check(devices(3),aliases,send);assert.equal(calls.length,1);
  await alerts.check(devices(2),aliases,send);
  await alerts.check(devices(3),aliases,send);assert.equal(calls.length,2);
});
test('离线、未知账号及重复设备不计数，异步检查不重复占位',async t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());const alerts=new DeviceCountAlerts(db);
  const calls=[];const aliases=new Map();const send=async (...args)=>{calls.push(args);};
  await alerts.check([...devices(2),devices(1)[0],{machine_id:3,account_id:'account',stale:'grey'},{machine_id:4,account_id:null,stale:'green'}],aliases,send);
  assert.equal(calls.length,0);
  await Promise.all([alerts.check(devices(3),aliases,send),alerts.check(devices(3),aliases,send)]);
  assert.equal(calls.length,1);
});
test('发送失败仍保留本次占位，恢复到阈值以下才重新布防',async t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());const alerts=new DeviceCountAlerts(db);
  const aliases=new Map();let calls=0;
  const send=async ()=>{calls++;throw new Error('synthetic failure');};
  await assert.rejects(alerts.check(devices(3),aliases,send));
  await alerts.check(devices(3),aliases,send);assert.equal(calls,1);
  await alerts.check([],aliases,send);
  await assert.rejects(alerts.check(devices(3),aliases,send));assert.equal(calls,2);
});
