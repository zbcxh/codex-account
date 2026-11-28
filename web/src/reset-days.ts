/** 功能：按页面当前时间显示距主窗口重置的天数；参数：重置Unix秒及当前Unix秒；返回值：一天86400秒的一位小数天数，未知与已到期保留明确状态。 */
export function resetDays(resetsAt:number|null|undefined,now:number):string{
 if(typeof resetsAt!=='number'||!Number.isFinite(resetsAt)||resetsAt<=0||!Number.isFinite(now))return '未知';
 const seconds=resetsAt-now;
 // 到期不等于已收到新额度，避免用零天误导用户认为服务端确认了重置。
 if(seconds<=0)return '待上报确认';
 const days=seconds/86400;
 return days<0.1?'<0.1天':`${days.toFixed(1)}天`;
}
