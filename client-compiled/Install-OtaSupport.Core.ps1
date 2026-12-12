<#
.SYNOPSIS
OTA 首次安装的受限核心；系统任务边界可注入替身，正式入口固定绑定本机调度服务。
#>
function ConvertTo-OtaPeriodicTask {
    <# .SYNOPSIS 为固定升级任务增加五分钟触发并保留原启用状态。 .PARAMETER Xml 已核验任务XML。 .OUTPUTS 目标XML，已有合法周期时原样返回。 #>
    param([string]$Xml)
    $doc=[WindowsQuotaTaskStore]::Parse($Xml)
    $triggers=$doc.SelectSingleNode("/*[local-name()='Task']/*[local-name()='Triggers']")
    if(-not $triggers){throw '升级任务缺少触发器，停止迁移。'}
    $time=@($triggers.SelectNodes("*[local-name()='TimeTrigger']"))
    if($time.Count -gt 1){throw '升级任务周期触发器不唯一。'}
    if($time.Count -eq 1){
        $interval=$time[0].SelectSingleNode("*[local-name()='Repetition']/*[local-name()='Interval']")
        $duration=$time[0].SelectSingleNode("*[local-name()='Repetition']/*[local-name()='Duration']")
        if(-not $interval -or $duration){throw '已有升级周期不兼容，保留原任务。'}
        $minutes=[Xml.XmlConvert]::ToTimeSpan($interval.InnerText).TotalMinutes
        if($minutes -lt 1 -or $minutes -gt 1440 -or $minutes -ne [Math]::Floor($minutes)){throw '已有升级周期无效，保留原任务。'}
        return $Xml
    }
    # 已有登录恢复仍保留，新增绝对时间触发使当前已登录会话不用等待下一次登录。
    $node=$doc.CreateElement('TimeTrigger',$doc.DocumentElement.NamespaceURI)
    # 使用同命名空间节点生成内容，避免子节点重复 xmlns 使 Windows 调度解析器误读 StartBoundary。
    $repeat=$doc.CreateElement('Repetition',$doc.DocumentElement.NamespaceURI)
    $interval=$doc.CreateElement('Interval',$doc.DocumentElement.NamespaceURI);$interval.InnerText='PT5M'
    $stop=$doc.CreateElement('StopAtDurationEnd',$doc.DocumentElement.NamespaceURI);$stop.InnerText='false'
    [void]$repeat.AppendChild($interval);[void]$repeat.AppendChild($stop)
    $start=$doc.CreateElement('StartBoundary',$doc.DocumentElement.NamespaceURI)
    $start.InnerText=[DateTime]::Now.AddMinutes(1).ToString("yyyy-MM-dd'T'HH:mm:ss",[Globalization.CultureInfo]::InvariantCulture)
    $enabled=$doc.CreateElement('Enabled',$doc.DocumentElement.NamespaceURI);$enabled.InnerText='true'
    [void]$node.AppendChild($repeat);[void]$node.AppendChild($start);[void]$node.AppendChild($enabled)
    [void]$triggers.AppendChild($node)
    return $doc.OuterXml
}
function Move-CompletedOtaState {
    <#
    .SYNOPSIS
    统一安装成功后持锁归档无遗留文件的旧终态，避免独立升级器重放旧摘要。
    .PARAMETER Root
    已核验且同时持生命周期锁和领取锁的设备私有根。
    .PARAMETER BackupDirectory
    本次安装私有备份目录，归档保留原始事务证据。
    .PARAMETER CheckOnly
    只预检可归档条件，不移动记录，供程序替换前检查。
    .OUTPUTS
    无；未决事务或遗留产物拒绝处理，最高接受序号不变。
    #>
    param([string]$Root,[string]$BackupDirectory,[switch]$CheckOnly)
    [OtaCore]::RequireHeldLock([OtaCore]::PathIn($Root,'.collector.lock'))
    [OtaCore]::RequireHeldLock([OtaCore]::PathIn($Root,'ota/poll.lock'))
    $statePath=[OtaCore]::PathIn($Root,'ota/state.json')
    if(-not(Test-Path -LiteralPath $statePath)){return}
    $state=[OtaClient]::State($Root)
    if(-not [OtaClient]::Terminal([string]$state['phase'])){throw '未完成OTA不能归档。'}
    # 终态仍可能有延迟清理或断电证据，存在任一产物就保留现场而不是丢弃恢复入口。
    foreach($name in @('ota/stop.request','ota/candidate.exe','ota/previous.exe','ota/updater-candidate.exe','ota/updater-previous.exe')){
        if(Test-Path -LiteralPath ([OtaCore]::PathIn($Root,$name))){throw 'OTA仍有待清理产物，不能归档。'}
    }
    if($CheckOnly){return}
    [void][QuotaClient]::PrivateDirectory($Root,$BackupDirectory)
    $destination=[QuotaClient]::Fence($Root,(Join-Path $BackupDirectory 'ota-state-before-install.json'))
    [OtaClient]::PreserveAccepted($Root,$state)
    [IO.File]::Move($statePath,$destination)
}
function Install-OtaBootstrapSupport {
    <#
    .SYNOPSIS
    同用户持锁安装固定启动器并迁移任务动作，保留定时和启用状态。
    .PARAMETER Root
    设备私有根。
    .PARAMETER BootstrapPath
    人工安装包内的无窗口启动器，空值保持旧协议。
    .PARAMETER TaskName
    原采集任务名称。
    .PARAMETER ReadTask
    读取固定任务的边界。
    .PARAMETER RegisterTask
    注册已核验动作的边界。
    .PARAMETER Apply
    明确应用；否则只验证文件和任务。
    .OUTPUTS
    无；冲突保留原配置和证据。
    #>
    param([string]$Root,[string]$BootstrapPath,[string]$TaskName,[scriptblock]$ReadTask,[scriptblock]$RegisterTask,[switch]$Apply)
    if(-not $BootstrapPath){return}
    $target=[OtaCore]::PathIn($Root,'bin/CodexQuotaBootstrap.exe')
    $pin=[OtaCore]::PathIn($Root,'ota/bootstrap.json')
    if((Test-Path -LiteralPath $target) -and -not [OtaBundleSupport]::Pinned($Root)){throw '已有启动器身份未知，停止迁移。'}
    if(-not(Test-Path -LiteralPath $target) -and (Test-Path -LiteralPath $pin)){throw '启动器资产不完整，停止迁移。'}
    $xml=& $ReadTask ($TaskName+'-OTA');[OtaTasks]::Validate($Root,$xml,$true)
    $doc=[WindowsQuotaTaskStore]::Parse($xml)
    $doc.SelectSingleNode("/*[local-name()='Task']/*[local-name()='Actions']/*[local-name()='Exec']/*[local-name()='Command']").InnerText=$target
    # 下载和等待退出合计可能超过旧十分钟，固定上限十五分钟，不接受远程任意任务设置。
    $limit=$doc.SelectSingleNode("/*[local-name()='Task']/*[local-name()='Settings']/*[local-name()='ExecutionTimeLimit']")
    if($limit){$limit.InnerText='PT15M'}
    if(-not $Apply){return}
    [OtaCore]::RequireHeldLock([OtaCore]::PathIn($Root,'.collector.lock'))
    [OtaCore]::RequireHeldLock([OtaCore]::PathIn($Root,'ota/poll.lock'))
    $held=[OtaCore]::TryLock([OtaCore]::PathIn($Root,'ota/bootstrap.lock'))
    if(-not $held){throw '固定启动器正在运行，保留原程序。'}
    try{
        if((& $ReadTask ($TaskName+'-OTA')) -cne $xml){throw '启动器迁移前任务发生变化。'}
        $digest=(Get-FileHash -LiteralPath $BootstrapPath).Hash.ToLowerInvariant()
        $backup=[OtaCore]::PathIn($Root,('ota/bootstrap-before-install-'+[Guid]::NewGuid().ToString('N')))
        [IO.File]::WriteAllText(($backup+'.xml'),$xml,[Text.UTF8Encoding]::new($false))
        if(Test-Path -LiteralPath $pin){Copy-Item -LiteralPath $pin -Destination ($backup+'.json')}
        if(-not(Test-Path -LiteralPath $target)){[IO.File]::Copy($BootstrapPath,$target,$false)}
        elseif((Get-FileHash -LiteralPath $target).Hash.ToLowerInvariant() -cne $digest){
            $temporary=$backup+'.tmp';[IO.File]::Copy($BootstrapPath,$temporary,$false);[IO.File]::Replace($temporary,$target,$backup+'.exe')
        }
        if((Get-FileHash -LiteralPath $target).Hash.ToLowerInvariant() -cne $digest){throw '启动器复制摘要不符。'}
        [QuotaClient]::Atomic($Root,$pin,(@{protocol=2;sha256=$digest}|ConvertTo-Json -Compress))
        if($doc.OuterXml -cne $xml){& $RegisterTask ($TaskName+'-OTA') $doc.OuterXml}
        $actual=& $ReadTask ($TaskName+'-OTA');[OtaTasks]::Validate($Root,$actual,$true)
        if([WindowsQuotaTaskStore]::Parse($actual).SelectSingleNode("/*[local-name()='Task']/*[local-name()='Actions']/*[local-name()='Exec']/*[local-name()='Command']").InnerText -cne $target){throw '启动器任务动作读回不符。'}
    }finally{$held.Dispose()}
}
function Invoke-OtaSupportInstall {
    <#
    .SYNOPSIS
    在已有私有根内安装唯一升级器、固定任务及公钥，不启动或修改采集任务。
    .PARAMETER Root
    已配对设备私有根。
    .PARAMETER UpdaterPath
    人工核验且支持独立领取的升级器源路径。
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
    统一安装允许复用完整且同公钥的既有OTA资产，在统一安装持锁授权下备份更新升级器及五分钟触发，保留任务启用状态。
    .PARAMETER LifecycleLock
    统一安装已独占的同一生命周期文件流；仅借用，不关闭调用者的锁。
    .PARAMETER BootstrapPath
    可选固定启动器；完整安装包指定后迁移到双程序支持，旧调用不改变。
    .OUTPUTS
    脱敏安装结果。
    #>
    param([string]$Root,[string]$UpdaterPath,$Trust,[string]$TaskName,[scriptblock]$ReadTask,[scriptblock]$TaskExists,[scriptblock]$RegisterTask,[switch]$Apply,[switch]$ReuseExisting,[IO.FileStream]$LifecycleLock,[string]$BootstrapPath)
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
        $periodic=ConvertTo-OtaPeriodicTask $updaterBefore
        $sameProgram=(Get-FileHash -LiteralPath $target).Hash -eq (Get-FileHash -LiteralPath $UpdaterPath).Hash
        if($sameProgram -and $periodic -ceq $updaterBefore){
            Install-OtaBootstrapSupport -Root $Root -BootstrapPath $BootstrapPath -TaskName $TaskName -ReadTask $ReadTask -RegisterTask $RegisterTask -Apply:$Apply
            return '已有完整OTA支持且升级器一致，保留原任务。'
        }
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
        if(-not $sameProgram){[IO.File]::Replace($staged,$target,$backup)}else{Remove-Item -LiteralPath $staged}
        if($periodic -cne $updaterBefore){
            [IO.File]::WriteAllText(($backup+'.task.xml'),$updaterBefore,[Text.UTF8Encoding]::new($false))
            & $RegisterTask $otaName $periodic
            $updated=& $ReadTask $otaName
            [OtaTasks]::Validate($Root,$updated,$true)
            if((ConvertTo-OtaPeriodicTask $updated) -cne $updated){throw '升级周期读回不符，保留备份。'}
        }
        Install-OtaBootstrapSupport -Root $Root -BootstrapPath $BootstrapPath -TaskName $TaskName -ReadTask $ReadTask -RegisterTask $RegisterTask -Apply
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
        $xml=ConvertTo-OtaPeriodicTask $xml
        [OtaTasks]::Validate($Root,$xml,$true)
        [IO.File]::Copy([IO.Path]::GetFullPath($UpdaterPath),$target,$false)
        if((Get-FileHash -LiteralPath $target).Hash -ne (Get-FileHash -LiteralPath $UpdaterPath).Hash){throw '升级器复制摘要不符。'}
        & $RegisterTask $otaName $xml
        $readback=& $ReadTask $otaName
        [OtaTasks]::Validate($Root,$readback,$true)
        if((& $ReadTask $TaskName) -cne $before){throw '采集任务并发改变；保留安装证据供人工核验。'}
        [QuotaClient]::Atomic($Root,$trustPath,[OtaCore]::Json.Serialize($Trust))
        Install-OtaBootstrapSupport -Root $Root -BootstrapPath $BootstrapPath -TaskName $TaskName -ReadTask $ReadTask -RegisterTask $RegisterTask -Apply
    } finally {if($ownsLock){$held.Dispose()}}
    return 'OTA 支持已安装；未启动任务或修改采集器启用状态。'
}
