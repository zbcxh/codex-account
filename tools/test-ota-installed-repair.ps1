param([string]$BuildDirectory,[string]$CorePath=(Join-Path $PSScriptRoot '修复OTA恢复.Core.ps1'))
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Web.Extensions
[void][Reflection.Assembly]::Load([IO.File]::ReadAllBytes((Join-Path $BuildDirectory 'CodexQuotaCollector.exe')))
. $CorePath
$parent=Join-Path $env:TEMP ('quota-repair-isolated-'+[Guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($parent)
$script:starts=0
<# 功能：创建受限合成设备、签名及同用户任务XML，不注册任务；参数：隔离目录名、合成任务名和合成采集器路径；返回值：隔离状态目录。 #>
function New-RepairFixture {
    param([string]$Name=([Guid]::NewGuid().ToString('N')),[string]$TaskName='SyntheticRepair',[string]$CollectorPath=(Join-Path $BuildDirectory 'CodexQuotaCollector.exe'))
    $root=[IO.Path]::GetFullPath((Join-Path $parent $Name));[void][IO.Directory]::CreateDirectory($root)
    $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User
    $acl=New-Object Security.AccessControl.DirectorySecurity;$acl.SetAccessRuleProtection($true,$false)
    foreach($id in @($sid.Value,'S-1-5-18','S-1-5-32-544')){$rule=New-Object Security.AccessControl.FileSystemAccessRule((New-Object Security.Principal.SecurityIdentifier($id)),'FullControl','ContainerInherit,ObjectInherit','None','Allow');$acl.AddAccessRule($rule)}
    [IO.Directory]::SetAccessControl($root,$acl)
    foreach($dir in @('bin','ota')){[void][IO.Directory]::CreateDirectory((Join-Path $root $dir))}
    [IO.File]::Copy($CollectorPath,(Join-Path $root 'bin/CodexQuotaCollector.exe'))
    [IO.File]::WriteAllText((Join-Path $root 'bin/CodexQuotaUpdater.exe'),'old synthetic updater')
    $rsa=New-Object Security.Cryptography.RSACryptoServiceProvider(3072);$rsa.PersistKeyInCsp=$false;$key=$rsa.ExportParameters($false)
    $trust=@{key_id='temporary_repair_test';modulus=[Convert]::ToBase64String($key.Modulus);exponent=[Convert]::ToBase64String($key.Exponent)}
    $trust|ConvertTo-Json|Set-Content (Join-Path $root 'ota.trust.json') -Encoding UTF8
    $raw=@{protocol=1;release_seq=2;version='1.0.1';platform='win-x64';min_updater=1;filename='CodexQuotaCollector.exe';sha256=[OtaCore]::Hash((Join-Path $root 'bin/CodexQuotaCollector.exe'));size=(Get-Item (Join-Path $root 'bin/CodexQuotaCollector.exe')).Length;issued_at=100;expires_at=1000;key_id='temporary_repair_test'}|ConvertTo-Json -Compress
    $signature=[Convert]::ToBase64String($rsa.SignData([Text.Encoding]::UTF8.GetBytes($raw),'SHA256'));$rsa.Dispose()
    $base='<Task xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task"><Principals><Principal id="Author"><UserId>'+ $sid.Value +'</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals><Settings><Enabled>true</Enabled></Settings><Actions Context="Author"><Exec><Command>'
    $script:collectorFixtureXml=$base+[Security.SecurityElement]::Escape((Join-Path $root 'bin/CodexQuotaCollector.exe'))+'</Command><Arguments>--resident</Arguments></Exec></Actions></Task>'
    $script:updaterFixtureXml=$base+[Security.SecurityElement]::Escape((Join-Path $root 'bin/CodexQuotaUpdater.exe'))+'</Command><Arguments>--apply</Arguments></Exec></Actions></Task>'
    @{phase='installed';error='recovery_required';was_running=$true;was_paused=$false;highest_seq=2;manifest=$raw;signature=$signature;task_name=$TaskName;updater_task=($TaskName+'-OTA');task_xml=$script:collectorFixtureXml;updater_xml=$script:updaterFixtureXml;previous_hash='unused'}|ConvertTo-Json|Set-Content (Join-Path $root 'ota/state.json') -Encoding UTF8
    @{client_id='SECRET-CANARY';task_name=$TaskName}|ConvertTo-Json|Set-Content (Join-Path $root 'config.json')
    'SECRET-CANARY'|Set-Content (Join-Path $root 'token.bin')
    return $root
}
<# 功能：运行隔离任务替身修复；参数：设备根；返回值：修复摘要。 #>
function Invoke-Fixture([string]$Root){
    Invoke-InstalledOtaRepair -Root $Root -Candidate (Join-Path $BuildDirectory 'CodexQuotaUpdater.exe') -ReadTask {param($name,$updater) if($updater){$script:updaterFixtureXml}else{$script:collectorFixtureXml}} -IsRunning {param($name,$updater) return $false} -StartUpdater {param($name) $script:starts++}
}
$root=New-RepairFixture
$token=(Get-FileHash (Join-Path $root 'token.bin')).Hash;$config=(Get-FileHash (Join-Path $root 'config.json')).Hash
$result=Invoke-Fixture $root
if(-not $result.updater_replaced -or $script:starts -ne 1){throw 'repair_did_not_start'}
if($token -ne (Get-FileHash (Join-Path $root 'token.bin')).Hash -or $config -ne (Get-FileHash (Join-Path $root 'config.json')).Hash){throw 'credentials_changed'}
if(@(Get-ChildItem (Join-Path $root 'ota') -Filter 'updater-before-repair-*').Count -ne 1){throw 'backup_missing'}
# 真实Windows共享锁重现旧文件无法删除，必须继续恢复；不连接任何真实任务。
$state=[OtaClient]::State($root);$previous=Join-Path $root 'ota/previous.exe';[IO.File]::WriteAllText($previous,'old image');$state['previous_hash']=[OtaCore]::Hash($previous)
$complete=[OtaUpdater].GetMethod('Complete',[Reflection.BindingFlags]'NonPublic,Static')
$script:resumed=0;$callback=[Action]{$script:resumed++}
$held=[IO.File]::Open($previous,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
try{[void]$complete.Invoke($null,[object[]]@([string]$root,$state.PSObject.BaseObject,$callback.PSObject.BaseObject))}finally{$held.Dispose()}
if($script:resumed -ne 1 -or $state['cleanup_deferred'] -ne $true -or $state['recovery_step'] -ne 'completed'){throw 'sharing_conflict_prevented_resume'}
$state['previous_hash']='conflicting';$rejected=$false;try{[void]$complete.Invoke($null,[object[]]@([string]$root,$state.PSObject.BaseObject,$callback.PSObject.BaseObject))}catch{$rejected=$true}
if(-not $rejected -or $script:resumed -ne 1){throw 'hash_conflict_bypassed'}
# 暂停、禁用、已尝试恢复、签名摘要篡改、任务漂移、并发锁均不得写升级器或启动任务。
foreach($scenario in @('paused','disabled','attempted','tampered','task_changed','busy')){
    $root=New-RepairFixture;$before=[OtaCore]::Hash((Join-Path $root 'bin/CodexQuotaUpdater.exe'));$lock=$null
    switch($scenario){
        'paused' {'pause'|Set-Content (Join-Path $root 'resident.paused.json')}
        'disabled' {$script:collectorFixtureXml=$script:collectorFixtureXml.Replace('<Enabled>true</Enabled>','<Enabled>false</Enabled>');$s=[OtaClient]::State($root);$s['task_xml']=$script:collectorFixtureXml;[OtaCore]::Save($root,$s)}
        'attempted' {$s=[OtaClient]::State($root);$s['resume_attempted']=$true;[OtaCore]::Save($root,$s)}
        'tampered' {'tampered'|Set-Content (Join-Path $root 'bin/CodexQuotaCollector.exe')}
        'task_changed' {$script:collectorFixtureXml=$script:collectorFixtureXml.Replace('--resident','--run')}
        'busy' {$lock=[OtaCore]::TryLock((Join-Path $root 'ota/poll.lock'))}
    }
    $count=$script:starts;$rejected=$false;try{Invoke-Fixture $root|Out-Null}catch{$rejected=$true}finally{if($lock){$lock.Dispose()}}
    if(-not $rejected -or $script:starts -ne $count -or [OtaCore]::Hash((Join-Path $root 'bin/CodexQuotaUpdater.exe')) -ne $before){throw ('unsafe_repair_'+$scenario)}
}
Write-Output 'PASS: installed repair, backup, identity bytes preserved, sharing conflict resumes, hash conflict blocks, paused/disabled/attempted/tampered/task drift/busy blocks'
