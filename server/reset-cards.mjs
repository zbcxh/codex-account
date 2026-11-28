/** 功能：抛出不含敏感内容的重置卡错误；参数：错误码、状态；返回值：无。 */
function reject(code,status=400){throw Object.assign(new Error(code),{publicCode:code,status});}

/** 功能：持久记录官方重置卡采集结果及兼容人工流水；参数：数据库及秒时钟；返回值：领域实例，不修改额度快照。 */
export class ResetCards{
 /** 功能：初始化独立表及查询；参数：db、clock；返回值：实例。 */
 constructor(db,clock=()=>Math.floor(Date.now()/1000)){
  this.db=db;this.clock=clock;
  db.exec(`CREATE TABLE IF NOT EXISTS reset_card_batches(id INTEGER PRIMARY KEY AUTOINCREMENT,account_id TEXT NOT NULL,quantity INTEGER NOT NULL,remaining INTEGER NOT NULL,received_at INTEGER NOT NULL,expires_at INTEGER,note TEXT NOT NULL);
   CREATE INDEX IF NOT EXISTS reset_card_account ON reset_card_batches(account_id);
   CREATE TABLE IF NOT EXISTS reset_card_events(id INTEGER PRIMARY KEY AUTOINCREMENT,account_id TEXT NOT NULL,request_id TEXT NOT NULL,signature TEXT NOT NULL,batch_id INTEGER NOT NULL,kind TEXT NOT NULL,quantity INTEGER NOT NULL,occurred_at INTEGER NOT NULL,recorded_at INTEGER NOT NULL,actor_id INTEGER NOT NULL,note TEXT NOT NULL,UNIQUE(account_id,request_id));`);
  db.exec(`CREATE TABLE IF NOT EXISTS reset_card_official(account_id TEXT PRIMARY KEY,report_id TEXT NOT NULL,collected_at INTEGER NOT NULL,reported_at INTEGER NOT NULL,payload_json TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS reset_card_manual_pending(batch_id INTEGER PRIMARY KEY REFERENCES reset_card_batches(id),reconciled_at INTEGER);
   CREATE TABLE IF NOT EXISTS reset_card_catalog(account_id TEXT NOT NULL,card_id TEXT NOT NULL,status TEXT NOT NULL,granted_at INTEGER NOT NULL,expires_at INTEGER,title TEXT,first_seen_at INTEGER NOT NULL,last_seen_at INTEGER NOT NULL,PRIMARY KEY(account_id,card_id));`);
 }
 /** 功能：严格校验采集器官方重置卡快照；参数：可缺省或为空的自动字段；返回值：白名单对象或null，未知不补零。 */
 validateObservation(value){
  if(value==null)return null;
  if(typeof value!=='object'||Array.isArray(value)||!Number.isSafeInteger(value.available_count)||value.available_count<0||value.available_count>1000000||!(value.credits===null||Array.isArray(value.credits))||(value.credits?.length??0)>64)reject('bad_reset_card_observation');
  const ids=new Set();
  // 明细可能被官方截断或不提供，数量只能来自available_count，不能用列表长度替代。
  const credits=value.credits===null?null:value.credits.map(c=>{
   if(!c||typeof c.card_id!=='string'||!(/^[a-f0-9]{64}$/).test(c.card_id)||ids.has(c.card_id)||!['available','redeeming','redeemed','unknown'].includes(c.status)||!Number.isSafeInteger(c.granted_at)||c.granted_at<0||c.granted_at>253402300799||(c.expires_at!==null&&(!Number.isSafeInteger(c.expires_at)||c.expires_at<c.granted_at||c.expires_at>253402300799))||(c.title!==null&&(typeof c.title!=='string'||c.title.length>128)))reject('bad_reset_card_observation');
   ids.add(c.card_id);return {card_id:c.card_id,status:c.status,granted_at:c.granted_at,expires_at:c.expires_at,title:c.title};
  });
  return {available_count:value.available_count,credits};
 }
 /** 功能：在额度上报事务内保存最新官方快照和已观察卡片；参数：账号、自动字段、报告ID、采集秒时间、接收秒时间；返回值：无，不自行开启事务。 */
 observe(accountId,value,reportId,collectedAt,reportedAt){
  if(!accountId||value===undefined)return;const payload=this.validateObservation(value);
  const old=this.db.prepare('SELECT collected_at,reported_at FROM reset_card_official WHERE account_id=?').get(accountId);
  if(old&&(old.collected_at>collectedAt||(old.collected_at===collectedAt&&old.reported_at>reportedAt)))return;
  this.db.prepare('INSERT INTO reset_card_official VALUES(?,?,?,?,?) ON CONFLICT(account_id) DO UPDATE SET report_id=excluded.report_id,collected_at=excluded.collected_at,reported_at=excluded.reported_at,payload_json=excluded.payload_json').run(accountId,reportId,collectedAt,reportedAt,JSON.stringify(payload));
  // 只有更新且有明确数量的官方采集接管补录，迟到或未知快照不会清除补录；接管状态持久化防止以后未知时复活。
  if(payload!==null)this.db.prepare('UPDATE reset_card_manual_pending SET reconciled_at=? WHERE reconciled_at IS NULL AND batch_id IN (SELECT id FROM reset_card_batches WHERE account_id=? AND received_at<?)').run(collectedAt,accountId,collectedAt);
  // 未出现在列表中的卡不推断为已使用或作废，防止官方不完整列表造成虚假历史。
  for(const c of payload?.credits??[])this.db.prepare('INSERT INTO reset_card_catalog VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(account_id,card_id) DO UPDATE SET status=excluded.status,granted_at=excluded.granted_at,expires_at=excluded.expires_at,title=excluded.title,last_seen_at=excluded.last_seen_at').run(accountId,c.card_id,c.status,c.granted_at,c.expires_at,c.title,collectedAt,collectedAt);
 }
 /** 功能：读取最新官方摘要供账号卡片使用；参数：账号ID；返回值：当前可用数量及官方数量、待接管人工补录张数、明细和Unix秒时间；人工记录不伪造官方明细。 */
 summary(accountId){
  const row=this.db.prepare('SELECT * FROM reset_card_official WHERE account_id=?').get(accountId),payload=row?JSON.parse(row.payload_json):null;
  const pending=this.db.prepare('SELECT COALESCE(SUM(b.remaining),0) quantity FROM reset_card_manual_pending p JOIN reset_card_batches b ON b.id=p.batch_id WHERE b.account_id=? AND p.reconciled_at IS NULL').get(accountId).quantity;
  const official=payload?.available_count??null;
  return {available_count:official===null?(pending||null):official+pending,official_available_count:official,manual_pending_count:pending,credits:payload?.credits??null,collected_at:row?.collected_at??null,reported_at:row?.reported_at??null};
 }
 /** 功能：读取官方数量、观察历史及兼容人工流水；参数：账号ID；返回值：official.available_count未知为null，时间均为Unix秒，旧available仅为人工余额。 */
 describe(accountId){
  const now=this.clock();const batches=this.db.prepare('SELECT * FROM reset_card_batches WHERE account_id=? ORDER BY id DESC').all(accountId);
  return {account_id:accountId,official:this.summary(accountId),observed_cards:this.db.prepare('SELECT card_id,status,granted_at,expires_at,title,first_seen_at,last_seen_at FROM reset_card_catalog WHERE account_id=? ORDER BY granted_at DESC,card_id').all(accountId),available:batches.reduce((n,b)=>n+((b.expires_at===null||b.expires_at>now)?b.remaining:0),0),batches,
   history:this.db.prepare('SELECT id,batch_id,kind,quantity,occurred_at,recorded_at,actor_id,note FROM reset_card_events WHERE account_id=? ORDER BY id DESC').all(accountId)};
 }
 /** 功能：管理员新增临时重置卡并记审计流水；参数：账号ID、request_id及新增quantity、当前操作人ID；返回值：最新详情，重复请求幂等，官方新采集接管后不重复叠加。 */
 addManual(accountId,input,actorId){
  const {request_id,quantity}=input;
  if(typeof request_id!=='string'||!/^[a-zA-Z0-9-]{16,80}$/.test(request_id)||!Number.isSafeInteger(quantity)||quantity<1||quantity>10000)reject('bad_reset_card');
  const signature=JSON.stringify({manual_add:true,quantity}),now=this.clock();
  this.db.exec('BEGIN IMMEDIATE');
  try{
   const previous=this.db.prepare('SELECT signature FROM reset_card_events WHERE account_id=? AND request_id=?').get(accountId,request_id);
   if(previous){if(previous.signature!==signature)reject('request_conflict',409);this.db.exec('COMMIT');return this.describe(accountId);}
   const note='管理员手动补录，待后续官方采集接管';
   const id=Number(this.db.prepare('INSERT INTO reset_card_batches(account_id,quantity,remaining,received_at,expires_at,note) VALUES(?,?,?,?,NULL,?)').run(accountId,quantity,quantity,now,note).lastInsertRowid);
   this.db.prepare('INSERT INTO reset_card_manual_pending(batch_id,reconciled_at) VALUES(?,NULL)').run(id);
   this.db.prepare('INSERT INTO reset_card_events(account_id,request_id,signature,batch_id,kind,quantity,occurred_at,recorded_at,actor_id,note) VALUES(?,?,?,?,?,?,?,?,?,?)').run(accountId,request_id,signature,id,'receive',quantity,now,now,actorId,note);
   this.db.exec('COMMIT');return this.describe(accountId);
  }catch(error){this.db.exec('ROLLBACK');throw error;}
 }
 /** 功能：事务登记领取、使用或作废，阻止透支且同请求不重复执行；参数：账号ID、含请求ID的正文、操作人ID；返回值：最新批次、流水与可用张数。 */
 record(accountId,input,actorId){
  const now=this.clock();const {request_id,kind,quantity,occurred_at}=input;const expires_at=input.expires_at??null,note=input.note??'',batch_id=input.batch_id??null;
  // 只接受有界整数及历史时间，避免误录、无限批量和未来领取影响余额。
  if(typeof request_id!=='string'||!(/^[a-zA-Z0-9-]{16,80}$/).test(request_id)||!['receive','use','void'].includes(kind)||!Number.isSafeInteger(quantity)||quantity<1||quantity>10000||!Number.isSafeInteger(occurred_at)||occurred_at<0||occurred_at>now||typeof note!=='string'||note.length>500||
   (kind==='receive'?(batch_id!==null||(expires_at!==null&&(!Number.isSafeInteger(expires_at)||expires_at<=occurred_at))):(!Number.isSafeInteger(batch_id)||batch_id<1||expires_at!==null)))reject('bad_reset_card');
  const signature=JSON.stringify({kind,quantity,occurred_at,expires_at,note,batch_id});
  this.db.exec('BEGIN IMMEDIATE');
  try{
   const previous=this.db.prepare('SELECT signature FROM reset_card_events WHERE account_id=? AND request_id=?').get(accountId,request_id);
   if(previous){if(previous.signature!==signature)reject('request_conflict',409);this.db.exec('COMMIT');return this.describe(accountId);}
   let id=batch_id;
   if(kind==='receive')id=Number(this.db.prepare('INSERT INTO reset_card_batches(account_id,quantity,remaining,received_at,expires_at,note) VALUES(?,?,?,?,?,?)').run(accountId,quantity,quantity,occurred_at,expires_at,note).lastInsertRowid);
   else{
    const batch=this.db.prepare('SELECT * FROM reset_card_batches WHERE id=? AND account_id=?').get(id,accountId);
    if(!batch)reject('unknown_card_batch',404);
    if(occurred_at<batch.received_at)reject('bad_reset_card');
    if(kind==='use'&&batch.expires_at!==null&&batch.expires_at<=now)reject('card_expired',409);
    if(batch.remaining<quantity)reject('insufficient_cards',409);
    this.db.prepare('UPDATE reset_card_batches SET remaining=remaining-? WHERE id=?').run(quantity,id);
   }
   this.db.prepare('INSERT INTO reset_card_events(account_id,request_id,signature,batch_id,kind,quantity,occurred_at,recorded_at,actor_id,note) VALUES(?,?,?,?,?,?,?,?,?,?)').run(accountId,request_id,signature,id,kind,quantity,occurred_at,now,actorId,note);
   this.db.exec('COMMIT');return this.describe(accountId);
  }catch(error){this.db.exec('ROLLBACK');throw error;}
 }
}
