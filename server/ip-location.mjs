import {isIP,BlockList} from 'node:net';

const privateRanges=new BlockList();
const reservedRanges=new BlockList(),publicV6=new BlockList();
const UNKNOWN=Object.freeze({status:'unknown'}),PRIVATE=Object.freeze({status:'private'});
publicV6.addSubnet('2000::',3,'ipv6');
// 内网、共享地址、回环及链路本地地址不提供公网地理归属。
for(const [ip,bits,family] of [['10.0.0.0',8,'ipv4'],['172.16.0.0',12,'ipv4'],['192.168.0.0',16,'ipv4'],['127.0.0.0',8,'ipv4'],['100.64.0.0',10,'ipv4'],['169.254.0.0',16,'ipv4'],['fc00::',7,'ipv6'],['fe80::',10,'ipv6'],['::1',128,'ipv6']])privateRanges.addSubnet(ip,bits,family);
// 文档、测试、组播和特殊用途地址不作为公网归属地查询目标。
for(const [ip,bits,family] of [['0.0.0.0',8,'ipv4'],['192.0.0.0',24,'ipv4'],['192.0.2.0',24,'ipv4'],['198.18.0.0',15,'ipv4'],['198.51.100.0',24,'ipv4'],['203.0.113.0',24,'ipv4'],['224.0.0.0',3,'ipv4'],['2001::',23,'ipv6'],['2001:db8::',32,'ipv6'],['3fff::',20,'ipv6']])reservedRanges.addSubnet(ip,bits,family);

/** 功能：本地判定最近来源IP是否为内网，不发起网络查询；参数：IP字面量或空值；返回值：内网或未知状态。 */
export function describeIpLocation(value){
 if(typeof value!=='string'||!isIP(value))return {status:'unknown'};
 const family=isIP(value)===4?'ipv4':'ipv6';
 // BlockList兼容IPv4映射的IPv6地址，避免将映射内网地址当作公网。
 return {status:privateRanges.check(value,family)?'private':'unknown'};
}

/** 功能：规范IP字面量并统一IPv4映射地址缓存键；参数：原始地址；返回值：规范IP或空串。 */
function normalize(value){
 if(typeof value!=='string'||!isIP(value))return '';
 if(isIP(value)===4)return value;
 const canonical=new URL(`http://[${value.split('%')[0]}]/`).hostname.slice(1,-1);
 // URL将映射地址规范为两组十六进制，转换为IPv4以共用校验和缓存。
 if(canonical.startsWith('::ffff:')){
  const parts=canonical.slice(7).split(':');
  if(parts.length===2){const n=parseInt(parts[0],16)*65536+parseInt(parts[1],16);return [n>>>24,(n>>>16)&255,(n>>>8)&255,n&255].join('.');}
 }
 return canonical;
}

