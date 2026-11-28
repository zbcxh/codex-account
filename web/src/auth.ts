import {computed,ref} from 'vue';
import {defineStore} from 'pinia';
import {request} from './api';

/** 功能：描述登录人员；参数：服务端安全用户信息；返回值：不含凭据的身份与直接权限。 */
export interface SessionUser {id:number;username:string;name:string;enabled:boolean;is_admin:boolean;is_system?:boolean;wecom_userid:string|null;permissions:string[];linked_device_id?:number|null;device_ids?:number[];device_list?:{machine_id:number;label:string}[]}
/** 功能：描述可分配权限；参数：服务端固定权限；返回值：键和中文标签。 */
export interface Permission {key:string;label:string}
/** 功能：描述固定系统菜单；参数：服务端菜单配置；返回值：安全导航元数据。 */
export interface SystemMenu {key:string;label:string;path:string|null;sort_order:number;enabled:boolean;permission:string|null;parent_key:string|null}
/** 功能：维护当前人员会话；参数：无；返回值：登录状态与服务端会话操作。 */
export const useAuth=defineStore('auth',()=>{
 const user=ref<SessionUser|null>(null),initialized=ref(true),ready=ref(false),error=ref('');
 const menus=ref<SystemMenu[]>([]);const permissions=ref<Permission[]>([]),sessionVersion=ref(0);let generation=0;
 const management=computed(()=>Boolean(user.value?.is_admin||user.value?.permissions.some(key=>!key.startsWith('menu.')&&!['accounts.public','accounts.all'].includes(key))));
 /** 功能：检查当前人员权限，系统管理员自动拥有全部权限；参数：permission为权限键；返回值：是否具有权限。 */
 function can(permission:string){return Boolean(user.value?.is_admin||user.value?.permissions.includes(permission));}
 /** 功能：读取当前服务端会话；参数：无；返回值：异步完成，失败保留错误并停止加载业务数据。 */
 async function refresh(){
  const current=generation;
  try{const value=await request<{initialized:boolean;user:SessionUser|null;permissions:Permission[];menus:SystemMenu[]}>('/api/auth/session');if(current!==generation)return;initialized.value=value.initialized;user.value=value.user;permissions.value=value.permissions;menus.value=value.menus||[];error.value='';}
  catch(e){if(current!==generation)return;user.value=null;error.value=e instanceof Error?e.message:'登录状态读取失败';}
  finally{ready.value=true;}
 }
 /** 功能：登录或初始化首位用户；参数：表单和是否初始化；返回值：异步完成。 */
 async function login(body:Record<string,string>,setup=false){
  const value=await request<{user:SessionUser}>('/api/auth/'+(setup?'bootstrap':'login'),{method:'POST',body});
  user.value=value.user;initialized.value=true;error.value='';await refresh();
 }
 /** 功能：退出当前会话；参数：无；返回值：服务端退出确认，失败时保留会话供重试。 */
 async function logout(){await request('/api/auth/logout',{method:'POST',body:{}});clear();}
 /** 功能：清除过期身份；参数：无；返回值：无。 */
 function clear(){generation++;sessionVersion.value=generation;user.value=null;menus.value=[];}
 return {menus,sessionVersion,user,initialized,ready,error,permissions,management,can,refresh,login,logout,clear};
});
