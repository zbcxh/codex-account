/** 功能：持久记录账号在线设备阈值状态；参数：SQLite数据库；返回值：提醒状态管理器。 */
export class DeviceCountAlerts {
  /** 功能：建立阈值状态表及原子占位语句；参数：SQLite数据库；返回值：状态管理实例。 */
  constructor(db) {
    this.db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS account_device_alert (
      account_id TEXT PRIMARY KEY,
      active INTEGER NOT NULL CHECK(active IN (0,1))
    )`);
    this.claim = db.prepare(`INSERT INTO account_device_alert(account_id,active) VALUES(?,1)
      ON CONFLICT(account_id) DO UPDATE SET active=1 WHERE active=0`);
    this.clear = db.prepare('UPDATE account_device_alert SET active=0 WHERE account_id=?');
    this.active = db.prepare('SELECT account_id FROM account_device_alert WHERE active=1');
  }

  /** 功能：按当前在线集合占位阈值事件并发送管理员提醒；参数：已排除合并设备的读模型、账号名称映射和异步发送回调；返回值：本轮发送完成的Promise。 */
  async check(machines, aliases, send) {
    const groups = new Map();
    // 仅计入设备当前账号的成功上报在线状态，历史账号映射和离线设备不参与。
    for (const machine of machines) {
      if (!machine.account_id || machine.stale !== 'green') continue;
      if (!groups.has(machine.account_id)) groups.set(machine.account_id, new Map());
      groups.get(machine.account_id).set(machine.machine_id, machine);
    }
    const pending = [];
    this.db.exec('BEGIN IMMEDIATE');
    try {
      // 离线、切号和合并导致低于阈值时重新布防，服务重启仍沿用持久状态。
      for (const row of this.active.all()) {
        if ((groups.get(row.account_id)?.size ?? 0) < 3) this.clear.run(row.account_id);
      }
      for (const [accountId, devices] of groups) {
        if (devices.size < 3 || !this.claim.run(accountId).changes) continue;
        const name = aliases.get(accountId)?.display_name || accountId;
        pending.push({accountId, content: `Codex 账号设备过多提醒\n账号：${name}\n同时在线设备：${devices.size} 台\n${[...devices.values()].map(device => `- ${device.label || device.hostname || device.machine_id}`).join('\n')}`});
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    // 先提交占位再发送，失败或结果不确定时不重复投递同一次阈值事件。
    await Promise.all(pending.map(event => send(event.accountId, event.content)));
  }
}
