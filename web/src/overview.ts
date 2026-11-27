/** 功能：限定概览账号池及对应设备；参数：服务端已授权账号、设备和所选池；返回值：范围内的账号与设备，不推断或补入其他账号。 */
export function overviewScope<A extends {account_id:string|null;pool?:string},M extends {account_id:string|null}>(accounts:A[],machines:M[],pool:string){
 if(pool==='all')return {accounts,machines};
 const visible=accounts.filter(account=>(account.pool??'public')===pool);
 const ids=new Set(visible.map(account=>account.account_id).filter(Boolean));
 // 设备归属不授予账号权限；池内设备只能由已授权账号的当前关联确定。
 return {accounts:visible,machines:machines.filter(machine=>machine.account_id!==null&&ids.has(machine.account_id))};
}
