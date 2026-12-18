/** 功能：兼容迁移旧账号状态约束，加入管理员手动过期状态；参数：SQLite连接；返回值：无。 */
export function migrateAccountStatus(db) {
  const definition = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='account_status'").get()?.sql;
  if (!definition || definition.includes("'expired'")) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    // SQLite无法直接扩展CHECK枚举，事务内原样保留已有状态和更新时间。
    db.exec(`CREATE TABLE account_status_next (
      account_id TEXT PRIMARY KEY,
      status TEXT NOT NULL CHECK(status IN ('normal','restricted','unknown','expired')) DEFAULT 'unknown',
      updated_at INTEGER NOT NULL
    );
    INSERT INTO account_status_next SELECT account_id,status,updated_at FROM account_status;
    DROP TABLE account_status;
    ALTER TABLE account_status_next RENAME TO account_status;`);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
