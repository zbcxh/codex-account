const day = 86400;
const expiryFormat = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', dateStyle: 'medium', timeStyle: 'short',
});

/** 功能：检查官方重置卡并持久去重推送；参数：数据库和 Unix 秒时钟；返回值：提醒管理实例。 */
export class ResetCardAlerts {
  /** 功能：初始化每卡每档投递占位及候选查询；参数：数据库和时钟；返回值：实例。 */
  constructor(db, clock = () => Math.floor(Date.now() / 1000)) {
    this.clock = clock;
    this.running = false;
    db.exec(`CREATE TABLE IF NOT EXISTS reset_card_expiry_notice (
      account_id TEXT NOT NULL, card_id TEXT NOT NULL, days INTEGER NOT NULL,
      claimed_at INTEGER NOT NULL, PRIMARY KEY(account_id, card_id, days)
    )`);
    // 仅从当前快照取卡，旧观察历史和仅补录数量不作为有效期依据。
    this.candidates = db.prepare(`WITH cards AS (
      SELECT o.account_id, c.value->>'card_id' AS card_id,
        c.value->>'expires_at' AS expires_at,
        CASE WHEN p.pool='private' THEN '专属池账号'
             ELSE COALESCE(NULLIF(a.display_name,''),'公共池账号') END AS account_label
      FROM reset_card_official o JOIN json_each(o.payload_json, '$.credits') c
      LEFT JOIN account_alias a ON a.account_id=o.account_id
      LEFT JOIN account_profiles p ON p.account_id=o.account_id
      WHERE o.collected_at<=:now AND c.value->>'status'='available'
        AND o.payload_json->>'available_count'>0
        AND NOT EXISTS (SELECT 1 FROM account_hidden h WHERE h.account_id=o.account_id)
        AND (a.account_id IS NOT NULL OR EXISTS (
          SELECT 1 FROM quota_snapshot q WHERE q.account_id=o.account_id
        ))
    ), bands AS (
      SELECT *, CASE WHEN expires_at<=:one_day THEN 1 WHEN expires_at<=:two_days THEN 2 ELSE 5 END AS days
      FROM cards WHERE expires_at>:now AND expires_at<=:five_days
    )
    SELECT b.* FROM bands b WHERE NOT EXISTS (
      SELECT 1 FROM reset_card_expiry_notice n
      WHERE n.account_id=b.account_id AND n.card_id=b.card_id AND n.days<=b.days
    ) ORDER BY b.expires_at, b.account_id, b.card_id LIMIT 10`);
    this.claim = db.prepare(`INSERT OR IGNORE INTO reset_card_expiry_notice
      (account_id, card_id, days, claimed_at) VALUES (?, ?, ?, ?)`);
  }

  /** 功能：发送当前档位的待提醒卡；参数：异步群推送函数，接收文本和档位；返回值：本轮完成的 Promise。 */
  async check(send) {
    if (this.running) return;
    this.running = true;
    try {
      const now = this.clock();
      const cards = this.candidates.all({now, one_day: now + day, two_days: now + 2 * day, five_days: now + 5 * day});
      // 先占位再调用群机器人，超时或进程重启时不重发同一档。
      const deliveries = cards.map(async card => {
        if (!this.claim.run(card.account_id, card.card_id, card.days, now).changes) return;
        const label = card.account_label.replace(/[\r\n\t]/g, ' ').slice(0, 80);
        const expiry = expiryFormat.format(card.expires_at * 1000);
        await send(`【Codex 重置卡即将到期】\n账号：${label}\n有 1 张可用重置卡将在 ${card.days} 天内到期。\n到期时间：${expiry}（北京时间）`, card.days);
      });
      const settled = await Promise.allSettled(deliveries);
      if (settled.some(result => result.status === 'rejected')) throw new Error('reset_card_notice_failed');
    } finally {
      this.running = false;
    }
  }
}
