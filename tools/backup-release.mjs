// 用法：node tools/backup-release.mjs --db <数据库> --to <全新目录> [--config <配置文件>]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

/** 功能：检查兼容旧库中的指定密文字段是否已有数据；参数：db为快照连接，table为表名，column为字段名；返回值：是否需要密钥。 */
function hasCipher(db, table, column) {
  if (!db.prepare('SELECT 1 FROM sqlite_master WHERE type=? AND name=?').get('table', table)) return false;
  if (!db.prepare(`PRAGMA table_info("${table}")`).all().some(field => field.name === column)) return false;
  return Boolean(db.prepare(`SELECT 1 FROM "${table}" WHERE "${column}" IS NOT NULL LIMIT 1`).get());
}

/** 功能：生成完整一致性发布备份及摘要清单，失败保留不带完成清单的现场；参数：options.db为源数据库，options.to为全新目录，options.config为可选配置；返回值：完成清单。 */
export function backupRelease(options) {
  let source;
  let snapshot;
  try {
    if (!options?.db || !options?.to) throw new Error('invalid_arguments');
    const dbPath = path.resolve(options.db);
    const target = path.resolve(options.to);
    if (!fs.statSync(dbPath).isFile()) throw new Error('invalid_database');
    // mkdir 不递归且目标必须不存在，保护历史备份并拒绝目录或链接覆盖。
    fs.mkdirSync(target, { mode: 0o700 });
    const snapshotPath = path.join(target, 'database.sqlite3');
    source = new DatabaseSync(dbPath, { readOnly: true });
    // VACUUM INTO 保留所有表和已提交 WAL 数据，不依据当前表白名单重建数据库。
    source.exec(`VACUUM INTO '${snapshotPath.replace(/'/g, "''")}'`);
    source.close(); source = null;
    fs.chmodSync(snapshotPath, 0o600);
    snapshot = new DatabaseSync(snapshotPath, { readOnly: true });
    const checks = snapshot.prepare('PRAGMA quick_check').all();
    if (checks.length !== 1 || Object.values(checks[0])[0] !== 'ok') throw new Error('invalid_snapshot');
    const files = ['database.sqlite3'];
    const keys = [
      { suffix: '.pairing-key', required: hasCipher(snapshot, 'pairing_code', 'encrypted_code') },
      { suffix: '.wecom-key', required: hasCipher(snapshot, 'wecom_application', 'secret_cipher') },
    ];
    // 已有密文时必须带上有效密钥，不能把不可恢复的快照标记为完整备份。
    for (const key of keys) {
      const keyPath = dbPath + key.suffix;
      if (!fs.existsSync(keyPath)) {
        if (key.required) throw new Error('missing_key');
        continue;
      }
      const bytes = fs.readFileSync(keyPath);
      if (bytes.length !== 32) throw new Error('invalid_key');
      const name = 'database.sqlite3' + key.suffix;
      fs.writeFileSync(path.join(target, name), bytes, { flag: 'wx', mode: 0o600 });
      files.push(name);
    }
    snapshot.close(); snapshot = null;
    if (options.config) {
      const name = 'server.config.json';
      fs.writeFileSync(path.join(target, name), fs.readFileSync(options.config), { flag: 'wx', mode: 0o600 });
      files.push(name);
    }
    const manifest = { version: 1, created_at: new Date().toISOString(), quick_check: 'ok', files: [] };
    // 摘要只覆盖副本字节，清单最后独占写入作为完整性完成标记。
    for (const name of files) {
      const bytes = fs.readFileSync(path.join(target, name));
      manifest.files.push({ name, size: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') });
    }
    fs.writeFileSync(path.join(target, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    return manifest;
  } catch { throw new Error('backup_failed'); }
  finally { snapshot?.close(); source?.close(); }
}

/** 功能：解析备份命令行并输出不含敏感路径及内容的结果；参数：args为命令行参数；返回值：无，失败设置退出码。 */
function main(args) {
  try {
    const options = {};
    // 严格拒绝重复、未知和缺值参数，避免错误路径被静默忽略。
    for (let index = 0; index < args.length; index += 2) {
      const name = args[index];
      if (!['--db', '--to', '--config'].includes(name) || !args[index + 1] || args[index + 1].startsWith('--') || options[name.slice(2)]) throw new Error('invalid_arguments');
      options[name.slice(2)] = args[index + 1];
    }
    backupRelease(options);
    console.log('发布备份完成，副本检查通过，摘要清单已生成。');
  } catch {
    console.error('发布备份失败；未生成完成清单。请检查参数、目标是否已存在、权限及所需密钥。');
    process.exitCode = 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main(process.argv.slice(2));
