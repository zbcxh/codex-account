import test from 'node:test';
import assert from 'node:assert/strict';
import {overviewScope} from '../src/overview.ts';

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
