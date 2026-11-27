import type {SessionUser} from './auth';

/** 功能：按姓名、用户名和启用状态筛选已授权用户；参数：users为安全目录，query为查询文本，status为状态；返回值：匹配用户，不改变原列表。 */
export function filterUsers(users:SessionUser[],query:string,status:'all'|'enabled'|'disabled'):SessionUser[]{
 const needle=query.trim().toLocaleLowerCase();
 // 搜索与状态取交集，仅在已获授权的列表中筛选，不扩展数据范围。
 return users.filter(user=>(status==='all'||user.enabled===(status==='enabled'))&&(!needle||user.username.toLocaleLowerCase().includes(needle)||user.name.toLocaleLowerCase().includes(needle)));
}

/** 功能：判断是否展示用户删除入口；参数：actor为当前身份，target为目标安全用户；返回值：本地权限是否允许，最终数据保护由服务端判断。 */
export function canDeleteUser(actor:SessionUser|null,target:SessionUser):boolean{
 if(!actor||!actor.enabled||target.id===0||target.is_system||target.id===actor.id)return false;
 if(actor.is_admin)return true;
 // 用户管理与目录权限同时存在才可删除，且普通管理员不可删除更高权限身份。
 return actor.permissions.includes('users.directory')&&actor.permissions.includes('users.manage')&&!target.is_admin&&target.permissions.every(key=>actor.permissions.includes(key));
}
