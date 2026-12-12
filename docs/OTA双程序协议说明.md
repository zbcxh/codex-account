# OTA 双程序协议说明

本说明定义 protocol 2 新增字段；protocol 1 保留原字段、签名和采集器下载入口。时间均为 Unix 秒，摘要为小写 SHA-256。

## 清单与发布

签名覆盖原始 UTF-8 平面 JSON 字节。protocol 2 保留原清单字段，`protocol=2`、`min_updater=2`，新增 `updater_filename=CodexQuotaUpdater.exe`、`updater_sha256`、`updater_size`；原 `filename` 仍固定 `CodexQuotaCollector.exe`。两个程序各限制 20MiB。未知、重复、嵌套字段或错误类型均拒绝。

`tools/build-ota-release.mjs` 原参数不变，新增可选 `--updater <路径>`；提供时签发双程序信封，输出两个摘要命名 EXE 与 release.json。导出接口 `signRelease(bytes, privateKey, metadata, updaterBytes=metadata.updater)` 支持第四参数 Buffer 或 metadata.updater Buffer，缺省仍单程序。

`tools/Publish-OtaRelease.ps1 -Bundle` 从同一安装包提取采集器和升级器，核对包内清单摘要后双签名、逐个摘要上传并登记；不提供开关时保留单程序。发布登记逐个核验固定产物目录中的大小和摘要，不修改现有七列任务表契约。

## 能力、同步与下载

设备能力保留 `protocol=1`，增加 `bundle_protocol=2`，必须同时 `independent_poll=1`；客户端只在固定启动器、升级器和任务动作核验成功后发送。旧能力联系不会擦除持久双程序能力，但每次领取双程序必须在本次独立 poll 提交该字段。创建任务依据绑定设备身份的持久能力。

poll 的 installed 保留采集器 `version`、`sha256`，增加 `bundle_protocol=2`、`updater_version`、`updater_sha256`。双程序发布的 installed_release 同步要求两个版本与摘要均匹配目标清单；升级器版本须等于发布 version。

采集器下载仍为 `/api/client/ota/download/<uuid>`，升级器固定为 `/api/client/ota/download/<uuid>/updater`。每次独立核对设备令牌、任务归属、活动阶段、签名、有效期与同一只读文件句柄的字节摘要；没有其他产物枚举或任意路径。

## 成功证据

管理员列表 capabilities 返回 `bundle_protocol`（未确认时0）、`updater_version`、`updater_sha256`、`updater_reported_at`（未知时 null）。只有独立 poll 且能力与 installed 的 bundle_protocol 均为2才记录升级器运行身份；该记录不更新额度在线时间。

protocol 2 任务的 success_reported_at 需要安装之后目标采集器的新真实成功上报，以及安装之后同设备目标升级器版本与摘要的运行确认。历史运行确认、历史补传、其他身份或未来时间不能证明成功；缺少任一证据保持 null。任务另返回 updater_reported_at 表示匹配的安装后升级器证据；不改变客户端单调阶段。

升级器运行确认按任务、设备身份、发布序号及目标版本摘要持久保留首次匹配时间；后续设备升级更新当前运行版本时，历史任务成功不会回退。安装之前的能力快照不作为任务确认迁移或复用。
