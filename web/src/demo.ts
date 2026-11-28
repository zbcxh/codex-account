import type {Account,Alias,Machine,PairCode,Snapshot,OtaJob,OtaCapability,OtaRelease} from './types';
import type {SystemMenu} from './auth';
import {menuGroups} from './menus';
import {otaEligibility} from './ota';
const demoMenus:SystemMenu[]=[...['monitor','account_admin','system'].map((key,index)=>({key,label:['运行监控','账号管理','系统管理'][index]!,path:null,permission:null,parent_key:null,sort_order:index,enabled:true})),...[["overview","可视化大屏","/"],["accounts","账号额度","/accounts"],["devices","设备监控","/devices"],["mapping","账号映射","/mapping"],["access","接入管理","/access"],["settings","系统设置","/settings"],["users","用户与权限","/users"],["menus","菜单配置","/menus"]].map(([key,label,path],index)=>({key:key!,label:label!,path:path!,sort_order:index,enabled:true,permission:'menu.'+key,parent_key:index<3?'monitor':index<5?'account_admin':'system'}))];
/** 功能：生成演示人员可见的两级扁平菜单；参数：无；返回值：仅含有可见页面的启用分组及子页。 */
function visibleDemoMenus(){return menuGroups(demoMenus).flatMap(({children,...group})=>[group,...children]);}

// 演示菜单与真实拆分保持一致，所有演示配置仍仅驻留内存。
demoMenus.find(menu=>menu.key==='settings')!.label='系统配置';
demoMenus.find(menu=>menu.key==='users')!.label='用户管理';
for(const [key,label,path] of [['mcp','MCP接入','/mcp-access'],['reporting','上报周期','/reporting'],['notifications','企业微信通知','/notifications'],['migration','服务器迁移','/migration'],['cleanup','历史清理','/history-cleanup']])demoMenus.push({key,label,path,parent_key:'system',sort_order:demoMenus.length,enabled:true,permission:'menu.'+key});

