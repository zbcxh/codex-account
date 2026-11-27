import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ipLocationText} from '../src/ip-location.ts';
test('归属地展示未知、内网、部分结果和去重省市',()=>{
 assert.equal(ipLocationText(undefined),'归属地未知');
 assert.equal(ipLocationText({status:'unknown'}),'归属地未知');
 assert.equal(ipLocationText({status:'private'}),'内网 IP');
 assert.equal(ipLocationText({status:'resolved',country:'中国',region:'广东',city:'深圳',isp:'电信'}),'中国 · 广东 · 深圳 · 电信');
 assert.equal(ipLocationText({status:'resolved',country:'中国',region:'上海',city:'上海'}),'中国 · 上海');
 assert.equal(ipLocationText({status:'resolved'}),'归属地未知');
});
