import {computed,ref} from 'vue';
import {defineStore} from 'pinia';
import {api,ApiError,setCredential} from './api';
import {online,projectQuota} from './domain';
import {useAuth} from './auth';
import type {Action,PairCode,Snapshot} from './types';
/** 功能：管理真实状态快照、刷新和服务器时间；参数：无；返回值：Pinia状态。 */
export const useData=defineStore('data',()=>{
 const rawSnapshot=ref<Snapshot|null>(null),loading=ref(false),error=ref(''),readLocked=ref(false),fetchedAt=ref<number|null>(null),tick=ref(performance.now());let origin=performance.now();let pending:Promise<void>|null=null;let controller:AbortController|null=null;let generation=0;
 const now=computed(()=>rawSnapshot.value?rawSnapshot.value.server_now+Math.max(0,tick.value-origin)/1000:Date.now()/1000);
 // 共享单调时钟使页面停留及断网期间也能跨过重置点，每次上报均从原始快照重新推算。
 const snapshot=computed(()=>rawSnapshot.value?{
  ...rawSnapshot.value,
  accounts:rawSnapshot.value.accounts.map(account=>projectQuota(account,now.value)),
  machines:rawSnapshot.value.machines.map(machine=>projectQuota(machine,now.value)),
 }:null);
 const active=computed(()=>snapshot.value?.machines.filter(m=>online(m,now.value))||[]);
 // 账号与设备共用同一单调时间和实际周期，旧快照不会让账号在线数量永久停留。
 const accounts=computed(()=>snapshot.value?.accounts.map(account=>{
  const members=account.machines.map(member=>({...member,stale:active.value.some(machine=>machine.machine_id===member.machine_id&&machine.account_id===account.account_id)?'green':'grey'}));
  const count=members.filter(member=>member.stale==='green').length;
  return {...account,machines:members,in_use:count>0,active_machine_count:count};
 })||[]);
 /** 功能：合并重复刷新，失败保留最后快照并区分读取闸门；参数：无；返回值：异步完成。 */
 function refresh():Promise<void>{const auth=useAuth();if(!auth.user||!auth.menus.some(menu=>['overview','accounts','devices','mapping','ota'].includes(menu.key)))return Promise.resolve();if(pending)return pending;loading.value=true;controller=new AbortController();const current=++generation;pending=(async()=>{try{const data=await api.state(controller!.signal);if(current!==generation)return;if(!Array.isArray(data.accounts)||!Array.isArray(data.machines))throw new Error('快照格式不兼容');rawSnapshot.value=data;origin=performance.now();tick.value=origin;fetchedAt.value=Date.now();error.value='';readLocked.value=false;}catch(e){if(current!==generation)return;if(e instanceof DOMException&&e.name==='AbortError')return;readLocked.value=e instanceof ApiError&&e.code==='not_paired';error.value=e instanceof Error?e.message:'读取失败';}finally{if(current===generation){loading.value=false;pending=null;}}})();return pending;}
 /** 功能：取消离开应用时的请求；参数：无；返回值：无。 */
 function dispose(){controller?.abort();}
 /** 功能：清除退出登录后的快照并丢弃迟到请求；参数：无；返回值：无。 */
 function reset(){generation++;controller?.abort();rawSnapshot.value=null;loading.value=false;pending=null;error.value='';readLocked.value=false;fetchedAt.value=null;}
 return {reset,snapshot,loading,error,readLocked,fetchedAt,now,active,accounts,refresh,dispose,tick};
});
/** 功能：管理人员会话对应的操作弹层与临时配对列表；参数：无；返回值：Pinia状态。 */
export const useUI=defineStore('ui',()=>{
 const auth=useAuth(),authorized=computed(()=>auth.management),authOpen=ref(false),action=ref<Action|null>(null),codes=ref<PairCode[]>([]),codesLoaded=ref(false);
 /** 功能：设置或清除内存授权；参数：value为管理口令；返回值：无。 */
 function credential(value:string){setCredential(value);if(!value){codes.value=[];codesLoaded.value=false;}}
 /** 功能：按当前人员直接权限打开操作；参数：next为操作；返回值：无，缺少权限时不打开。 */
 function open(next:Action){const permission=next.kind==='code'||next.kind==='revoke'?'pairing.manage':next.kind==='period'||next.kind==='label'?'devices.manage':next.kind==='default-period'?'settings.reporting':next.kind==='hide'?'accounts.hide':'accounts.edit';if(!auth.can(permission)||next.kind==='bootstrap')return;action.value=next;}
 /** 功能：清空管理弹窗和配对码列表；参数：无；返回值：无。 */
 function reset(){action.value=null;codes.value=[];codesLoaded.value=false;authOpen.value=false;setCredential('');} 
 return {can:auth.can,reset,authorized,authOpen,action,codes,codesLoaded,credential,open};
});