// 合并演示入口，旧功能仍由合并页中的细粒度权限控制。
for(let index=demoMenus.length-1;index>=0;index--)if(['mcp','reporting','migration','cleanup'].includes(demoMenus[index]!.key))demoMenus.splice(index,1);
demoMenus.find(menu=>menu.key==='notifications')!.label='消息推送配置';
// 独立升级菜单与正式服务一致，演示仍只使用合成数据。
demoMenus.push({key:'ota',label:'升级采集器',path:'/ota',sort_order:5,enabled:true,permission:'menu.ota',parent_key:'account_admin'});
const demoPermissions=[...demoMenus.filter(menu=>menu.permission).map(menu=>menu.permission!),'menus.manage','accounts.public','accounts.all','accounts.edit','accounts.assign','accounts.hide','accounts.delete','devices.manage','devices.assign','pairing.manage','settings.reporting','settings.migration','settings.cleanup','notifications.manage','mcp.access','ota.manage','users.self','users.directory','users.manage','permissions.manage'];
let demoSignedIn=true;const demoUser={id:1,username:'demo',name:'演示用户',enabled:true,permissions:demoPermissions};
const profiles=new Map<string,Record<string,unknown>>();
const now=Math.floor(Date.now()/1000);const aliases:Alias[]=[{account_id:'11111111-1111-4111-8111-111111111111',display_name:'Alpha Workspace',owner:'演示负责人A',note:null},{account_id:'22222222-2222-4222-8222-222222222222',display_name:'Beta Workspace',owner:'演示负责人B',note:null},{account_id:'33333333-3333-4333-8333-333333333333',display_name:'Gamma Workspace',owner:'演示负责人C',note:null}];
const machines:Machine[]=Array.from({length:6},(_v,index)=>{const a=aliases[[0,1,1,0,2,2][index]]!;const active=[0,1,2,4].includes(index);return {machine_id:index+1,client_id:'demo-device-'+(index+1),label:['主力工作站','开发笔记本','设计工作站','便携笔记本','测试工作站','备用工作站'][index],hostname:'DEMO-NODE-'+(index+1),account_id:a.account_id,display_name:a.display_name,owner:a.owner,account_known:true,plan_type:'pro',windows:[{kind:'primary',label:'周(7天)',minutes:10080,used_percent:[34,18,18,34,86,86][index],resets_at:now+86400*(index===4?1:5)}],last_ok_at:now-(active?60:3600),collected_at:now-90,age_sec:active?60:3600,stale:active?'green':'grey',online_window_sec:300,has_report:true,balance:index===0?'12860.50':null,has_credits:index===0,unlimited:false,cli_version:'演示版本',source:'app_server',skew_sec:0,reporting:{applied_interval_minutes:5,desired_interval_minutes:5,override_interval_minutes:null,pending:false}};});
let codes:PairCode[]=[{id:1,name:'研发组 · 合成邀请',kind:'timed',status:'active',starts_at:now-600,expires_at:now+86400,uses:2,last_used_at:now-90,revoked_at:null}];const demoSecrets=new Map<number,string>();let authorized=false,admin='demo-admin-only',defaultMinutes=5;
const otaReleases:OtaRelease[]=[{release_seq:3,version:'1.2.3',platform:'win-x64',key_id:'demo-metadata-only',expires_at:now+86400}];
const otaCapabilities:OtaCapability[]=[1,4].map(id=>({machine_id:id,client_id:`demo-device-${id}`,seq:2,key_id:'demo-metadata-only'}));
const otaJobs:OtaJob[]=[];
// 仅合成展示三种归属地状态，文档网段不会触发真实外部查询。
Object.assign(machines[0]!,{last_ip:'203.0.113.10',ip_location:{status:'resolved',country:'中国',region:'广东',city:'深圳',isp:'演示运营商'}});
Object.assign(machines[1]!,{last_ip:'192.168.1.10',ip_location:{status:'private'}});
Object.assign(machines[2]!,{last_ip:'198.51.100.10',ip_location:{status:'unknown'}});
/** 功能：从合成设备生成账号级最新快照；参数：无；返回值：演示快照。 */
function snapshot():Snapshot{const accounts:Account[]=aliases.filter(a=>!a.hidden).map(a=>{const members=machines.filter(m=>m.account_id===a.account_id);const latest=members[0];return {...latest,account_id:a.account_id,display_name:a.display_name,owner:a.owner,windows:latest?.windows||[],plan_type:latest?.plan_type??null,collected_at:latest?.collected_at??null,balance:latest?.balance??null,has_credits:latest?.has_credits??null,unlimited:latest?.unlimited??null,key:a.account_id,active_machine_count:members.filter(m=>m.stale==='green').length,in_use:members.some(m=>m.stale==='green'),machines:members.map(m=>({machine_id:m.machine_id,label:m.label,stale:m.stale,age_sec:m.age_sec}))};});return {server_now:Math.floor(Date.now()/1000),machines,accounts,aliases:aliases.filter(a=>!a.hidden),reporting_config:{default_interval_minutes:defaultMinutes,version:1}};}
/** 功能：模拟独立演示接口，不发出网络或持久化业务数据；参数：路径与请求选项；返回值：合成响应。 */
export async function demoRequest<T>(path:string,options:{method?:string;body?:unknown;credential?:string}):Promise<T>{
 await new Promise(resolve=>setTimeout(resolve,150));const body=(options.body||{}) as Record<string,unknown>;
 // 演示身份和关联资料仅保存于内存，禁止使用真实密码或真实令牌。
 if(path==='/api/auth/session')return {initialized:true,user:demoSignedIn?demoUser:null,permissions:demoPermissions.map(key=>({key,label:key})),menus:visibleDemoMenus()} as T;
 if(path==='/api/reporting-config'&&options.method!=='POST')return {reporting_config:{default_interval_minutes:defaultMinutes,version:1}} as T;
 if(path==='/api/auth/login'){if(body.username!=='demo'||body.password!=='demo-admin-only')throw new Error('演示用户名 demo，密码 demo-admin-only');demoSignedIn=true;authorized=true;return {user:demoUser} as T;}
 if(path==='/api/auth/logout'){demoSignedIn=false;authorized=false;return {ok:true} as T;}
 if(path==='/api/auth/password'||path==='/api/auth/mcp-revoke')return {ok:true} as T;
 if(path==='/api/auth/mcp-token')return {token:'DEMO-'+crypto.randomUUID()} as T;
 if(demoSignedIn)authorized=true;
 if(path==='/api/menus/config'){if(options.method==='POST'){const menu=demoMenus.find(item=>item.key===body.key);if(menu)Object.assign(menu,{label:String(body.label),sort_order:Number(body.sort_order),parent_key:menu.path?String(body.parent_key):null,enabled:menu.key==='menus'||menu.key===demoMenus.find(item=>item.key==='menus')?.parent_key||Boolean(body.enabled)});}return {menus:demoMenus} as T;}
 if(path==='/api/menus')return {menus:visibleDemoMenus()} as T;
 if(path==='/api/users')return {users:[demoUser],permissions:demoPermissions.map(key=>({key,label:key}))} as T;
 if(path==='/api/people')return {users:[demoUser]} as T;
 // 使用路径作为合成关联键，允许预览多选界面而不写入真实系统。
 if(path.endsWith('/profile')){if(options.method==='POST')profiles.set(path,{...body});return (profiles.get(path)||{pool:'public',user_ids:[],asset_code:'',name:'',note:''}) as T;}
 if(path==='/api/unlock'){if(body.key!==admin)throw new Error('演示读取解锁口令不正确');return {ok:true,expires_in_sec:28800} as T;}
 if(path==='/api/state')return structuredClone(snapshot()) as T;
 if(path.startsWith('/api/accounts'))return structuredClone({accounts:aliases.filter(a=>path.includes('include_hidden=1')||!a.hidden).map(a=>({...a,active_machine_count:machines.filter(m=>m.account_id===a.account_id&&m.stale==='green').length,last_reported_at:now-60,plan_type:'pro'}))}) as T;
 if(path==='/api/pairing-codes/list'&&options.credential){if(options.credential!==admin)throw new Error('演示口令不正确，请使用 demo-admin-only');authorized=true;}
 if(!authorized)throw new Error('请使用演示口令 demo-admin-only 授权，不要输入真实口令');
 if(path==='/api/ota/list')return structuredClone({ok:true,releases:otaReleases,jobs:otaJobs,capabilities:otaCapabilities}) as T;
 if(path==='/api/ota/jobs'){
  const release=otaReleases.find(item=>item.release_seq===body.release_seq);
  // 演示只创建内存任务，复用选择约束模拟逐设备结果，绝不执行下载、安装或真实上报。
  const results=(Array.isArray(body.machine_ids)?body.machine_ids:[]).map(id=>{
   const machine=machines.find(item=>item.machine_id===id);
   if(!machine||otaEligibility(machine,otaCapabilities.find(item=>item.machine_id===id),release,otaJobs,Date.now()/1000))return {machine_id:id,error:'ota_not_eligible'};
   const job:OtaJob={job_id:`demo-${crypto.randomUUID()}`,machine_id:id,client_id:machine.client_id,seq:release!.release_seq,state:'pending',error:null,updated_at:Math.floor(Date.now()/1000)};
   otaJobs.unshift(job);return {machine_id:id,job};
  });
  return structuredClone({ok:true,results}) as T;
 }
 if(path==='/api/pairing-codes/list')return structuredClone({codes}) as T;
 if(path==='/api/pairing-codes'){const code:PairCode={id:Date.now(),name:String(body.name),kind:body.kind as PairCode['kind'],starts_at:Number(body.starts_at||now),expires_at:body.kind==='permanent'?null:Number(body.expires_at),status:'active',uses:0,last_used_at:null,revoked_at:null};codes.unshift(code);const secret='DEMO-'+crypto.randomUUID();demoSecrets.set(code.id,secret);code.can_reveal=true;return {ok:true,...code,code:secret} as T;}
 // 演示查看仅从内存读取合成码，也遵守有效期、撤销和单次使用限制。
 const reveal=path.match(/^\/api\/pairing-codes\/(\d+)\/reveal$/);
 if(reveal){
  const code=codes.find(c=>c.id===Number(reveal[1])),time=Math.floor(Date.now()/1000);
  if(!code||code.revoked_at!==null||time<code.starts_at||(code.expires_at!==null&&time>=code.expires_at)||(code.kind==='single'&&code.uses>0))throw new Error('配对码当前不可查看');
  const secret=demoSecrets.get(code.id);if(!secret)throw new Error('历史配对码需重新生成');
  return {ok:true,id:code.id,code:secret,starts_at:code.starts_at,expires_at:code.expires_at,server_now:time} as T;
 }
 const revoke=path.match(/^\/api\/pairing-codes\/(\d+)\/revoke$/);if(revoke){const code=codes.find(c=>c.id===Number(revoke[1]));if(code){code.revoked_at=Math.floor(Date.now()/1000);code.status='revoked';}return {ok:true} as T;}
 if(path==='/api/admin/bootstrap'){if(options.credential!==admin)throw new Error('当前演示口令不正确');admin=String(body.new_bootstrap);return {ok:true} as T;}
 if(path==='/api/reporting-config'){defaultMinutes=Number(body.interval_minutes);return {ok:true} as T;}
 const device=path.match(/^\/api\/machine\/(\d+)\/(label|reporting-config)$/);if(device){const m=machines.find(m=>m.machine_id===Number(device[1]));if(m){if(device[2]==='label')m.label=String(body.label);else {m.reporting.override_interval_minutes=body.interval_minutes as number|null;m.reporting.desired_interval_minutes=Number(body.interval_minutes??defaultMinutes);m.reporting.pending=true;}}return {ok:true} as T;}
 const match=path.match(/^\/api\/account\/([^/]+)\/(alias|hidden)$/);if(match){const id=decodeURIComponent(match[1]);let a=aliases.find(a=>a.account_id===id);if(!a){a={account_id:id,display_name:null,owner:null,note:null};aliases.push(a);}if(match[2]==='hidden')a.hidden=options.method!=='DELETE';else if(options.method==='DELETE'){a.display_name=null;a.owner=null;a.note=null;}else Object.assign(a,body);for(const m of machines.filter(m=>m.account_id===id)){m.display_name=a.display_name;m.owner=a.owner;}return {ok:true} as T;}
 throw new Error('演示模式未提供此操作');
}

