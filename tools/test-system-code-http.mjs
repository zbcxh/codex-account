import test from 'node:test';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';import {UserAccess} from '../server/user-access.mjs';import {createUserHttp} from '../server/user-http.mjs';
/** 功能：验证统一登录表单的系统授权码虚拟身份和代际失效；参数：测试上下文；返回值：异步完成，不落用户表也不访问真实配置。 */
test('授权码登录虚拟admin，不进入用户表，轮换使网页及MCP会话失效',async t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());const access=new UserAccess(db);let code='synthetic-system-code',generation='synthetic-generation-1';
 let response;
 const http=createUserHttp({access,legacySecurity:{verifyAdmin:value=>value===code,generation:()=>generation},source:()=> '127.0.0.1',lookup:()=>({}),readBody:req=>Promise.resolve(JSON.stringify(req.input)),send:(_res,status,payload)=>{response={status,payload};}});
 /** 功能：发送合成已标记同源请求；参数：路径、正文和Cookie；返回值：响应与安全Cookie。 */
 async function request(path,input,cookie,authorization){const headers={};response=null;await http.wrap(()=>{})({url:path,method:input===undefined?'GET':'POST',input,headers:{host:'localhost','x-requested-with':'CodexAccounts',cookie,authorization},socket:{remoteAddress:'127.0.0.1'}},{setHeader:(key,value)=>{headers[key]=value;}});return {...response,headers};}
 assert.equal(access.initialized(),false);
 const login=await request('/api/auth/login',{username:'admin',password:code});assert.equal(login.status,200);assert.equal(login.payload.user.id,0);assert.equal(login.payload.user.is_admin,true);
 assert.equal(db.prepare('SELECT COUNT(*) AS count FROM users').get().count,0);assert.deepEqual(access.listUsers(),[]);assert.equal(access.initialized(),true);
 const cookie=login.headers['Set-Cookie'].split(';')[0];assert.equal((await request('/api/auth/session',undefined,cookie)).payload.user.username,'admin');
 const mcp=await request('/api/auth/mcp-token',{},cookie);assert.equal(mcp.status,200);
 assert.equal((await request('/api/auth/password',{current_password:code,new_password:'synthetic-new-password'},cookie)).status,403);
 const ordinary=access.saveUser(0,{username:'ordinary',name:'普通用户',enabled:true,password:'synthetic-user-password',permissions:[]});assert.equal(ordinary.is_admin,false);assert.equal(access.listUsers().length,1);
 generation='synthetic-generation-2';code='synthetic-rotated-code';
 assert.equal((await request('/api/auth/session',undefined,cookie)).payload.user,null);
 assert.equal((await request('/api/mcp',{jsonrpc:'2.0',id:1,method:'tools/list'},undefined,'Bearer '+mcp.payload.token)).status,401);
});
