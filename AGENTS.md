# AGENTS.md

<!-- 更新日期：2026-10-29 -->

## 适用范围与工作原则

本文件适用于项目根目录及所有子目录；子目录如有更具体的规则，在其范围内优先适用。用户明确指令优先于本文中的默认流程。

1. 先阅读相关源码、测试及领域文档，再修改；关键业务需求不明确时先澄清，不凭假设决定行为。
2. 最小化变更，复用现有模块，不做无关重构、依赖升级或替换技术栈。
3. 保护已有修改，不擅自执行会丢失改动的 `reset --hard`、`git clean`、强制覆盖或强制推送。先检查 Git 状态；无法读取时说明限制，不假定工作区干净。
4. 分清源码修改、隔离验证、构建、发布、重启、客户端安装和真实上报的结果。按用户任务及已有授权完成必要步骤，不因步骤分开而重复索要确认；单独请求分析或改代码不自动包含操作正式环境。
5. 对破坏性或不可逆操作、重大业务或架构调整，以及超出授权范围的操作，先说明影响并取得必要确认。
6. 验证结果以本次实际输出为准；历史文档中的“已验证”不能直接用于当前源码或新产物。

## 项目定位与目录

本项目汇总多台 Windows 设备的 Codex 账号额度、设备状态及上报配置，提供管理面板和采集客户端。采集、展示和管理不应擅自登录、切换或替换用户的 Codex 账号。

| 路径 | 职责与边界 |
| --- | --- |
| `server/server.mjs`、`server/schema.sql` | Node 服务入口及 SQLite 表结构；涉及接口或数据库时先阅读实际实现 |
| `server/*.mjs` | 账号记录、设备合并、在线状态、上报周期、迁移、配对安全、历史清理等领域模块 |
| `web/dist/` | 唯一 Vue 面板的本机构建产物；无版本选择器时作为静态入口 |
| `web/src/` | Vue 3、TypeScript、Pinia、Vue Router、Element Plus、ECharts 管理面板 |
| `web/tests/` | 前端领域与展示规则测试 |
| `client-compiled/` | 正式 C# 采集器、安装脚本、构建入口及验证记录 |
| `client-compiled/QuotaPrototype.cs` | 最新采集器共用的 RPC、身份校验、传输与进程树保护；测试入口不作为另一套采集器交付 |
| `client/` | 仅可能遗留本机敏感配置，不再包含 PowerShell 采集器源码 |
| `tools/` | 服务管理、专项验证及辅助工具；执行前检查是否访问真实数据、启动进程或修改任务 |
| `docs/` | 领域协议、部署、安装和操作说明 |
| `server/web-releases/`、`server/web-current.json` | 已构建前端版本及版本选择器；切换属于部署操作 |
| `releases/` | 客户端分发包，不是源码修改入口 |
| `server/data/` | 运行数据、数据库及日志，不能当测试目录或可随意清理的产物 |

目录用途依据当前可读源码和文档整理。不可读取的文件、配置和运行状态必须在需要时核实，不通过改权限或复制凭据绕过访问限制。

## 先读哪些资料

- 前端：`web/README.md`、`web/交互行为规范.md`、`web/界面设计规范.md`，再读 `web/src/api.ts`、`web/src/types.ts`、相关 store、页面和测试。
- 上报周期与在线状态：`docs/采集上报周期配置协议.md`、`server/reporting-config.mjs`、`server/online-status.mjs`。
- 账号及时间：`docs/账号记录管理说明.md`、`docs/账号设备上报时间说明.md`、对应服务端模块。
- 设备合并、历史清理、地址迁移：`docs/设备合并操作说明.md`、`docs/历史记录清理说明.md`、`docs/采集服务器迁移指南.md`。
- 配对与权限：`docs/设备配对安全协议.md`、相关服务端鉴权和客户端实现。
- 客户端：`docs/采集器构建安装指南.md`、`client-compiled/README.txt`、构建及安装脚本。
- 部署：`docs/本地部署指南.md`、`docs/Vue管理面板部署说明.md`、实际服务管理脚本。

文档可能包含某次任务的范围、旧版本记录或待验证结论；不要把这些文字当作当前运行状态。发现文档与实现冲突时，指出冲突并核实业务要求。

## 当前数据语义与兼容约束

以下描述当前实现及应保持的兼容行为；用户明确要求调整业务规则时，核实影响并同步实现、文档与测试，不将现状视为永久禁止修改的要求。

