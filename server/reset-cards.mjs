/** 功能：抛出不含敏感内容的重置卡错误；参数：错误码、状态；返回值：无。 */
function reject(code,status=400){throw Object.assign(new Error(code),{publicCode:code,status});}

/** 功能：持久记录账号重置卡批次与人工操作流水；参数：数据库及秒时钟；返回值：领域实例，不修改额度快照。 */
export class ResetCards{
 /** 功能：初始化独立表及查询；参数：db、clock；返回值：实例。 */
 constructor(db,clock=()=>Math.floor(Date.now()/1000)){
  this.db=db;this.clock=clock;
  db.exec(`CREATE TABLE IF NOT EXISTS reset_card_batches(id INTEGER PRIMARY KEY AUTOINCREMENT,account_id TEXT NOT NULL,quantity INTEGER NOT NULL,remaining INTEGER NOT NULL,received_at INTEGER NOT NULL,expires_at INTEGER,note TEXT NOT NULL);
   CREATE INDEX IF NOT EXISTS reset_card_account ON reset_card_batches(account_id);
   CREATE TABLE IF NOT EXISTS reset_card_events(id INTEGER PRIMARY KEY AUTOINCREMENT,account_id TEXT NOT NULL,request_id TEXT NOT NULL,signature TEXT NOT NULL,batch_id INTEGER NOT NULL,kind TEXT NOT NULL,quantity INTEGER NOT NULL,occurred_at INTEGER NOT NULL,recorded_at INTEGER NOT NULL,actor_id INTEGER NOT NULL,note TEXT NOT NULL,UNIQUE(account_id,request_id));`);
 }
 /** 功能：读取批次、可用张数与不可改写流水；参数：账号ID；返回值：时间均为Unix秒，可空有效期。 */
 describe(accountId){
  const now=this.clock();const batches=this.db.prepare('SELECT * FROM reset_card_batches WHERE account_id=? ORDER BY id DESC').all(accountId);
  return {account_id:accountId,available:batches.reduce((n,b)=>n+((b.expires_at===null||b.expires_at>now)?b.remaining:0),0),batches,
   history:this.db.prepare('SELECT id,batch_id,kind,quantity,occurred_at,recorded_at,actor_id,note FROM reset_card_events WHERE account_id=? ORDER BY id DESC').all(accountId)};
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
