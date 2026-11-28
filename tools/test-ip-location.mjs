import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import vm from 'node:vm';
import {describeIpLocation,IpLocations} from '../server/ip-location.mjs';

test('内网、共享、回环及IPv4映射地址本地识别',()=>{
 for(const ip of ['10.1.2.3','172.16.0.1','172.31.255.255','192.168.1.1','127.0.0.1','100.64.1.1','169.254.1.1','::1','fc00::1','fe80::1234','::ffff:192.168.1.1'])assert.equal(describeIpLocation(ip).status,'private',ip);
});

test('未知和公网保持未知，不把相邻公网网段误判成内网',()=>{
 for(const ip of [null,'bad','8.8.8.8','172.15.0.1','172.32.0.1','100.128.0.1','2001:4860:4860::8888','203.0.113.1','::'])assert.equal(describeIpLocation(ip).status,'unknown',ip);
});

/** 功能：等待异步查询完成；参数：无；返回值：下一事件循环Promise。 */
const tick=()=>new Promise(resolve=>setImmediate(resolve));
/** 功能：生成合成查询响应；参数：覆盖字段；返回值：HTTP响应。 */
const response=(fields={})=>new Response(JSON.stringify({ip:'8.8.8.8',success:true,country:'美国',region:'加利福尼亚州',city:'山景城',connection:{isp:'Google LLC'},...fields}));

test('公网异步查询合并重复请求，并缓存中文地区和运营商',async()=>{
 let calls=0,release;
 const locations=new IpLocations({fetcher:async(url,options)=>{
  calls++;assert.equal(url.origin,'https://ipwho.is');assert.equal(url.pathname,'/8.8.8.8');assert.equal(url.searchParams.get('lang'),'zh-CN');assert.equal(options.redirect,'error');assert.ok(options.signal);
  await new Promise(resolve=>release=resolve);return response();
 }});
 assert.equal(locations.describe('8.8.8.8').status,'unknown');
 locations.describe('::ffff:8.8.8.8');assert.equal(calls,1);
 release();await tick();
 assert.deepEqual(locations.describe('8.8.8.8'),{status:'resolved',country:'美国',region:'加利福尼亚州',city:'山景城',isp:'Google LLC'});
 assert.equal(calls,1);
});

test('内网、保留、无效地址不会外发，包含映射IPv6',()=>{
 let calls=0;const locations=new IpLocations({fetcher:async()=>{calls++;return response();}});
 for(const ip of [null,'bad','10.1.1.1','::ffff:10.1.1.1','192.0.2.1','203.0.113.1','224.0.0.1','255.255.255.255','2001:db8::1','::ffff:203.0.113.1','::','ff02::1'])locations.describe(ip);
 assert.equal(calls,0);
});

test('相同设备IP不定时重试，失败后变更IP立即重新查',async()=>{
 let calls=0;
 const locations=new IpLocations({fetcher:async url=>{calls++;return calls===1?new Response('{'):response({ip:url.pathname.slice(1)});}});
 locations.describe('8.8.8.8',1);await tick();
 for(let n=0;n<10;n++)locations.describe('8.8.8.8',1);
 assert.equal(calls,1);
 locations.describe('1.1.1.1',1);await tick();assert.equal(locations.describe('1.1.1.1',1).status,'resolved');assert.equal(calls,2);
 locations.describe('8.8.8.8',1);await tick();assert.equal(calls,3);
});

test('地址不符、HTTP错误、空字段及超限响应均安全降级',async()=>{
 for(const value of [response({ip:'9.9.9.9'}),new Response('{}',{status:500}),response({success:false}),response({country:null,region:null,city:null,connection:{}}),new Response('x'.repeat(17000))]){
  const locations=new IpLocations({fetcher:async()=>value});locations.describe('8.8.8.8');await tick();assert.equal(locations.describe('8.8.8.8').status,'unknown');
 }
});

test('并发有界且限流失败不重复，其他已变化的IP继续排队查询',async()=>{
 let calls=0;const releases=[];
 const locations=new IpLocations({fetcher:()=>{calls++;return new Promise(resolve=>releases.push(resolve));}});
 for(let n=1;n<=5;n++)locations.describe(`8.8.8.${n}`);
 assert.equal(calls,4);
 releases[0](new Response('{}',{status:429}));await tick();
 assert.equal(calls,5);
 locations.describe('8.8.8.1');assert.equal(calls,5);
 for(const release of releases.slice(1))release(new Response('{}',{status:500}));await tick();
});

test('旧IP慢响应不能覆盖新IP的结果',async()=>{
 const releases=new Map();const locations=new IpLocations({fetcher:url=>new Promise(resolve=>releases.set(url.pathname.slice(1),resolve))});
 locations.describe('8.8.8.8',1);locations.describe('1.1.1.1',1);
 releases.get('1.1.1.1')(response({ip:'1.1.1.1',country:'新地区'}));await tick();
 releases.get('8.8.8.8')(response({country:'旧地区'}));await tick();
 assert.equal(locations.describe('1.1.1.1',1).country,'新地区');
});

test('重启后同IP成功或失败均不重试，IP变化才重新查',async()=>{
 const db=new DatabaseSync(':memory:');let calls=0;
 const fetcher=async url=>{calls++;return response({ip:url.pathname.slice(1)});};
 let locations=new IpLocations({db,fetcher});locations.describe('8.8.8.8',1);await tick();
 locations=new IpLocations({db,fetcher});assert.equal(locations.describe('8.8.8.8',1).status,'resolved');assert.equal(calls,1);
 locations.describe('1.1.1.1',1);await tick();assert.equal(calls,2);
 locations=new IpLocations({db,fetcher:async()=>{calls++;throw Error();}});locations.describe('9.9.9.9',1);await tick();
 locations=new IpLocations({db,fetcher});assert.equal(locations.describe('9.9.9.9',1).status,'unknown');assert.equal(calls,3);db.close();
});

test('真实快照处理器按设备编号查询，IP变化后更新而不等待网络',async()=>{
 const source=fs.readFileSync(new URL('../server/server.mjs',import.meta.url),'utf8');
 const start=source.indexOf('function handleState('),end=source.indexOf('\n/**',start);
 let ip='8.8.8.8',calls=0;
 const locations=new IpLocations({fetcher:async url=>{calls++;return response({ip:url.pathname.slice(1)});}});
 const context={nowSec:()=>1,aliasMap:()=>new Map(),Q:{hiddenAccounts:{all:()=>[]},machines:{all:()=>[{machine_id:1,last_ip:ip}]}},deviceMerge:{isMerged:()=>false},describeMachine:m=>m,withDisplayName:rows=>rows,ipLocations:locations,withAccountDeviceReportTimes:(_db,rows)=>rows,db:{},buildAccountGroups:()=>[],onlineWindowSeconds:()=>420,reporting:{policy:()=>({default_interval_minutes:5})},STALE_GREY_SEC:86400,send:(_res,_status,payload)=>payload};
 vm.createContext(context);vm.runInContext(source.slice(start,end),context);
 assert.equal(context.handleState({},{}).machines[0].ip_location.status,'unknown');await tick();
 assert.equal(context.handleState({},{}).machines[0].ip_location.country,'美国');assert.equal(calls,1);
 ip='192.168.1.1';assert.equal(context.handleState({},{}).machines[0].ip_location.status,'private');assert.equal(calls,1);
 ip='1.1.1.1';assert.equal(context.handleState({},{}).machines[0].ip_location.status,'unknown');await tick();assert.equal(calls,2);
});