- 账号额度使用服务端分组规则，不将多设备或多窗口额度简单相加。未知额度、账号身份、时间和性能数据保持未知，不补为 100%、当前时间或模拟值。
- 只有符合实际身份校验来源的记录才可标为已核验；不能用设备名或历史账号推断当前账号。
- 在线状态基于最近成功额度上报和设备实际周期，当前规则包含 120 秒宽限；实际周期未知或无效时按 5 分钟兼容，未来或无效上报时间不标为在线。期望周期不能替代尚未确认的实际周期。修改时同步前后端和在线保护测试。
- `accounts[].machines[].last_reported_at` 为账号与设备联合聚合的 `MAX(reported_at)`，单位是 Unix 秒或 `null`；不代表 Codex 最后使用时间，不能拿其他账号心跳代替。
- 区分隐藏账号、删除映射、删除账号记录、合并设备和清理历史；未经需求确认，不混淆操作后果或扩大删除范围。
- 手动删除账号记录、合并设备与执行历史清理保留现有管理员鉴权、一次性预览、二次确认、事务重检及回滚保护；不要将这套流程泛化到删除映射等其他操作。已启用的自动清理按策略运行，不需要每批人工确认；不自动重试结果不确定的管理写入。
- 修改上报周期、迁移协议时保留旧客户端兼容及明确确认状态。设备合并不覆盖目标设备身份、令牌和配置；服务器迁移不能绕过目标证明、证书检查或降级 HTTPS。

## 凭据与真实环境保护

- 不输出、提交或打包真实 bootstrap 口令、配对码、设备令牌、`auth.json`、DPAPI 文件或其他登录凭据。`server/server.config.json`、`client/client.config.json`、`.env.local` 按可能含敏感值处理；排查时只读取必要字段并脱敏。无凭据的配置模板可按项目现有约定维护。
- Vue 面板的管理口令仅驻留内存，不写 URL、日志、浏览器存储或测试快照。前端授权提示不能代替服务端鉴权，读取解锁不等于管理授权。
- 不将真实 SQLite 数据库、队列、日志或用户配置复制到测试夹具、分发包和公开输出中。需要备份时按任务范围和现有文档处理，保护备份访问权限。
- 真实配对、删除、合并、迁移、采集上报、任务注册、安装或卸载须在用户任务的授权范围内；已有明确授权无需重复确认。隔离测试中的合成配对、临时库删除和任务替身不等于正式操作。不要为验证功能清空真实队列、重建正式数据库或重新生成设备身份。
- 客户端升级保留原 `client_id`、DPAPI 令牌、服务地址和现有配置；DPAPI 用户不匹配时停止依赖解密成功的写入或重配，继续只读排查用户身份和错误原因，不通过删除配置强制重配。
- 服务启动可能触发已启用的历史清理；不要仅为检查语法启动正式服务。已授权部署按部署文档保留并恢复原策略，不能擅自重置配置。

## 开发和验证

- 表格文本统一单行展示，超出列宽时使用省略号，并通过鼠标悬停提示（tips/tooltip）展示完整文本；设备名称、设备列表、来源 IP、地区等列同样遵守，不用多行堆叠长文本。

前端文档要求 Node 22.12 以上；服务端和部分测试使用 `node:sqlite`，前端测试使用类型剥离功能，执行前确认实际 Node 支持。不要把文档中曾测试的版本当成本机现状。

在 `web/` 中使用现有脚本：

```powershell
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
```

首次安装、锁文件变化或确认依赖损坏时按需执行 `npm.cmd ci`；不为普通修改无故重装全部依赖。开发服务 `npm.cmd run dev` 默认监听本机 5173，`/api` 默认代理至本机 8787，可用 `VITE_API_TARGET` 调整；开发代理不能作为生产鉴权边界。

`VITE_DEMO=true` 仅用于合成演示；正式构建明确关闭演示模式。普通构建输出 `web/dist/`，不自动切换正式版本。

后端优先语法检查和对应的隔离测试，例如从根目录运行：

```powershell
node --check server/server.mjs
node --test tools/test-account-device-times.mjs
node --test tools/test-online-status.mjs
node --test tools/test-account-records.mjs
node --test tools/test-device-merge.mjs
node --test tools/test-history-cleanup.mjs
node --test tools/test-pairing-security.mjs
```

