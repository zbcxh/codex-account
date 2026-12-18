import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {ResetCardAlerts} from '../server/reset-card-alerts.mjs';

test('按 5、2、1 天提醒并跨实例去重，跳过不可用卡和不再可见账号', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE TABLE reset_card_official(account_id TEXT, collected_at INTEGER, payload_json TEXT);
      CREATE TABLE account_alias(account_id TEXT, display_name TEXT);
      CREATE TABLE account_profiles(account_id TEXT, pool TEXT);
      CREATE TABLE account_hidden(account_id TEXT);
      CREATE TABLE quota_snapshot(account_id TEXT);
      INSERT INTO account_alias VALUES ('private','不能发群的名称'), ('hidden','隐藏');
      INSERT INTO account_profiles VALUES ('private','private');
      INSERT INTO account_hidden VALUES ('hidden');`);
    const day = 86400;
    let now = 10 * day;
    const expires_at = now + 5 * day;
    const available = {card_id: 'a'.repeat(64), status: 'available', expires_at};
    const insert = db.prepare('INSERT INTO reset_card_official VALUES (?, ?, ?)');
    // 隐藏与已删账号仍可能残留官方快照，不能进入提醒范围。
    for (const account of ['private', 'hidden', 'deleted']) {
      insert.run(account, now, JSON.stringify({available_count: 1, credits: [
        available, {...available, card_id: 'b'.repeat(64), status: 'redeemed'},
        {...available, card_id: 'c'.repeat(64), expires_at: now},
      ]}));
    }
    const sent = [];
    /** 功能：捕获隔离投递结果；参数：文本和天数档位；返回值：完成的 Promise。 */
    async function send(text, days) {
      assert.match(text, /专属池账号/);
      assert.doesNotMatch(text, /不能发群的名称|隐藏|deleted/);
      sent.push(days);
    }
    const alerts = new ResetCardAlerts(db, () => now);
    const restarted = new ResetCardAlerts(db, () => now);
    await Promise.all([alerts.check(send), restarted.check(send)]);
    now = expires_at - 2 * day;
    await restarted.check(send);
    now = expires_at - day;
    await restarted.check(send);
    await restarted.check(send);
    assert.deepEqual(sent, [5, 2, 1]);
    db.exec("DELETE FROM reset_card_official WHERE account_id='private'");
    insert.run('private', now, JSON.stringify({available_count: 1, credits: [{...available, card_id: 'd'.repeat(64)}]}));
    await alerts.check(send);
    assert.deepEqual(sent, [5, 2, 1, 1]);
  } finally {
    db.close();
  }
});
