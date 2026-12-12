import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {UserAccess} from '../server/user-access.mjs';
import {createUserHttp} from '../server/user-http.mjs';

// 正文等待期间撤销管理员身份或会话必须零写入、零推送，普通账号编辑权不能代替系统管理员。
for(const scenario of ['demoted','session','success','csrf','ordinary']){
 test(`全量重置入口管理员及正文后鉴权：${scenario}`,async()=>{
  const db=new DatabaseSync(':memory:');try{
   db.exec('CREATE TABLE machine(machine_id INTEGER PRIMARY KEY)');
   const access=new UserAccess(db),admin=access.bootstrap({username:'admin',name:'管理员',password:'synthetic-admin-password'});
   access.saveUser(admin.id,{username:'ordinary',name:'普通人员',enabled:true,password:'synthetic-user-password',permissions:['menu.accounts','accounts.edit']});
   const {token}=access.login(scenario==='ordinary'?'ordinary':'admin',scenario==='ordinary'?'synthetic-user-password':'synthetic-admin-password');
   let entered,resume,status,writes=0,sends=0;
   const waiting=new Promise(resolve=>{entered=resolve;}),body=new Promise(resolve=>{resume=resolve;});
   const http=createUserHttp({access,quotaReset:{apply(){writes++;return {request_id:'synthetic'};},async notify(){sends++;return {notification:'sent'};}},sendQuotaReset:async()=>true,legacySecurity:{verifyAdmin:()=>false},source:()=> '127.0.0.1',readBody:()=>{entered();return body;},send:(_res,code)=>{status=code;}});
   const execution=http.wrap(()=>{status=404;})({url:'/api/account-quota-reset/apply',method:'POST',headers:{cookie:`codex_session=${token}`,...(scenario==='csrf'?{}:{'x-requested-with':'CodexAccounts'})},socket:{}},{setHeader(){}});
   if(!['csrf','ordinary'].includes(scenario)){
    await waiting;
    if(scenario==='demoted')db.prepare('UPDATE users SET is_admin=0 WHERE id=?').run(admin.id);
    if(scenario==='session')access.logout(token);
    resume('{}');
   }
   await execution;assert.equal(status,scenario==='success'?200:scenario==='session'?401:403);assert.equal(writes,scenario==='success'?1:0);assert.equal(sends,writes);
  }finally{db.close();}
 });
}
