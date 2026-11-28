import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { backupRelease } from './backup-release.mjs';

/** 功能：验证发布备份保留完整数据库和必要密钥；参数：无；返回值：无。 */
function verifyBackup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'release-backup-'));
  const source = path.join(root, 'source.db');
  const db = new DatabaseSync(source);
  try {
    db.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE future_table(value TEXT); INSERT INTO future_table VALUES('wal-value'); CREATE TABLE pairing_code(encrypted_code TEXT); INSERT INTO pairing_code VALUES('sealed'); CREATE TABLE wecom_application(secret_cipher TEXT); INSERT INTO wecom_application VALUES('sealed');");
    fs.writeFileSync(source + '.pairing-key', crypto.randomBytes(32));
    fs.writeFileSync(source + '.wecom-key', crypto.randomBytes(32));
    const config = path.join(root, 'config.json');
    fs.writeFileSync(config, '{"secret":"synthetic"}');
    const target = path.join(root, 'release');
    backupRelease({ db: source, to: target, config });
    const restored = new DatabaseSync(path.join(target, 'database.sqlite3'), { readOnly: true });
    try { assert.equal(restored.prepare('SELECT value FROM future_table').get().value, 'wal-value'); }
    finally { restored.close(); }
    const manifest = JSON.parse(fs.readFileSync(path.join(target, 'manifest.json'), 'utf8'));
    // 对每个文件重新计算摘要，确保清单对应实际交付字节而非源文件旧状态。
    for (const file of manifest.files) {
      const bytes = fs.readFileSync(path.join(target, file.name));
      assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), file.sha256);
    }
    assert.equal(manifest.files.length, 4);
    assert.deepEqual(fs.readFileSync(path.join(target, 'database.sqlite3.pairing-key')), fs.readFileSync(source + '.pairing-key'));
    assert.throws(() => backupRelease({ db: source, to: target }), /backup_failed/);
    // 两种密文独立验证，避免只有其中一种缺钥被保护。
    for (const suffix of ['.pairing-key', '.wecom-key']) {
      const key = fs.readFileSync(source + suffix);
      fs.unlinkSync(source + suffix);
      assert.throws(() => backupRelease({ db: source, to: path.join(root, suffix) }), /backup_failed/);
      assert.equal(fs.existsSync(path.join(root, suffix, 'manifest.json')), false);
      fs.writeFileSync(source + suffix, key);
    }
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(target).mode & 0o777, 0o700);
      assert.equal(fs.statSync(path.join(target, 'database.sqlite3')).mode & 0o777, 0o600);
    }
  } finally { db.close(); fs.rmSync(root, { recursive: true, force: true }); }
}
test('完整一致性备份、恢复、摘要、独占目录及缺钥保护', verifyBackup);
