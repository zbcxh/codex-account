import test from 'node:test';
import assert from 'node:assert/strict';
import {compareTableValue,capacityOrder} from '../src/table-sorting.ts';

/** 功能：验证全列表排序时未知值不冒充零；参数：无；返回值：无。 */
test('数值降序及升序均将未知值放末尾',()=>{
 const values=[null,10,90,0];
 assert.deepEqual([...values].sort((a,b)=>compareTableValue(a,b,'descending')),[90,10,0,null]);
 assert.deepEqual([...values].sort((a,b)=>compareTableValue(a,b,'ascending')),[0,10,90,null]);
});

/** 功能：验证概览先在线再按剩余容量降序；参数：无；返回值：无。 */
test('概览在线优先且剩余容量降序，不修改输入',()=>{
 const rows=[{id:1,in_use:false,remaining:90},{id:2,in_use:true,remaining:10},{id:3,in_use:true,remaining:80},{id:4,in_use:true,remaining:null}];
 assert.deepEqual([...rows].sort((a,b)=>capacityOrder(a,b,a.remaining,b.remaining)).map(row=>row.id),[3,2,4,1]);
 assert.equal(rows[0].id,1);
});
