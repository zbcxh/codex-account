# 云端部署与恢复

本文记录已核实的云端拓扑和本次发布执行要求，不代表本次发布已经完成。实际版本、摘要、备份、验证和结果由发布记录补充。企业微信成员真实送达尚未验收。

## 已核实环境

| 项目 | 当前值 |
| --- | --- |
| 访问方式 | Workbench CLI |
| 实例及地域 | `i-wz9gvc5yusaoavrvurpz`，`cn-shenzhen` |
| 域名 | `codex.zbcxh.fun` |
| systemd 服务及用户 | `codex-accounts`，`codexquota` |
| WorkingDirectory | `/opt/codex-accounts/current` |
| 当前目录链接目标 | `/opt/codex-accounts/releases/pairing-reset-20261125-0945`，仅为本次发布前核验值 |
| Node | `/opt/node-v24.22.2-linux-x64/bin/node` |
| 数据库 | `/var/lib/codex-accounts/quota.sqlite3` |
| 后端 | `127.0.0.1:8787`，启用 `--trust-loopback-proxy` |
| Nginx | `/www/server/panel/vhost/nginx/codex.zbcxh.fun.conf` |
| 环境文件 | `/etc/codex-accounts/mcp-20261105.env`，私有备份，不展示内容 |

云端未使用 `server.config.json`。Nginx 必须覆盖写入 `Host`、`X-Quota-Client-IP`、`X-Forwarded-Proto`，不能透传访客伪造的来源和 HTTPS 标记。后端只监听回环；代理受信任设置不应扩大为信任公网请求。

## 发布准备与完整备份

1. 核对待发布源码范围、未提交状态、生产前端构建及相关隔离测试。关闭演示模式，记录文件摘要；不将本机凭据、数据库、日志或测试信任材料放入发布包。
2. 为本次发布创建全新 `/opt/codex-deploy/<release>/`，所有者为 root、权限 `0700`。备份旧运行目录及其摘要、current 链接目标、systemd unit 和 drop-ins、环境文件、Nginx 配置。私有文件不得写入公开输出。
3. 用本次工具生成完整数据库快照，目标必须是尚不存在的子目录：

```sh
/opt/node-v24.22.2-linux-x64/bin/node /path/to/candidate/tools/backup-release.mjs \
  --db /var/lib/codex-accounts/quota.sqlite3 \
  --to /opt/codex-deploy/<release>/snapshot
```

`--config <文件>` 可选；本环境没有该配置文件，不应虚构或导出环境文件为 JSON。环境文件另作私有备份。工具通过 `VACUUM INTO` 保留所有表和已提交 WAL，以 `quick_check` 验证副本，复制存在的数据库同路径 `.pairing-key`、`.wecom-key`，最后写大小及 SHA-256 清单。两种密钥独立；相应密文存在却缺有效密钥时拒绝生成完成清单。失败目录不当成功备份，重试另建全新目录。旧 `tools/backup.mjs` 不能替代本次完整快照。

## 切换窗口

1. 先私有保存 `history_cleanup_policy` 原策略，再暂停自动清理，保留版本及期限。服务启动会触发清理，不能先恢复开关。
2. 停止已核实的 `codex-accounts` 服务，核对无服务写入，在停服窗口再次生成 `final-snapshot` 全库及密钥备份；确认清单和摘要。保留原策略文件，因为此时快照中的开关可能已暂停。
3. 将验证过的候选放入全新 releases 目录，核对 `codexquota` 可读取程序和所需数据。通过同目录临时链接加原子重命名切换 current，再启动服务；不得覆盖旧发布目录。
4. 核对 systemd、回环端口、HTTPS、静态入口、代理头及人员鉴权。验证 `admin` 加系统授权码经普通表单登录虚拟 ID 0，并确认人员体系启用后旧 IP 解锁、浏览器绑定和全局 MCP 不再替代登录。不把端口监听当业务验收。
5. 以 CAS 比较当前策略版本、期限和暂停状态；仅在与保存值一致时恢复原自动开关。若其他管理员修改了策略，保留证据人工核对，不覆盖。记录发布版本、摘要、备份路径、实际检查和未验收项。

## 失败与恢复边界

优先保持新鉴权修复并修正故障。旧服务若没有人员权限体系，不能仅为恢复可用性就将其重新暴露公网；必要时保持停服或隔离公网，再处理兼容回退。程序回退不等于数据库回退，不能将新旧 schema 兼容性视为已证明。

整库恢复仅限停服、确认最终备份后没有新写入的窗口，恢复数据库时必须恢复匹配的独立密钥并核对权限及摘要。已有新上报或管理写入时不得盲目覆盖数据库；保留现场并制定恢复方案。不要恢复或重建设备身份来解决程序故障，不清空队列、历史或通知占位。恢复后同样按 CAS 核对原清理策略。
