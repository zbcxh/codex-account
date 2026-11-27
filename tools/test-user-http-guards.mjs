import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {UserAccess} from '../server/user-access.mjs';
import {createUserHttp} from '../server/user-http.mjs';

/** 功能：验证MCP正文等待期间撤菜单立即阻止数据查询；参数：无；返回值：异步完成，只使用内存身份与合成请求。 */
test('MCP读取正文后再次校验接入菜单权限',async()=>{
 const db=new DatabaseSync(':memory:');
 try{
  const access=new UserAccess(db),admin=access.bootstrap({username:'admin',name:'管理员',password:'synthetic-admin-password'});
  const user=access.saveUser(admin.id,{username:'mcp-user',name:'MCP人员',enabled:true,password:'synthetic-user-password',permissions:['menu.notifications','mcp.access','accounts.public']});
  const {token}=access.issueMcpToken(user.id);let resume,entered,response,reads=0;
  const waiting=new Promise(resolve=>{entered=resolve;}),body=new Promise(resolve=>{resume=resolve;});
  const http=createUserHttp({access,legacySecurity:{verifyAdmin:()=>false},source:()=> '127.0.0.1',readBody:()=>{entered();return body;},lookup:()=>{reads++;return {};},send:(_res,status)=>{response=status;}});
  const execution=http.wrap(()=>{})({url:'/api/mcp',method:'POST',headers:{authorization:'Bearer '+token},socket:{}},{setHeader(){}});
  await waiting;access.saveUser(admin.id,{...user,permissions:['accounts.public']});
  resume(JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'get_codex_account_status',arguments:{account:'synthetic-account'}}}));
  await execution;assert.equal(response,403);assert.equal(reads,0);
 }finally{db.close();}
});

// 使用真实人员领域和请求包装器，在正文暂停点撤权；不启动服务或接触正式库。
for(const reason of ['permission','session','membership','menu']){
 test(`人员管理请求等待正文后重验：${reason}`,async()=>{
  const db=new DatabaseSync(':memory:');
  try{
   db.exec("CREATE TABLE quota_snapshot(account_id TEXT);CREATE TABLE account_alias(account_id TEXT);CREATE TABLE machine(machine_id INTEGER PRIMARY KEY);INSERT INTO account_alias VALUES('private-account')");
   const access=new UserAccess(db),admin=access.bootstrap({username:'admin',name:'管理员',password:'synthetic-admin-password'});
   const user=access.saveUser(admin.id,{username:'operator',name:'操作员',enabled:true,password:'synthetic-user-password',permissions:['menu.mapping','accounts.edit']});
   access.saveAccountProfile(admin.id,'private-account',{pool:'private',user_ids:[user.id]});
   const {token}=access.login('operator','synthetic-user-password');
   let resume,entered,writes=0,response;
   const waiting=new Promise(resolve=>{entered=resolve;});
   const body=new Promise(resolve=>{resume=resolve;});
   const legacy={verifyAdmin:()=>false,hasAdmin:()=>true};
   const http=createUserHttp({access,legacySecurity:legacy,source:()=> '127.0.0.1',lookup:()=>({}),readBody:()=>body,send:(_res,status,payload)=>{response={status,payload};}});
   /** 功能：模拟现有管理处理器的正文前后重验；参数：请求与响应；返回值：异步完成，授权时记录写入。 */
   const handler=async(req,res)=>{
    assert.equal(http.security.verifyAdmin(),true);entered();await body;
    if(!http.security.verifyAdmin())return void(response={status:403});
    writes++;response={status:200};
   };
   const execution=http.wrap(handler)({url:'/api/account/private-account/alias',method:'POST',headers:{cookie:`codex_session=${token}`,'x-requested-with':'CodexAccounts'},socket:{remoteAddress:'127.0.0.1'}},{setHeader(){}});
   await waiting;
   // 四类变化都必须在写入前生效，已有入口授权不能被冻结到请求结束。
   if(reason==='permission')access.saveUser(admin.id,{...user,permissions:['menu.mapping']});
   if(reason==='session')access.logout(token);
   if(reason==='membership')access.saveAccountProfile(admin.id,'private-account',{pool:'private',user_ids:[admin.id]});
   if(reason==='menu')access.saveMenu(admin.id,{key:'mapping',label:'账号映射',sort_order:10,enabled:false,parent_key:'account_admin'});
   resume('{}');await execution;
   assert.equal(response.status,403);assert.equal(writes,0);
  }finally{db.close();}
 });
}
