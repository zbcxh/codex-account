import {AsyncLocalStorage} from 'node:async_hooks';
import {PERMISSIONS} from './user-access.mjs';
import {handleAccountMcp} from './account-mcp.mjs';

/** 功能：生成安全业务错误；参数：错误码和HTTP状态；返回值：受控异常。 */
function denied(code,status=403){return Object.assign(new Error(code),{publicCode:code,status});}

/** 功能：从Cookie读取唯一用户会话；参数：请求头Cookie；返回值：会话令牌或空串。 */
function sessionToken(cookie=''){
 const values=String(cookie).split(';').map(part=>part.trim()).filter(part=>part.startsWith('codex_session='));
 return values.length===1?values[0].slice('codex_session='.length):'';
}

/** 功能：按现有管理路由确定直接权限；参数：路径和HTTP方法；返回值：权限名或null，未知管理入口默认拒绝。 */
function routePermission(path,method){
 if(path.startsWith('/api/pairing-codes'))return 'pairing.manage';
 if(path.startsWith('/api/ota/'))return 'ota.manage';
 if(path.startsWith('/api/browser-bindings/'))return 'devices.manage';
 if(/^\/api\/machine\/\d+\/profile$/.test(path))return 'devices.assign';
 if(path.startsWith('/api/machine/'))return 'devices.manage';
 if(path==='/api/reporting-config')return 'settings.reporting';
 if(path.startsWith('/api/server-migration'))return 'settings.migration';
 if(path.startsWith('/api/history-cleanup/'))return 'settings.cleanup';
 if(path.startsWith('/api/wecom/'))return 'notifications.manage';
 if(path==='/api/auth/password')return 'users.self';
 if(path==='/api/auth/mcp-token'||path==='/api/auth/mcp-revoke'||path==='/api/mcp')return 'mcp.access';
 if(path.startsWith('/api/account-status/'))return method==='GET'?null:'accounts.edit';
 if(path.startsWith('/api/account/')){
  if(path.endsWith('/delete')||path.endsWith('/delete-preview'))return 'accounts.delete';
  if(path.endsWith('/hidden'))return 'accounts.hide';
  if(path.endsWith('/alias'))return 'accounts.edit';
  if(path.endsWith('/reset-cards'))return method==='GET'?null:'accounts.edit';
 }
 return null;
}

