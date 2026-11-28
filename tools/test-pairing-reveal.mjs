import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {PairingSecurity} from '../server/pairing-security.mjs';
import net from 'node:net';
import {spawn} from 'node:child_process';

/** 功能：验证加密持久化、重启、轮换、有效期及历史兼容；参数：测试上下文；返回值：无。 */
test('仅有效且有密文的配对码可再次查看，密钥独立保存并跨重启与口令轮换保持', t => {
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'pairing-reveal-'));
 const keyPath=path.join(directory,'pairing.key');
 const db=new DatabaseSync(path.join(directory,'test.sqlite'));
 t.after(()=>{db.close();fs.rmSync(directory,{recursive:true,force:true});});
 let security=new PairingSecurity(db,'synthetic-admin-secret',{keyPath});
 const created=security.createCode({kind:'permanent',name:'合成查看测试'});
 assert.equal(security.revealCode(created.id).code,created.code);
 const row=db.prepare('SELECT * FROM pairing_code WHERE id=?').get(created.id);
 assert.ok(row.encrypted_code);
 assert.ok(!JSON.stringify(row).includes(created.code));
 assert.ok(!JSON.stringify(security.listCodes()).includes(created.code));
 assert.equal(security.listCodes()[0].can_reveal,true);
 security=new PairingSecurity(db,'synthetic-admin-secret',{keyPath});
 security.changeAdmin('synthetic-admin-secret','synthetic-next-secret','synthetic-next-secret');
 assert.equal(security.revealCode(created.id).code,created.code);
 for(const update of [
  {sql:'starts_at=?',value:Math.floor(Date.now()/1000)+100},
  {sql:'expires_at=?',value:Math.floor(Date.now()/1000)},
  {sql:'revoked_at=?',value:1},
 ]) {
  db.prepare(`UPDATE pairing_code SET ${update.sql} WHERE id=?`).run(update.value,created.id);
  assert.throws(()=>security.revealCode(created.id),{publicCode:'pairing_code_unavailable'});
  assert.equal(security.listCodes()[0].can_reveal,false);
  db.prepare('UPDATE pairing_code SET starts_at=0,expires_at=NULL,revoked_at=NULL WHERE id=?').run(created.id);
 }
 const single=security.createCode({kind:'single',name:'单次已用'});
 db.prepare('UPDATE pairing_code SET uses=1 WHERE id=?').run(single.id);
 assert.throws(()=>security.revealCode(single.id),{publicCode:'pairing_code_unavailable'});
 db.prepare('UPDATE pairing_code SET encrypted_code=NULL WHERE id=?').run(created.id);
 assert.throws(()=>security.revealCode(created.id),{publicCode:'pairing_code_not_recoverable'});
 assert.throws(()=>security.revealCode(0),{publicCode:'bad_pairing_id'});
 assert.throws(()=>security.revealCode(99999),{publicCode:'unknown_pairing_code'});
});

/** 功能：验证密钥丢失或密文损坏时拒绝读取，保持配对摘要；参数：测试上下文；返回值：无。 */
test('密钥丢失或密文篡改不会重建密钥或泄露明文',t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'pairing-reveal-key-'));
 const keyPath=path.join(directory,'pairing.key');
 const db=new DatabaseSync(':memory:');
 t.after(()=>{db.close();fs.rmSync(directory,{recursive:true,force:true});});
 let security=new PairingSecurity(db,'synthetic-admin-secret',{keyPath});
 const created=security.createCode({kind:'permanent',name:'损坏测试'});
 const encrypted=db.prepare('SELECT encrypted_code FROM pairing_code WHERE id=?').get(created.id).encrypted_code;
 db.prepare('UPDATE pairing_code SET encrypted_code=? WHERE id=?').run('{"v":1,"data":"tampered"}',created.id);
 assert.throws(()=>security.revealCode(created.id),{publicCode:'pairing_code_not_recoverable'});
 db.prepare('UPDATE pairing_code SET encrypted_code=? WHERE id=?').run(encrypted,created.id);
 fs.unlinkSync(keyPath);
 security=new PairingSecurity(db,'synthetic-admin-secret',{keyPath});
 assert.throws(()=>security.revealCode(created.id),{publicCode:'pairing_code_not_recoverable'});
 assert.equal(fs.existsSync(keyPath),false);
 assert.throws(()=>security.createCode({kind:'permanent',name:'密钥丢失'}),{publicCode:'pairing_code_not_recoverable'});
});

