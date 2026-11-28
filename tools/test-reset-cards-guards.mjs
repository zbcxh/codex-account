import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {UserAccess} from '../server/user-access.mjs';
import {createUserHttp} from '../server/user-http.mjs';
import {ResetCards} from '../server/reset-cards.mjs';

// 精确验证本功能正文等待点，防止复用其他路由测试掩盖授权遗漏。
for(const reason of ['permission','session','membership','menu','success']){
 test(`重置卡正文后重验：${reason}`,async()=>{
  const db=new DatabaseSync(':memory:');
  try{
   db.exec("CREATE TABLE quota_snapshot(account_id TEXT);CREATE TABLE account_alias(account_id TEXT);CREATE TABLE machine(machine_id INTEGER PRIMARY KEY);INSERT INTO account_alias VALUES('account-a')");
   const access=new UserAccess(db),admin=access.bootstrap({username:'admin',name:'管理员',password:'synthetic-admin-password'});
   const user=access.saveUser(admin.id,{username:'operator',name:'操作员',enabled:true,password:'synthetic-user-password',permissions:['menu.accounts','accounts.edit']});
   access.saveAccountProfile(admin.id,'account-a',{pool:'private',user_ids:[user.id]});
   const {token}=access.login('operator','synthetic-user-password');
   const cards=new ResetCards(db,()=>1000);let entered,resume,response;
   const waiting=new Promise(resolve=>{entered=resolve;}),body=new Promise(resolve=>{resume=resolve;});
   const http=createUserHttp({access,resetCards:cards,legacySecurity:{verifyAdmin:()=>false},source:()=> '127.0.0.1',readBody:()=>{entered();return body;},send:(_res,status)=>{response=status;}});
   const execution=http.wrap(()=>{})({url:'/api/account/account-a/reset-cards',method:'POST',headers:{cookie:`codex_session=${token}`,'x-requested-with':'CodexAccounts'},socket:{}},{setHeader(){}});
   await waiting;
   if(reason==='permission')access.saveUser(admin.id,{...user,permissions:['menu.accounts']});
   if(reason==='session')access.logout(token);
   if(reason==='membership')access.saveAccountProfile(admin.id,'account-a',{pool:'private',user_ids:[admin.id]});
   if(reason==='menu')access.saveMenu(admin.id,{key:'accounts',label:'账号额度',sort_order:10,enabled:false,parent_key:'monitor'});
   resume(JSON.stringify({request_id:'synthetic-request-001',kind:'receive',quantity:2,occurred_at:900}));await execution;
   assert.equal(response,reason==='success'?200:reason==='session'?401:reason==='membership'?404:403);
   assert.equal(cards.describe('account-a').available,reason==='success'?2:0);
  }finally{db.close();}
 });
}

for(const reason of ['demoted','session','success']){
 test(`管理员补录正文后重验：${reason}`,async()=>{
  const db=new DatabaseSync(':memory:');
  try{
   db.exec("CREATE TABLE quota_snapshot(account_id TEXT);CREATE TABLE account_alias(account_id TEXT);CREATE TABLE machine(machine_id INTEGER PRIMARY KEY);INSERT INTO account_alias VALUES('account-a')");
   const access=new UserAccess(db),admin=access.bootstrap({username:'admin',name:'管理员',password:'synthetic-admin-password'});
   const {token}=access.login('admin','synthetic-admin-password');const cards=new ResetCards(db,()=>1000);let entered,resume,response;
   const waiting=new Promise(resolve=>{entered=resolve;}),body=new Promise(resolve=>{resume=resolve;});
   const http=createUserHttp({access,resetCards:cards,legacySecurity:{verifyAdmin:()=>false},source:()=> '127.0.0.1',readBody:()=>{entered();return body;},send:(_res,status)=>{response=status;}});
   const execution=http.wrap(()=>{})({url:'/api/account/account-a/reset-cards/manual',method:'POST',headers:{cookie:`codex_session=${token}`,'x-requested-with':'CodexAccounts'},socket:{}},{setHeader(){}});
   await waiting;
   // 直接在隔离库模拟降权期间仍保留普通编辑与全账号读取，确保管理员身份门禁不可被编辑权替代。
   if(reason==='demoted'){for(const key of ['menu.accounts','accounts.all','accounts.edit'])db.prepare('INSERT OR IGNORE INTO user_permissions VALUES(?,?)').run(admin.id,key);db.prepare('UPDATE users SET is_admin=0 WHERE id=?').run(admin.id);}
   if(reason==='session')access.logout(token);
   resume(JSON.stringify({request_id:'manual-guard-request-001',quantity:2}));await execution;
   assert.equal(response,reason==='success'?200:reason==='session'?401:403);
   assert.equal(cards.describe('account-a').history.length,reason==='success'?1:0);
  }finally{db.close();}
 });
}