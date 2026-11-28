<#
.SYNOPSIS
OTA 首次安装的受限核心；系统任务边界可注入替身，正式入口固定绑定本机调度服务。
#>
function Invoke-OtaSupportInstall {
    <#
    .SYNOPSIS
    在已有私有根内安装唯一升级器、固定任务及公钥，不启动或修改采集任务。
    .PARAMETER Root
    已配对设备私有根。
    .PARAMETER UpdaterPath
    人工核验的升级器源路径。
    .PARAMETER Trust
    人工核验的固定公钥。
    .PARAMETER TaskName
    已有采集任务名。
    .PARAMETER ReadTask
    读取任务 XML 的受限边界。
    .PARAMETER TaskExists
    判断任务存在的受限边界。
    .PARAMETER RegisterTask
    仅注册指定固定 XML 的受限边界。
    .PARAMETER Apply
    是否明确应用；默认只预览。
    .PARAMETER ReuseExisting
    统一安装允许复用完整且同公钥的既有OTA资产，不替换既有升级器或任务。
    .PARAMETER LifecycleLock
    统一安装已独占的同一生命周期文件流；仅借用，不关闭调用者的锁。
    .OUTPUTS
    脱敏安装结果。
    #>
    param([string]$Root,[string]$UpdaterPath,$Trust,[string]$TaskName,[scriptblock]$ReadTask,[scriptblock]$TaskExists,[scriptblock]$RegisterTask,[switch]$Apply,[switch]$ReuseExisting,[IO.FileStream]$LifecycleLock)
    [QuotaClient]::CheckPrivate($Root)
    [QuotaClient]::CheckPrivate((Join-Path $Root 'bin'))
    $before=& $ReadTask $TaskName
    [OtaTasks]::Validate($Root,$before,$false)
    $otaName=$TaskName+'-OTA'
    $target=[OtaCore]::PathIn($Root,'bin/CodexQuotaUpdater.exe')
    $trustPath=[OtaCore]::PathIn($Root,'ota.trust.json')
    $hasUpdater=Test-Path -LiteralPath $target;$hasTrust=Test-Path -LiteralPath $trustPath;$hasTask=& $TaskExists $otaName
    # 首次安装中断留下的部分资产不能冒充完整安装，换钥也不能静默执行。
    if($hasUpdater -or $hasTrust -or $hasTask){
        if(-not $ReuseExisting -or -not($hasUpdater -and $hasTrust -and $hasTask)){throw '已有或不完整升级资产，停止以免覆盖。'}
        $existing=[QuotaClient]::Read($trustPath,$false)
        foreach($field in @('key_id','modulus','exponent')){if([string]$existing[$field] -cne [string]$Trust[$field]){throw '已有OTA公钥不同，禁止自动更换。'}}
        $updaterBefore=& $ReadTask $otaName
        [OtaTasks]::Validate($Root,$updaterBefore,$true)
        if((Get-FileHash -LiteralPath $target).Hash -eq (Get-FileHash -LiteralPath $UpdaterPath).Hash){return '已有完整OTA支持且升级器一致，保留原任务。'}
        if(-not $Apply){return '预览：公钥一致，将备份并更新升级器，保留原任务。'}
        # 仅统一安装持有生命周期和领取锁时更新已有升级器，禁止手工绕过正在进行的OTA。
        $lockPath=[OtaCore]::PathIn($Root,'.collector.lock')
        if(-not $LifecycleLock -or -not $LifecycleLock.CanWrite -or [IO.Path]::GetFullPath($LifecycleLock.Name) -cne $lockPath){throw '更新升级器需要统一安装生命周期锁。'}
        [OtaCore]::RequireHeldLock($lockPath);[OtaCore]::RequireHeldLock([OtaCore]::PathIn($Root,'ota/poll.lock'))
        $state=[OtaClient]::State($Root)
        if((Test-Path (Join-Path $Root 'ota/stop.request')) -or ($state.ContainsKey('phase') -and -not [OtaClient]::Terminal([string]$state['phase']))){throw '存在未完成OTA，禁止更新升级器。'}
        $area=[QuotaClient]::PrivateDirectory($Root,(Join-Path $Root 'ota'))
        $backup=Join-Path $area ('updater-before-install-'+[Guid]::NewGuid().ToString('N')+'.exe')
        $staged=[OtaCore]::PathIn($Root,('bin/updater-install-'+[Guid]::NewGuid().ToString('N')+'.tmp'))
        [IO.File]::Copy([IO.Path]::GetFullPath($UpdaterPath),$staged,$false)
        if((Get-FileHash $staged).Hash -ne (Get-FileHash $UpdaterPath).Hash){throw '升级器暂存摘要不符。'}
        if((& $ReadTask $TaskName) -cne $before -or (& $ReadTask $otaName) -cne $updaterBefore){throw '任务并发改变，停止更新升级器。'}
        [IO.File]::Replace($staged,$target,$backup)
        return '已备份并更新OTA升级器，保留原公钥及任务。'
    }
    if(-not $Apply){return '预览：固定同用户最小权限升级任务；未写入。'}
    $lockPath=[OtaCore]::PathIn($Root,'.collector.lock');$ownsLock=-not $LifecycleLock
    if($LifecycleLock){
        if(-not $LifecycleLock.CanRead -or -not $LifecycleLock.CanWrite -or [IO.Path]::GetFullPath($LifecycleLock.Name) -cne $lockPath){throw '统一安装生命周期锁不匹配。'}
        [OtaCore]::RequireHeldLock($lockPath);$held=$LifecycleLock
    }else{$held=New-Object IO.FileStream($lockPath,[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)}
    try {
        # 持锁后重读任务，避免预览与应用之间覆盖并发修改。
        if((& $ReadTask $TaskName) -cne $before){throw '采集任务并发改变，停止安装。'}
        [void][QuotaClient]::PrivateDirectory($Root,(Join-Path $Root 'ota'))
        $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
        $escaped=[Security.SecurityElement]::Escape($target)
        $xml='<Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task"><Triggers><LogonTrigger><Enabled>true</Enabled><UserId>'+ $sid +'</UserId></LogonTrigger></Triggers><Principals><Principal id="Author"><UserId>'+ $sid +'</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals><Settings><MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy><DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries><ExecutionTimeLimit>PT10M</ExecutionTimeLimit><Enabled>true</Enabled><Priority>9</Priority></Settings><Actions Context="Author"><Exec><Command>'+ $escaped +'</Command><Arguments>--apply</Arguments></Exec></Actions></Task>'
        [OtaTasks]::Validate($Root,$xml,$true)
        [IO.File]::Copy([IO.Path]::GetFullPath($UpdaterPath),$target,$false)
        if((Get-FileHash -LiteralPath $target).Hash -ne (Get-FileHash -LiteralPath $UpdaterPath).Hash){throw '升级器复制摘要不符。'}
        & $RegisterTask $otaName $xml
        $readback=& $ReadTask $otaName
        [OtaTasks]::Validate($Root,$readback,$true)
        if((& $ReadTask $TaskName) -cne $before){throw '采集任务并发改变；保留安装证据供人工核验。'}
        [QuotaClient]::Atomic($Root,$trustPath,[OtaCore]::Json.Serialize($Trust))
    } finally {if($ownsLock){$held.Dispose()}}
    return 'OTA 支持已安装；未启动任务或修改采集器启用状态。'
}