这些是按改动范围选择的入口，不要求每次全量执行；先阅读测试，确认使用内存或临时数据库及隔离配置。其他 Python、PowerShell、安装器、RPC 测试尤其要核实外部调用和任务副作用，不盲目批量运行 `tools/`。

客户端正式构建使用 `client-compiled/build.ps1`，测试驱动使用 `client-compiled/build-tests.ps1`，文档支持的环境为 Windows PowerShell 5.1 与系统 .NET Framework 编译器，源码保持 C# 5 兼容。脚本默认输出到 `client-compiled/bin/`，可通过 `-OutputDirectory` 指定独立目录；不要覆盖正式运行或凭据目录。构建不会代替安装和真实上报验收。共享源码、具体命令及验证范围以客户端指南和脚本为准。

验证随风险选择：纯文档修改检查路径、命令和一致性即可；代码修改运行相关测试；界面变更增加适当的真实页面验证。类型检查、构建、端口监听、任务退出码均不能单独证明实际额度送达或部署验收完成。

## 低配常驻采集器

- 统一 `Install.cmd` 安装入口提供单轮与常驻选择，新设备回车默认单轮，已有设备回车沿用原模式；已有设备跨模式切换需明确确认，确认期间任务漂移拒绝。新设备选择常驻时只准备配对和禁用任务，不先执行单轮采集；旧禁用状态保持，暂停设备不能转单轮绕过暂停。

- 同一 C# EXE 的 `--resident` 为显式常驻入口，原 `--run` 保留；外层 Job 包含控制进程及后代，内层只回收自有官方会话。
- 默认 CPU 硬限额 5%，私有提交启动/稳定预算300/200MiB；工作集、实际私有提交和内核历史计数分开解释，合成测试不能证明真实官方版本或目标电脑达标。
- `resident.schedule.json` 为内部实际周期；不能拿旧任务触发器或期望周期冒充。暂停标记只由显式恢复清除，清理状态未知不得自动重建。
- 常驻安装入口默认只预览；Apply保留原禁用状态，Start另行显式启用。不能覆盖运行中的生命周期锁，也不能用普通安装入口静默降回单轮。详情见 `docs/低资源常驻采集器说明.md`。

## 管理员手动 OTA

- 分发包内置正式公钥及OTA安装支持，统一 `Install.cmd` 在采集启动前一并安装；完整同公钥资产复用，不覆盖既有升级器或任务，部分资产或换钥停止核验。公钥仅含三个公开字段，不得包含私钥。

- `server/ota.mjs` 管理可信发布、设备能力、单调阶段和定向任务；`docs/管理员手动OTA升级指南.md` 定义接口、时间单位与首次可信安装流程。
- `client-compiled/OtaCore.cs`、`OtaClient.cs`、`OtaTransaction.cs` 为同一采集器的可选升级支持；独立升级器通过固定同用户任务运行，不继承常驻 Job。
- 未手动安装可信公钥和升级器时不宣称可执行正式 OTA。测试信任根、临时密钥、测试驱动和状态目录不得进入分发包；正式密钥、首次可信安装及真实发布不包含在隔离验证内。
- 常驻/单轮的历史补传与重放响应不能触发 OTA；替换保留身份、令牌、配置、队列、周期、模式及禁用暂停状态。任务/程序摘要冲突保留恢复证据，不按名称强杀未知进程。
- OTA 首次安装脚本依赖 `Install-OtaSupport.Core.ps1`，分发时须同时包含；默认预览，不启动任务。安装中途失败和恢复启动未确认的人工处理边界见 OTA 文档。

## CodeGraph 代码索引

- 当前项目的 AOCI 和 CodeGraph MCP 均在 `.codex/config.toml` 配置，命令使用本机绝对路径并绑定本项目。优先使用会话中已加载的对应 MCP 工具；新建或重新加载配置后需由 Codex 重新加载 MCP，再核实连接状态。不要为修复本项目接入而修改全局配置。
- 本机已有 `codegraph` 命令，项目索引保存在 `.codegraph/`。开始源码定位或影响分析前，按需运行 `codegraph status` 检查状态；源码变化后用 `codegraph sync .` 同步，不必每次完整重建。
- 使用 `codegraph explore "AccountRecords handleReport" --max-files 3` 查看相关符号源码和调用关系；`codegraph callers`、`codegraph callees`、`codegraph impact` 用于进一步追踪。
- CodeGraph 辅助定位调用关系，AOCI 记录模块职责和业务约束；二者都不能替代必要的源码检查和运行验证。当前本机索引识别 C#、JavaScript、Python、TypeScript、Vue，未覆盖的 PowerShell 等文件仍直接阅读源码，不把未检出关系当作无依赖。
- `.codegraph/.gitignore` 忽略本机数据库、锁及缓存。不要提交索引数据库；遇到锁错误先核对进程身份，不盲目删锁或停止其他项目进程。

