当前唯一采集器为本目录 C# 5 / .NET Framework 实现。
统一双击入口 Install.cmd 提供“1. 单轮/2. 常驻”；新设备回车默认单轮，已有设备回车沿用原模式，无效输入重新询问。
安装包内置正式OTA公钥和独立升级器，Install.cmd一并安装支持，无需额外命令；已有完整且同公钥的OTA支持在统一安装锁内备份更新升级器，保留原任务，不静默换钥。只含公钥，不含任何私钥。
已有设备切换模式必须输入 YES 确认；取消不写入。已有禁用任务保持禁用，常驻暂停状态禁止转单轮绕过。
新设备先准备配对与禁用任务，再应用所选模式；选择常驻时不会先执行单轮冷启动。
构建：build.ps1；隔离测试驱动：build-tests.ps1。
统一构建校验和打包：powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\client-compiled\package.ps1（在仓库根目录执行，可传 -Version 和 -BuildId）。成功后新增到 releases/，历史包和摘要全部保留；同编号拒绝覆盖，不安装或启停采集器。
目录分工：本目录的 .cs 是正式共享源码，Install*.ps1、Start-Install.ps1、Install.cmd 是安装入口及依赖；tests/、TestDriver.cs、test-client.py 供隔离验证，不随客户端安装。
bin/、test-output/、test-results.json 是可重新生成的本地构建或验证产物，确认无人使用后可清理，不是运行数据。
安装包统一保存在项目根目录 releases/，保留各版本 ZIP 及其 SHA-256；安装时按版本和构建编号选择完整解压包。
完整解压分发包后运行 Install.cmd；已有设备升级保留 client_id、地址及令牌。
首次配对使用Windows窗口，支持Ctrl+V、掩码显示切换和32位输入校验；失败可修改重试，成功后点击“继续安装”。Install-Pairing.Core.ps1为必要依赖，须随安装包完整解压。
正式入口：CodexQuotaCollector.exe --run；--dry-run 仍会查询官方账号，不能当作离线测试。
直接运行 Install-Client.ps1 默认会启用任务并立即单轮采集；统一入口保留已有禁用/暂停状态，只有获得安装授权才执行。
源码、打包及验证步骤见 ../docs/采集器构建安装指南.md。
低配常驻候选：--resident，默认CPU硬限额5%，启动/稳定私有提交预算300/200MiB。
常驻转换入口Install-ResidentMode.ps1默认只预览；Apply保留禁用状态，Start另行显式启用。
三次失败后持久暂停；显式--resident --resume才恢复。详情见../docs/低资源常驻采集器说明.md。
仅通过合成隔离验证，未安装或实测真实官方进程。
手动 OTA 支持：
当前源码包含管理员定向任务、签名校验及独立 CodexQuotaUpdater.exe。
首次可信安装使用 Install-OtaSupport.ps1，默认预览；需要人工核验的 RSA-3072 公钥。
本次分发不包含正式或测试信任根，未配置信任根时不会执行正式 OTA。
具体协议、隔离验证与首次安装边界见 docs/管理员手动OTA升级指南.md。

1.0.3统一安装后验证对应云端签名清单并同步最高接受序号；离线待首次实时成功上报后补同步。只前移、不覆盖OTA事务，不修改原配对、常驻周期和暂停禁用。


安装后自动恢复：统一 Install.cmd 完成安装后，会启用并请求启动采集器，原禁用或暂停统一恢复；暂停标记先保存到本次私有 installation-backups 目录。保留现有配对、设备令牌、服务地址、运行模式和采集周期；切换模式仍须确认。任务归属、生命周期锁、正在进行的 OTA 及并发变化检查保持有效。独立脚本不带恢复授权时仍保持原行为。启动请求不代表额度已送达，应以新成功上报验收。此规则替代本文旧版关于统一安装保留暂停禁用的描述。
