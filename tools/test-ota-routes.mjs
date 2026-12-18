import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('../server/server.mjs',import.meta.url),'utf8');
/** 功能：抽取真实OTA处理器并使用内存替身；参数：路径、口令轮换标志；返回值：响应和写入次数。 */
async function exercise(path,rotate=false,body={machine_ids:[1],release_seq:2}){let secret='old',writes=0,release,response;const start=source.indexOf('async function handleOta(');assert.ok(start>=0);const handler=source.slice(start,source.indexOf('\n}',start)+2);const context={JSON,Number,Array,Set,security:{verifyAdmin:key=>key===secret},readBody:()=>new Promise(resolve=>{release=resolve;}),send:(_,status,body)=>{response={status,body};},ota:{recovery:{create:()=>{writes++;return {command_id:'fixture'};}},polling:{set:()=>{writes++;return {}; }},list:()=>({releases:[],jobs:[]}),create:()=>{writes++;return {job_id:'fixture'};}},Q:{machineById:{get:id=>({machine_id:id,client_id:'fixture'})}},deviceMerge:{isMerged:()=>false}};vm.runInNewContext(handler+';this.handler=handleOta;',context);const pending=context.handler({headers:{'x-quota-bootstrap':'old'}},{},path);if(release){if(rotate)secret='new';release(JSON.stringify(body));}await pending;return {response,writes};}
test('OTA管理写入等待正文后重新鉴权',async()=>{const r=await exercise('/api/ota/jobs',true);assert.equal(r.response.status,403);assert.equal(r.writes,0);});
test('OTA管理员定向创建任务',async()=>{const r=await exercise('/api/ota/jobs');assert.equal(r.response.status,200);assert.equal(r.writes,1);});
test('OTA管理员读取状态不写任务',async()=>{const r=await exercise('/api/ota/list');assert.equal(r.response.status,200);assert.equal(r.writes,0);});

/** 功能：验证领取周期保存同样在等待正文后重新鉴权；参数：无；返回值：无。 */
test('OTA周期管理等待正文后撤权零写入',async()=>{const r=await exercise('/api/ota/polling',true,{machine_id:1,interval_minutes:15});assert.equal(r.response.status,403);assert.equal(r.writes,0);});
/** 功能：验证管理员周期保存路径；参数：无；返回值：无。 */
test('OTA周期管理保存不创建升级任务',async()=>{const r=await exercise('/api/ota/polling',false,{machine_id:1,interval_minutes:15});assert.equal(r.response.status,200);assert.equal(r.writes,1);});

/** 功能：验证恢复指令在等待正文后撤权零写入；参数：无；返回值：无。 */
test('恢复采集等待正文后重新鉴权',async()=>{const r=await exercise('/api/ota/recovery',true,{machine_id:1});assert.equal(r.response.status,403);assert.equal(r.writes,0);});
/** 功能：验证独立恢复只创建恢复指令；参数：无；返回值：无。 */
test('管理员可创建独立恢复指令',async()=>{const r=await exercise('/api/ota/recovery',false,{machine_id:1});assert.equal(r.response.status,200);assert.equal(r.writes,1);});