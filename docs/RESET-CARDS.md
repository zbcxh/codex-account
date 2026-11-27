# 账号重置卡

账号额度卡片下的“重置卡”入口记录人工领取、使用、作废流水，展示剩余可用张数。记录不调用官方服务、不消费真实卡、不修改额度或重置倒计时；操作人员应在实际操作后登记。

领取按批次记录正整数张数、发生时间、可选有效期及备注。使用和作废必须选择本账号的领取批次，不能超过该批次未使用或作废的张数。有效期到达后不计入可用余额，禁止再登记使用，仍可登记作废。无有效期表示未设置，不代表官方承诺永久有效。

只读沿用账号可见范围和账号菜单权限；写入另外要求 `accounts.edit`。正文读取完成后重新核验会话、菜单、账号范围和权限。操作人编号为登记时的人员编号，系统身份为 0。流水不可编辑，发生时间和登记时间分别保存。账号隐藏、删除映射不影响记录；删除账号额度历史目前保留独立人工流水，同一账号再次上报时可重新查看。

## API

`GET /api/account/:id/reset-cards` 返回 `{account_id, available, batches, history}`。`available` 为未过期批次的剩余张数之和。批次含 `id, quantity, remaining, received_at, expires_at, note`；`expires_at` 为 Unix 秒或 `null`。历史含 `id, batch_id, kind, quantity, occurred_at, recorded_at, actor_id, note`，时间均为 Unix 秒。

`POST` 同一路径接受 `{request_id, kind, quantity, occurred_at, expires_at?, batch_id?, note?}`：

- `request_id`：16–80 个字母、数字或短横线。账号内唯一；相同内容重复提交不重复执行，不同内容返回 409。
- `kind`：`receive`、`use`、`void`。张数为 1–10000 的整数。
- 发生时间不能晚于服务端当前时间；使用或作废不能早于领取时间。
- 领取可设有效期，必须晚于领取时间；使用、作废必须给批次，不接受有效期。
- 备注最多 500 字。成功返回最新读模型。写入不自动重试；超时后先刷新核实。

数据持久保存在 `reset_card_batches` 和 `reset_card_events`，服务启动只追加缺失表和索引。发布备份包含这两张表，回退程序不覆盖数据库。
