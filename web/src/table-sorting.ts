export type TableSortOrder='ascending'|'descending'|null;
/** 功能：比较表格数值或文本，未知值始终排末尾；参数：左右值和方向；返回值：排序比较数。 */
export function compareTableValue(left:number|string|null|undefined,right:number|string|null|undefined,order:TableSortOrder):number{
 const missing=(value:typeof left)=>value==null||typeof value==='number'&&!Number.isFinite(value);
 if(missing(left)||missing(right))return Number(missing(left))-Number(missing(right));
 const comparison=typeof left==='number'&&typeof right==='number'?left-right:String(left).localeCompare(String(right),'zh-CN',{numeric:true});
 return comparison*(order==='ascending'?1:-1);
}
/** 功能：概览按在线状态再按剩余容量降序；参数：左右账号及主窗口剩余；返回值：比较数，未知不补零。 */
export function capacityOrder(left:{in_use:boolean},right:{in_use:boolean},leftRemaining:number|null,rightRemaining:number|null):number{
 return Number(right.in_use)-Number(left.in_use)||compareTableValue(leftRemaining,rightRemaining,'descending');
}