## 中文注释与文档同步（强制）

1. 所有新增或修改的函数、类使用该语言的标准注释格式，写明中文功能描述、参数说明和返回值说明；无参数、无返回值时也明确说明。
2. 循环、多重条件、正则表达式和复杂转换添加中文注释，解释原因和业务约束。
3. 不删除或修改原有中文注释，除非其与代码逻辑不符。
4. 说明性注释使用简体中文，FastAPI、React、Vue 等专有名词保留英文。
5. API 出入参变化同步更新代码注释、前端类型、相关协议文档和必要测试；尤其写清时间单位、空值、权限及兼容语义。

## 发布和交付

- 用户要求“部署”时，默认按当前源码部署完整服务（全部后端模块、数据库结构及完整生产前端），不按单一功能挑选文件部署；仅在用户明确限定局部范围时执行局部部署。保留云端现有业务数据、凭据和运行配置，不用本地配置覆盖。省略不必要的重复核对；源码及产物未变化且已有有效通过证据的检查或测试不重复执行，只保留必要的构建、备份、数据兼容及上线健康验证。
- 说明文档统一使用见名知意的简体中文文件名，历史记录保留日期；重命名同步修正引用。README.md、AGENTS.md 等工具约定入口保留标准名称，脚本和程序文件不按文档规则改名。

- 前端仅维护 `web/` 的 Vue 源码；本机只保留当前选择的部署版本。历史源码从 Git 恢复并重新构建，不恢复旧面板；不手改压缩产物代替源码。
- 客户端按白名单打包，仅包含安装入口、必要脚本、EXE、说明和清单；不包含配置、数据、令牌、测试驱动或旧采集器。新产物重新记录源码版本、未提交状态及 SHA-256，不能套用旧摘要。
- 客户端 ZIP 安装包统一交付到仓库根目录 `releases/`，按版本及构建编号新增，保留所有历史包及其 SHA-256，不自动删除或覆盖旧发布。中间构建、测试驱动和打包暂存使用独立临时目录；仅清理本次独有的暂存产物，不触碰已安装采集器、计划任务、运行数据或服务部署目录。
- 本机采集器升级同时交付安装包。每次升级使用与本机安装版本相同的源码，通过 `client-compiled/package.ps1` 生成 ZIP 和对应的 `.sha256.txt`，存放在仓库根目录 `releases/`（本机为 `D:\zhoubc\projects\tools\codex-accounts\releases`）。完成升级前核对两份新文件均已落盘、ZIP 的 SHA-256 与校验文件一致，并保留旧包及其校验文件。
- 统一 ZIP 构建和交付入口为 `client-compiled/package.ps1`；仅运行必要的产物校验，不启动采集、安装或服务。`tools/test-client-package.ps1` 在合成仓库中验证打包和旧包保留边界。
- 安装客户端、重启服务、切换版本、发布或推送按用户任务及已有授权范围执行，不因修代码或构建成功擅自扩大到正式环境。
- 交付说明改了什么、实际验证了什么、是否触及运行环境，以及未验证项和阻塞。权限或环境导致未执行的检查必须明确说明，不能宣称通过。

<!-- aoci:begin -->
## AOCI 仓库认知

AOCI 为本仓库维护一个稳定、可版本化、可增量更新的仓库级认知层，供模型跨任务复用对系统的理解。

`aoci.txt` 是面向模型的结构化认知索引。它以每个受管理文件、数据库表或其他受管理对象一条独立 Entry 的方式，用符号标签与 F/R/A/S 语义表达对象的核心职责、重要关系、对外契约，以及理解或修改系统时必须知道的非显然约束和设计决策。

Header、目录段和全部 Entry 共同组成完整仓库索引，可以覆盖前端、后端、配置、数据库结构及其他受管理内容。受管理内容发生变化时，通常只需维护受影响的认知条目，不需要重新生成整个索引。

AOCI 提供系统架构、对象职责、重要关系、对外契约和关键约束的高密度视图。

### 工作原理

