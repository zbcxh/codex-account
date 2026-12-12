import {validInterval} from './reporting-config.mjs';
/** 功能：管理独立升级器领取周期，隔离采集策略及在线状态；参数：SQLite连接；返回值：策略实例。 */
export class OtaPollingConfig {
 /** 功能：创建兼容配置表；参数：SQLite连接；返回值：实例。 */
 constructor(db){this.db=db;db.exec(`CREATE TABLE IF NOT EXISTS ota_polling_policy(id INTEGER PRIMARY KEY CHECK(id=1),default_interval_minutes INTEGER NOT NULL,version INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS ota_machine_polling(machine_id INTEGER PRIMARY KEY,override_interval_minutes INTEGER,applied_interval_minutes INTEGER,applied_version INTEGER NOT NULL DEFAULT 0,apply_error TEXT,updated_at INTEGER);
 INSERT OR IGNORE INTO ota_polling_policy VALUES(1,5,1);`);}
 /** 功能：读取默认策略；参数：无；返回值：默认分钟及版本。 */
 policy(){return this.db.prepare('SELECT default_interval_minutes,version FROM ota_polling_policy WHERE id=1').get();}
 /** 功能：分离期望与实际周期；参数：设备编号；返回值：实际未知为null，时间Unix秒。 */
 describe(id){const p=this.policy(),r=this.db.prepare('SELECT * FROM ota_machine_polling WHERE machine_id=?').get(id),desired=r?.override_interval_minutes??p.default_interval_minutes;
 return {...p,override_interval_minutes:r?.override_interval_minutes??null,desired_interval_minutes:desired,applied_interval_minutes:r?.applied_interval_minutes??null,applied_version:r?.applied_version??0,apply_error:r?.apply_error??null,updated_at:r?.updated_at??null,pending:r?.applied_version!==p.version||r?.applied_interval_minutes!==desired||Boolean(r?.apply_error)};}
 /** 功能：构造客户端配置；参数：设备编号；返回值：整数版本与期望分钟。 */
 forClient(id){const c=this.describe(id);return {version:c.version,interval_minutes:c.desired_interval_minutes};}
 /** 功能：事务保存全局或单台覆盖；参数：设备编号或null、分钟或单台继承用null；返回值：策略或设备配置。 */
 set(id,minutes){if(!(id!==null&&minutes===null)&&!validInterval(minutes))throw Error('bad_ota_polling_interval');if(id!==null&&(!Number.isSafeInteger(id)||id<1))throw Error('bad_ota_polling_machine');
 this.db.exec('BEGIN IMMEDIATE');try{const old=id===null?this.policy().default_interval_minutes:this.describe(id).override_interval_minutes;
 // 相同目标不递增版本，任何设备覆盖修改也需让迟到确认无法伪装当前配置。
 if(old!==minutes){if(id===null)this.db.prepare('UPDATE ota_polling_policy SET default_interval_minutes=? WHERE id=1').run(minutes);else this.db.prepare('INSERT INTO ota_machine_polling(machine_id,override_interval_minutes) VALUES(?,?) ON CONFLICT(machine_id) DO UPDATE SET override_interval_minutes=excluded.override_interval_minutes,apply_error=NULL').run(id,minutes);this.db.prepare('UPDATE ota_polling_policy SET version=version+1 WHERE id=1').run();}this.db.exec('COMMIT');}catch(e){this.db.exec('ROLLBACK');throw e;}return id===null?this.policy():this.describe(id);}
 /** 功能：记录真实任务读回或应用失败，不改变设备心跳；参数：设备编号与version、interval_minutes及可选固定error；返回值：无，迟到版本忽略。 */
 observe(id,status){if(status==null)return;if(!status||!Number.isSafeInteger(status.version)||status.version<0||(!validInterval(status.interval_minutes)&&!(status.error&&status.interval_minutes===null))||(status.error!=null&&(typeof status.error!=='string'||!/^[a-z_]{1,64}$/.test(status.error))))throw Error('bad_ota_polling_status');
 const c=this.describe(id);if(status.version!==c.version)return;if(!status.error&&status.interval_minutes!==c.desired_interval_minutes)throw Error('bad_ota_polling_status');
 this.db.prepare(`INSERT INTO ota_machine_polling(machine_id,applied_interval_minutes,applied_version,apply_error,updated_at) VALUES(?,?,?,?,unixepoch()) ON CONFLICT(machine_id) DO UPDATE SET applied_interval_minutes=excluded.applied_interval_minutes,applied_version=excluded.applied_version,apply_error=excluded.apply_error,updated_at=excluded.updated_at`).run(id,status.interval_minutes,status.error?c.applied_version:status.version,status.error??null);}
}
