import {CollectorRecovery} from './collector-recovery.mjs';
import {OtaPollingConfig} from './ota-polling.mjs';
import crypto from 'node:crypto';

const fields=['protocol','release_seq','version','platform','min_updater','filename','sha256','size','issued_at','expires_at','key_id'];
const stages=['pending','downloaded','verified','waiting_exit','replaced','checking','installed'];
const terminal=['installed','failed','rolled_back'];
/** 功能：按 JSON 词法读取平面清单，拒绝转义后的重复键；参数：已验签的文本；返回值：唯一字段对象。 */
function parseManifest(text){
  let value;
  try{value=JSON.parse(text);}catch{throw Error('bad_manifest');}
  if(!value||Array.isArray(value)||typeof value!=='object')throw Error('bad_manifest');
  // 整个字符串一次匹配，避免把字符串内容中的冒号或转义引号误识别为字段。
  const token=/\s*("(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?|true|false|null|[{}:,])/y;
  const tokens=[];let position=0;
  while(position<text.length){
    if(/^[\x20\t\r\n]*$/.test(text.slice(position)))break;
    token.lastIndex=position;const match=token.exec(text);
    if(!match)throw Error('bad_manifest');tokens.push(match[1]);position=token.lastIndex;
  }
  // 限定平面字段且逐项计数，避免 JSON.parse 静默覆盖重复属性；转义键同样被解码核对。
  const keys=[];
  if(tokens.shift()!=='{'||tokens.pop()!=='}')throw Error('bad_manifest');
  // 只接受键、冒号、标量、逗号的固定序列；任何嵌套或额外字段均失败关闭。
  for(let index=0;index<tokens.length;index+=4){
    if(!tokens[index]?.startsWith('"')||tokens[index+1]!==':'||!tokens[index+2]||['{','}',':',','].includes(tokens[index+2])||(index+3<tokens.length&&tokens[index+3]!==','))throw Error('bad_manifest');
    // 与C#客户端使用同一整数词法，避免服务端接受客户端永远无法解析的签名版本。
    if(!tokens[index+2].startsWith('"')&&!/^(0|[1-9][0-9]*)$/.test(tokens[index+2]))throw Error('bad_manifest');
    keys.push(JSON.parse(tokens[index]));
  }
  const expected=value.protocol===2?[...fields,'updater_filename','updater_sha256','updater_size']:fields;
  if(tokens.length!==expected.length*4-1||keys.length!==expected.length||new Set(keys).size!==expected.length||expected.some(name=>!Object.hasOwn(value,name))||Object.keys(value).length!==expected.length)throw Error('bad_manifest');
  return value;
}
/** 功能：验签并严格解析平面发布清单；参数：原始信封、公钥、Unix秒与可选固定密钥ID；返回值：已验证清单，异常时拒绝。 */
export function verifyManifest(envelope,key,now=Math.floor(Date.now()/1000),expectedKeyId=null){
  if(typeof envelope?.manifest!=='string'||Buffer.byteLength(envelope.manifest)>4096||typeof envelope.signature!=='string')throw Error('bad_manifest');
  // RSA-3072 签名固定为384字节，标准 Base64 恰为512字符；拒绝宽松解码吞掉的杂字符。
  if(!/^[A-Za-z0-9+/]{512}$/.test(envelope.signature)||!Number.isSafeInteger(now))throw Error('bad_signature');
  const publicKey=crypto.createPublicKey(key.type==='public'?key.export({type:'spki',format:'pem'}):key);
  if(publicKey.asymmetricKeyType!=='rsa'||publicKey.asymmetricKeyDetails.modulusLength!==3072||!crypto.verify('RSA-SHA256',Buffer.from(envelope.manifest),{key:publicKey,padding:crypto.constants.RSA_PKCS1_PADDING},Buffer.from(envelope.signature,'base64')))throw Error('bad_signature');
  const value=parseManifest(envelope.manifest);
  for(const name of ['protocol','release_seq','min_updater','size','issued_at','expires_at'])if(!Number.isSafeInteger(value[name]))throw Error('bad_manifest');
  if(![1,2].includes(value.protocol)||value.release_seq<1||value.min_updater!==value.protocol||value.size<1||value.size>20*1024*1024||value.platform!=='win-x64'||value.filename!=='CodexQuotaCollector.exe'||typeof value.sha256!=='string'||!/^[a-f0-9]{64}$/.test(value.sha256)||typeof value.version!=='string'||!/^[0-9]+\.[0-9]+\.[0-9]+$/.test(value.version)||typeof value.key_id!=='string'||!/^[a-zA-Z0-9_-]{1,64}$/.test(value.key_id)||value.issued_at>now+120||value.issued_at<0||value.expires_at<=now||value.expires_at<=value.issued_at)throw Error('bad_manifest');
  if(value.protocol===2&&(value.updater_filename!=='CodexQuotaUpdater.exe'||!Number.isSafeInteger(value.updater_size)||value.updater_size<1||value.updater_size>20*1024*1024||typeof value.updater_sha256!=='string'||!/^[a-f0-9]{64}$/.test(value.updater_sha256)))throw Error('bad_manifest');
  if(expectedKeyId!==null&&value.key_id!==expectedKeyId)throw Error('bad_key_id');
  return value;
}

/** 功能：维护可信发布、设备能力及定向任务；参数：SQLite连接和时钟；返回值：领域实例。 */
export class Ota{
  /** 功能：初始化独立持久表；参数：连接与Unix秒时钟；返回值：实例。 */
  constructor(db,clock=()=>Math.floor(Date.now()/1000)){
    this.db=db;this.clock=clock;this.polling=new OtaPollingConfig(db);
    // 独立扩展表兼容旧库及旧客户端，不改变既有七列任务的插入契约。
    db.exec(`CREATE TABLE IF NOT EXISTS ota_bundle_runtime_confirmation(job_id TEXT PRIMARY KEY,machine_id INTEGER NOT NULL,client_id TEXT NOT NULL,seq INTEGER NOT NULL,updater_version TEXT NOT NULL,updater_sha256 TEXT NOT NULL,reported_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS ota_bundle_capability(machine_id INTEGER PRIMARY KEY,client_id TEXT NOT NULL,bundle_protocol INTEGER NOT NULL,updater_version TEXT,updater_sha256 TEXT,updater_reported_at INTEGER);
      CREATE TABLE IF NOT EXISTS ota_recovery_capability(machine_id INTEGER PRIMARY KEY,client_id TEXT NOT NULL,independent_poll INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS ota_recovery_job(job_id TEXT PRIMARY KEY,recover INTEGER NOT NULL CHECK(recover=1));`);
    db.exec(`CREATE TABLE IF NOT EXISTS ota_release(seq INTEGER PRIMARY KEY,key_id TEXT NOT NULL,envelope TEXT NOT NULL,manifest TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS ota_capability(machine_id INTEGER PRIMARY KEY,client_id TEXT NOT NULL,seq INTEGER NOT NULL,key_id TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS ota_job(job_id TEXT PRIMARY KEY,machine_id INTEGER NOT NULL,client_id TEXT NOT NULL,seq INTEGER NOT NULL,state TEXT NOT NULL,error TEXT,updated_at INTEGER NOT NULL);
      CREATE UNIQUE INDEX IF NOT EXISTS ota_one_active ON ota_job(machine_id) WHERE state NOT IN ('installed','failed','rolled_back');`);
    this.recovery=new CollectorRecovery(db,clock);
  }
  /** 功能：登记已验签发布；参数：信封、固定公钥与可选固定密钥ID，信封可带合成bytes及updater_bytes；返回值：清单。 */
  publish(envelope,key,expectedKeyId=null){
    const manifest=verifyManifest(envelope,key,this.clock(),expectedKeyId);
    if(envelope.bytes!==undefined&&(!Buffer.isBuffer(envelope.bytes)||envelope.bytes.length!==manifest.size||crypto.createHash('sha256').update(envelope.bytes).digest('hex')!==manifest.sha256))throw Error('bad_artifact');
    if(manifest.protocol===2&&envelope.updater_bytes!==undefined&&(!Buffer.isBuffer(envelope.updater_bytes)||envelope.updater_bytes.length!==manifest.updater_size||crypto.createHash('sha256').update(envelope.updater_bytes).digest('hex')!==manifest.updater_sha256))throw Error('bad_artifact');
    const encoded=JSON.stringify({manifest:envelope.manifest,signature:envelope.signature});
    const existing=this.db.prepare('SELECT envelope FROM ota_release WHERE seq=?').get(manifest.release_seq);
    if(existing){if(existing.envelope!==encoded)throw Error('release_conflict');return manifest;}
    const highest=this.db.prepare('SELECT MAX(seq) AS seq FROM ota_release').get().seq;
    if(highest!==null&&manifest.release_seq<=highest)throw Error('release_seq_not_increasing');
    this.db.prepare('INSERT INTO ota_release VALUES(?,?,?,?)').run(manifest.release_seq,manifest.key_id,encoded,JSON.stringify(manifest));return manifest;
  }
  /** 功能：记录当前设备可信能力，不降低已接受序号；参数：设备ID、身份、能力（可选independent_poll=1表示独立领取恢复支持，bundle_protocol=2须来自独立领取）；返回值：无，不更新额度心跳。 */
  capability(id,client,cap){
    if(!Number.isSafeInteger(id)||id<1||typeof client!=='string'||!client||cap?.protocol!==1||!Number.isSafeInteger(cap.release_seq)||cap.release_seq<0||typeof cap.key_id!=='string'||!/^[a-zA-Z0-9_-]{1,64}$/.test(cap.key_id))throw Error('bad_ota_capability');
    if(cap.independent_poll!==undefined&&cap.independent_poll!==1)throw Error('bad_ota_capability');
    if(cap.bundle_protocol!==undefined&&(cap.bundle_protocol!==2||cap.independent_poll!==1))throw Error('bad_ota_capability');
    const existing=this.db.prepare('SELECT * FROM ota_capability WHERE machine_id=?').get(id);
    // V1不接受设备报告静默轮换信任根或身份；轮换须走后续可信安装协议。
    if(existing&&(existing.client_id!==client||existing.key_id!==cap.key_id))throw Error('ota_capability_conflict');
    this.db.prepare('INSERT INTO ota_capability VALUES(?,?,?,?) ON CONFLICT(machine_id) DO UPDATE SET seq=MAX(seq,excluded.seq)').run(id,client,cap.release_seq,cap.key_id);
    if(cap.independent_poll===1)this.db.prepare('INSERT INTO ota_recovery_capability VALUES(?,?,1) ON CONFLICT(machine_id) DO UPDATE SET client_id=excluded.client_id,independent_poll=1').run(id,client);
    if(cap.bundle_protocol===2)this.db.prepare('INSERT INTO ota_bundle_capability(machine_id,client_id,bundle_protocol) VALUES(?,?,2) ON CONFLICT(machine_id) DO UPDATE SET client_id=excluded.client_id,bundle_protocol=2').run(id,client);
    // 更高序号表示已通过其他可信安装完成更新，旧目标不能再领取或占据活动槽位。
    this.db.prepare("UPDATE ota_job SET state='failed',error='release_superseded',updated_at=? WHERE machine_id=? AND client_id=? AND seq<? AND state NOT IN ('installed','failed','rolled_back')").run(this.clock(),id,client,cap.release_seq);
  }
  /** 功能：记录独立升级器本轮真实运行身份；参数：设备、身份、能力及安装身份；返回值：无，不更新额度心跳。 */
  observeRuntime(id,client,cap,installed){
    if(cap?.independent_poll!==1||cap?.bundle_protocol!==2||installed?.bundle_protocol!==2)return;
    if(typeof installed.updater_version!=='string'||!/^\d+\.\d+\.\d+$/.test(installed.updater_version)||typeof installed.updater_sha256!=='string'||!/^[a-f0-9]{64}$/.test(installed.updater_sha256))throw Error('bad_ota_runtime');
    this.db.prepare('UPDATE ota_bundle_capability SET updater_version=?,updater_sha256=?,updater_reported_at=? WHERE machine_id=? AND client_id=?').run(installed.updater_version,installed.updater_sha256,this.clock(),id,client);
    // 当前运行身份可以继续升级，但每个任务只保留安装之后匹配目标的首次证据，防止历史成功随版本切换丢失。
    const observedAt=this.clock();
    for(const job of this.db.prepare("SELECT j.*,r.manifest FROM ota_job j JOIN ota_release r ON r.seq=j.seq JOIN ota_capability c ON c.machine_id=j.machine_id AND c.client_id=j.client_id AND c.key_id=r.key_id WHERE j.machine_id=? AND j.client_id=? AND j.state='installed' AND j.updated_at<?").all(id,client,observedAt)){
      const manifest=JSON.parse(job.manifest);
      if(manifest.protocol===2&&manifest.version===installed.updater_version&&manifest.updater_sha256===installed.updater_sha256)this.db.prepare('INSERT OR IGNORE INTO ota_bundle_runtime_confirmation VALUES(?,?,?,?,?,?,?)').run(job.job_id,id,client,job.seq,installed.updater_version,installed.updater_sha256,observedAt);
    }
  }
  /** 功能：终结尚未验签且已过期的任务以释放活动槽位；参数：设备ID；返回值：无。 */
  expire(id){
    const jobs=this.db.prepare("SELECT job_id,seq FROM ota_job WHERE machine_id=? AND state IN ('pending','downloaded')").all(id);
    // 已验签后可能正在本机恢复，不能仅凭发布过期解除其互斥或抹掉恢复证据。
    for(const job of jobs){const release=this.db.prepare('SELECT manifest FROM ota_release WHERE seq=?').get(job.seq);if(!release||JSON.parse(release.manifest).expires_at<=this.clock())this.db.prepare("UPDATE ota_job SET state='failed',error='manifest_expired',updated_at=? WHERE job_id=?").run(this.clock(),job.job_id);}
  }
  /** 功能：创建单设备幂等升级任务；参数：设备ID、身份、目标序号、显式恢复布尔值（缺省false）；返回值：含recover的任务。 */
  create(id,client,seq,recover=false){
    if(typeof recover!=='boolean')throw Error('bad_ota_request');
    if(!Number.isSafeInteger(seq)||seq<1)throw Error('ota_not_eligible');
    this.expire(id);
    this.recovery.expire(id);
    if(this.db.prepare("SELECT 1 FROM collector_recovery_command WHERE machine_id=? AND state='pending'").get(id))throw Error('recovery_busy');
    if(recover&&!this.db.prepare('SELECT 1 FROM ota_recovery_capability WHERE machine_id=? AND client_id=? AND independent_poll=1').get(id,client))throw Error('ota_recovery_not_supported');
    const cap=this.db.prepare('SELECT * FROM ota_capability WHERE machine_id=? AND client_id=?').get(id,client);
    const release=this.db.prepare('SELECT * FROM ota_release WHERE seq=?').get(seq);
    if(!cap||!release||cap.key_id!==release.key_id)throw Error('ota_not_eligible');
    if(JSON.parse(release.manifest).protocol===2&&!this.db.prepare('SELECT 1 FROM ota_bundle_capability WHERE machine_id=? AND client_id=? AND bundle_protocol=2').get(id,client))throw Error('ota_bundle_not_supported');
    const old=this.db.prepare("SELECT * FROM ota_job WHERE machine_id=? AND state NOT IN ('installed','failed','rolled_back')").get(id);
    // 幂等查询先于最高序号检查：verified确认会提升序号，但相同活动任务仍须可重复创建查询。
    if(old){const oldRecover=Boolean(this.db.prepare('SELECT recover FROM ota_recovery_job WHERE job_id=?').get(old.job_id));if(old.seq!==seq||old.client_id!==client||oldRecover!==recover)throw Error('ota_busy');return {...old,recover:Number(oldRecover)};}
    if(seq<=cap.seq||JSON.parse(release.manifest).expires_at<=this.clock())throw Error('ota_not_eligible');
    const job={job_id:crypto.randomUUID(),machine_id:id,client_id:client,seq,state:'pending',error:null,updated_at:this.clock()};this.db.exec('BEGIN IMMEDIATE');try{this.db.prepare('INSERT INTO ota_job VALUES(?,?,?,?,?,?,?)').run(...Object.values(job));if(recover)this.db.prepare('INSERT INTO ota_recovery_job VALUES(?,1)').run(job.job_id);this.db.exec('COMMIT');}catch(error){this.db.exec('ROLLBACK');throw error;}return {...job,recover:Number(recover)};
  }
  /** 功能：按本机程序身份返回对应可信发布供客户端验签同步；参数：能力和已安装采集器版本及SHA256，双程序另含bundle_protocol及升级器版本摘要；返回值：更高序号的签名信封或null，不创建任务或改写接受序号。 */
  installedRelease(cap,installed){
    if(!installed||typeof installed.version!=='string'||typeof installed.sha256!=='string'||!/^[a-f0-9]{64}$/.test(installed.sha256))return null;
    // 版本相同可能有不同构建，必须连同摘要和固定公钥匹配，不能仅凭版本号提高防降级记录。
    for(const row of this.db.prepare('SELECT manifest,envelope FROM ota_release WHERE key_id=? AND seq>? ORDER BY seq DESC').all(cap.key_id,cap.release_seq)){
      const manifest=JSON.parse(row.manifest);
      if(manifest.version===installed.version&&manifest.sha256===installed.sha256&&(manifest.protocol===1||(installed.bundle_protocol===2&&installed.updater_version===manifest.version&&installed.updater_sha256===manifest.updater_sha256)))return JSON.parse(row.envelope);
    }
    return null;
  }
  /** 功能：领取本设备当前任务，终态不重放；参数：设备ID、身份、是否独立领取（缺省false）及本次双程序协议（缺省0）；返回值：含recover的任务信封或null。 */
  claim(id,client,independent=false,bundleProtocol=0){
    this.expire(id);
    const job=this.db.prepare("SELECT j.* FROM ota_job j JOIN ota_capability c ON c.machine_id=j.machine_id AND c.client_id=j.client_id JOIN ota_release r ON r.seq=j.seq AND r.key_id=c.key_id WHERE j.machine_id=? AND j.client_id=? AND j.state NOT IN ('installed','failed','rolled_back')").get(id,client);
    if(!job)return null;job.recover=this.db.prepare('SELECT recover FROM ota_recovery_job WHERE job_id=?').get(job.job_id)?.recover??0;if(job.recover&&!independent)return null;const r=this.db.prepare('SELECT envelope,manifest FROM ota_release WHERE seq=?').get(job.seq);
    if(JSON.parse(r.manifest).expires_at<=this.clock()||(JSON.parse(r.manifest).protocol===2&&(!independent||bundleProtocol!==2)))return null;
    return {...job,...JSON.parse(r.envelope),download_path:'/api/client/ota/download/'+job.job_id};
  }
  /** 功能：授权下载本设备活动任务的固定产物；参数：已鉴权设备、身份与任务ID；返回值：任务和原始签名信封，文件读取由接口层按摘要进行。 */
  download(id,client,jobId){
    const task=this.claim(id,client,true,2);
    if(!task||task.job_id!==jobId)throw Error('ota_download_not_allowed');return task;
  }
  /** 功能：单调确认本设备任务，保留最高接受序号；参数：设备、身份、任务ID、阶段和安全错误码；返回值：无。 */
  ack(id,client,jobId,state,error=null){
    if((!stages.includes(state)&&!terminal.includes(state))||(error!==null&&(typeof error!=='string'||!/^[a-z_]{1,64}$/.test(error))))throw Error('bad_ota_ack');
    this.db.exec('BEGIN IMMEDIATE');
    try{
      // 在同一写事务内重新核对归属、信任根与前态，避免多个服务连接覆盖终态。
      const job=this.db.prepare('SELECT j.* FROM ota_job j JOIN ota_capability c ON c.machine_id=j.machine_id AND c.client_id=j.client_id JOIN ota_release r ON r.seq=j.seq AND r.key_id=c.key_id WHERE j.job_id=? AND j.machine_id=? AND j.client_id=?').get(jobId,id,client);
      if(!job)throw Error('bad_ota_ack');
      if(job.state!==state){
        if(terminal.includes(job.state)||(!terminal.includes(state)&&stages.indexOf(state)<stages.indexOf(job.state)))throw Error('stale_ota_ack');
        this.db.prepare('UPDATE ota_job SET state=?,error=?,updated_at=? WHERE job_id=?').run(state,error,this.clock(),jobId);
        if(stages.indexOf(state)>=stages.indexOf('verified')||state==='rolled_back')this.db.prepare('UPDATE ota_capability SET seq=MAX(seq,?) WHERE machine_id=? AND client_id=?').run(job.seq,id,client);
      }
      this.db.exec('COMMIT');
    }catch(e){this.db.exec('ROLLBACK');throw e;}
  }
  /** 功能：读取管理员可见发布与任务；参数：confirmReports是否联查完整服务的成功快照；返回值：任务recover及能力independent_poll为0/1、bundle_protocol为0或2、升级器版本摘要及updater_reported_at为Unix秒或null，polling_policy及每台polling_config分离期望实际分钟，success_reported_at为安装后匹配版本及摘要的首次上报Unix秒或null，不改变客户端阶段。 */
  list(confirmReports=false){
    const releases=this.db.prepare('SELECT manifest FROM ota_release ORDER BY seq DESC').all().map(row=>JSON.parse(row.manifest));
    const jobs=this.db.prepare('SELECT j.*,COALESCE(r.recover,0) AS recover FROM ota_job j LEFT JOIN ota_recovery_job r USING(job_id) ORDER BY updated_at DESC LIMIT 200').all();
    // 只接受安装确认后的真实采集，排除历史补传、未来时间及设备身份变化；成功证据保留在历史快照中，不依赖当前在线状态。
    if(confirmReports)for(const job of jobs){
      const release=releases.find(item=>item.release_seq===job.seq);
      job.success_reported_at=job.state==='installed'&&release?this.db.prepare(`SELECT MIN(q.reported_at) AS at FROM quota_snapshot q JOIN machine m ON m.machine_id=q.machine_id
        WHERE q.machine_id=? AND m.client_id=? AND q.collector_version=? AND q.collector_sha256=?
        AND q.reported_at>? AND q.collected_at>? AND q.reported_at<=? AND q.collected_at<=?`).get(job.machine_id,job.client_id,release.version,release.sha256,job.updated_at,job.updated_at,this.clock(),this.clock()).at:null;
    }
    // 双程序成功必须同时拥有安装之后的目标升级器运行证据，历史运行确认不能复用。
    if(confirmReports)for(const job of jobs){
      const release=releases.find(item=>item.release_seq===job.seq);
      if(release?.protocol===2){
        const confirmation=this.db.prepare('SELECT reported_at FROM ota_bundle_runtime_confirmation WHERE job_id=? AND machine_id=? AND client_id=? AND seq=? AND updater_version=? AND updater_sha256=? AND reported_at>? AND reported_at<=?').get(job.job_id,job.machine_id,job.client_id,job.seq,release.version,release.updater_sha256,job.updated_at,this.clock());
        job.updater_reported_at=confirmation?.reported_at??null;
        if(!job.updater_reported_at)job.success_reported_at=null;
      }
    }
    return {...this.recovery.list(),releases,jobs,polling_policy:this.polling.policy(),capabilities:this.db.prepare('SELECT c.*,COALESCE(r.independent_poll,0) AS independent_poll,COALESCE(b.bundle_protocol,0) AS bundle_protocol,b.updater_version,b.updater_sha256,b.updater_reported_at FROM ota_capability c LEFT JOIN ota_recovery_capability r ON r.machine_id=c.machine_id AND r.client_id=c.client_id LEFT JOIN ota_bundle_capability b ON b.machine_id=c.machine_id AND b.client_id=c.client_id').all().map(cap=>({...cap,polling_config:this.polling.describe(cap.machine_id)}))};
  }
}
