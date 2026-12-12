<#
.SYNOPSIS
以合成私有目录及任务命令替身运行常驻转换入口，绝不访问真实任务或设备配置。
.PARAMETER BuildDirectory
包含候选 EXE 和合成状态驱动的隔离构建目录。
.OUTPUTS
断言结果；不执行真实安装或采集。
#>
param([Parameter(Mandatory=$true)][string]$BuildDirectory)
$ErrorActionPreference='Stop'
Import-Module Microsoft.PowerShell.Management,Microsoft.PowerShell.Utility
$PSModuleAutoLoadingPreference='None'
$originalLocal=$env:LOCALAPPDATA
$fixture=Join-Path $env:TEMP ('resident-install-fixture-'+[Guid]::NewGuid().ToString('N'))
$env:LOCALAPPDATA=$fixture
$root=[IO.Path]::GetFullPath((Join-Path $fixture 'CodexQuota'))
$candidate=Join-Path $BuildDirectory 'CodexQuotaCollector.exe'
$driver=Join-Path $BuildDirectory 'QuotaClientTestDriver.exe'
$global:ResidentInstallFixtureCalls=[Collections.Generic.List[string]]::new()
# 禁止计划任务模块自动加载，并在父作用域遮蔽所有可能触及真实任务的命令。
function Get-ScheduledTask {
    <# .SYNOPSIS 返回合成任务。 .PARAMETER TaskName 合成名称。 .PARAMETER TaskPath 合成路径。 .OUTPUTS 合成快照及运行状态。 #>
    param($TaskName,$TaskPath)
    if($TaskName.EndsWith('-OTA')){if($global:BundledFixtureOtaXml){return [pscustomobject]@{TaskName=$TaskName;TaskPath='\';State='Ready'}};return $null}
    return [pscustomobject]@{TaskName=$TaskName;TaskPath='\';State=$global:ResidentInstallFixtureState}
}
function Stop-ScheduledTask {
    <# .SYNOPSIS 模拟停止原任务并释放合成生命周期锁。 .PARAMETER TaskName 名称。 .PARAMETER TaskPath 路径。 .OUTPUTS 无。 #>
    param($TaskName,$TaskPath)
    $global:ResidentInstallFixtureCalls.Add('stop')
    $global:ResidentInstallFixtureState='Ready'
    if($global:ResidentInstallFixtureLock){$global:ResidentInstallFixtureLock.Dispose();$global:ResidentInstallFixtureLock=$null}
}
function Export-ScheduledTask {
    <# .SYNOPSIS 返回内存定义。 .PARAMETER TaskName 合成名称。 .PARAMETER TaskPath 合成路径。 .OUTPUTS XML。 #>
    param($TaskName,$TaskPath)
    if($TaskName.EndsWith('-OTA')){return $global:BundledFixtureOtaXml}
    if($global:ModeInstallPauseRace){$global:ModeInstallPauseRace=$false;[IO.File]::WriteAllText((Join-Path $root 'resident.paused.json'),'{"reason":"fixture_race"}',[Text.UTF8Encoding]::new($false))}
    if($global:ModeInstallRace){$global:ModeInstallExports++;if($global:ModeInstallExports -eq 4){$global:ResidentInstallFixtureXml=$global:ResidentInstallFixtureXml.Replace('<Enabled>true</Enabled><ExecutionTimeLimit>','<Enabled>false</Enabled><ExecutionTimeLimit>')}}
    return $global:ResidentInstallFixtureXml
}
function Register-ScheduledTask {
    <# .SYNOPSIS 在内存注册替身。 .PARAMETER TaskName 名称。 .PARAMETER TaskPath 路径。 .PARAMETER Xml 定义。 .PARAMETER Force 已核验任务的显式替换开关。 .OUTPUTS 无。 #>
    param($TaskName,$TaskPath,$Xml,[switch]$Force)
    if($TaskName.EndsWith('-OTA')){if($global:BundledFixtureOtaXml -and -not $Force){throw 'existing_task_requires_force'};$global:BundledFixtureOtaXml=$Xml;$global:ResidentInstallFixtureCalls.Add('register-ota');return}
    $global:ResidentInstallFixtureXml=$Xml;$global:ResidentInstallFixtureCalls.Add('register')
}
function Enable-ScheduledTask {
    <# .SYNOPSIS 记录启用替身。 .PARAMETER TaskName 名称。 .PARAMETER TaskPath 路径。 .OUTPUTS 无。 #>
    param($TaskName,$TaskPath)
    $global:ResidentInstallFixtureCalls.Add('enable')
}
function Start-ScheduledTask {
    <# .SYNOPSIS 记录启动替身。 .PARAMETER TaskName 名称。 .PARAMETER TaskPath 路径。 .OUTPUTS 无。 #>
    param($TaskName,$TaskPath)
    $global:ResidentInstallFixtureCalls.Add('start')
}
try {
    & $driver seed $root|Out-Null
    if($LASTEXITCODE -ne 0){throw '合成状态创建失败。'}
    $bin=Join-Path $root 'bin';[void][IO.Directory]::CreateDirectory($bin)
    Copy-Item -LiteralPath $candidate -Destination (Join-Path $bin 'CodexQuotaCollector.exe')
    [IO.File]::WriteAllText((Join-Path $root 'config.json'),' {"client_id":"fixture-client","server_url":"http://fixture.invalid","task_name":"FixtureTask","reporting_interval_minutes":20,"unknown":"keep"} ',[Text.UTF8Encoding]::new($false))
    $configBefore=(Get-FileHash -LiteralPath (Join-Path $root 'config.json')).Hash
    $tokenBefore=(Get-FileHash -LiteralPath (Join-Path $root 'token.bin')).Hash
    $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $exe=[Security.SecurityElement]::Escape((Join-Path $bin 'CodexQuotaCollector.exe'))
    $global:ResidentInstallFixtureXml='<Task xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task"><Triggers><TimeTrigger><StartBoundary>2030-01-01T00:00:00</StartBoundary><Repetition><Interval>PT20M</Interval></Repetition></TimeTrigger></Triggers><Principals><Principal id="Author"><UserId>'+$sid+'</UserId><LogonType>S4U</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals><Settings><Enabled>false</Enabled><ExecutionTimeLimit>PT2M</ExecutionTimeLimit><MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy></Settings><Actions Context="Author"><Exec><Command>'+$exe+'</Command><Arguments>--run</Arguments></Exec></Actions></Task>'
    $installer=Join-Path $PSScriptRoot '..\client-compiled\Install-ResidentMode.ps1'
    & $installer -ExecutablePath $candidate|Out-Null
    if($global:ResidentInstallFixtureCalls.Count -ne 0 -or (Test-Path -LiteralPath (Join-Path $root 'installation-backups'))){throw '预览发生写入。'}
    $held=[IO.File]::Open((Join-Path $root '.collector.lock'),'OpenOrCreate','ReadWrite','None')
    try {
        $refused=$false;try{& $installer -ExecutablePath $candidate -Apply|Out-Null}catch{$refused=$true}
        if(-not $refused -or $global:ResidentInstallFixtureCalls.Count -ne 0){throw '运行中程序未拒绝覆盖。'}
    }finally{$held.Dispose()}
    & $installer -ExecutablePath $candidate -Apply|Out-Null
    if(($global:ResidentInstallFixtureCalls -join ',') -ne 'register' -or $global:ResidentInstallFixtureXml -notmatch '<Enabled>false</Enabled>' -or $global:ResidentInstallFixtureXml -match 'Repetition' -or $global:ResidentInstallFixtureXml -notmatch 'PT0S'){throw '常驻任务设置或禁用状态改变。'}
    if((Get-FileHash -LiteralPath (Join-Path $root 'config.json')).Hash -ne $configBefore -or (Get-FileHash -LiteralPath (Join-Path $root 'token.bin')).Hash -ne $tokenBefore){throw '已有配置或令牌被改写。'}
    & $installer -ExecutablePath $candidate -Apply -Start|Out-Null
    if(($global:ResidentInstallFixtureCalls -join ',') -ne 'register,register,enable,start'){throw '显式启动替身调用不正确。'}
    # 反向转换必须用常驻内部实际周期，不能用配置旧字段20分钟或期望值。
    [IO.File]::WriteAllText((Join-Path $root 'resident.schedule.json'),'{"interval_minutes":30}',[Text.UTF8Encoding]::new($false))
    $beforeSingle=$global:ResidentInstallFixtureCalls.Count
    & $installer -ExecutablePath $candidate -Mode Single -Apply|Out-Null
    if($global:ResidentInstallFixtureCalls.Count -ne $beforeSingle+1 -or [WindowsQuotaTaskStore]::Validate($root,$global:ResidentInstallFixtureXml) -ne 30 -or $global:ResidentInstallFixtureXml -notmatch '<Enabled>false</Enabled>'){throw '反向转换未保持实际周期或禁用状态。'}
    if((Get-FileHash -LiteralPath (Join-Path $root 'config.json')).Hash -ne $configBefore -or (Get-FileHash -LiteralPath (Join-Path $root 'token.bin')).Hash -ne $tokenBefore){throw '单轮转换修改了身份或配置。'}
    & $installer -ExecutablePath $candidate -Mode Resident -Apply|Out-Null
    [IO.File]::WriteAllText((Join-Path $root 'resident.paused.json'),'{"reason":"fixture"}',[Text.UTF8Encoding]::new($false))
    $pauseXml=$global:ResidentInstallFixtureXml;$pauseCalls=$global:ResidentInstallFixtureCalls.Count;$rejected=$false
    try{& $installer -ExecutablePath $candidate -Mode Single -Apply|Out-Null}catch{$rejected=$true}
    if(-not $rejected -or $global:ResidentInstallFixtureXml -cne $pauseXml -or $global:ResidentInstallFixtureCalls.Count -ne $pauseCalls -or -not (Test-Path -LiteralPath (Join-Path $root 'resident.paused.json'))){throw '常驻暂停被单轮转换绕过。'}
    # 确认前冻结快照必须绑定实际写入；不同XML在任何写入前拒绝。
    $raceCalls=$global:ResidentInstallFixtureCalls.Count;$rejected=$false
    try{& $installer -ExecutablePath $candidate -Mode Resident -Apply -ExpectedTaskXml ($global:ResidentInstallFixtureXml+' ')|Out-Null}catch{$rejected=$true}
    if(-not $rejected -or $global:ResidentInstallFixtureCalls.Count -ne $raceCalls){throw '确认期间任务漂移仍写入。'}
    [IO.File]::Delete((Join-Path $root 'resident.paused.json'))
    $global:ResidentInstallFixtureXml=$global:ResidentInstallFixtureXml.Replace('<Enabled>false</Enabled><ExecutionTimeLimit>','<Enabled>true</Enabled><ExecutionTimeLimit>')
    $snapshot=$global:ResidentInstallFixtureXml;$global:ModeInstallRace=$true;$global:ModeInstallExports=0;$raceCalls=$global:ResidentInstallFixtureCalls.Count;$rejected=$false
    try{& $installer -ExecutablePath $candidate -Mode Resident -Apply -Start -ExpectedTaskXml $snapshot|Out-Null}catch{$rejected=$true}finally{$global:ModeInstallRace=$false}
    if(-not $rejected -or $global:ResidentInstallFixtureCalls.Count -ne $raceCalls+1 -or $global:ResidentInstallFixtureCalls[$raceCalls] -ne 'register' -or $global:ResidentInstallFixtureXml -notmatch '<Enabled>false</Enabled><ExecutionTimeLimit>'){throw '启用前并发禁用未被保留。'}
    [Console]::WriteLine('PASS 常驻安装替身：预览、生命周期锁、无重复触发、无限执行期、禁用保持、配置令牌保持、显式启动')
    [Console]::WriteLine('PASS 双向模式替身：内部实际周期、反向禁用身份保持、暂停禁止绕过')
    [Console]::WriteLine('PASS 模式并发替身：确认前任务漂移零写入、启用前并发禁用不恢复')
    # 模拟常驻在首次只读任务快照期间写暂停后退出；安装器持锁后的第二道检查必须拒绝。
    $global:ModeInstallPauseRace=$true;$raceCalls=$global:ResidentInstallFixtureCalls.Count;$raceXml=$global:ResidentInstallFixtureXml
    $raceHash=(Get-FileHash -LiteralPath (Join-Path $root 'bin\CodexQuotaCollector.exe')).Hash;$rejected=$false
    try{& $installer -ExecutablePath $candidate -Mode Single -Apply|Out-Null}catch{$rejected=$true}
    if(-not $rejected -or $global:ResidentInstallFixtureCalls.Count -ne $raceCalls -or $global:ResidentInstallFixtureXml -cne $raceXml -or (Get-FileHash -LiteralPath (Join-Path $root 'bin\CodexQuotaCollector.exe')).Hash -ne $raceHash){throw '取锁前新增暂停被单轮绕过。'}
    [Console]::WriteLine('PASS 模式暂停竞态：预检后新增暂停在持锁后拒绝，程序任务不变')
    [IO.File]::Delete((Join-Path $root 'resident.paused.json'))
    $global:ResidentInstallFixtureXml=$global:ResidentInstallFixtureXml.Replace('<Enabled>false</Enabled><ExecutionTimeLimit>','<Enabled>true</Enabled><ExecutionTimeLimit>')
    $global:ResidentInstallFixtureState='Running'
    $global:ResidentInstallFixtureLock=[IO.File]::Open((Join-Path $root '.collector.lock'),'OpenOrCreate','ReadWrite','None')
    $callsBefore=$global:ResidentInstallFixtureCalls.Count
    & $installer -ExecutablePath $candidate -Mode Resident -Apply -Start|Out-Null
    $newCalls=@($global:ResidentInstallFixtureCalls | Select-Object -Skip $callsBefore)
    if(($newCalls -join ',') -ne 'stop,register,enable,start'){throw '运行中常驻升级未按顺序停止、替换和重启'}
    if((Get-FileHash -LiteralPath (Join-Path $root 'config.json')).Hash -ne $configBefore -or (Get-FileHash -LiteralPath (Join-Path $root 'token.bin')).Hash -ne $tokenBefore){throw '运行中升级改写配对数据'}
    [Console]::WriteLine('PASS 运行中常驻升级：核验任务后停止、释放锁、替换并启动，配对保持')
    # 两种目标模式都可能撞上正在执行的单轮采集；必须先停已核验任务并释放真实文件锁，不能凭目标模式跳过。
    foreach($targetMode in @('Single','Resident')){
        $global:ResidentInstallFixtureState='Ready'
        & $installer -ExecutablePath $candidate -Mode Single -Apply|Out-Null
        $global:ResidentInstallFixtureState='Running'
        $global:ResidentInstallFixtureLock=[IO.File]::Open((Join-Path $root '.collector.lock'),'OpenOrCreate','ReadWrite','None')
        $callsBefore=$global:ResidentInstallFixtureCalls.Count
        & $installer -ExecutablePath $candidate -Mode $targetMode -Apply -Start -ResumeAfterInstall|Out-Null
        $newCalls=@($global:ResidentInstallFixtureCalls|Select-Object -Skip $callsBefore)
        if(($newCalls -join ',') -cne 'stop,register,enable,start'){throw ('运行中单轮安装未停止释放锁再启动：'+$targetMode)}
        if($targetMode -eq 'Resident'){[ResidentTaskDefinition]::Validate($root,$global:ResidentInstallFixtureXml)}else{if([WindowsQuotaTaskStore]::Validate($root,$global:ResidentInstallFixtureXml) -ne 30){throw '单轮实际周期被改写'}}
        foreach($pair in @(@('config.json',$configBefore),@('token.bin',$tokenBefore))){if((Get-FileHash (Join-Path $root $pair[0])).Hash -cne $pair[1]){throw '单轮运行中安装改写配对'}}
    }
    [Console]::WriteLine('PASS 运行中单轮安装：同模式及切换常驻均先停止释放锁再启动，身份周期保持')
    # 运行真实统一安装分支，所有系统任务仍为替身；OTA必须在采集恢复前安装且不能重入生命周期锁。
    $bundle=Join-Path $fixture 'bundle';[void][IO.Directory]::CreateDirectory((Join-Path $bundle 'bin'))
    $clientSource=Join-Path (Split-Path $PSScriptRoot -Parent) 'client-compiled'
    foreach($name in @('Install-OtaSupport.Core.ps1','ota.production.trust.json')){Copy-Item (Join-Path $clientSource $name) $bundle}
    Copy-Item (Join-Path $BuildDirectory 'CodexQuotaUpdater.exe') (Join-Path $bundle 'bin')
    Copy-Item (Join-Path $BuildDirectory 'CodexQuotaBootstrap.exe') (Join-Path $bundle 'bin')
    $scheduleBefore=(Get-FileHash (Join-Path $root 'resident.schedule.json')).Hash
    $global:ResidentInstallFixtureState='Running'
    $callsBefore=$global:ResidentInstallFixtureCalls.Count
    & $installer -ExecutablePath $candidate -Mode Resident -Apply -Start -BundledOtaDirectory $bundle|Out-Null
    $newCalls=@($global:ResidentInstallFixtureCalls|Select-Object -Skip $callsBefore)
    if(($newCalls -join ',') -cne 'stop,register-ota,register-ota,register,enable,start'){throw 'OTA首次安装未在采集恢复前完成'}
    $updaterBefore=(Get-FileHash (Join-Path $root 'bin/CodexQuotaUpdater.exe')).Hash;$trustBefore=(Get-FileHash (Join-Path $root 'ota.trust.json')).Hash
    $global:ResidentInstallFixtureState='Running'
    $callsBefore=$global:ResidentInstallFixtureCalls.Count
    & $installer -ExecutablePath $candidate -Mode Resident -Apply -Start -BundledOtaDirectory $bundle|Out-Null
    $newCalls=@($global:ResidentInstallFixtureCalls|Select-Object -Skip $callsBefore)
    if(($newCalls -join ',') -cne 'stop,register,enable,start' -or (Get-FileHash (Join-Path $root 'bin/CodexQuotaUpdater.exe')).Hash -cne $updaterBefore -or (Get-FileHash (Join-Path $root 'ota.trust.json')).Hash -cne $trustBefore){throw '已有OTA资产被覆盖'}
    $global:ResidentInstallFixtureState='Ready'
    $global:ResidentInstallFixtureXml=$global:ResidentInstallFixtureXml.Replace('<Enabled>true</Enabled><ExecutionTimeLimit>','<Enabled>false</Enabled><ExecutionTimeLimit>')
    [IO.File]::WriteAllText((Join-Path $root 'resident.paused.json'),'synthetic pause')
    $callsBefore=$global:ResidentInstallFixtureCalls.Count
    & $installer -ExecutablePath $candidate -Mode Resident -Apply -BundledOtaDirectory $bundle|Out-Null
    $newCalls=@($global:ResidentInstallFixtureCalls|Select-Object -Skip $callsBefore)
    if(($newCalls -join ',') -cne 'register' -or -not(Test-Path (Join-Path $root 'resident.paused.json'))){throw 'OTA集成绕过禁用暂停'}
    foreach($pair in @(@('config.json',$configBefore),@('token.bin',$tokenBefore),@('resident.schedule.json',$scheduleBefore))){if((Get-FileHash (Join-Path $root $pair[0])).Hash -cne $pair[1]){throw 'OTA集成改写配对或常驻周期'}}
    # 统一入口恢复必须启用禁用任务、备份暂停证据，并保持身份和周期。
    $callsBefore=$global:ResidentInstallFixtureCalls.Count
    & $installer -ExecutablePath $candidate -Mode Resident -Apply -Start -ResumeAfterInstall -BundledOtaDirectory $bundle|Out-Null
    $newCalls=@($global:ResidentInstallFixtureCalls|Select-Object -Skip $callsBefore)
    if(($newCalls -join ',') -cne 'register,enable,start' -or (Test-Path (Join-Path $root 'resident.paused.json'))){throw '安装未自动恢复禁用暂停设备'}
    if(-not(Get-ChildItem (Join-Path $root 'installation-backups') -Filter resident.paused.json -Recurse)){throw '暂停证据未备份'}
    foreach($pair in @(@('config.json',$configBefore),@('token.bin',$tokenBefore),@('resident.schedule.json',$scheduleBefore))){if((Get-FileHash (Join-Path $root $pair[0])).Hash -cne $pair[1]){throw '恢复改写配对或周期'}}
    [Console]::WriteLine('PASS 一体OTA：首次安装、重复安装复用、恢复前完成、禁用暂停及配对周期保持')
}finally{
    if($global:ResidentInstallFixtureLock){$global:ResidentInstallFixtureLock.Dispose()}
    $env:LOCALAPPDATA=$originalLocal
    # 仅保留本次合成证据目录，不用递归删除掩盖测试失败。
    [Console]::WriteLine('隔离证据：'+$fixture)
}
