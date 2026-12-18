import crypto from 'node:crypto';

/** 功能：管理不替换程序的单设备恢复指令；参数：数据库与Unix秒时钟；返回值：管理实例。 */
export class CollectorRecovery {
  /** 功能：建立能力及指令持久表；参数：数据库与时钟；返回值：实例。 */
  constructor(db, clock = () => Math.floor(Date.now()/1000)) {
    this.db=db;this.clock=clock;
    db.exec(`CREATE TABLE IF NOT EXISTS collector_recovery_capability(machine_id INTEGER PRIMARY KEY,client_id TEXT NOT NULL,sha256 TEXT NOT NULL,reported_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS collector_fault_status(machine_id INTEGER PRIMARY KEY,client_id TEXT NOT NULL,reason TEXT NOT NULL,state TEXT NOT NULL,consecutive_failures INTEGER NOT NULL,observed_at INTEGER NOT NULL,retry_at INTEGER NOT NULL,received_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS collector_recovery_command(command_id TEXT PRIMARY KEY,machine_id INTEGER NOT NULL,client_id TEXT NOT NULL,sha256 TEXT NOT NULL,created_at INTEGER NOT NULL,expires_at INTEGER NOT NULL,state TEXT NOT NULL,error TEXT,updated_at INTEGER NOT NULL);
      CREATE UNIQUE INDEX IF NOT EXISTS collector_one_recovery ON collector_recovery_command(machine_id) WHERE state='pending';`);
  }
  /** 功能：保存白名单故障快照，不更新设备成功上报时间；参数：设备身份及Unix秒诊断；返回值：无，非法字段忽略。 */
  observeFault(id,client,cap,fault) {
    const reasons=['none','account_unavailable','rpc_error','rpc_timeout','rpc_closed','process_tree_cleanup_failed','rpc_protocol_error','resident_session_failed','ownership_mismatch','resource_state_unknown','memory_exceeded'];
    if(cap?.independent_poll!==1||!fault||!reasons.includes(fault.reason)||!['healthy','retry_wait','cleanup_wait','paused'].includes(fault.state))return;
    if(!['observed_at','retry_at','consecutive_failures'].every(k=>Number.isSafeInteger(fault[k])&&fault[k]>=0)||fault.observed_at>this.clock()+120)return;
    this.db.prepare(`INSERT INTO collector_fault_status VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(machine_id) DO UPDATE SET client_id=excluded.client_id,reason=excluded.reason,state=excluded.state,consecutive_failures=excluded.consecutive_failures,observed_at=excluded.observed_at,retry_at=excluded.retry_at,received_at=excluded.received_at WHERE excluded.observed_at>=collector_fault_status.observed_at OR excluded.client_id<>collector_fault_status.client_id`).run(id,client,fault.reason,fault.state,fault.consecutive_failures,fault.observed_at,fault.retry_at,this.clock());
  }
  /** 功能：记录本次独立升级器的恢复能力及实际采集器摘要；参数：设备身份、能力和安装信息；返回值：无。 */
  observe(id,client,cap,installed) {
    if(cap?.restore_protocol!==1||cap?.independent_poll!==1)return;
    if(!/^[a-f0-9]{64}$/.test(installed?.sha256??''))throw Error('bad_recovery_capability');
    this.db.prepare(`INSERT INTO collector_recovery_capability VALUES(?,?,?,?) ON CONFLICT(machine_id) DO UPDATE SET client_id=excluded.client_id,sha256=excluded.sha256,reported_at=excluded.reported_at`).run(id,client,installed.sha256,this.clock());
  }
  /** 功能：创建或复用有时限的显式恢复指令；参数：目标设备及身份；返回值：指令，不创建升级任务。 */
  create(id,client) {
    this.expire(id);
    const cap=this.db.prepare('SELECT * FROM collector_recovery_capability WHERE machine_id=? AND client_id=?').get(id,client);
    if(!cap||this.clock()-cap.reported_at>86400)throw Error('recovery_not_supported');
    if(this.db.prepare("SELECT 1 FROM ota_job WHERE machine_id=? AND state NOT IN ('installed','failed','rolled_back')").get(id))throw Error('ota_busy');
    const old=this.db.prepare("SELECT * FROM collector_recovery_command WHERE machine_id=? AND state='pending'").get(id);
    if(old){if(old.client_id!==client||old.sha256!==cap.sha256)throw Error('recovery_identity_changed');return old;}
    const now=this.clock(),row={command_id:crypto.randomUUID(),machine_id:id,client_id:client,sha256:cap.sha256,created_at:now,expires_at:now+86400,state:'pending',error:null,updated_at:now};
    this.db.prepare('INSERT INTO collector_recovery_command VALUES(?,?,?,?,?,?,?,?,?)').run(...Object.values(row));return row;
  }
  /** 功能：终结未领取的过期指令；参数：设备编号；返回值：无。 */
  expire(id) {this.db.prepare("UPDATE collector_recovery_command SET state='failed',error='command_expired',updated_at=? WHERE machine_id=? AND state='pending' AND expires_at<=?").run(this.clock(),id,this.clock());}
  /** 功能：只向本次有能力的独立升级器投递；参数：设备身份与当前能力；返回值：指令或null。 */
  claim(id,client,cap) {
    if(cap?.restore_protocol!==1||cap?.independent_poll!==1)return null;
    this.expire(id);
    if(this.db.prepare("SELECT 1 FROM ota_job WHERE machine_id=? AND state NOT IN ('installed','failed','rolled_back')").get(id))return null;
    return this.db.prepare("SELECT * FROM collector_recovery_command WHERE machine_id=? AND client_id=? AND state='pending'").get(id,client)??null;
  }
  /** 功能：接收本设备幂等执行结果；参数：设备身份及白名单结果；返回值：无。 */
  ack(id,client,result) {
    if(!result||!['start_requested','disabled_preserved','not_paused','failed'].includes(result.state))throw Error('bad_recovery_ack');
    const allowed=['process_busy','pause_unknown','pause_changed','task_changed','collector_changed','command_expired','interrupted','recovery_check_failed'];
    if(result.state==='failed'&&!allowed.includes(result.error))throw Error('bad_recovery_ack');
    const row=this.db.prepare('SELECT * FROM collector_recovery_command WHERE command_id=? AND machine_id=? AND client_id=?').get(result.command_id,id,client);
    if(!row)throw Error('unknown_recovery_command');
    const error=result.state==='failed'?result.error:null;
    if(row.state!=='pending'){if(row.state===result.state&&row.error===error)return;throw Error('recovery_ack_conflict');}
    this.db.prepare('UPDATE collector_recovery_command SET state=?,error=?,updated_at=? WHERE command_id=?').run(result.state,error,this.clock(),row.command_id);
  }
  /** 功能：返回管理快照并联查启动后的真实新上报；参数：无；返回值：能力及最多200条指令，success_reported_at为Unix秒或null。 */
  list() {
    const commands=this.db.prepare('SELECT * FROM collector_recovery_command ORDER BY created_at DESC LIMIT 200').all();
    // 指令确认只代表请求启动；成功必须有执行后采集且摘要相符，补传旧采集不能冒充。
    for(const row of commands)row.success_reported_at=row.state==='start_requested'?this.db.prepare(`SELECT MIN(q.reported_at) at FROM quota_snapshot q JOIN machine m USING(machine_id) WHERE q.machine_id=? AND m.client_id=? AND q.collector_sha256=? AND q.reported_at>? AND q.collected_at>? AND q.reported_at<=? AND q.collected_at<=?`).get(row.machine_id,row.client_id,row.sha256,row.updated_at,row.created_at,this.clock(),this.clock()).at:null;
    return {collector_faults:this.db.prepare('SELECT * FROM collector_fault_status').all(),recovery_commands:commands,recovery_capabilities:this.db.prepare('SELECT machine_id,client_id,reported_at FROM collector_recovery_capability').all()};
  }
}
