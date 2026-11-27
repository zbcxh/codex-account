import test from 'node:test';
import assert from 'node:assert/strict';
import {matchesAccountFilter} from '../src/domain.ts';
const base={account_id:'visible',collected_at:1,in_use:false,windows:[{kind:'primary',used_percent:60}]};
test('状态多选取并集，额度区间含两端并与状态取交集',()=>{
 assert.equal(matchesAccountFilter(base,['offline','online'],[40,70],false),true);
 assert.equal(matchesAccountFilter(base,['online'],[40,70],false),false);
 assert.equal(matchesAccountFilter(base,[],[41,70],false),false);
 assert.equal(matchesAccountFilter({...base,windows:[{kind:'primary',used_percent:30}]},[],[40,70],false),true);
});
test('待采集与离线分开，未知额度仅在未启用区间时保留',()=>{
 const pending={...base,collected_at:null,windows:[]};
 assert.equal(matchesAccountFilter(pending,['pending'],null,false),true);
 assert.equal(matchesAccountFilter(pending,['offline'],null,false),false);
 assert.equal(matchesAccountFilter(pending,['pending'],[0,100],false),false);
 assert.equal(matchesAccountFilter(base,[],null,true),false);
 assert.equal(matchesAccountFilter({...base,windows:[{kind:'primary',used_percent:90}]},[],[0,20],true),true);
});