AOCI 采用“模型生成、模型读取”的认知闭环。

Header、Entry 和 Curation 语义的创作只按当前机器签发的 Plan 与实时 Guide 执行；由 Host 模型基于当前绑定证据独立完成。

Entry 的语义必须来自模型对真实证据的理解。不得仅依据路径、文件名、扩展名、AST、符号列表、依赖扫描、正则、固定模板或规则引擎推导、预填、拼接或改写索引语义。

对 Fresh Bootstrap，只按当前机器签发的 Plan 和实时 Guide 执行。当它们要求创作时，Host 模型创作 Root、Meta、Tag 和 F/R/A/S，提供 authoring-run 声明，并把它绑定到 Plan、Evidence 与完整 Candidate。不得要求 AOCI 填写 `origin=host_model`、制造 Receipt 或把程序生成的 Framework 当作语义。本文件不自行重建 Onboarding 流程。内部批次不是用户决策；只有遇到既有批准边界或真实的安全、漂移、CAS、Recovery 条件才停止。

### 最小使用入口

- `aoci_rules`：取得当前AOCI版本的会话运行合同。
- `aoci_overview`：建立或恢复本仓库的完整认知。
- `aoci_maintain`：受管理对象达到最终稳定状态后检查认知是否需要维护。
- `aoci_update_entry`：提交与当前证据和源码摘要绑定的完整语义更新批次。
- `aoci_report`：仅当当前布局和工具状态支持时，在证据不足、无法可靠生成语义时登记待办，不猜写。

其他MCP工具、CLI命令、参数和专项流程，以当前工具说明、Guide和 `--help` 返回内容为准，不在本文件中重复完整手册。

本区块只规定仓库接入、认知使用和收尾原则。`aoci_rules` 承载当前会话合同，Guide实时输出承载当前Plan的执行顺序与停点，工具Schema、Spec和Validator承载机器结构与判据；Prompt、Description、README和静态文档不能覆盖这些机器事实。

### 建立、生成和恢复认知

1. 每个新的 Agent Run 开始时，应先判断：

   - 本仓库是否已经存在可用的完整AOCI索引；
   - 当前上下文中是否已有与本仓库根、当前索引版本和当前AOCI服务相匹配，并且模型仍可可靠使用的完整仓库认知。

