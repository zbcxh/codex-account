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
 // 三台合成设备用于证明管理员全量、普通用户列表范围和单一关联互不混淆。
 for(const id of [10,11])db.prepare('INSERT INTO machine(machine_id,client_id,token,label,hostname,created_at) VALUES(?,?,?,?,?,1)').run(id,`synthetic-device-${id}`,`synthetic-token-${id}`,`合成设备${id}`,`synthetic-host-${id}`);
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
 const upgrader=await create('upgrader');
 assert.equal((await request('/api/users',{...upgrader.user,permissions:['menu.ota','ota.manage']},adminCookie)).status,200);
 assert.equal((await request('/api/ota/list',{},upgrader.cookie)).status,200);
 assert.equal((await request('/api/state',undefined,upgrader.cookie)).status,200);
 assert.equal((await request('/api/users',{...upgrader.user,permissions:['menu.devices','ota.manage']},adminCookie)).status,200);
 assert.equal((await request('/api/ota/list',{},upgrader.cookie)).status,403);
 // 使用隔离真实HTTP验证新管理入口的权限、确认和设备保留，不能只测领域方法。
 const invitation=await (await request('/api/pairing-codes',{name:'生命周期合成邀请',kind:'permanent'},adminCookie)).json();
 const paired=await request('/api/pair',{client_id:'synthetic-lifecycle-device',label:'生命周期合成设备'},undefined,{'x-quota-bootstrap':invitation.code});assert.equal(paired.status,200);
 assert.equal((await request(`/api/pairing-codes/${invitation.id}/devices`,{},outsider.cookie)).status,403);
 const linked=await (await request(`/api/pairing-codes/${invitation.id}/devices`,{},adminCookie)).json();assert.equal(linked.devices.length,1);assert.equal(linked.devices[0].token,undefined);assert.equal(linked.devices[0].client_id,undefined);
 assert.equal((await request(`/api/pairing-codes/${invitation.id}/delete`,{name:'错误名称'},adminCookie)).status,409);
 assert.equal((await request(`/api/pairing-codes/${invitation.id}/delete`,{name:invitation.name??'生命周期合成邀请'},adminCookie,{'x-requested-with':''})).status,403);
 assert.equal((await request(`/api/pairing-codes/${invitation.id}/delete`,{name:'生命周期合成邀请'},adminCookie)).status,200);
 const codes=await (await request('/api/pairing-codes/list',{},adminCookie)).json();assert.ok(!codes.codes.some(code=>code.id===invitation.id));
 assert.equal((await request('/api/pair',{client_id:'synthetic-new-device'},undefined,{'x-quota-bootstrap':invitation.code})).status,403);
 const preserved=await (await request('/api/state',undefined,adminCookie)).json();assert.ok(preserved.machines.some(machine=>machine.label==='生命周期合成设备'));
 const permanent=await (await request('/api/auth/mcp-token',{kind:'permanent'},adminCookie)).json();assert.equal(permanent.expires_at,null);assert.ok(permanent.token);
 assert.equal((await request('/api/auth/mcp-token',{kind:'timed',expires_at:1},adminCookie)).status,400);
 const report=await request('/api/report',{account_id:'private-account',source:'app_server',account_monitor:{auth_type:'chatgpt',email:'private-monitor@example.invalid',workspace_name:'合成工作区',ordinary_usage_allowed:false,buckets:[],bucket_count:0,truncated:false,usage_summary:{lifetime_tokens:'9007199254740993'},daily_usage_buckets:[{start_date:'2026-11-28',tokens:'100'}]},reset_cards:{available_count:1,credits:[{card_id:'a'.repeat(64),status:'available',granted_at:1,expires_at:null,title:'合成自动卡'}]},collected_at:Math.floor(Date.now()/1000),primary:{used_percent:20,window_minutes:300,resets_at:Math.floor(Date.now()/1000)+3600}},undefined,{'x-quota-token':'synthetic-token'});assert.equal(report.status,200,await report.text());
 assert.equal((await request('/api/account/private-account/profile',{pool:'private',user_ids:[alice.user.id,bob.user.id]},adminCookie)).status,200);
 // 使用真实上报处理器验证自动字段与账号权限贯通。
 const officialCards=await (await request('/api/account/private-account/reset-cards',undefined,alice.cookie)).json();
 assert.equal(officialCards.official.available_count,1);assert.equal(officialCards.observed_cards.length,1);
 const autoState=await (await request('/api/state',undefined,alice.cookie)).json();assert.equal(autoState.accounts.find(a=>a.account_id==='private-account').reset_cards.available_count,1);assert.deepEqual(autoState.accounts.find(a=>a.account_id==='private-account').owner_names,['alice','bob']);
 // 新补录接口独立限制系统管理员，普通账号归属者与无权人员均不能写入。
 const manualPath='/api/account/private-account/reset-cards/manual',manualBody={request_id:'manual-http-request-001',quantity:2};
 assert.equal((await request(manualPath,manualBody,alice.cookie)).status,403);
 assert.equal((await request(manualPath,manualBody,outsider.cookie)).status,404);
 assert.equal((await request(manualPath,manualBody,adminCookie,{'x-requested-with':''})).status,403);
 const added=await request(manualPath,manualBody,adminCookie);assert.equal(added.status,200);const addedView=await added.json();assert.equal(addedView.official.available_count,3);assert.equal(addedView.official.manual_pending_count,2);
 const repeated=await (await request(manualPath,manualBody,adminCookie)).json();assert.equal(repeated.official.available_count,3);assert.equal(repeated.history.length,1);
 // 有权查看账号不会自动取得其设备可见性；关联设备由单独的用户配置决定。
 assert.equal(autoState.machines.length,0);assert.equal(autoState.accounts.find(a=>a.account_id==='private-account').machines.length,0);
 const configured=await request('/api/users',{...alice.user,linked_device_id:1,device_ids:[]},adminCookie);assert.equal(configured.status,200);assert.deepEqual((await configured.json()).user.device_ids,[1]);
 const linkedState=await (await request('/api/state',undefined,alice.cookie)).json();assert.equal(linkedState.machines.length,1);assert.equal(linkedState.machines[0].owned,true);
 assert.equal((await request('/api/users',{...alice.user,linked_device_id:1,device_ids:[10]},adminCookie)).status,200);
 const scopedState=await (await request('/api/state',undefined,alice.cookie)).json();
 assert.deepEqual(scopedState.machines.map(machine=>machine.machine_id).sort((a,b)=>a-b),[1,10]);
 assert.deepEqual(scopedState.machines.filter(machine=>machine.owned).map(machine=>machine.machine_id),[1]);
 assert.equal((await request('/api/machine/11/profile',undefined,alice.cookie)).status,403);
 const allState=await (await request('/api/state',undefined,adminCookie)).json();
 assert.ok([1,10,11].every(id=>allState.machines.some(machine=>machine.machine_id===id)));
 // 软删除只标记展示状态，真实上报成功后仍保持删除，显式恢复才清标记。
 assert.equal((await request('/api/machine/1/deleted',{deleted:true},outsider.cookie)).status,403);
 const removedResponse=await request('/api/machine/1/deleted',{deleted:true},adminCookie);assert.equal(removedResponse.status,200);
 const softDeletedAt=(await removedResponse.json()).deleted_at;assert.ok(softDeletedAt>0);
 assert.equal((await request('/api/report',{account_id:'private-account',source:'app_server',collected_at:Math.floor(Date.now()/1000),primary:{used_percent:20,window_minutes:300}},undefined,{'x-quota-token':'synthetic-token'})).status,200);
 const removedState=await (await request('/api/state',undefined,adminCookie)).json();assert.equal(removedState.machines.find(machine=>machine.machine_id===1).deleted_at,softDeletedAt);
 assert.equal((await request('/api/machine/1/deleted',{deleted:false},adminCookie)).status,200);
 const restoredState=await (await request('/api/state',undefined,adminCookie)).json();assert.equal(restoredState.machines.find(machine=>machine.machine_id===1).deleted_at,null);
 assert.equal((await request('/api/account/private-account/monitor',undefined,outsider.cookie)).status,404);
 // 普通账号归属人也不能读取采集详情，列表及总览不能夹带监控字段。
 assert.equal((await request('/api/account/private-account/monitor',undefined,alice.cookie)).status,403);
 assert.equal(autoState.accounts.find(a=>a.account_id==='private-account').account_monitor,undefined);
 const ordinaryAccounts=await (await request('/api/accounts',undefined,alice.cookie)).json();assert.equal(ordinaryAccounts.accounts.find(a=>a.account_id==='private-account').account_monitor,undefined);
 const monitorResult=await request('/api/account/private-account/monitor',undefined,adminCookie);assert.equal(monitorResult.status,200);const monitorBody=await monitorResult.json();assert.equal(monitorBody.email,'private-monitor@example.invalid');assert.equal(monitorBody.usage_summary.lifetime_tokens,'9007199254740993');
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
 // 已关联设备不能从可见范围意外移除，新增可见人员时保留现有的关联人员。
 assert.equal((await request('/api/machine/1/profile',{name:'我的设备',asset_code:'A1',note:'内部备注',user_ids:[outsider.user.id]},adminCookie)).status,409);
 assert.equal((await request('/api/machine/1/profile',{name:'我的设备',asset_code:'A1',note:'内部备注',user_ids:[alice.user.id,outsider.user.id]},adminCookie)).status,200);
 const state=await (await request('/api/state',undefined,outsider.cookie)).json();assert.ok(!JSON.stringify(state).includes('private-account'));assert.ok(!JSON.stringify(state).includes('synthetic-token'));assert.equal(state.machines.length,1);
 assert.equal(state.machines[0].last_ip,'127.0.0.1');assert.equal(state.machines[0].ip_location.status,'private');
 assert.equal(state.machines[0].hostname,'private-host');assert.equal(state.machines[0].device_profile.asset_code,'A1');assert.equal(state.machines[0].device_profile.note,'内部备注');
 assert.equal(state.machines[0].reporting.desired_interval_minutes,5);
 assert.equal(state.machines[0].account_id,null);assert.deepEqual(state.machines[0].windows,[]);assert.equal(state.machines[0].account_redacted,true);
 assert.equal(state.machines[0].client_id,undefined);assert.equal(state.machines[0].device_profile.user_ids,undefined);
 assert.equal((await request('/api/machine/1/label',{label:'越权'},outsider.cookie)).status,403);
 assert.equal((await request('/api/machine/1/profile',{name:'越权',user_ids:[]},outsider.cookie)).status,403);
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

