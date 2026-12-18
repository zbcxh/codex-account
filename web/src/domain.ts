import type { Machine, QuotaEntity, QuotaWindow } from './types';
/**
 * 功能：按原始重置锚点推算展示额度，新上报通过新快照自动覆盖推算。
 * 参数：item 为原始账号或设备快照；now 为当前服务端基准 Unix 秒数。
 * 返回值：独立展示对象，保留原快照，未知额度及无效周期保持原值。
 */
export function projectQuota<T extends QuotaEntity>(item:T,now:number):T {
 const windows=item.windows.map(window=>{
  // 服务端可能已滚动倒计时，必须使用原始锚点，避免把下次重置当成本次恢复依据。
  const anchor=finite(window.reset_anchor_at)??(window.reset_estimated?null:finite(window.resets_at));
  const minutes=finite(window.minutes);
  if(!Number.isFinite(now)||anchor===null||anchor<=0||now<anchor||minutes===null||minutes<=0||finite(window.used_percent)===null)return window;
  const period=minutes*60;
  const resetsAt=anchor+(Math.floor((now-anchor)/period)+1)*period;
  if(!Number.isFinite(resetsAt)||resetsAt<=now)return window;
  return {...window,used_percent:0,resets_at:resetsAt,reset_anchor_at:anchor,reset_estimated:true,quota_estimated:true};
 });
 // 仅当全部窗口均明确可用时清除旧触顶提示，未恢复的周窗口和未知窗口继续保留保护。
 const recovered=windows.some(window=>window.quota_estimated)&&windows.every(window=>finite(window.used_percent)!==null&&window.used_percent!<100);
 return {...item,windows,hit_limit:recovered?null:item.hit_limit};
}
/** 功能：读取有限数值，保留未知；参数：value为原值；返回值：数值或null。 */
export function finite(value:unknown):number|null{return typeof value==='number'&&Number.isFinite(value)?value:null;}
/** 功能：按实际周期和服务端时间计算在线；参数：设备、服务端秒；返回值：布尔值。 */
export function online(machine:Machine,now:number):boolean{return machine.last_ok_at!==null&&now>=machine.last_ok_at&&now-machine.last_ok_at<=machine.online_window_sec;}
/** 功能：判断设备是否属于近七天离线列表；参数：设备及当前Unix秒数；返回值：当前离线且最近成功上报在七天内含边界。 */
export function recentOffline(machine:Machine,now:number):boolean{
 const last=machine.last_ok_at;
 // 无成功记录或未来时间不代表近期离线；展示过滤不清理设备与历史数据。
 return typeof last==='number'&&Number.isFinite(last)&&last<=now&&now-last<=7*86400&&!online(machine,now);
}
/** 功能：读取主窗口，不把未知当零；参数：item；返回值：窗口或undefined。 */
export function primary(item:QuotaEntity):QuotaWindow|undefined{return item.windows.find(w=>w.kind==='primary')??item.windows[0];}
/** 功能：读取剩余比例；参数：item；返回值：0至100或null。 */
export function remaining(item:QuotaEntity):number|null{const used=finite(primary(item)?.used_percent);return used===null?null:Math.max(0,100-used);}
/** 功能：风险同时考虑所有窗口与触顶；参数：item；返回值：布尔值。 */
export function risk(item:QuotaEntity):boolean{return Boolean(item.hit_limit)||item.windows.some(w=>(finite(w.used_percent)??-1)>=80);}
/** 功能：按多选状态、主窗口剩余额度区间及预警组合筛选；参数：账号、状态集合、含两端的区间或null、是否仅预警；返回值：是否匹配，不将未知额度补为数值。 */
export function matchesAccountFilter(item:QuotaEntity&{in_use:boolean},statuses:string[],range:[number,number]|null,riskOnly:boolean):boolean{
 const status=item.in_use?'online':item.collected_at===null?'pending':'offline';
 const left=remaining(item);
 // 同类状态取并集，不同筛选取交集；未知额度无法证明在任何数值区间内。
 return (!statuses.length||statuses.includes(status))&&(!range||(left!==null&&left>=range[0]&&left<=range[1]))&&(!riskOnly||risk(item));
}
/** 功能：格式化本地日期时间；参数：秒级Unix时间；返回值：中文本地时间。 */
export function date(value:number|null|undefined):string{return value==null?'—':new Intl.DateTimeFormat('zh-CN',{dateStyle:'short',timeStyle:'medium',hour12:false}).format(value*1000);}
/** 功能：格式化经过时间；参数：秒数；返回值：中文时长。 */
export function duration(seconds:number|null):string{if(seconds===null)return '未知';if(seconds<=0)return '已到期';const n=Math.floor(seconds);if(n>=86400)return `${Math.floor(n/86400)}天 ${Math.floor(n%86400/3600)}小时`;if(n>=3600)return `${Math.floor(n/3600)}小时 ${Math.floor(n%3600/60)}分钟`;return `${Math.floor(n/60)}分 ${n%60}秒`;}
/** 功能：显示账号名称，禁止以设备名称替代账号归属；参数：实体；返回值：映射或账号ID。 */
export function accountName(item:Pick<QuotaEntity,'display_name'|'account_id'>):string{return item.display_name|| (item.account_id?`${item.account_id.slice(0,8)}…${item.account_id.slice(-4)}`:'账号未知');}
/** 功能：格式化历史设备最后上报的本地月日时分；参数：秒级Unix时间，可缺省；返回值：简短时间或未知。 */
export function accountReportTime(value:number|null|undefined):string{
 if(finite(value)===null)return '未知';
 const time=new Date(value!*1000);
 if(!Number.isFinite(time.getTime()))return '未知';
 return `${time.getMonth()+1}月${time.getDate()}日 ${String(time.getHours()).padStart(2,'0')}:${String(time.getMinutes()).padStart(2,'0')}`;
}
/** 功能：按账号与设备最后上报时间降序排列历史设备；参数：含可选Unix秒时间的设备数组；返回值：新数组，未知时间在末尾。 */
export function sortRecentAccountDevices<T extends {last_reported_at?:number|null}>(devices:T[]):T[]{
 // 未知时间不伪造为零或当前时间；同一时间保留原顺序。
 return [...devices].sort((a,b)=>{const x=finite(a.last_reported_at),y=finite(b.last_reported_at);return x===null?(y===null?0:1):y===null?-1:y-x;});
}

/** 功能：按正常账号池或已过期页签筛选；参数：账号手动状态、原池与页签；返回值：是否展示，不改变原池归属。 */
export function matchesAccountPool(account:{account_status?:string;pool?:string},tab:string):boolean{
 if(tab==='expired')return account.account_status==='expired';
 // 已过期集中展示，旧账号没有手动状态时继续沿用原有池归属。
 return account.account_status!=='expired'&&(tab==='all'||(account.pool??'public')===tab);
}