/** 功能：按设备IP变化查询归属地并限制外部并发；参数：构造选项；返回值：查询实例。 */
export class IpLocations{
 /** 功能：初始化HTTPS请求函数及可选持久缓存；参数：fetcher为请求函数，db为SQLite连接；返回值：实例。 */
 constructor({fetcher=fetch,db=null}={}){
  this.fetcher=fetcher;this.states=new Map();this.jobs=new Map();this.active=0;
  if(db){
   db.exec('CREATE TABLE IF NOT EXISTS machine_ip_location(machine_id INTEGER PRIMARY KEY,ip TEXT NOT NULL,result_json TEXT NOT NULL)');
   this.load=db.prepare('SELECT ip,result_json FROM machine_ip_location WHERE machine_id=?');
   this.save=db.prepare('INSERT INTO machine_ip_location(machine_id,ip,result_json) VALUES(?,?,?) ON CONFLICT(machine_id) DO UPDATE SET ip=excluded.ip,result_json=excluded.result_json');
  }
 }
 /** 功能：仅在来源IP变化后后台查询；参数：来源IP、可选稳定设备编号；返回值：归属地状态及可选字段。 */
 describe(value,deviceId=null){
  const ip=normalize(value),key=deviceId??ip;
  let previous=this.states.get(key);
  if(!previous&&this.load&&Number.isSafeInteger(key)){
   const row=this.load.get(key);
   if(row){try{previous={ip:row.ip,result:JSON.parse(row.result_json)};this.states.set(key,previous);}catch{/* 损坏的缓存不阻止正常面板读取。 */}}
  }
  if(previous?.ip===ip)return previous.result;
  // IP未变化时，包括失败和未知结果都保持原状态，不按时间自动重试。
  if(previous){const job=this.jobs.get(previous.ip);job?.watchers.delete(key);if(job&&!job.running&&!job.watchers.size)this.jobs.delete(previous.ip);}
  const state={ip,result:UNKNOWN};this.states.set(key,state);this.persist(key,state);
  if(!ip)return state.result;
  if(describeIpLocation(ip).status==='private'){state.result=PRIVATE;this.persist(key,state);return state.result;}
  const family=isIP(ip)===4?'ipv4':'ipv6';
  if(reservedRanges.check(ip,family)||(family==='ipv6'&&!publicV6.check(ip,'ipv6')))return UNKNOWN;
  // 同时查询同一IP的设备复用一次请求；队列每个IP仅一项，最多四个并发。
  let job=this.jobs.get(ip);
  if(!job){job={ip,running:false,watchers:new Map()};this.jobs.set(ip,job);}
  job.watchers.set(key,state);this.pump();return state.result;
 }
 /** 功能：记录本次IP及查询状态，重启不重复查询；参数：设备编号、当前状态；返回值：无。 */
 persist(key,state){
  try{if(this.save&&Number.isSafeInteger(key))this.save.run(key,state.ip,JSON.stringify(state.result));}
  catch{/* 缓存是辅助信息，写入失败不阻断面板和上报。 */}
 }
 /** 功能：调度发生IP变化的待查设备，跳过已被替换的状态；参数：无；返回值：无。 */
 pump(){
  for(const job of this.jobs.values()){
   if(this.active>=4)break;
   if(job.running)continue;
   job.running=true;this.active++;void this.lookup(job);
  }
 }
 /** 功能：向已授权固定HTTPS主机查询白名单字段并缓存结果；参数：已校验公网IP；返回值：完成Promise。 */
 async lookup(job){
  const {ip}=job;
  let result=UNKNOWN;
  try{
   const url=new URL(`https://ipwho.is/${encodeURIComponent(ip)}`);
   url.searchParams.set('lang','zh-CN');url.searchParams.set('fields','ip,success,country,region,city,connection.isp');
   const response=await this.fetcher(url,{redirect:'error',signal:AbortSignal.timeout(3000)});
   if(!response.ok)throw Error('lookup_failed');
   const reader=response.body.getReader();let size=0;const chunks=[];
   // 流式限制响应大小，避免异常服务数据占用无界内存。
   try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>16384)throw Error('response_too_large');chunks.push(Buffer.from(value));}}
   finally{await reader.cancel().catch(()=>{});}
   const data=JSON.parse(Buffer.concat(chunks).toString('utf8'));
   if(data.success!==true||normalize(data.ip)!==ip)throw Error('invalid_lookup');
   const fields={country:clean(data.country),region:clean(data.region),city:clean(data.city),isp:clean(data.connection?.isp)};
   if(Object.values(fields).some(Boolean))result=Object.freeze({status:'resolved',...fields});
  }catch{/* 外部故障保持未知，不影响成功上报或在线状态，不记录响应正文。 */}
  finally{
   // 旧IP慢响应只更新仍绑定这次查询的状态，不能覆盖设备的新来源。
   try{for(const [key,state] of job.watchers)if(this.states.get(key)===state){state.result=result;this.persist(key,state);}}
   catch{/* 缓存写入故障不影响额度；本进程继续保留查询结果。 */}
   finally{this.jobs.delete(ip);this.active--;this.pump();}
  }
 }
}

/** 功能：限制外部文本为可展示短字符串；参数：查询字段值；返回值：净化文本或null。 */
function clean(value){
 // 去除控制字符后截断，模板仅作为文本输出，不解释外部HTML。
 return typeof value==='string'?value.replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,120)||null:null;
}
