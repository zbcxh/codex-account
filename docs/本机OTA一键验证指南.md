# 本机一键OTA验证

仅用于当前已配对、已安装正式OTA信任根及升级器的本人设备。脚本复用正式管理员登录、可信发布登记和定向升级接口，不读取服务进程参数、浏览器Cookie或管理员配置。管理员密码只在进程内存使用；完成或失败后请求登出，不写入日志、参数或报告。

在当前配对的Windows用户下，右键仓库 `tools/Verify-LocalOta.cmd`，选择“以管理员身份运行”。不要切换成其他Windows用户。按提示输入面板管理员账号密码，保持窗口开启，默认最长30分钟；当前常驻周期10分钟，脚本不通过重启或改周期加速。

默认签名目录为 `%LOCALAPPDATA%\CodexQuotaSigning\production-20261128\release-1`，仅读取其中 `release.json` 和摘要命名EXE，不读取私钥。先使用本机固定公钥验签并检查程序大小/摘要，再通过Workbench既有云端认证向固定实例的OTA产物目录上传缺失程序；已有相同摘要则复用，冲突拒绝覆盖。Workbench需已配置可用的云端访问，脚本不代建云凭据。

工具限定已有服务 `https://codex.zbcxh.fun`，HTTPS请求禁止重定向。以本机配置的client_id唯一匹配服务端设备及OTA能力，不以设备名猜测。已暂停、禁用、非常驻、已有任务、版本已接受或身份不唯一时停止，不重新配对、不启用任务、不执行 `--resume`。发布及创建任务每项最多请求一次，结果不确定停止，不能反复运行当作重试。

成功须同时满足：云端任务installed、本机同任务installed及最高序号、实际EXE摘要一致、能力序号更新、升级完成后有新的成功上报且在线、原配对文件及DPAPI令牌/实际周期/信任根/升级器摘要不变、采集与升级任务XML不变且常驻运行。单独“已安装”不能算送达成功。同构建OTA用于验证真实下载、验签、替换和恢复链，版本号及EXE摘要可能不变。

报告写到 `%LOCALAPPDATA%\CodexQuota\verification\*.json`，只含成功标记、设备/任务编号、版本序号、摘要及上报时间，失败报告仅固定错误和OTA阶段。不要发送完整config.json、token文件或ota/state.json。失败或超时保留现场，不自动重建任务、删除升级状态、回滚或再创建任务。

观察到云端 `installed` 后固定等待60秒再结束，CMD入口不再暂停，自动关闭窗口；这一分钟内仍检查常驻恢复和新上报。未确认新成功上报时报告失败，不能把窗口自动关闭视为验证通过。验证器从内存字节加载采集器共用校验逻辑，避免锁定运行中的EXE及OTA上一版本文件。

2026-11-28本人设备曾因旧验证器使用 `Assembly.LoadFrom` 占用程序，导致installed后清理上一版本失败并记录recovery_required，常驻恢复未执行。核对验证进程身份后结束该进程，旧文件随即解锁；运行原OTA任务后退出码为0、原常驻恢复，11:39:43收到新的成功上报。此修复只涉及验证工具，不更换采集器、配对或常驻配置。

可在PowerShell中显式指定已签发目录和等待时间：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/Verify-LocalOta.ps1 -ReleaseDirectory '<已签发目录>' -TimeoutMinutes 30
```

合成验证入口为 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/test-local-ota-verification.ps1`，只使用内存接口和合成身份，不联网或操作真实任务。交付脚本不代表真实OTA已通过；以用户实际运行的脱敏报告为准。
