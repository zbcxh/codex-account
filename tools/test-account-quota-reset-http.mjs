import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';

/** 功能：隔离验证全量重置真实HTTP及新采集接管；参数：测试生命周期；返回值：异步断言，所有配置和报告均合成。 */
test('全量重置HTTP：预览确认、推送失败状态和真实上报接管',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'quota-reset-http-')),server=path.join(root,'server');fs.mkdirSync(server);
 fs.mkdirSync(path.join(root,'web/dist'),{recursive:true});fs.writeFileSync(path.join(root,'web/dist/index.html'),'<div id="app"></div>');
 const source=new URL('../server/',import.meta.url);
 // 只复制程序和结构，无正式配置；没有群Webhook，测试绝不触发真实群发。
 for(const name of fs.readdirSync(source))if(name.endsWith('.mjs')||name==='schema.sql')fs.copyFileSync(new URL(name,source),path.join(server,name));
 const dbPath=path.join(root,'fixture.sqlite3'),db=new DatabaseSync(dbPath);
 db.exec(fs.readFileSync(new URL('schema.sql',source),'utf8'));
 db.prepare('INSERT INTO machine(machine_id,client_id,token,label,created_at) VALUES(1,?,?,?,1)').run('synthetic-client','synthetic-token','合成设备');
 db.prepare('INSERT INTO account_alias(account_id,display_name,updated_at) VALUES(?,?,1)').run('synthetic-account','合成账号');db.close();
 const listener=net.createServer();await new Promise(resolve=>listener.listen(0,'127.0.0.1',resolve));const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));
 const child=spawn(process.execPath,[path.join(server,'server.mjs'),'--host','127.0.0.1','--port',String(port),'--db',dbPath,'--bootstrap','synthetic-bootstrap'],{stdio:['ignore','ignore','pipe']});
 let errors='';child.stderr.on('data',chunk=>{errors+=chunk;});const exited=new Promise(resolve=>child.once('exit',resolve));
 t.after(async()=>{child.kill();await exited;fs.rmSync(root,{recursive:true,force:true});});
 /** 功能：向合成服务发送请求；参数：路由、正文、Cookie和额外头；返回值：HTTP响应。 */
 const request=(route,body,cookie,headers={})=>fetch(`http://127.0.0.1:${port}${route}`,{method:body===undefined?'GET':'POST',headers:{'content-type':'application/json','x-requested-with':'CodexAccounts',...(cookie?{cookie}:{}),...headers},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(5000)});
 let ready=false;for(let i=0;i<100;i++){try{if((await request('/api/auth/session')).ok){ready=true;break;}}catch{}await new Promise(resolve=>setTimeout(resolve,50));}assert.ok(ready,errors);
 const login=await request('/api/auth/bootstrap',{bootstrap:'synthetic-bootstrap',username:'admin',name:'合成管理员',password:'synthetic-admin-password'});assert.equal(login.status,200);const cookie=login.headers.get('set-cookie').split(';')[0];
 const resetAt=Math.floor(Date.now()/1000)-60;
 const old={account_id:'synthetic-account',source:'app_server',collected_at:resetAt-60,primary:{used_percent:85,window_minutes:300},secondary:{used_percent:95,window_minutes:10080},reset_cards:{available_count:3,credits:[]}};
 assert.equal((await request('/api/report',old,undefined,{'x-quota-token':'synthetic-token'})).status,200);
 const preview=await (await request('/api/account-quota-reset/preview',{reset_at:resetAt},cookie)).json();assert.equal(preview.affected_count,1);
 const input={reset_at:resetAt,preview_token:preview.preview_token,request_id:'synthetic-http-reset-001',confirmation:'全量重置'};
 const response=await request('/api/account-quota-reset/apply',input,cookie);assert.equal(response.status,200);const result=await response.json();assert.equal(result.notification,'failed');
 const state=await (await request('/api/state',undefined,cookie)).json(),account=state.accounts[0];assert.deepEqual(account.windows.map(w=>w.used_percent),[0,0]);assert.equal(account.quota_manual_reset.reset_at,resetAt);assert.equal(account.reset_cards.available_count,3);assert.equal(account.collected_at,old.collected_at);
 assert.equal((await (await request('/api/account-quota-reset/apply',input,cookie)).json()).affected_count,1);
 const newer={...old,collected_at:Math.floor(Date.now()/1000),primary:{used_percent:12,window_minutes:300},secondary:{used_percent:34,window_minutes:10080}};
 assert.equal((await request('/api/report',newer,undefined,{'x-quota-token':'synthetic-token'})).status,200);
 const fresh=(await (await request('/api/state',undefined,cookie)).json()).accounts[0];assert.equal(fresh.quota_manual_reset,undefined);assert.deepEqual(fresh.windows.map(w=>w.used_percent),[12,34]);
 const audit=await (await request('/api/account-quota-reset/status/'+input.request_id,undefined,cookie)).json();assert.equal(audit.affected_count,1);assert.equal(audit.notification,'failed');
});
