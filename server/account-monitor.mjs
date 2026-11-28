/** 功能：拒绝不符合白名单的账号监控数据；参数：无；返回值：无，抛出受控异常。 */
function invalid(){throw Object.assign(new Error('bad_account_monitor'),{publicCode:'bad_account_monitor',status:400});}
/** 功能：验证可空字符串；参数：值与最大长度；返回值：字符串或null。 */
function text(value,max=128){if(value==null)return null;if(typeof value!=='string'||value.length>max)invalid();return value;}
/** 功能：验证可空布尔值；参数：值；返回值：布尔或null。 */
function boolean(value){if(value==null)return null;if(typeof value!=='boolean')invalid();return value;}
/** 功能：验证可空有限数值；参数：值及上下界；返回值：数值或null。 */
function number(value,min,max){if(value==null)return null;if(typeof value!=='number'||!Number.isFinite(value)||value<min||value>max)invalid();return value;}
/** 功能：验证可空Unix秒时间；参数：值；返回值：整数秒或null。 */
function timestamp(value){const n=number(value,0,253402300799);if(n!==null&&!Number.isSafeInteger(n))invalid();return n;}
/** 功能：验证无精度损失的活动计数；参数：十进制文本或空值；返回值：原文本或null。 */
function counter(value){
 if(value==null)return null;
 // 协议bigint用十进制字符串传输，不能经Number转换后再保存。
 if(typeof value!=='string'||!(/^(0|[1-9]\d{0,18})$/).test(value)||BigInt(value)>9223372036854775807n)invalid();return value;
}
/** 功能：校验额度窗口的监控副本；参数：可空窗口；返回值：白名单对象或null。 */
function window(value){if(value==null)return null;return {used_percent:number(value.used_percent,0,1000),window_minutes:number(value.window_minutes,0,525600),resets_at:timestamp(value.resets_at)};}
/** 功能：保存经核验账号的只读监控快照；参数：数据库；返回值：领域实例。 */
export class AccountMonitor{
 /** 功能：初始化独立监控表；参数：数据库；返回值：实例。 */
 constructor(db){this.db=db;db.exec('CREATE TABLE IF NOT EXISTS account_monitor_snapshot(account_id TEXT PRIMARY KEY,report_id TEXT NOT NULL,collected_at INTEGER NOT NULL,reported_at INTEGER NOT NULL,payload_json TEXT NOT NULL)');}
 /** 功能：逐项白名单校验，拒绝携带凭据的路由地址；参数：可空采集对象；返回值：规范对象或null，未知保持未知。 */
 validate(value){
  if(value==null)return null;
  if(typeof value!=='object'||Array.isArray(value)||!(value.buckets===null||Array.isArray(value.buckets))||(value.buckets?.length??0)>64)invalid();
  const origin=text(value.backend_origin,512);
  if(origin!==null){let url;try{url=new URL(origin);}catch{invalid();}if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash||url.pathname!=='/')invalid();}
  const count=number(value.bucket_count,0,1000000);if(count!==null&&!Number.isSafeInteger(count))invalid();
  const keys=new Set();
  // 官方对象可能新增认证或内部字段，只显式提取已知监控字段，不能原样转存响应。
  const buckets=value.buckets===null?null:value.buckets.map(b=>{
   if(!b||typeof b!=='object'||typeof b.key!=='string'||!b.key||keys.has(b.key))invalid();keys.add(b.key);
   const credits=b.credits==null?null:{has_credits:boolean(b.credits.has_credits),unlimited:boolean(b.credits.unlimited),balance:text(b.credits.balance,64)};
   const individual=b.individual_limit==null?null:{limit:text(b.individual_limit.limit,64),used:text(b.individual_limit.used,64),remaining_percent:number(b.individual_limit.remaining_percent,-1000,1000),resets_at:timestamp(b.individual_limit.resets_at)};
   return {key:text(b.key),limit_id:text(b.limit_id),limit_name:text(b.limit_name),normal_model_slug:text(b.normal_model_slug),plan_type:text(b.plan_type),primary:window(b.primary),secondary:window(b.secondary),credits,individual_limit:individual,spend_control_reached:boolean(b.spend_control_reached),rate_limit_reached_type:text(b.rate_limit_reached_type)};
  });
  const usage=value.usage_summary;
  const summary=usage==null?null:{lifetime_tokens:counter(usage.lifetime_tokens),peak_daily_tokens:counter(usage.peak_daily_tokens),longest_running_turn_sec:counter(usage.longest_running_turn_sec),current_streak_days:counter(usage.current_streak_days),longest_streak_days:counter(usage.longest_streak_days)};
  if(value.daily_usage_buckets!=null&&(!Array.isArray(value.daily_usage_buckets)||value.daily_usage_buckets.length>366))invalid();
  const daily=value.daily_usage_buckets==null?null:value.daily_usage_buckets.map(day=>{
   if(!day||typeof day.start_date!=='string'||!(/^\d{4}-\d{2}-\d{2}$/).test(day.start_date))invalid();
   const date=new Date(day.start_date+'T00:00:00Z');if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==day.start_date)invalid();
   return {start_date:day.start_date,tokens:counter(day.tokens)};
  });
  return {auth_type:text(value.auth_type),email:text(value.email,320),user_id:text(value.user_id),workspace_name:text(value.workspace_name,256),requires_openai_auth:boolean(value.requires_openai_auth),backend_origin:origin,routing_region:text(value.routing_region),ordinary_usage_allowed:boolean(value.ordinary_usage_allowed),buckets,bucket_count:count,truncated:boolean(value.truncated),usage_summary:summary,daily_usage_buckets:daily,usage_truncated:boolean(value.usage_truncated)};
 }
 /** 功能：在调用方额度事务中更新最新监控结果；参数：账号、可缺省快照、报告ID、采集及接收秒时间；返回值：无。 */
 observe(accountId,value,reportId,collectedAt,reportedAt){
  if(!accountId||value===undefined)return;const payload=this.validate(value),old=this.db.prepare('SELECT collected_at,reported_at FROM account_monitor_snapshot WHERE account_id=?').get(accountId);
  if(old&&(old.collected_at>collectedAt||(old.collected_at===collectedAt&&old.reported_at>reportedAt)))return;
  this.db.prepare('INSERT INTO account_monitor_snapshot VALUES(?,?,?,?,?) ON CONFLICT(account_id) DO UPDATE SET report_id=excluded.report_id,collected_at=excluded.collected_at,reported_at=excluded.reported_at,payload_json=excluded.payload_json').run(accountId,reportId,collectedAt,reportedAt,JSON.stringify(payload));
 }
 /** 功能：读取最后一份监控结果；参数：账号ID；返回值：白名单字段及Unix秒时间，未采集时为空。 */
 describe(accountId){const row=this.db.prepare('SELECT * FROM account_monitor_snapshot WHERE account_id=?').get(accountId);return {...(row?JSON.parse(row.payload_json):null),buckets:row?JSON.parse(row.payload_json)?.buckets??null:null,collected_at:row?.collected_at??null,reported_at:row?.reported_at??null};}
}
