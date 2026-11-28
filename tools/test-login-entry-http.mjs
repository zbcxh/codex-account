import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';

/** 功能：验证默认 Vue 入口在真实代理来源下可登录且不放行业务数据；参数：测试上下文；返回值：异步完成，仅访问临时服务与合成授权码。 */
test('无版本选择器时外部来源可读取登录静态资源但不能匿名读取业务API',async t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'quota-login-entry-'));
 fs.mkdirSync(path.join(directory,'server'));fs.mkdirSync(path.join(directory,'web/dist/assets'),{recursive:true});
 fs.writeFileSync(path.join(directory,'web/dist/index.html'),'<div id="app">synthetic-login</div>');
 fs.writeFileSync(path.join(directory,'web/dist/assets/login.js'),'globalThis.syntheticLogin=true;');
 // 只复制程序和结构，保留默认读取闸门来覆盖正式反向代理场景，不带入真实配置。
 const source=new URL('../server/',import.meta.url);
 for(const name of fs.readdirSync(source))if(name.endsWith('.mjs')||name==='schema.sql')fs.copyFileSync(new URL(name,source),path.join(directory,'server',name));
 const listener=net.createServer();await new Promise(resolve=>listener.listen(0,'127.0.0.1',resolve));const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));
 const child=spawn(process.execPath,[path.join(directory,'server/server.mjs'),'--host','127.0.0.1','--port',String(port),'--trust-loopback-proxy','--db',path.join(directory,'synthetic.sqlite3'),'--bootstrap','synthetic-login-code'],{stdio:['ignore','ignore','pipe']});
 let errors='';child.stderr.on('data',chunk=>{errors+=chunk;});const exited=new Promise(resolve=>child.once('exit',resolve));
 t.after(async()=>{child.kill();await exited;fs.rmSync(directory,{recursive:true,force:true});});
 /** 功能：模拟本机代理覆盖的外部HTTPS请求；参数：路径、可选JSON正文及会话；返回值：响应Promise。 */
 function request(route,body,cookie){return fetch(`http://127.0.0.1:${port}${route}`,{method:body===undefined?'GET':'POST',headers:{'x-quota-client-ip':'203.0.113.42','x-forwarded-proto':'https','x-requested-with':'CodexAccounts','content-type':'application/json',...(cookie?{cookie}:{})},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(5000)});}
 let ready=false;
 // 等待的仅为本次测试子进程，失败输出只含合成环境错误。
 for(let i=0;i<100;i++){try{if((await request('/api/auth/session')).status===200){ready=true;break;}}catch{}await new Promise(resolve=>setTimeout(resolve,30));}
 assert.ok(ready,errors);
 assert.equal((await request('/')).status,200);
 assert.equal((await request('/assets/login.js')).status,200);
 assert.equal((await request('/api/state')).status,403);
 const login=await request('/api/auth/login',{username:'admin',password:'synthetic-login-code'});assert.equal(login.status,200);assert.equal((await login.json()).user.id,0);
 const cookie=login.headers.get('set-cookie').split(';')[0];assert.ok(login.headers.get('set-cookie').includes('Secure'));
 assert.equal((await request('/')).status,200);
 assert.equal((await request('/assets/login.js')).status,200);
 assert.equal((await request('/api/state')).status,401);
 assert.equal((await request('/api/state',undefined,cookie)).status,200);
 assert.equal((await request('/api/users')).status,401);
});
