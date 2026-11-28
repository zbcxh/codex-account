/** 功能：定义官方重置卡采集摘要；参数：上报数据；返回值：可空数量、可缺失详情和Unix秒时间；可选official_available_count为官方数量、manual_pending_count为待官方接管的补录张数。 */
export interface OfficialResetCards {official_available_count?:number|null;manual_pending_count?:number;available_count:number|null;credits:{status:string;expires_at:number|null;granted_at?:number;title?:string|null;card_id?:string}[]|null;collected_at?:number|null;reported_at?:number|null}
/** 功能：按可用卡最早有效期确定账号颜色；参数：官方摘要和当前Unix秒；返回值：两天内danger、五天内warning，否则null。 */
export function resetCardUrgency(summary:OfficialResetCards|undefined,now:number):'danger'|'warning'|null{
 if(!summary||summary.available_count===null||summary.available_count<=0||!Number.isFinite(now))return null;
 // 只判断仍可用且尚未过期的卡；明细缺失、已兑换和过期不能冒充即将到期。
 const remaining=(summary.credits??[]).filter(c=>c.status==='available'&&c.expires_at!==null&&Number.isFinite(c.expires_at)&&c.expires_at>now).map(c=>c.expires_at!-now);
 if(remaining.some(seconds=>seconds<=2*86400))return 'danger';
 return remaining.some(seconds=>seconds<=5*86400)?'warning':null;
}
