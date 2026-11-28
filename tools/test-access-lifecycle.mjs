import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {UserAccess} from '../server/user-access.mjs';
import {PairingSecurity} from '../server/pairing-security.mjs';

/** 功能：验证限时和永久MCP生命周期不放宽网页会话；参数：测试上下文；返回值：无。 */
test('MCP限时到期与永久撤销，旧会话保持原期限',t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());const access=new UserAccess(db);
 const admin=access.bootstrap({username:'admin',name:'合成管理员',password:'synthetic-admin-password'});
 const end=Math.floor(Date.now()/1000)+60;
 const timed=access.issueMcpToken(admin.id,null,{kind:'timed',expires_at:end});assert.equal(timed.expires_at,end);
 db.prepare("UPDATE user_sessions SET expires_at=0 WHERE kind='mcp'").run();assert.equal(access.authenticateMcp(timed.token),null);
 const permanent=access.issueMcpToken(admin.id,null,{kind:'permanent'});assert.equal(permanent.expires_at,null);assert.equal(access.authenticateMcp(permanent.token).id,admin.id);
 assert.equal(access.authenticate(permanent.token),null);access.revokeMcpTokens(admin.id);assert.equal(access.authenticateMcp(permanent.token),null);
 assert.throws(()=>access.issueMcpToken(admin.id,null,{kind:'timed',expires_at:1}),{publicCode:'bad_mcp_expiry'});
 assert.throws(()=>access.issueMcpToken(admin.id,null,{kind:'permanent',expires_at:end}),{publicCode:'bad_mcp_expiry'});
 const web=access.login('admin','synthetic-admin-password');db.prepare("UPDATE user_sessions SET expires_at=0 WHERE kind='web'").run();assert.equal(access.authenticate(web.token),null);
});

/** 功能：验证配对记录删除保留设备和领取审计并阻断再次接入；参数：测试上下文；返回值：无。 */
test('删除配对记录不删除已接入设备或审计',t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec('CREATE TABLE machine(machine_id INTEGER PRIMARY KEY,client_id TEXT UNIQUE,token TEXT,label TEXT,last_ok_at INTEGER)');
 const security=new PairingSecurity(db,'synthetic-bootstrap'),code=security.createCode({name:'合成邀请',kind:'permanent'});
 security.redeem(code.code,'synthetic-client',null,()=>{db.prepare('INSERT INTO machine VALUES(1,?,?,?,?)').run('synthetic-client','synthetic-token','合成设备',100);return db.prepare('SELECT * FROM machine').get();});
 assert.equal(security.claimedDevices(code.id)[0].label,'合成设备');
 assert.throws(()=>security.removeCode(code.id,'错误名称'),{publicCode:'pairing_confirmation_mismatch'});
 security.removeCode(code.id,'合成邀请');assert.equal(security.listCodes().length,0);assert.equal(db.prepare('SELECT COUNT(*) n FROM machine').get().n,1);assert.equal(db.prepare('SELECT COUNT(*) n FROM pairing_claim').get().n,1);
 assert.equal(db.prepare('SELECT encrypted_code FROM pairing_code').get().encrypted_code,null);
 assert.throws(()=>security.redeem(code.code,'another-client',null,()=>{throw Error('must not register');}),{publicCode:'pairing_code_unavailable'});
});
