import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {signRelease} from './build-ota-release.mjs';
import {verifyManifest} from '../server/ota.mjs';
test('离线签发绑定程序原始摘要与大小且不泄漏私钥',()=>{const {privateKey,publicKey}=crypto.generateKeyPairSync('rsa',{modulusLength:3072});const result=signRelease(Buffer.from('fixture'),privateKey,{release_seq:3,version:'1.2.3',key_id:'fixture',issued_at:100,expires_at:200});const m=verifyManifest(result,publicKey,150,'fixture');assert.equal(m.size,7);assert.equal(m.release_seq,3);assert.equal(Object.keys(result).sort().join(','),'manifest,signature');assert.throws(()=>signRelease(Buffer.alloc(0),privateKey,{release_seq:3,version:'1.2.3',key_id:'fixture',issued_at:100,expires_at:200}));});

test('指定正式公钥时拒绝错误私钥且不生成输出，匹配密钥才签发',()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'quota-sign-cli-'));
  try{
    const correct=crypto.generateKeyPairSync('rsa',{modulusLength:3072}),wrong=crypto.generateKeyPairSync('rsa',{modulusLength:3072});
    fs.writeFileSync(path.join(directory,'private.pem'),correct.privateKey.export({type:'pkcs8',format:'pem'}));
    fs.writeFileSync(path.join(directory,'public.pem'),wrong.publicKey.export({type:'spki',format:'pem'}));
    fs.writeFileSync(path.join(directory,'collector.exe'),'synthetic collector');
    const output=path.join(directory,'release-4');
    const args=['tools/build-ota-release.mjs','--exe',path.join(directory,'collector.exe'),'--private-key',path.join(directory,'private.pem'),'--public-key',path.join(directory,'public.pem'),'--seq','4','--version','1.0.1','--key-id','fixture','--expires-at',String(Math.floor(Date.now()/1000)+3600),'--out',output];
    assert.notEqual(spawnSync(process.execPath,args,{encoding:'utf8'}).status,0);assert.equal(fs.existsSync(output),false);
    fs.writeFileSync(path.join(directory,'public.pem'),correct.publicKey.export({type:'spki',format:'pem'}));
    assert.equal(spawnSync(process.execPath,args,{encoding:'utf8'}).status,0);
    const envelope=JSON.parse(fs.readFileSync(path.join(output,'release.json'),'utf8'));
    assert.equal(verifyManifest(envelope,correct.publicKey,undefined,'fixture').release_seq,4);
    assert.deepEqual(fs.readdirSync(output).sort(),[JSON.parse(envelope.manifest).sha256+'.exe','release.json'].sort());
  }finally{fs.rmSync(directory,{recursive:true,force:true});}
});

test('protocol2 双程序签名固定字段与各自大小绑定',()=>{
 const {privateKey,publicKey}=crypto.generateKeyPairSync('rsa',{modulusLength:3072});const updater=Buffer.from('updater');const metadata={release_seq:5,version:'1.2.3',key_id:'fixture',issued_at:100,expires_at:200};const envelope=signRelease(Buffer.from('collector'),privateKey,metadata,updater);const manifest=verifyManifest(envelope,publicKey,150);assert.equal(manifest.protocol,2);assert.equal(manifest.min_updater,2);assert.equal(manifest.updater_sha256,crypto.createHash('sha256').update(updater).digest('hex'));assert.equal(manifest.updater_size,7);assert.equal(signRelease(Buffer.from('collector'),privateKey,{...metadata,updater}).manifest,envelope.manifest);assert.throws(()=>signRelease(Buffer.from('collector'),privateKey,metadata,Buffer.alloc(0)));
});
