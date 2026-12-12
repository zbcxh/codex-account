import crypto from 'node:crypto';

/** 功能：生成安全的人工额度重置错误；参数：固定错误码及HTTP状态；返回值：受控异常。 */
function rejected(code,status=400){return Object.assign(new Error(code),{publicCode:code,status});}

/** 功能：保存管理员全量重置暂估与审计，不改真实采集记录；参数：SQLite库及Unix秒时钟；返回值：领域实例。 */
export class AccountQuotaReset{
 /** 功能：准备兼容扩展表；参数：数据库和时钟；返回值：实例。 */
 constructor(db,clock=()=>Math.floor(Date.now()/1000)){
  this.db=db;this.clock=clock;this.previews=new Map();
  db.exec(`CREATE TABLE IF NOT EXISTS account_quota_reset_operation(request_id TEXT PRIMARY KEY,reset_at INTEGER NOT NULL,actor_id INTEGER NOT NULL,actor_name TEXT NOT NULL,created_at INTEGER NOT NULL,affected_count INTEGER NOT NULL,notification TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS account_quota_reset_member(request_id TEXT NOT NULL,account_id TEXT NOT NULL,PRIMARY KEY(request_id,account_id));
   CREATE TABLE IF NOT EXISTS account_quota_reset_pending(account_id TEXT PRIMARY KEY,request_id TEXT NOT NULL,reset_at INTEGER NOT NULL,consumed INTEGER NOT NULL DEFAULT 0);`);
 }
 /** 功能：校验人工指定时间；参数：Unix秒整数；返回值：原值，未来或非法时间拒绝。 */
 time(value){if(!Number.isSafeInteger(value)||value<=0||value>this.clock())throw rejected('bad_quota_reset_time');return value;}
 /** 功能：取得未隐藏且重置后尚无新采集的账号及指纹；参数：重置Unix秒；返回值：账号列表和采集锚点。 */
 scope(resetAt){
  return this.db.prepare(`SELECT ids.account_id,MAX(q.collected_at) last_collected,MAX(q.reported_at) last_reported
   FROM (SELECT account_id FROM quota_snapshot UNION SELECT account_id FROM account_alias) ids
   LEFT JOIN quota_snapshot q ON q.account_id=ids.account_id
   LEFT JOIN account_quota_reset_pending p ON p.account_id=ids.account_id
   WHERE ids.account_id IS NOT NULL AND ids.account_id<>'' AND ids.account_id NOT IN(SELECT account_id FROM account_hidden)
   AND (p.reset_at IS NULL OR p.reset_at<?)
   GROUP BY ids.account_id HAVING MAX(q.collected_at) IS NULL OR MAX(q.collected_at)<? ORDER BY ids.account_id`).all(resetAt,resetAt);
 }
 /** 功能：产生绑定操作人的五分钟一次性预览；参数：重置Unix秒及操作人ID；返回值：令牌、时间和数量，不泄露账号列表。 */
 preview(resetAt,actorId){
  this.time(resetAt);const now=this.clock();
  // 只在内存保留短期预览，限制数量以防重复点击无限增长。
  for(const [key,value] of this.previews)if(value.expires<=now)this.previews.delete(key);
  if(this.previews.size>=64)this.previews.delete(this.previews.keys().next().value);
  const scope=this.scope(resetAt),token=crypto.randomBytes(32).toString('hex');
  this.previews.set(token,{actorId,resetAt,expires:now+300,fingerprint:JSON.stringify(scope)});
  return {reset_at:resetAt,affected_count:scope.length,preview_token:token,expires_at:now+300};
 }
 /** 功能：读取脱敏操作结果；参数：幂等请求ID；返回值：审计状态或null，所有时间为Unix秒。 */
 status(requestId){return this.db.prepare('SELECT request_id,reset_at,created_at,affected_count,notification FROM account_quota_reset_operation WHERE request_id=?').get(requestId)??null;}
 /** 功能：事务核对预览并执行双窗口暂估；参数：含reset_at、preview_token、request_id、固定confirmation的请求和管理员身份；返回值：幂等操作结果，不更新心跳或重置卡。 */
 apply(input,actor){
  const {reset_at:resetAt,request_id:requestId,preview_token:token,confirmation}=input;
  this.time(resetAt);if(typeof requestId!=='string'||!/^[a-zA-Z0-9-]{16,80}$/.test(requestId)||confirmation!=='全量重置')throw rejected('bad_quota_reset_confirmation');
  const old=this.db.prepare('SELECT * FROM account_quota_reset_operation WHERE request_id=?').get(requestId);
  if(old){if(old.reset_at!==resetAt||old.actor_id!==actor.id)throw rejected('quota_reset_request_conflict',409);return this.status(requestId);}
  const preview=this.previews.get(token);
  if(!preview||preview.actorId!==actor.id||preview.resetAt!==resetAt||preview.expires<=this.clock())throw rejected('stale_quota_reset_preview',409);
  this.db.exec('BEGIN IMMEDIATE');
  try{
   const scope=this.scope(resetAt);if(JSON.stringify(scope)!==preview.fingerprint)throw rejected('stale_quota_reset_preview',409);
   this.db.prepare('INSERT INTO account_quota_reset_operation VALUES(?,?,?,?,?,?,?)').run(requestId,resetAt,actor.id,String(actor.name||actor.username||'系统管理员').slice(0,80),this.clock(),scope.length,'pending');
   // 只保存覆盖标记，历史窗口及卡数量不改；更旧的全量重置不能覆盖更新的重置。
   for(const item of scope){
    this.db.prepare('INSERT INTO account_quota_reset_member VALUES(?,?)').run(requestId,item.account_id);
    this.db.prepare('INSERT INTO account_quota_reset_pending VALUES(?,?,?,0) ON CONFLICT(account_id) DO UPDATE SET request_id=excluded.request_id,reset_at=excluded.reset_at,consumed=0').run(item.account_id,requestId,resetAt);
   }
   this.db.exec('COMMIT');this.previews.delete(token);return this.status(requestId);
  }catch(error){this.db.exec('ROLLBACK');throw error;}
 }
 /** 功能：由成功接收的新采集永久接管暂估；参数：账号、采集和接收Unix秒；返回值：无，旧补传不接管。 */
 observe(accountId,collectedAt,reportedAt){
  if(!accountId||!Number.isSafeInteger(collectedAt)||collectedAt>this.clock()||!Number.isSafeInteger(reportedAt))return;
  this.db.prepare('UPDATE account_quota_reset_pending SET consumed=1 WHERE account_id=? AND reset_at<=? AND reset_at<=?').run(accountId,collectedAt,reportedAt);
 }
 /** 功能：投影待确认的账号双窗口，不改变原始对象；参数：账号读模型；返回值：明确标注人工暂估的账号，其他额度桶保持原样。 */
 project(account){
  const p=this.db.prepare('SELECT * FROM account_quota_reset_pending WHERE account_id=? AND consumed=0').get(account.account_id);
  if(!p||Number.isFinite(account.collected_at)&&account.collected_at>=p.reset_at)return account;
  const windows=[...(account.windows??[])];
  // 未返回窗口也显式展示人工暂估，但不猜测周期及下次官方重置时间。
  for(const kind of ['primary','secondary']){
   const index=windows.findIndex(window=>window.kind===kind),previous=index<0?{kind,label:kind==='primary'?'主窗口':'次窗口',minutes:null}:windows[index];
   const window={...previous,used_percent:0,resets_at:null,reset_anchor_at:null,reset_estimated:false,quota_estimated:true};
   if(index<0)windows.push(window);else windows[index]=window;
  }
  windows.sort((a,b)=>(a.kind==='primary'?0:a.kind==='secondary'?1:2)-(b.kind==='primary'?0:b.kind==='secondary'?1:2));
  return {...account,windows,hit_limit:null,quota_manual_reset:{reset_at:p.reset_at,request_id:p.request_id}};
 }
 /** 功能：为已提交操作至多发送一次群消息并保存结果；参数：请求ID及发送文本的异步回调；返回值：最新操作结果，不自动重试不确定发送。 */
 async notify(requestId,send){
  // 先持久占位，再跨网络；进程中断保留sending表示结果未知，不能重启后重复群发。
  const claimed=this.db.prepare("UPDATE account_quota_reset_operation SET notification='sending' WHERE request_id=? AND notification='pending'").run(requestId);
  if(!claimed.changes)return this.status(requestId);
  const op=this.db.prepare('SELECT * FROM account_quota_reset_operation WHERE request_id=?').get(requestId);
  const time=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'medium'}).format(op.reset_at*1000);
  let sent=false;try{sent=await send(`【Codex 全量额度重置】\n官方重置时间：${time}（北京时间）\n已将 ${op.affected_count} 个账号的主、次窗口剩余额度暂记为100%。\n操作人：${op.actor_name.replace(/[\r\n\t]/g,' ')}\n仅处理重置后尚未成功采集的账号；重置卡数量不变，新采集结果自动接管。`);}catch{}
  this.db.prepare('UPDATE account_quota_reset_operation SET notification=? WHERE request_id=?').run(sent===true?'sent':'failed',requestId);
  return this.status(requestId);
 }
}