2. 仓库已经存在可用的完整索引，但当前Run没有可靠完整认知时，先调用 `aoci_rules`，再调用 `aoci_overview`。

   完整认知仍可靠时直接复用。局部不确定本身不要求机械重读系统全貌。

   本Run从已知Host上下文压缩恢复时（包括宿主注入的压缩摘要），必须把此前模型认知视为不可靠。压缩handoff不得保留或摘要正式Whole-Index，也不得保留或摘要任何Overview Header、Entry、Chunk、Challenge或Attestation正文；只能保留安全续接所需的receipt身份、未完成write或Recovery状态，以及立即重载指令。复制进handoff的Whole-Index语义或receipt不能证明恢复后模型的当前认知可靠。若当前上下文已无法可靠保留运行合同，先调用 `aoci_rules`。继续业务任务前，使用 `refresh_reasons=["context_compaction"]` 和新的 `refresh_event_id` 调用普通完整Whole-Index `aoci_overview`（不设置 `check_only` 或设为false）；不得使用 `check_only` 或认知probe。原样跟随每个 `next_cursor` 直到 `completed=true`，确认交付，并且只基于新交付正文提交一次Attestation。完成这次新的完整传输后，即使Attestation为partial或fail也消费该generation，并按既有合同继续source-bound任务，不再自动调用第二次Overview。

   AOCI可以针对 `context_compaction`、项目 `cognition_refresh_threshold` 下的机器 `semantic_threshold` 或主要 `phase_transition` 提供checkpoint与认知状态事实。只需要这些紧凑事实时使用 `check_only=true`；这些事实只向Agent提供建议，不替模型决定是否需要系统全貌。

   Agent显式调用普通 `aoci_overview`（未设置 `check_only` 或为false）时，只要能形成一致的CognitionSet，AOCI必须完整交付请求scope。不得因为已有receipt、阈值未达到或没有待处理刷新原因而抑制正文。正式认知Dirty或Stale时仍交付正文，但必须标记不可靠。存在未决恢复或无法形成一致snapshot时失败关闭，不返回混合正文。

   普通Overview返回 `continuation_required=true` 时，必须原样提交 `next_cursor` 并自动继续到 `completed=true`。不得询问用户、开始业务任务或给出阶段性系统结论。Host截断、缺块、重复、乱序、cursor失败、Index变化或`chunk_tokens`变化时停止本次认知链。Attestation完成前不得用Memory、源码、Spec、`aoci.txt`、历史会话、scope、search或Entry读取修补或补充Whole-Index认知。Challenge ordinal是正式Entry序列中的1-based位置；Header内容、注释、空行、Section/Overview/Chunk Marker、Receipt与Metadata均不计数，Chunk Receipt ordinal使用同一序列。Attestation必须原样回绑本次Challenge发布的当前`index_sha256`、`entry_sequence_sha256`与`entry_count`；旧Index、旧Entry序列、旧数量或旧Attestation均无效。完整链结束后只正式提交一次既有模型认知Attestation；同一响应只允许一次不改变语义答案的JSON Schema或字段格式修正。对象、Tag或F不匹配即失败且认知吸收不确定，不得语义重试或旁路补答。首次认知失败时还不得执行Root/Meta、Migration、全局布局或其他未重新绑定的系统级决策。上下文压缩刷新若传输完整、认知身份不变、治理对齐且没有Recovery或第三方冲突，即使Attestation为partial或fail也消耗该refresh generation，并继续原任务，不再自动重读Overview。`system_mastery_percent`只自评系统框架——架构、职责、强关系、稳定外部契约以及高熵安全和维护约束——不表示完整实现或运行实况知识；机器索引覆盖率必须分开。默认只向用户输出由本次真实覆盖率、Challenge、块数、Token和掌握度生成的规定成功或失败一句话。Host截断时提示用户把 `overview_delivery.chunk_tokens` 设置为更小的合法值后重新开始，不得自动修改。

   加法认知等级必须与严格证明字段分开解释。`delivery_verified`表示已加载Index且Host交付已确认，但完整认知验证仍未完成；应表达为“已加载且交付已验证”，不得描述为“没有认知”或“没有理解系统”。`cognition_verified`要求Attestation通过（Challenge至少80%的ordinal完全正确且对象身份至多失手一处），`cognition_governed`还要求治理对齐。通用完整读取失败句只用于真实交付故障。

   当Overview响应包含可选`cognition-state/v2`投影时，必须分别解释各维度。其Level止于`model_cognition_usable`；`strict_attestation_verified`、`governance_aligned`与`current_system_cognition_reliable`都是独立状态，绝不参与该Level。ordinal、对象身份、Tag或核心F不匹配可以导致严格Attestation失败，而模型认知仍然可用；不得仅凭这种不匹配就宣称模型没有理解系统。只有`current_system_cognition_reliable=true`允许无保留地声称当前完整系统认知可靠。投影缺失时继续使用上述Legacy解释。

   普通的只读审计、分析、检查、不修改代码或不提交、不push，不自动等于严格零写入，也不改变上述认知有效性判断。Codex Memory和历史Skill只能辅助恢复经验、用户偏好与调查方向，不能替代与当前仓库根、索引摘要、AOCI服务身份和认知范围匹配的当前认知收据；项目AGENTS和当前AOCI身份在AOCI状态上优先于历史Memory。

   只有用户明确禁止Ledger、元数据、`.aoci`运行资产及任何文件写入时，才按严格零写入处理。若必要的认知建立与该边界冲突，必须报告冲突并请求用户裁决或建议使用隔离副本，不得静默以Memory替代当前仓库认知。

3. 仓库没有可用的完整索引，或当前只有最小骨架、Header不完整、Entries未完成、必要Curation尚未裁决时，如果需要建立正式完整AOCI索引，先取得 `aoci_rules`，然后进入当前AOCI Guide。由Guide依据仓库真实状态决定下一阶段并完成必要安全步骤。

   `aoci_maintain` 不替代索引建立流程。

   不在本文件中自行重建或硬编码完整索引生成状态机。

4. 在长程任务中，模型负责保留当前认知收据并正确使用刷新门禁：

   - Host报告上下文压缩或模型已知系统全貌丢失时，执行上述强制 `context_compaction` 重载规则；AOCI不能自行推断Host事件；
   - 进入真正的主要阶段时声明 `phase_transition`，不得把函数、测试运行或小步骤当作阶段；
   - 在有用的稳定检查点通过 `check_only=true` 取得机器语义计数；
   - 除已知压缩的强制重载外，由Agent判断当前任务是否需要再次显式获取指定scope或完整Overview；
   - 在维护和对齐完成前，保留AOCI报告的Dirty或Stale可靠性状态。

