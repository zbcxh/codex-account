# 管理员手动 OTA

后续版本统一使用 [采集器版本一键发布指南](采集器版本一键发布指南.md) 的发布入口，自动完成同源ZIP、摘要、递增序号、签名及云端可信版本登记；设备升级任务仍由面板手动下发。

本功能只升级本项目 Windows x64 采集器 EXE。管理员选择设备和可信发布版本后创建任务，设备在下一次正常成功上报后领取。没有安装信任根和独立升级器的旧设备显示不支持。离线、禁用及暂停设备不会因面板操作被启用。

## 首次可信安装

新版分发ZIP已将正式 `ota.production.trust.json`、独立升级器和安装核心集成到 `Install.cmd`：在应用采集模式的同一生命周期锁内先安装OTA支持，再按原状态恢复采集。已有完整同公钥安装复用，不覆盖升级器或任务；不完整资产或不同公钥拒绝并保留现场。下文独立安装命令保留为维护入口，普通接入人员不再需要执行。

支持版采集器需要手动安装一次。常驻转换仍使用 `Install-ResidentMode.ps1`，默认预览；`-Apply` 保留禁用状态，`-Start` 是单独的启用授权。

OTA 支持安装使用 `client-compiled/Install-OtaSupport.ps1 -CollectorPath <支持版EXE> -UpdaterPath <独立升级器EXE> -TrustFile <人工核验公钥JSON>`，默认预览；`-Apply` 才安装。公钥 JSON 包含 `key_id`、RSAParameters 的 Base64 `modulus`、`exponent`；固定 RSA-3072。安装入口不接收私钥，不覆盖既有信任根或未知任务，也不启动任务。

本次开发和隔离验证只使用临时测试密钥。分发包不含测试信任根或正式私钥；未配置可信公钥时，程序不宣称已可执行正式 OTA。正式信任根、可信首次安装和真实发布需单独完成。

## 离线签发与服务端配置

离线私钥保存在仓库及服务端运行目录之外。辅助工具只生成本机发布资产，不上传、不修改运行配置：

```powershell
node tools/build-ota-release.mjs --exe <采集器EXE> --private-key <仓库外私钥PEM> --seq <递增正整数> --version <主.次.补丁> --key-id <固定ID> --expires-at <Unix秒> --out <全新输出目录>
```

输出 `release.json`（原始清单及签名）与 `<sha256>.exe`。仅将程序复制到服务端显式配置的固定产物目录；公钥 PEM、固定 key_id 及目录通过 `--ota-public-key`、`--ota-key-id`、`--ota-artifacts` 启动参数设置。没有这些参数时拒绝登记发布。修改运行配置、启动或重启服务属于部署，本次不执行。

管理员向 `POST /api/ota/releases` 提交 `release.json` 信封，服务端验签并核验磁盘摘要、大小后登记。`POST /api/ota/list` 返回可信发布、设备能力及任务；`POST /api/ota/jobs` 接收 `machine_ids`（最多100个唯一正整数）与 `release_seq`，返回逐设备 `job` 或 `error`。上述接口使用现有内存管理口令，写入等待正文后重新鉴权，不自动重试。

## 设备协议

- 当前上报成功后，支持设备使用令牌调用 `POST /api/client/ota/poll`，正文为 `capability:{protocol:1,release_seq,key_id}`；返回 `job` 或 `null`。历史补传及重放响应不触发升级。
- `job` 包含身份、唯一 `job_id`、目标 `seq`、原始 UTF-8 `manifest`、Base64 `signature` 和固定同源 `download_path`。
- `GET /api/client/ota/download/<job_id>` 必须持有该任务设备令牌，拒绝其他设备、终态及过期任务。程序最大20MiB，流式校验，禁止重定向和任意路径。
- `POST /api/client/ota/ack` 接收 `job_id`、`state` 和可选安全错误码。状态单调，允许确认丢失后的前跳，终态同值重试幂等；`verified` 及之后保留最高接受序号。

清单所有时间为 Unix 秒；字段固定为 `protocol, release_seq, version, platform, min_updater, filename, sha256, size, issued_at, expires_at, key_id`。签名覆盖原始清单字节；拒绝重复字段、未知字段、错误类型、过期、错误平台、降级及未知信任根。

## 替换与恢复

独立升级器由固定同用户任务启动，在常驻资源 Job 外运行。下载与验签后，通过私有停止标记等待采集器释放生命周期锁，最长5分钟，不按名称强杀进程。替换前核验任务、程序及上一版本摘要。`File.Replace` 与阶段日志共同决定断电恢复或唯一上一版本回滚；第三方冲突保留证据并停止。

