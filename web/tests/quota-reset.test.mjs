import {test} from 'node:test';
import assert from 'node:assert/strict';
import {projectQuota, remaining, risk} from '../src/domain.ts';

const window = {kind:'primary',label:'5小时',minutes:300,used_percent:95,resets_at:1000};
const account = {windows:[window],hit_limit:'primary'};

/** 功能：验证重置边界、跨周期和原始读数保护；参数：无；返回值：无。 */
test('到点自动推算恢复，下一周期严格晚于当前时间且不修改原快照', () => {
  assert.equal(remaining(projectQuota(account,999)),5);
  for (const now of [1000,1001,19000,400000]) {
    const projected = projectQuota(account,now);
    assert.equal(remaining(projected),100);
    assert.equal(projected.windows[0].quota_estimated,true);
    assert.ok(projected.windows[0].resets_at > now);
    assert.equal(risk(projected),false);
  }
  assert.equal(window.used_percent,95);
  assert.equal(window.resets_at,1000);
});

/** 功能：验证服务端已滚动倒计时时仍根据原始锚点恢复；参数：无；返回值：无。 */
test('读取已推算时间的旧报告仍恢复额度，新报告立即覆盖推算', () => {
  const rolled = {...window,resets_at:19000,reset_anchor_at:1000,reset_estimated:true};
  assert.equal(remaining(projectQuota({...account,windows:[rolled]},1500)),100);
  const fresh = projectQuota({...account,hit_limit:null,windows:[{...window,used_percent:12,resets_at:20000,reset_anchor_at:20000,reset_estimated:false}]},1500);
  assert.equal(remaining(fresh),88);
  assert.equal(fresh.windows[0].quota_estimated,undefined);
});

/** 功能：验证各窗口独立恢复以及未知读数不补值；参数：无；返回值：无。 */
test('未重置的周窗口继续预警，未知额度和无效周期不推算', () => {
  const weekly = {...window,kind:'secondary',used_percent:100,resets_at:30000};
  const projected = projectQuota({...account,windows:[window,weekly]},1000);
  assert.equal(projected.windows[0].used_percent,0);
  assert.equal(projected.windows[1].used_percent,100);
  assert.equal(risk(projected),true);
  for (const invalid of [
    {...window,used_percent:null}, {...window,used_percent:NaN},
    {...window,resets_at:null}, {...window,minutes:null}, {...window,minutes:0},
    {...window,reset_estimated:true,reset_anchor_at:null},
  ]) {
    assert.deepEqual(projectQuota({...account,windows:[invalid]},1000).windows[0],invalid);
  }
});