### 任务收尾与认知维护

5. 纯只读问答、分析、版本核验，或没有产生受AOCI管理对象变化的任务，不需要调用维护工具。当前AOCI版本是任意`aoci_overview` check_only或`aoci_maintain`响应里的`cognition_receipt.mcp_service_version`；二进制路径是项目`.mcp.json`里的`command`，CLI不必在PATH上。

6. 发生受AOCI管理对象变化时，待其达到本次任务的最终稳定状态后，只调用一次 `aoci_maintain`。不要在每次中间修改后逐文件维护。

7. 若维护结果返回真实语义候选，Host 模型必须基于每个候选绑定的对象和必要证据，独立创作完整标签与F/R/A/S更新。通过 `aoci_update_entry` 一次提交当前机器签发批次的完整候选集合，同时原样保留每项 `source_sha256`、`candidate_id` 与对应domain批次身份。`max_entries`只限制单次请求和原子事务，不限制logical plan、Whole-Index或Managed Scope。`remaining`非零时，在当前批次成功Apply后重新调用Maintain并从新preimage继续；绝不能为满足transport上限缩减Index覆盖或自行截取返回批次。

   没有足够证据且当前布局支持 `aoci_report` 时，使用它而不猜测、套用模板或为消除待办而生成缺乏证据的认知。

8. 必须遵守工具返回的结构化状态和安全边界：

   - `repair_required`：只修复明确命中的候选，再重新提交当前机器签发的完整批次；
   - `stopped`：结束当前写入尝试并检查 `failed_step`、错误、正式写入证据与Recovery。auto模式下，已证明零写入则记录closure并重新Plan；完整Intent和可证明postimage则Resume；策略要求Rollback且preimage可证明则精确恢复后重新Plan。只有证据不足、第三方正式字节冲突、需要审批或外部动作，或命中其他真实安全边界时，才停止整个用户任务；
   - 冲突、审批、人工裁决、权限和安全信号不得忽略；
   - 已经对齐后不得重复维护或重复写入；`refresh_ready_for_overview` 是checkpoint事实，由Agent决定是否为下一阶段请求普通完整Overview。

   维护完成后如果又修改了任何受管理对象，之前的维护结果失效，应在新的最终稳定状态重新完成收尾。

9. 用户只限制业务文件范围，但没有明确禁止仓库托管资产时，AOCI托管资产可以在收尾阶段为保持认知一致而更新，并应在审计和提交中与业务文件区分。

   用户明确禁止修改 `aoci.txt`、`.aoci`、元数据或任何额外文件时，以用户限制为准，不得写入，并如实报告剩余不一致。

### 专项流程

初始化、完整索引生成、Header生成、Entries生成、数据库结构索引、Curation、人工评审和故障恢复，只按当前AOCI Guide或工具在对应阶段返回的指令、命令和安全停点执行。

不预加载、不猜测，也不自行重建这些专项流程。平台调用方式、请求格式、批次上限、审批规则、索引格式细节和恢复步骤由对应Guide、工具说明、模型Prompt和CLI帮助按需提供。
<!-- aoci:end -->

## 统一安装后的自动恢复（2026-11-28）

用户明确要求：Install.cmd 成功安装后自动启用并启动采集器，原暂停或禁用统一恢复。原暂停标记持生命周期锁备份后清除；保留配对、令牌、服务地址、运行模式与周期。继续验证任务归属、并发漂移与活动 OTA，不强制覆盖。此规则优先于本文旧版统一安装保持暂停禁用的描述；非安装路径不自动扩大恢复范围。

## 升级包先在本机验收（2026-12-08）

用户指定当前电脑对应设备为“周冰臣”。后续升级包必须先在本机完成验证，通过后才允许向其他人员分发或下发 OTA。除隔离测试、构建和摘要核验外，还须使用拟交付安装包验证本机真实安装、原配对及常驻模式和周期保留、新版本成功上报与设备在线；涉及 OTA 路径时，先在本机验证真实 OTA。调度 XML 变更须通过 Windows 调度服务仅验证模式，不能只用内存替身断言代替。失败时停止下发，修复后重新构建并验证同一产物；保留旧包和现场配置，不宣称未执行的验收通过。