新程序只读健康检查不配对、不上报、不重建身份。恢复启动只依据升级前运行状态，保持任务禁用及暂停标记；新采集器等待已核验升级器退出后才启动官方进程。配置、令牌、client_id、服务地址、周期及队列均不随升级替换。

“已安装/本地检查通过”不等于真实额度送达。网络、官方版本资源及吴工电脑运行效果仍需后续真实验收。

首次 OTA 支持安装若在复制或任务注册后失败，会保留已写入资产并拒绝普通重试覆盖。应由项目所有者核对固定升级器摘要、同用户任务定义和公钥，按错误证据修复；不要删除设备配置或令牌强制重装。升级后恢复任务采用至多一次请求，断电或任务调度失败时可能仍保持停止；查看管理任务状态和本机计划任务，确认归属后再人工恢复。任何“本地检查通过”均不表示任务已经运行或额度已经送达。

## 隔离验证入口

2026-11-28已为本人设备完成独立升级器、正式公钥和同用户任务的首次安装，保留配对及常驻配置。Windows省略默认RunLevel时按最低权限校验，显式提升权限继续拒绝。云端公钥为 `/opt/codex-accounts/ota-trust/production-20261128.pem`，密钥ID为 `codexquota-prod-20261128`；私钥仅在本机仓库外 `%LOCALAPPDATA%\CodexQuotaSigning\production-20261128\private.pem`，不得提交或上传。首个版本已离线签名，正式发布登记及真实OTA替换尚未执行，不能把能力上报当成完整升级验收。

```powershell
node --test tools/test-ota.mjs tools/test-ota-routes.mjs tools/test-ota-release.mjs tools/test-admin-rotation.mjs
python tools/test-ota-http.py --help
powershell.exe -NoProfile -ExecutionPolicy Bypass -File client-compiled/build-tests.ps1 -OutputDirectory <独立临时目录>
# 在构建目录运行 OtaTests.exe；仅临时密钥、合成程序、回环服务与任务替身。
```
# 独立升级页面

任务列表的 `success_reported_at` 为安装确认后、同一设备身份成功采集并接收的目标版本和 SHA-256 匹配上报时间（Unix 秒），没有证据时为 `null`。历史补传、未来时间、仅在线、仅验签或本地检查均不作为成功证据。`installed` 且有该证据显示“升级成功”，否则仍显示等待正常上报；刷新升级列表读取最新判定。客户端阶段与现有数据保持不变。

账号管理分组中的“升级采集器”菜单对应 `/ota`，使用 `menu.ota` 和 `ota.manage` 分别控制页面与操作。页面打开后自动读取可信版本、设备能力和升级任务；刷新只读取快照，不自动选版本、不自动创建任务。设备、状态、升级能力和选择条件单独列出，设备及任务文本单行省略并提供完整提示。原设备监控的升级弹窗入口移除。

既有同时拥有 `menu.devices` 与 `ota.manage` 的用户一次性迁移获得新菜单，普通设备查看者不获新增升级权；后续撤销菜单不会因重启重新授予。设备范围仍按各用户的设备列表限制。


## 手动安装版本序号同步（1.0.3）

客户端poll请求增加可选 `installed:{version,sha256}` 与 `sync_only:boolean`；服务端返回可选 `installed_release:{manifest,signature}|null`。只有版本、SHA-256、固定key_id均匹配的已登记可信发布才返回原签名；同步请求不领取或下发任务。旧请求缺少字段时仍兼容。

统一Install.cmd在完成替换、持有生命周期和poll锁时尝试同步，不生成额度报告，不改变配对、周期、模式及禁用暂停。离线或登记未完成时提示待同步，采集器在后续本轮实时上报成功后重新联系；历史补传与重放不触发同步。

客户端独立验签并核对磁盘实际程序摘要和版本，只前移最高接受序号。记录写入私有 `ota/installed-release.json`，与旧OTA事务分开；能力为该记录与原事务最高序号的MAX，不回退、不覆盖活动事务。已安装证明可使用过期签名，但仅确认本机已有程序，绝不据此下载或安装过期发布。

升级页面分“升级列表”和“升级任务快照”页签。列表分列展示当前采集器版本与OTA最高接受序号；任务快照对最近最多200条记录每页10条分页，不自动下发任务。当前版本与最高序号分别展示，手动安装低版本不会降低既有防降级序号。