<#
.SYNOPSIS
为已配对设备显式切换最新编译采集器到常驻模式；默认只预览，不配对、不改令牌或周期。
.PARAMETER ExecutablePath
本轮已验证的候选 EXE 路径。
.PARAMETER Apply
明确执行程序替换和同用户任务定义转换；不自动启用或启动任务。
.PARAMETER Start
与 Apply 同时指定，表示核验并停止正在运行的已有单轮或常驻任务，升级后启用并请求启动任务；启动不等于额度送达。
.PARAMETER ResumeAfterInstall
统一安装入口的显式恢复授权；持锁备份并清除暂停标记，保留配对、周期及模式。
.PARAMETER Mode
显式选择Resident或Single；保留原脚本默认常驻行为，统一入口另以单轮为默认。
.PARAMETER ExpectedTaskXml
统一入口确认前冻结的完整任务定义；不一致时拒绝写入，避免确认期间禁用状态漂移。
.PARAMETER BundledOtaDirectory
统一分发包目录；指定时在同一生命周期锁内安装或核验既有OTA支持，然后才恢复采集。
.OUTPUTS
预览或私有程序与任务备份位置，不输出配置或凭据。
#>
[CmdletBinding()]
param([Parameter(Mandatory=$true)][string]$ExecutablePath,[switch]$Apply,[switch]$Start,[switch]$ResumeAfterInstall,[ValidateSet('Single','Resident')][string]$Mode='Resident',[string]$ExpectedTaskXml,[string]$BundledOtaDirectory)
$ErrorActionPreference='Stop'
if($ResumeAfterInstall -and (-not $Apply -or -not $Start)){throw '恢复安装必须同时指定 Apply 和 Start。'}
if($Start -and -not $Apply){throw '-Start 必须同时指定 -Apply。'}
$ExecutablePath=[IO.Path]::GetFullPath($ExecutablePath)
if(-not (Test-Path -LiteralPath $ExecutablePath -PathType Leaf)){throw '缺少已经验证的候选程序。'}
[void][Reflection.Assembly]::LoadFrom($ExecutablePath)
$root=[IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'CodexQuota')).TrimEnd('\')
[QuotaClient]::Fence($root,$root)|Out-Null
[QuotaClient]::CheckPrivate($root)
$cfg=[QuotaClient]::Read((Join-Path $root 'config.json'),$false)
if(-not $cfg.ContainsKey('client_id') -or -not $cfg.ContainsKey('server_url')){throw '只支持已有配对设备；本入口不创建身份。'}
if(-not $ResumeAfterInstall -and $Mode -eq 'Single' -and (Test-Path -LiteralPath (Join-Path $root 'resident.paused.json'))){throw '存在常驻暂停标记，禁止切换单轮绕过暂停；请先人工核验并显式恢复。'}
$taskName=if($cfg.ContainsKey('task_name')){[string]$cfg['task_name']}else{'CodexQuotaMonitor'}
if(-not $taskName -or $taskName.Contains('\')){throw '任务名不合法。'}
$tasks=@(Get-ScheduledTask -TaskName $taskName -ErrorAction Stop)
if($tasks.Count -ne 1){throw '任务归属不唯一，停止。'}
$task=$tasks[0]
$otaOptions=$null;$pollingLock=$null
if($BundledOtaDirectory){
    . (Join-Path $BundledOtaDirectory 'Install-OtaSupport.Core.ps1')
    $bundledTrust=[QuotaClient]::Read((Join-Path $BundledOtaDirectory 'ota.production.trust.json'),$false)
    $rsa=New-Object Security.Cryptography.RSACryptoServiceProvider
    try{
        $parameters=New-Object Security.Cryptography.RSAParameters
        $parameters.Modulus=[Convert]::FromBase64String([string]$bundledTrust['modulus']);$parameters.Exponent=[Convert]::FromBase64String([string]$bundledTrust['exponent'])
        $rsa.ImportParameters($parameters)
        if($rsa.KeySize -ne 3072 -or [string]$bundledTrust['key_id'] -cne 'codexquota-prod-20261128' -or $bundledTrust.ContainsKey('test_only')){throw '安装包正式公钥无效。'}
    }finally{$rsa.PersistKeyInCsp=$false;$rsa.Dispose()}
    $otaUpdater=Join-Path $BundledOtaDirectory 'bin/CodexQuotaUpdater.exe'
    if(-not(Test-Path -LiteralPath $otaUpdater -PathType Leaf)){throw '安装包缺少独立升级器。'}
    $otaOptions=@{Root=$root;UpdaterPath=$otaUpdater;Trust=$bundledTrust;TaskName=$taskName;ReuseExisting=$true;
        ReadTask={param($name) Export-ScheduledTask -TaskName $name -ErrorAction Stop};
        TaskExists={param($name) [bool](Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue)};
        RegisterTask={param($name,$definition) Register-ScheduledTask -TaskName $name -Xml $definition -Force -ErrorAction Stop|Out-Null}}
    $otaBootstrap=Join-Path $BundledOtaDirectory 'bin/CodexQuotaBootstrap.exe'
    if(Test-Path -LiteralPath $otaBootstrap){$otaOptions.BootstrapPath=$otaBootstrap}
    Invoke-OtaSupportInstall @otaOptions|Out-Null
}
$before=Export-ScheduledTask -TaskName $task.TaskName -TaskPath $task.TaskPath -ErrorAction Stop
if($ExpectedTaskXml -and $before -cne $ExpectedTaskXml){throw '确认期间任务发生变化，未修改程序或任务；请重新选择。'}
# 转换前从已核验周期任务读取真实周期；后续常驻升级沿用独立内部定时器状态。
$beforeDocument=[WindowsQuotaTaskStore]::Parse($before)
$beforeArgument=$beforeDocument.SelectSingleNode("/*[local-name()='Task']/*[local-name()='Actions']/*[local-name()='Exec']/*[local-name()='Arguments']")
$wasResident=$beforeArgument -and $beforeArgument.InnerText -eq '--resident'
$schedule=[QuotaClient]::Fence($root,(Join-Path $root 'resident.schedule.json'))
$initialMinutes=if($wasResident){
    [ResidentTaskDefinition]::Validate($root,$before)
    # 常驻内部持久周期才是真实值；缺失时才沿用既有兼容字段，不能使用期望配置。
    if(Test-Path -LiteralPath $schedule){$actual=[QuotaClient]::Read($schedule,$false);[int][QuotaClient]::Integer($actual['interval_minutes'],1,1440)}
    elseif($cfg.ContainsKey('reporting_interval_minutes')){[int][QuotaClient]::Integer($cfg['reporting_interval_minutes'],1,1440)}else{5}
}else{[WindowsQuotaTaskStore]::Validate($root,$before)}
$after=if($Mode -eq 'Resident'){[ResidentTaskDefinition]::ConvertToResident($root,$before)}else{[ResidentTaskDefinition]::ConvertToSingle($root,$before,$initialMinutes)}
if(-not $Apply){Write-Output ('预览：保留设备身份、实际周期和禁用状态，目标模式 '+$Mode+'；本次未写入。');return}
$admin=(New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if(-not $admin){throw '应用任务变更需要同一 Windows 用户的管理员终端。'}
$stoppedForUpgrade=$false;$replacementStarted=$false;$held=$null
try {
    if($otaOptions){
        # 与OTA领取和恢复共享poll锁，防止手动安装与正式升级同时替换同一程序。
        [void][QuotaClient]::PrivateDirectory($root,(Join-Path $root 'ota'))
        $pollingLock=[OtaCore]::TryLock((Join-Path $root 'ota/poll.lock'))
        if(-not $pollingLock){throw 'OTA正在执行，未停止采集或替换程序。'}
        $otaState=[OtaClient]::State($root)
        if((Test-Path (Join-Path $root 'ota/stop.request')) -or ($otaState.ContainsKey('phase') -and -not [OtaClient]::Terminal([string]$otaState['phase']))){throw '存在未完成OTA任务，保留现场并停止安装。'}
    }
    # 只有显式启动授权且任务归属和原模式均已核验时才停止；单轮也持生命周期锁，不能只处理常驻。
    if($Start -and (Get-ScheduledTask -TaskName $task.TaskName -TaskPath $task.TaskPath -ErrorAction Stop).State -eq 'Running'){
        [void][QuotaClient]::Token($root)
        $current=Export-ScheduledTask -TaskName $task.TaskName -TaskPath $task.TaskPath -ErrorAction Stop
        if($current -cne $before){throw '停止前任务已改变，停止升级。'}
        Write-Output '正在停止已核验的采集任务，等待进程释放后升级…'
        Stop-ScheduledTask -TaskName $task.TaskName -TaskPath $task.TaskPath -ErrorAction Stop
        $stoppedForUpgrade=$true
    }
    $deadline=[DateTime]::UtcNow.AddSeconds(30)
    do {
        try {
            $held=[IO.File]::Open(([QuotaClient]::Fence($root,(Join-Path $root '.collector.lock'))),[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
        }catch [IO.IOException]{
            if(-not $stoppedForUpgrade -or [DateTime]::UtcNow -ge $deadline){throw '采集器仍占用生命周期锁，升级已停止。请保留配置并联系管理员。'}
            Start-Sleep -Milliseconds 250
        }
    }while(-not $held)
    # 生命周期锁必须在复制前取得；未确认旧任务完全停止时不替换程序。
    if($stoppedForUpgrade -and (Get-ScheduledTask -TaskName $task.TaskName -TaskPath $task.TaskPath -ErrorAction Stop).State -ne 'Ready'){
        throw '采集任务停止状态未确认，升级已停止。'
    }
    # 常驻进程可能在预检后写入暂停并退出；持锁后必须重检，防止切换单轮绕过新暂停。
    if(-not $ResumeAfterInstall -and $Mode -eq 'Single' -and (Test-Path -LiteralPath (Join-Path $root 'resident.paused.json'))){throw '取锁前设备进入暂停，禁止切换单轮；未替换程序或任务。'}
    [void][QuotaClient]::Token($root)
    $current=Export-ScheduledTask -TaskName $task.TaskName -TaskPath $task.TaskPath -ErrorAction Stop
    if($current -cne $before){throw '任务并发改变，未替换程序或任务。'}
    if($otaOptions){
        Move-CompletedOtaState -Root $root -BackupDirectory $root -CheckOnly
        Invoke-OtaSupportInstall @otaOptions -Apply -LifecycleLock $held|Write-Output
    }
    $backups=[QuotaClient]::PrivateDirectory($root,(Join-Path $root 'installation-backups'))
    $backup=[QuotaClient]::PrivateDirectory($root,(Join-Path $backups ([Guid]::NewGuid().ToString('N'))))
    [IO.File]::WriteAllText((Join-Path $backup 'task.xml'),$before,[Text.UTF8Encoding]::new($false))
    $target=[QuotaClient]::Fence($root,(Join-Path $root 'bin\CodexQuotaCollector.exe'))
    if(-not (Test-Path -LiteralPath $target -PathType Leaf)){throw '已有设备程序缺失，停止。'}
    Copy-Item -LiteralPath $target -Destination (Join-Path $backup 'CodexQuotaCollector.exe')
    $schedule=[QuotaClient]::Fence($root,(Join-Path $root 'resident.schedule.json'))
    if($Mode -eq 'Resident' -and (-not $wasResident -or -not (Test-Path -LiteralPath $schedule))){
        $serializer=New-Object Web.Script.Serialization.JavaScriptSerializer
        [QuotaClient]::Atomic($root,$schedule,$serializer.Serialize(@{interval_minutes=$initialMinutes}))
    }
    $temporary=[QuotaClient]::Fence($root,(Join-Path $root ('bin\'+[Guid]::NewGuid().ToString('N')+'.tmp')))
    try {
        Copy-Item -LiteralPath $ExecutablePath -Destination $temporary
        if((Get-FileHash -LiteralPath $temporary).Hash -ne (Get-FileHash -LiteralPath $ExecutablePath).Hash){throw '程序复制摘要不一致。'}
        $replacementStarted=$true
        [IO.File]::Replace($temporary,$target,[NullString]::Value)
        Register-ScheduledTask -TaskName $task.TaskName -TaskPath $task.TaskPath -Xml $after -Force -ErrorAction Stop|Out-Null
        $readback=Export-ScheduledTask -TaskName $task.TaskName -TaskPath $task.TaskPath -ErrorAction Stop
        if($Mode -eq 'Resident'){[ResidentTaskDefinition]::Validate($root,$readback)}else{[void][WindowsQuotaTaskStore]::Validate($root,$readback)}
        $appliedXml=$readback
        # 显式手动安装已经取代旧终态版本；持两锁保留原事务，禁止定时升级器再按旧摘要收尾。
        if($otaOptions){Move-CompletedOtaState -Root $root -BackupDirectory $backup}
        # 仅统一安装的显式恢复在生命周期锁内备份暂停证据，成功替换及任务核验后才清除；失败保留原状态。
        if($ResumeAfterInstall){
            $pauseFile=[QuotaClient]::Fence($root,(Join-Path $root 'resident.paused.json'))
            if(Test-Path -LiteralPath $pauseFile){
                Copy-Item -LiteralPath $pauseFile -Destination (Join-Path $backup 'resident.paused.json') -ErrorAction Stop
                Remove-Item -LiteralPath $pauseFile -ErrorAction Stop
            }
        }
        # 手动安装同步的是签名发布序号，不生成采集快照，不启用暂停或禁用任务；离线时留待下次实时上报后同步。
        if($otaOptions){try{if([OtaClient]::SynchronizeInstalled($root)){Write-Output '已同步当前版本的最高接受序号。'}else{Write-Output '当前版本序号待后续联网同步。'}}catch{Write-Output '当前版本序号暂未同步，将在后续成功上报后自动重试。'}}
    } catch {
        throw ('常驻切换未完成；请保留程序与任务备份 '+$backup+'。未自动覆盖可能并发变化的任务。错误：'+$_.Exception.Message)
    } finally {if(Test-Path -LiteralPath $temporary){Remove-Item -LiteralPath $temporary}}
} catch {
    $upgradeError=$_
    # 替换尚未开始时可恢复由本次升级停止的原任务；任务漂移或保护暂停时保留现场。
    if($held){$held.Dispose();$held=$null}
    if($stoppedForUpgrade -and -not $replacementStarted){
        try {
            $current=Export-ScheduledTask -TaskName $task.TaskName -TaskPath $task.TaskPath -ErrorAction Stop
            $enabled=$beforeDocument.SelectSingleNode("/*[local-name()='Task']/*[local-name()='Settings']/*[local-name()='Enabled']")
            if($current -ceq $before -and (-not $enabled -or $enabled.InnerText -ne 'false') -and -not (Test-Path -LiteralPath (Join-Path $root 'resident.paused.json'))){
                Start-ScheduledTask -TaskName $task.TaskName -TaskPath $task.TaskPath -ErrorAction Stop
            }
        }catch{Write-Warning '原任务恢复启动未确认，请联系管理员检查。'}
    }
    throw $upgradeError
} finally {if($held){$held.Dispose()};if($pollingLock){$pollingLock.Dispose()}}
if($Start){
    # 仅显式 Start 才启用；再次检查实际动作，避免将并发替换的任务拉起。
    $readback=Export-ScheduledTask -TaskName $task.TaskName -TaskPath $task.TaskPath -ErrorAction Stop
    if($readback -cne $appliedXml){throw '应用后任务并发改变，未启用或启动；请重新核实。'}
    if($Mode -eq 'Resident'){[ResidentTaskDefinition]::Validate($root,$readback)}else{[void][WindowsQuotaTaskStore]::Validate($root,$readback)}
    if(Test-Path -LiteralPath (Join-Path $root 'resident.paused.json')){throw '设备有暂停标记，本次不启用或启动；请另行核验并显式恢复。'}
    Enable-ScheduledTask -TaskName $task.TaskName -TaskPath $task.TaskPath -ErrorAction Stop|Out-Null
    Start-ScheduledTask -TaskName $task.TaskName -TaskPath $task.TaskPath -ErrorAction Stop
    Write-Output ('已请求启动 '+$Mode+' 任务；是否送达须另行核验。')
}
Write-Output ('模式 '+$Mode+' 已应用。私有程序与任务备份：'+$backup)