/** 功能：验证旧版仅摘要表的原地兼容升级；参数：测试上下文；返回值：无。 */
test('旧表补充密文列时保持原摘要及有效记录',t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 let security=new PairingSecurity(db,'synthetic-legacy-admin');
 const created=security.createCode({kind:'permanent',name:'历史摘要'});
 const digest=db.prepare('SELECT digest FROM pairing_code WHERE id=?').get(created.id).digest;
 db.exec('ALTER TABLE pairing_code DROP COLUMN encrypted_code');
 security=new PairingSecurity(db,'synthetic-legacy-admin');
 assert.equal(db.prepare('SELECT digest FROM pairing_code WHERE id=?').get(created.id).digest,digest);
 assert.equal(security.listCodes()[0].status,'active');
 assert.equal(security.listCodes()[0].can_reveal,false);
 assert.throws(()=>security.revealCode(created.id),{publicCode:'pairing_code_not_recoverable'});
});

/** 功能：验证真实HTTP路由的鉴权、缓存限制和撤销行为；参数：测试上下文；返回值：异步完成，仅创建临时程序副本与合成空库。 */
test('隔离HTTP查看接口只向管理员返回有效配对码',async t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'pairing-reveal-http-'));
 const serverDir=path.join(directory,'server');fs.mkdirSync(serverDir);
 fs.mkdirSync(path.join(directory,'web/dist'),{recursive:true});
 fs.writeFileSync(path.join(directory,'web/dist/index.html'),'<div id="app"></div>');
 const repositoryServer=new URL('../server/',import.meta.url);
 // 只复制程序和表结构，避免启动测试时读取正式配置、通知地址或业务数据。
 for(const name of fs.readdirSync(repositoryServer))if(name.endsWith('.mjs')||name==='schema.sql')fs.copyFileSync(new URL(name,repositoryServer),path.join(serverDir,name));
 const listener=net.createServer();await new Promise(resolve=>listener.listen(0,'127.0.0.1',resolve));
 const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));
 const child=spawn(process.execPath,[path.join(serverDir,'server.mjs'),'--host','127.0.0.1','--port',String(port),'--db',path.join(directory,'synthetic.sqlite3'),'--bootstrap','synthetic-http-admin'],{stdio:['ignore','ignore','pipe']});
 let startupError='';child.stderr.on('data',chunk=>{startupError+=chunk.toString();});
 const exited=new Promise(resolve=>child.once('exit',resolve));
 t.after(async()=>{child.kill();await exited;fs.rmSync(directory,{recursive:true,force:true});});
 /** 功能：发送隔离管理请求；参数：路由、正文及合成口令；返回值：HTTP响应。 */
 const request=(route,body={},key='synthetic-http-admin')=>fetch(`http://127.0.0.1:${port}${route}`,{method:'POST',headers:{'content-type':'application/json','x-quota-bootstrap':key},body:JSON.stringify(body),signal:AbortSignal.timeout(5000)});
 let ready=false;
 // 有界等待仅针对本测试子进程，不启动或探测正式服务。
 for(let i=0;i<100;i++){try{if((await request('/api/pairing-codes/list')).ok){ready=true;break;}}catch{}await new Promise(resolve=>setTimeout(resolve,50));}
 assert.ok(ready,'临时服务未就绪：'+startupError);
 const created=await (await request('/api/pairing-codes',{name:'合成HTTP测试',kind:'permanent'})).json();
 const route=`/api/pairing-codes/${created.id}/reveal`;
 assert.equal((await request(route,{},'wrong')).status,403);
 assert.equal((await request(route,{},created.code)).status,403);
 assert.equal((await fetch(`http://127.0.0.1:${port}${route}`)).status,404);
 const revealed=await request(route);
 assert.equal(revealed.status,200);assert.equal(revealed.headers.get('cache-control'),'no-store');
 assert.equal((await revealed.json()).code,created.code);
 const listed=await (await request('/api/pairing-codes/list')).json();
 assert.equal(listed.codes[0].can_reveal,true);assert.ok(!JSON.stringify(listed).includes(created.code));
 assert.equal((await request(`/api/pairing-codes/${created.id}/revoke`)).status,200);
 assert.equal((await request(route)).status,409);
});