/** 功能：包装现有服务，统一人员会话、操作权限与返回数据范围；参数：依赖包含重置卡领域实例、旧配对鉴权、HTTP读写及MCP查询；返回值：请求包装器、兼容鉴权与响应投影。 */
export function createUserHttp({resetCards,access,legacySecurity,readBody,send,source,lookup,secureRequest=req=>Boolean(req.socket.encrypted)}){
 const context=new AsyncLocalStorage();
 const attempts=new Map();

 /** 功能：在每次判断时重读当前用户，权限撤回和禁用立即生效；参数：无；返回值：当前用户或null。 */
 function current(){const value=context.getStore(),generation=legacySecurity.generation?.()??null;return value?.mcp?access.authenticateMcp(value.token,generation):access.authenticate(value?.token??'',generation);}

 /** 功能：检查当前路由操作与账号范围；参数：请求上下文；返回值：授权用户，失败抛受控异常。 */
 function requireRequest(value=context.getStore()){
  const user=current();
  if(!user)throw denied('login_required',401);
  requireMenu(user,value.path);
  const permission=routePermission(value.path,value.req.method);
  if(permission&&!access.has(user,permission))throw denied('permission_denied');
  // 明确账号ID的读写均先检查范围，猜测其他账号时返回与不存在相同的结果。
  const match=/^\/api\/(?:account|account-status)\/([^/]+)/.exec(value.path);
  if(match&&!access.canViewAccount(user,decodeURIComponent(match[1])))throw denied('not_found',404);
  return user;
 }

 /** 功能：把旧管理检查接入当前用户权限，未初始化阶段保持旧协议；参数：旧管理口令；返回值：是否允许本请求。 */
 function verifyAdmin(credential){
  if(!access.initialized())return legacySecurity.verifyAdmin(credential);
  if(!context.getStore())return false;
  try{requireRequest();return true;}catch{return false;}
 }
 // 复用既有处理器的前后两次检查，异步正文等待期间撤权也不能继续写入。
 const security=new Proxy(legacySecurity,{get(target,key){
  if(key==='verifyAdmin')return verifyAdmin;
  if(key==='hasAdmin')return ()=>access.initialized()||target.hasAdmin();
  const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value;
 }});

 /** 功能：要求指定直接权限；参数：用户及权限；返回值：无。 */
 function requirePermission(user,permission){if(!access.has(user,permission))throw denied('permission_denied');}

 /** 功能：校验功能区对应菜单，禁用或未分配菜单不能通过直接请求绕过；参数：用户与API路径；返回值：无。 */
 function requireMenu(user,path){
  let keys=[];
  if(path==='/api/state'||path==='/api/accounts'||path.startsWith('/api/account-status/'))keys=['overview','accounts','devices','mapping'];
  else if(path.startsWith('/api/account/'))keys=['mapping','accounts'];
  else if(path.startsWith('/api/machine/')||path.startsWith('/api/ota/'))keys=['devices'];
  else if(path.startsWith('/api/pairing-codes'))keys=['access'];
  else if(path.startsWith('/api/users'))keys=['users'];
  else if(path.startsWith('/api/menus/config'))keys=['menus'];
  else if(path==='/api/reporting-config'||path.startsWith('/api/server-migration')||path.startsWith('/api/history-cleanup/'))keys=['settings'];
  else if(path.startsWith('/api/wecom/'))keys=['notifications'];
  else if(path==='/api/auth/password')keys=['users'];
  else if(path==='/api/auth/mcp-token'||path==='/api/auth/mcp-revoke'||path==='/api/mcp')keys=['notifications'];
  if(keys.length&&!access.listMenus(user).some(menu=>keys.includes(menu.key)))throw denied('permission_denied');
 }

 /** 功能：读取有界JSON正文并校验同源请求标记；参数：请求与响应；返回值：对象正文。 */
 async function body(req,res){
  if(req.headers['x-requested-with']!=='CodexAccounts')throw denied('csrf_rejected');
  if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)throw denied('csrf_rejected');
  const value=JSON.parse((await readBody(req,res,32768))||'{}');
  if(!value||typeof value!=='object'||Array.isArray(value))throw denied('bad_request',400);
  return value;
 }

 /** 功能：限制密码尝试频率并定期释放旧来源记录；参数：来源地址；返回值：无。 */
 function throttle(remote){
  const now=Date.now();
  // 固定窗口只保存失败或登录请求计数，避免无限来源增长占用服务内存。
  for(const [key,value] of attempts)if(now-value.start>900000)attempts.delete(key);
  const value=attempts.get(remote)??{start:now,count:0};value.count++;attempts.set(remote,value);
  if(value.count>20||attempts.size>10000)throw denied('login_rate_limited',429);
 }

 /** 功能：设置或清除人员会话Cookie；参数：响应、令牌及HTTPS状态；返回值：无。 */
 function cookie(res,token,secure){res.setHeader('Set-Cookie',`codex_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${token?43200:0}${secure?'; Secure':''}`);}

 /** 功能：处理人员认证、账号重置卡和账号设备归属管理及用户删除；参数：请求、响应与上下文，DELETE /api/users/:id正文须含确认用户名；返回值：是否已完成响应，删除返回deleted_user_id且等待正文后重验权限。 */
 async function handle(req,res,value){
  const {path}=value;
  if(path==='/api/auth/session'&&req.method==='GET'){
   const user=current();send(res,200,{initialized:access.initialized(),user,permissions:PERMISSIONS,menus:user?access.listMenus(user):[]});return true;
  }
  if(path.startsWith('/api/auth/')&&req.method==='POST'){
   const secure=secureRequest(req);
   if(!secure&&!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress))throw denied('https_required');
   const input=await body(req,res);
   if(path==='/api/auth/login'||path==='/api/auth/bootstrap'){
    throttle(source(req));
    if(path.endsWith('/bootstrap')){
     if(access.initialized())throw denied('already_initialized',409);
     if(!legacySecurity.verifyAdmin(input.bootstrap))throw denied('bad_bootstrap');
     access.bootstrap(input);
    }
    const result=path==='/api/auth/login'&&input.username==='admin'&&legacySecurity.verifyAdmin(input.password)?access.loginSystem(legacySecurity.generation()):access.login(input.username,input.password);
    cookie(res,result.token,secure);send(res,200,{user:result.user});return true;
   }
   const user=requireRequest();
   if(path==='/api/auth/logout'){access.logout(value.token);cookie(res,'',secure);send(res,200,{ok:true});return true;}
   if(path==='/api/auth/password'){if(user.id===0)throw denied('system_credentials_managed');access.changePassword(user.id,input.current_password,input.new_password);cookie(res,'',secure);send(res,200,{ok:true});return true;}
   if(path==='/api/auth/mcp-token'){send(res,200,access.issueMcpToken(user.id,legacySecurity.generation?.()??null));return true;}
   if(path==='/api/auth/mcp-revoke'){access.revokeMcpTokens(user.id);send(res,200,{ok:true});return true;}
   throw denied('not_found',404);
  }
  const deleteUser=/^\/api\/users\/(0|[1-9]\d*)$/.exec(path);
  if(deleteUser&&req.method==='DELETE'){
   let user=requireRequest();requirePermission(user,'users.directory');requirePermission(user,'users.manage');
   const input=await body(req,res);
   // 等待确认正文期间会话、菜单及管理权限可能已撤销，必须在删除前重新判断。
   user=requireRequest();requirePermission(user,'users.directory');requirePermission(user,'users.manage');
   send(res,200,access.deleteUser(user.id,Number(deleteUser[1]),input.username));return true;
  }
  if(path==='/api/users'){
   let user=requireRequest();
   requirePermission(user,'users.directory');
   if(!access.has(user,'users.manage')&&!access.has(user,'permissions.manage'))throw denied('permission_denied');
   if(req.method==='GET'){send(res,200,{users:access.listUsers(),permissions:PERMISSIONS});return true;}
   if(req.method==='POST'){
    let input=await body(req,res);user=requireRequest();requirePermission(user,'users.directory');
    if(input.permissions!==undefined)requirePermission(user,'permissions.manage');
    const target=input.id?access.getUser(input.id):null;
    if(!access.has(user,'users.manage')){
     requirePermission(user,'permissions.manage');
     if(!target||Object.keys(input).some(key=>!['id','permissions'].includes(key)))throw denied('permission_denied');
     input={...target,permissions:input.permissions};
    }else if(!access.has(user,'permissions.manage')&&target?.permissions.some(key=>!access.has(user,key))){
     // 用户管理员不能重置更高权限人员密码后取得其身份。
     throw denied('permission_denied');
    }
    send(res,200,{user:access.saveUser(user.id,input)});return true;
   }
  }
  if(path==='/api/menus'&&req.method==='GET'){
   const user=requireRequest();send(res,200,{menus:access.listMenus(user)});return true;
  }
  if(path==='/api/menus/config'){
   let user=requireRequest();requirePermission(user,'menus.manage');
   if(req.method==='GET'){send(res,200,{menus:access.listMenus(user,true)});return true;}
   if(req.method==='POST'){
    const input=await body(req,res);user=requireRequest();requirePermission(user,'menus.manage');
    access.saveMenu(user.id,input);send(res,200,{menus:access.listMenus(user,true)});return true;
   }
  }
  if(path==='/api/people'&&req.method==='GET'){
   const user=requireRequest();
   if(!['accounts.assign','devices.assign'].some(permission=>access.has(user,permission))&&!(access.has(user,'users.directory')&&access.has(user,'users.manage')))throw denied('permission_denied');
   send(res,200,{users:access.listUsers().map(({id,name,username})=>({id,name,username}))});return true;
  }
  // 重置卡沿用账号范围；等待正文期间撤权时必须阻止写入。
  const cards=/^\/api\/account\/([^/]+)\/reset-cards$/.exec(path);
  if(cards){
   let user=requireRequest();const id=decodeURIComponent(cards[1]);
   if(!access.db.prepare('SELECT 1 FROM quota_snapshot WHERE account_id=? UNION SELECT 1 FROM account_alias WHERE account_id=? LIMIT 1').get(id,id))throw denied('unknown_account',404);
   if(req.method==='GET'){send(res,200,resetCards.describe(id));return true;}
   if(req.method!=='POST')throw denied('not_found',404);
   requirePermission(user,'accounts.edit');const input=await body(req,res);
   user=requireRequest();requirePermission(user,'accounts.edit');
   send(res,200,resetCards.record(id,input,user.id));return true;
  }
  const account=/^\/api\/account\/([^/]+)\/profile$/.exec(path);
  if(account){
   let user=requireRequest();const id=decodeURIComponent(account[1]);
   if(req.method==='POST'){
    const input=await body(req,res);user=requireRequest();requirePermission(user,'accounts.assign');
    access.saveAccountProfile(user.id,id,input);
   }else if(req.method!=='GET')throw denied('not_found',404);
   send(res,200,access.accountProfile(id));return true;
  }
  const device=/^\/api\/machine\/(\d+)\/profile$/.exec(path);
  if(device){
   const id=Number(device[1]);let user=requireRequest();
   // 设备人员维护与运行管理为不同权限，不能由旧路由的默认设备权限替代。
   requirePermission(user,'devices.assign');
   if(req.method==='POST'){
    const input=await body(req,res);user=requireRequest();requirePermission(user,'devices.assign');
    access.saveDeviceProfile(user.id,id,input);
   }else if(req.method!=='GET')throw denied('not_found',404);
   send(res,200,access.deviceProfile(id));return true;
  }
  return false;
 }

 /** 功能：过滤并补充账号列表，避免权限变更后沿用旧范围；参数：账号数组、用户；返回值：可见账号及所属池。 */
 function accounts(rows,user){return rows.filter(row=>access.canViewAccount(user,row.account_id)).map(row=>({...row,...access.accountProfile(row.account_id)}));}

 /** 功能：在统一发送入口裁剪账号与设备信息；参数：原响应对象；返回值：只含当前人员可见数据的对象。 */
 function project(payload){
  const value=context.getStore();
  if(!access.initialized()||!value||value.path.startsWith('/api/auth/'))return payload;
  if((value.path==='/api/wecom/status'||value.path==='/api/wecom/save')&&Array.isArray(payload.deliveries)){
   const user=current();if(!user)throw denied('login_required',401);
   return {...payload,deliveries:payload.deliveries.filter(row=>user.is_admin||(row.account_id&&access.canViewAccount(user,row.account_id)))};
  }
  if(value.path!=='/api/state'&&value.path!=='/api/accounts')return payload;
  if(!payload.accounts)return payload;
  const user=current();if(!user)throw denied('login_required',401);
  const visible=accounts(payload.accounts,user);
  if(value.path==='/api/accounts')return {...payload,accounts:visible};
  const associated=new Set(visible.flatMap(account=>(account.machines??[]).map(machine=>machine.machine_id)));
  const full=access.has(user,'devices.manage');
  const machines=payload.machines.filter(machine=>full||access.ownDevice(user,machine.machine_id)||associated.has(machine.machine_id)).map(machine=>{
   const profile=access.deviceProfile(machine.machine_id);
   const allowed=machine.account_id&&access.canViewAccount(user,machine.account_id);
   const safe=allowed?machine:{...machine,account_id:null,display_name:null,owner:null,account_known:false,account_hidden:false,plan_type:null,balance:null,has_credits:null,unlimited:null,hit_limit:null,windows:[],collected_at:null,source:null};
   const base=full?safe:{machine_id:safe.machine_id,label:safe.label,hostname:null,last_ok_at:safe.last_ok_at,online_since:safe.online_since,online_window_sec:safe.online_window_sec,stale:safe.stale,age_sec:safe.age_sec,account_id:safe.account_id,account_known:safe.account_known,display_name:safe.display_name,owner:safe.owner,windows:safe.windows,plan_type:safe.plan_type,collected_at:safe.collected_at,balance:safe.balance,has_credits:safe.has_credits,unlimited:safe.unlimited,reporting:{applied_interval_minutes:safe.reporting.applied_interval_minutes},source:safe.source};
   const owned=access.ownDevice(user,machine.machine_id);
   return {...base,label:profile.name||machine.label,device_profile:full||access.has(user,'devices.assign')?profile:{machine_id:machine.machine_id,name:profile.name},owned,account_redacted:Boolean(machine.account_id&&!allowed)};
  });
  return {...payload,user,accounts:visible,machines,aliases:payload.aliases.filter(row=>access.canViewAccount(user,row.account_id)),reporting_config:access.has(user,'settings.reporting')?payload.reporting_config:{}};
 }

 /** 功能：在既有请求分派前实施会话与直接权限，并保留设备协议；参数：旧请求处理器；返回值：统一HTTP请求处理器。 */
 function wrap(handler){return async(req,res)=>{
  const path=new URL(req.url,'http://localhost').pathname;
  const token=sessionToken(req.headers.cookie);
  const value={req,path,token};
  await context.run(value,async()=>{
   try{
    const remote=source(req);if(remote===null)throw denied('ip_not_allowed');
    res.setHeader('Cache-Control','no-store');
    if(await handle(req,res,value))return;
    const client=(req.method==='POST'&&['/api/pair','/api/report'].includes(path))||path.startsWith('/api/client/');
    if(access.initialized()&&path.startsWith('/api/')&&!client){
     if(path==='/api/mcp'){
      value.mcp=true;value.token=String(req.headers.authorization??'').replace(/^Bearer /,'');
      const user=current();if(!user)throw denied('login_required',401);
      requireMenu(user,path);
      requirePermission(user,'mcp.access');
      return await handleAccountMcp(req,res,value.token,(query,mode,filters)=>{
       const actor=current();if(!actor)throw denied('login_required',401);
       requireMenu(actor,path);
       requirePermission(actor,'mcp.access');
       const result=lookup(query,mode,filters,id=>access.canViewAccount(actor,id));
       if(result.devices&&!access.has(actor,'devices.manage'))result.devices=result.devices.map(({hostname,...device})=>device);
       return result;
      },readBody,send);
     }
     if(path==='/api/unlock'||path==='/api/admin/bootstrap'||path.startsWith('/api/browser-bindings/'))throw denied('user_login_required',403);
     requireRequest();
     if(req.method!=='GET')await ensureCsrf(req);
     // 当前用户通过会话完成读取，旧IP及设备Cookie不再参与人员数据授权。
     req.userSessionAuthorized=true;
    }
    await handler(req,res);
   }catch(error){
    if(error?.code===413)return;
    send(res,error.publicCode==='invalid_login'?401:error.status??(error instanceof SyntaxError?400:500),{error:error.publicCode??(error instanceof SyntaxError?'bad_json':'user_operation_failed')});
   }
  });
 };}

 /** 功能：校验已有管理请求的跨站防护而不消费正文；参数：请求；返回值：无。 */
 function ensureCsrf(req){
  if(req.headers['x-requested-with']!=='CodexAccounts')throw denied('csrf_rejected');
  if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)throw denied('csrf_rejected');
 }
 return {security,wrap,project};
}
