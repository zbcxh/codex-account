import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';

/** 功能：在临时真实服务中验证人员与账号设备数据权限；参数：测试上下文；返回值：异步完成。 */
test('人员HTTP初始化、会话、账号多归属和设备隔离',async t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'quota-users-http-'));
 const serverDir=path.join(directory,'server');fs.mkdirSync(serverDir);
 fs.mkdirSync(path.join(directory,'web/dist'),{recursive:true});fs.writeFileSync(path.join(directory,'web/dist/index.html'),'<div id="app"></div>');
 const repositoryServer=new URL('../server/',import.meta.url);
 // 只复制源码与结构，正式配置、数据库、设备令牌及通知地址不进入测试。
 for(const name of fs.readdirSync(repositoryServer))if(name.endsWith('.mjs')||name==='schema.sql')fs.copyFileSync(new URL(name,repositoryServer),path.join(serverDir,name));
 const dbPath=path.join(directory,'test.sqlite3');const db=new DatabaseSync(dbPath);
 db.exec(fs.readFileSync(new URL('schema.sql',repositoryServer),'utf8'));
 db.prepare('INSERT INTO machine(machine_id,client_id,token,label,hostname,created_at,last_ip) VALUES(1,?,?,?,?,?,?)').run('synthetic-device','synthetic-token','共享设备','private-host',1,'198.51.100.10');
 db.prepare('INSERT INTO account_alias(account_id,display_name,updated_at) VALUES(?,?,?)').run('private-account','专有账号',1);
 db.prepare('INSERT INTO account_alias(account_id,display_name,updated_at) VALUES(?,?,?)').run('public-account','公共账号',1);db.close();
 const listener=net.createServer();await new Promise(resolve=>listener.listen(0,'127.0.0.1',resolve));const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));
 const child=spawn(process.execPath,[path.join(serverDir,'server.mjs'),'--host','127.0.0.1','--port',String(port),'--db',dbPath,'--bootstrap','synthetic-bootstrap'],{stdio:['ignore','ignore','pipe']});
 let errors='';child.stderr.on('data',chunk=>{errors+=chunk;});const exited=new Promise(resolve=>child.once('exit',resolve));
 t.after(async()=>{child.kill();await exited;fs.rmSync(directory,{recursive:true,force:true});});
 /** 功能：发送合成请求；参数：路由、正文、会话、附加头及可选HTTP方法；返回值：响应。 */
 const request=(route,body,cookie,headers={},method=body===undefined?'GET':'POST')=>fetch(`http://127.0.0.1:${port}${route}`,{method,headers:{'content-type':'application/json','x-requested-with':'CodexAccounts',...(cookie?{cookie}:{}),...headers},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(5000)});
 let ready=false;for(let i=0;i<100;i++){try{if((await request('/api/auth/session')).status===200){ready=true;break;}}catch{}await new Promise(resolve=>setTimeout(resolve,50));}
 assert.ok(ready,errors);
 const credentials={bootstrap:'synthetic-bootstrap',username:'admin',name:'管理人',password:'synthetic-admin-password'};
 assert.equal((await request('/api/auth/bootstrap',credentials,null,{'x-requested-with':''})).status,403);
 assert.equal((await request('/api/auth/bootstrap',credentials,null,{origin:'https://other.invalid'})).status,403);
 const bootstrap=await request('/api/auth/bootstrap',credentials);assert.equal(bootstrap.status,200);const adminCookie=bootstrap.headers.get('set-cookie').split(';')[0];assert.ok(bootstrap.headers.get('set-cookie').includes('HttpOnly'));
 assert.equal((await request('/api/state')).status,401);
 assert.equal((await request('/api/state',undefined,null,{'x-quota-bootstrap':'synthetic-bootstrap'})).status,401);
 assert.notEqual((await request('/api/unlock',{key:'synthetic-bootstrap'})).status,200);
 /** 功能：创建普通用户；参数：用户名；返回值：用户和会话。 */
 async function create(name){const response=await request('/api/users',{username:name,name,password:'synthetic-user-password',enabled:true,permissions:['accounts.public','menu.overview','menu.accounts']},adminCookie);assert.equal(response.status,200);const user=(await response.json()).user;const login=await request('/api/auth/login',{username:name,password:'synthetic-user-password'});return {user,cookie:login.headers.get('set-cookie').split(';')[0]};}
 const alice=await create('alice'),bob=await create('bob'),outsider=await create('outsider');
 const report=await request('/api/report',{account_id:'private-account',source:'rpc',collected_at:Math.floor(Date.now()/1000),primary:{used_percent:20,window_minutes:300,resets_at:Math.floor(Date.now()/1000)+3600}},undefined,{'x-quota-token':'synthetic-token'});assert.equal(report.status,200,await report.text());
 assert.equal((await request('/api/account/private-account/profile',{pool:'private',user_ids:[alice.user.id,bob.user.id]},adminCookie)).status,200);
 const a=await (await request('/api/accounts',undefined,alice.cookie)).json();assert.ok(a.accounts.some(row=>row.account_id==='private-account'));
 const b=await (await request('/api/accounts',undefined,bob.cookie)).json();assert.ok(b.accounts.some(row=>row.account_id==='private-account'));
 const o=await (await request('/api/accounts',undefined,outsider.cookie)).json();assert.deepEqual(o.accounts.map(row=>row.account_id),['public-account']);
 assert.equal((await request('/api/account-status/private-account',undefined,outsider.cookie)).status,404);
 assert.equal((await request('/api/account/public-account/alias',{display_name:'越权'},outsider.cookie)).status,403);
 assert.equal((await request('/api/users',undefined,outsider.cookie)).status,403);
 // 重置卡的读取继承账号范围，写入需要编辑权限；真实额度不被登记改写。
 assert.equal((await request('/api/account/private-account/reset-cards',undefined,outsider.cookie)).status,404);
 assert.equal((await request('/api/account/public-account/reset-cards',{request_id:'synthetic-request-001',kind:'receive',quantity:2,occurred_at:1},outsider.cookie)).status,403);
 const cardPath='/api/account/public-account/reset-cards';
 const grantCard={request_id:'synthetic-request-001',kind:'receive',quantity:2,occurred_at:1};
 const granted=await request(cardPath,grantCard,adminCookie);assert.equal(granted.status,200);assert.equal((await granted.json()).available,2);
 assert.equal((await (await request(cardPath,grantCard,adminCookie)).json()).available,2);
 assert.equal((await (await request(cardPath,undefined,outsider.cookie)).json()).available,2);
 assert.equal((await request(cardPath,grantCard,adminCookie,{'x-requested-with':''})).status,403);
 const manager=await create('manager');assert.equal((await request('/api/users',{...manager.user,permissions:['users.manage','users.directory','menu.users']},adminCookie)).status,200);assert.equal((await request('/api/users',{id:1,username:'admin',name:'管理人',enabled:true,password:'synthetic-malicious-password'},manager.cookie)).status,403);
 const allocator=await create('allocator');assert.equal((await request('/api/users',{...allocator.user,permissions:['permissions.manage','users.directory','menu.users']},adminCookie)).status,200);assert.equal((await request('/api/users',{id:alice.user.id,permissions:['accounts.public','menu.accounts']},allocator.cookie)).status,200);assert.equal((await request('/api/users',{...alice.user,name:'越权改名'},allocator.cookie)).status,403);
 assert.equal((await request('/api/machine/1/profile',{name:'我的设备',asset_code:'A1',note:'内部备注',user_ids:[outsider.user.id]},adminCookie)).status,200);
 const state=await (await request('/api/state',undefined,outsider.cookie)).json();assert.ok(!JSON.stringify(state).includes('private-account'));assert.ok(!JSON.stringify(state).includes('private-host'));assert.ok(!JSON.stringify(state).includes('synthetic-token'));assert.equal(state.machines.length,1);
 assert.equal(state.machines[0].last_ip,undefined);assert.equal(state.machines[0].ip_location,undefined);
 const adminState=await (await request('/api/state',undefined,adminCookie)).json();assert.equal(adminState.machines[0].ip_location.status,'private');
 assert.equal((await request('/api/auth/mcp-token',{},outsider.cookie)).status,403);
 assert.equal((await request('/api/users',{...outsider.user,permissions:[...outsider.user.permissions,'menu.notifications','mcp.access']},adminCookie)).status,200);
 const token=await (await request('/api/auth/mcp-token',{},outsider.cookie)).json();
 assert.equal((await request('/api/reporting-config',undefined,outsider.cookie)).status,403);
 const reportingUser=await create('reporting-user');
 assert.equal((await request('/api/users',{...reportingUser.user,permissions:['menu.settings','settings.reporting']},adminCookie)).status,200);
 assert.equal((await request('/api/reporting-config',undefined,reportingUser.cookie)).status,200);
 assert.equal((await request('/api/history-cleanup/policy',{},reportingUser.cookie)).status,403);
 assert.equal((await request('/api/wecom/status',{},reportingUser.cookie)).status,403);
 assert.equal((await request('/api/wecom/app/status',{},reportingUser.cookie)).status,403);
 const application=await request('/api/wecom/app/save',{enabled:true,corp_id:'synthetic-corp',agent_id:1000001,secret:'synthetic-application-secret'},adminCookie);
 assert.equal(application.status,200);const applicationState=await application.json();assert.equal(applicationState.configured,true);assert.ok(!JSON.stringify(applicationState).includes('synthetic-application-secret'));
 assert.equal((await request('/api/wecom/app/save',{enabled:false},adminCookie)).status,200);
 assert.equal((await request('/api/server-migration/list',{},reportingUser.cookie)).status,403);
 const mcp=await request('/api/mcp',{jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'get_codex_account_status',arguments:{account:'private-account'}}},undefined,{authorization:'Bearer '+token.token});assert.equal(mcp.status,200);assert.ok(!JSON.stringify(await mcp.json()).includes('专有账号'));
 for(const name of ['list_codex_accounts_with_credit','recommend_codex_login_account']){const response=await request('/api/mcp',{jsonrpc:'2.0',id:2,method:'tools/call',params:{name,arguments:{}}},undefined,{authorization:'Bearer '+token.token});assert.equal(response.status,200);assert.ok(!JSON.stringify(await response.json()).includes('private-account'));}
 assert.equal((await request('/api/menus/config',{key:'notifications',label:'消息推送配置',sort_order:8,enabled:false,parent_key:'system'},adminCookie)).status,200);
 assert.equal((await request('/api/mcp',{jsonrpc:'2.0',id:3,method:'tools/list'},undefined,{authorization:'Bearer '+token.token})).status,403);
 assert.equal((await request('/api/menus/config',{key:'notifications',label:'消息推送配置',sort_order:8,enabled:true,parent_key:'system'},adminCookie)).status,200);
 const mcpOnly=await create('mcp-only');assert.equal((await request('/api/users',{...mcpOnly.user,permissions:['menu.notifications','mcp.access','accounts.public']},adminCookie)).status,200);
 const mcpOnlyToken=await (await request('/api/auth/mcp-token',{},mcpOnly.cookie)).json();
 assert.equal((await request('/api/mcp',{jsonrpc:'2.0',id:4,method:'tools/list'},undefined,{authorization:'Bearer '+mcpOnlyToken.token})).status,200);
 assert.equal((await request('/api/state',undefined,mcpOnly.cookie)).status,403);
 const self=await create('self-only');assert.equal((await request('/api/users',{...self.user,permissions:['menu.users','users.self']},adminCookie)).status,200);
 assert.equal((await request('/api/users',undefined,self.cookie)).status,403);
 assert.equal((await request('/api/auth/password',{current_password:'synthetic-user-password',new_password:'synthetic-new-password'},self.cookie)).status,200);
 assert.equal((await request('/api/state',undefined,self.cookie)).status,401);
 assert.equal((await request('/api/users',{...mcpOnly.user,permissions:['accounts.public']},adminCookie)).status,200);
 assert.equal((await request('/api/mcp',{jsonrpc:'2.0',id:5,method:'tools/list'},undefined,{authorization:'Bearer '+mcpOnlyToken.token})).status,403);
 assert.equal((await request('/api/menus/config',{key:'monitor',label:'运行监控',sort_order:0,enabled:false,parent_key:null},adminCookie)).status,200);assert.equal((await request('/api/state',undefined,outsider.cookie)).status,403);assert.equal((await request('/api/menus/config',{key:'monitor',label:'运行监控',sort_order:0,enabled:true,parent_key:null},adminCookie)).status,200);
 assert.equal((await request('/api/users',{...outsider.user,password:'synthetic-reset-password'},adminCookie)).status,200);assert.equal((await request('/api/state',undefined,outsider.cookie)).status,401);
 assert.equal((await request('/api/users',{...bob.user,enabled:false},adminCookie)).status,200);assert.equal((await request('/api/state',undefined,bob.cookie)).status,401);
 // 通过真实HTTP验证删除的权限、目标确认、会话撤销和重复请求结果，不删除任何正式用户。
 const removed=await create('delete-target'),deletePath='/api/users/'+removed.user.id;
 assert.equal((await request(deletePath,{username:'delete-target'},allocator.cookie,{},'DELETE')).status,403);
 assert.equal((await request(deletePath,{username:'wrong-target'},adminCookie,{},'DELETE')).status,409);
 assert.equal((await request(deletePath,{username:'delete-target'},adminCookie,{},'DELETE')).status,200);
 assert.equal((await request('/api/state',undefined,removed.cookie)).status,401);
 assert.equal((await request(deletePath,{username:'delete-target'},adminCookie,{},'DELETE')).status,404);
});
