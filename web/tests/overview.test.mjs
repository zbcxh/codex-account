import test from 'node:test';
import assert from 'node:assert/strict';
import {overviewScope,topologyMachines,capacityDeviceText} from '../src/overview.ts';

/** 功能：验证账号容量提示区分状态，离线只显示两个名称；参数：无；返回值：无。 */
test('容量提示在线离线分列，离线超过两台省略但保留总数',()=>{
 const rows=[{label:'在线甲',stale:'green'},...['离线甲','离线乙','离线丙'].map(label=>({label,stale:'grey'}))];
 const text=capacityDeviceText(rows);
 assert.ok(text.includes('在线设备（1台）：在线甲'));assert.ok(text.includes('离线设备（3台）：离线甲、离线乙 等 3 台'));assert.ok(!text.includes('离线丙'));
 assert.equal(capacityDeviceText([]),'在线设备（0台）：无\n离线设备（0台）：无');assert.equal(rows.length,4);
});

/** 功能：验证拓扑只接受近七天成功采集的已授权设备；参数：无；返回值：无。 */
test('拓扑七天边界排除未知未来与长期未采集设备',()=>{
 const now=2000000,rows=[{id:1,last_ok_at:now},{id:2,last_ok_at:now-7*86400},{id:3,last_ok_at:now-7*86400-1},{id:4,last_ok_at:null},{id:5,last_ok_at:now+1}];
 assert.deepEqual(topologyMachines(rows,now).map(row=>row.id),[1,2]);assert.equal(rows.length,5);
});

test('概览按可见账号池筛选设备，设备关联不补入无权账号',()=>{
 const accounts=[{account_id:'public',pool:'public'},{account_id:'mine',pool:'private'}];
 const machines=[{account_id:'public',id:1},{account_id:'mine',id:2},{account_id:null,id:3},{account_id:'other-private',id:4}];
 assert.deepEqual(overviewScope(accounts,machines,'public').machines.map(row=>row.id),[1]);
 assert.deepEqual(overviewScope(accounts,machines,'private').machines.map(row=>row.id),[2]);
 assert.deepEqual(overviewScope(accounts,machines,'private').accounts.map(row=>row.account_id),['mine']);
 assert.equal(overviewScope(accounts,machines,'all').machines.length,4);
 assert.equal(accounts.length,2);
});

test('无可见专属账号的概览为空，旧账号缺省公共池',()=>{
 const accounts=[{account_id:'legacy'}],machines=[{account_id:'legacy'},{account_id:null}];
 assert.equal(overviewScope(accounts,machines,'public').accounts.length,1);
 assert.deepEqual(overviewScope(accounts,machines,'private'),{accounts:[],machines:[]});
});

/** 功能：验证已过期从常规池排除并保持原归属与设备记录；参数：无；返回值：无。 */
test('已过期账号集中展示且不计入概览公共专属账号',async()=>{
 const {matchesAccountPool}=await import('../src/domain.ts');
 const rows=[{account_id:'a',pool:'public',account_status:'expired'},{account_id:'b',pool:'private',account_status:'expired'},{account_id:'c',pool:'private'},{account_id:'d'}];
 assert.deepEqual(rows.filter(row=>matchesAccountPool(row,'expired')).map(row=>row.account_id),['a','b']);
 assert.deepEqual(rows.filter(row=>matchesAccountPool(row,'public')).map(row=>row.account_id),['d']);
 assert.deepEqual(rows.filter(row=>matchesAccountPool(row,'private')).map(row=>row.account_id),['c']);
 const machines=[{account_id:'a'},{account_id:'c'}];
 assert.deepEqual(overviewScope(rows,machines,'all').accounts.map(row=>row.account_id),['c','d']);
 assert.equal(overviewScope(rows,machines,'all').machines.length,2);
 assert.equal(rows[0].pool,'public');
 rows[0].account_status='normal';
 assert.equal(matchesAccountPool(rows[0],'public'),true);
});
