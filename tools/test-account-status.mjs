import assert from 'node:assert/strict';
import {test} from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {migrateAccountStatus} from '../server/account-status.mjs';

test('旧状态迁移保留数据且可重复执行，已过期仅显式写入', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE TABLE account_status(account_id TEXT PRIMARY KEY,status TEXT NOT NULL CHECK(status IN ('normal','restricted','unknown')),updated_at INTEGER NOT NULL);
      INSERT INTO account_status VALUES('synthetic','normal',100);`);
    migrateAccountStatus(db);
    migrateAccountStatus(db);
    assert.equal(db.prepare('SELECT status FROM account_status').get().status,'normal');
    assert.equal(db.prepare('SELECT updated_at FROM account_status').get().updated_at,100);
    db.prepare('UPDATE account_status SET status=?').run('expired');
    assert.equal(db.prepare('SELECT status FROM account_status').get().status,'expired');
    assert.throws(()=>db.prepare('UPDATE account_status SET status=?').run('invalid'));
  } finally { db.close(); }
});
