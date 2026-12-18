import {matchesAccountPool} from './domain.ts';
/** 功能：限定概览账号池及对应设备；参数：服务端已授权账号、设备和所选池；返回值：范围内的账号与设备，不推断或补入其他账号。 */
export function overviewScope<A extends {account_id:string|null;pool?:string;account_status?:string},M extends {account_id:string|null}>(accounts:A[],machines:M[],pool:string){
 if(pool==='all')return {accounts:accounts.filter(account=>matchesAccountPool(account,pool)),machines};
 const visible=accounts.filter(account=>matchesAccountPool(account,pool));
 const ids=new Set(visible.map(account=>account.account_id).filter(Boolean));
 // 设备归属不授予账号权限；池内设备只能由已授权账号的当前关联确定。
 return {accounts:visible,machines:machines.filter(machine=>machine.account_id!==null&&ids.has(machine.account_id))};
}

/** 功能：只将最近七天成功采集的设备纳入拓扑；参数：已授权设备和当前Unix秒；返回值：新数组，不删除设备记录或采集历史。 */
export function topologyMachines<M extends {last_ok_at:number|null}>(machines:M[],now:number):M[]{
 return machines.filter(machine=>typeof machine.last_ok_at==='number'&&Number.isFinite(machine.last_ok_at)&&machine.last_ok_at<=now&&now-machine.last_ok_at<=7*86400);
}

/** 功能：分开展示账号在线和离线设备，限制离线名称长度；参数：已授权的账号设备摘要；返回值：悬停提示文本，不修改设备记录。 */
export function capacityDeviceText(machines:{label:string;stale:string}[]):string{
 // 采用账号设备联合状态，避免把已切换账号但仍在线的硬件误标为本账号在线。
 const active=machines.filter(machine=>machine.stale==='green'),inactive=machines.filter(machine=>machine.stale!=='green');
 const offlineNames=inactive.slice(0,2).map(machine=>machine.label).join('、');
 return `在线设备（${active.length}台）：${active.map(machine=>machine.label).join('、')||'无'}\n离线设备（${inactive.length}台）：${offlineNames||'无'}${inactive.length>2?' 等 '+inactive.length+' 台':''}`;
}
