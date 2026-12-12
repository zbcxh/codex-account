<#
.SYNOPSIS
以真实文件锁和任务替身验证固定启动器迁移，不访问真实任务或身份。
.PARAMETER BuildDirectory
包含本轮三个正式候选程序的隔离构建目录。
.OUTPUTS
迁移、禁用周期和并发保护的断言结果。
#>
param([Parameter(Mandatory=$true)][string]$BuildDirectory)
$ErrorActionPreference='Stop'
[void][Reflection.Assembly]::LoadFrom((Join-Path $BuildDirectory 'CodexQuotaCollector.exe'))
. (Join-Path $PSScriptRoot '..\Install-OtaSupport.Core.ps1')
$root=Join-Path ([IO.Path]::GetTempPath()) ('ota-bootstrap-test-'+[Guid]::NewGuid().ToString('N'))
$collector=$null;$poll=$null
try{
    [void][QuotaClient]::PrivateDirectory($root,$root)
    [void][QuotaClient]::PrivateDirectory($root,(Join-Path $root 'ota'))
    [void][QuotaClient]::PrivateDirectory($root,(Join-Path $root 'bin'))
    $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $command=[Security.SecurityElement]::Escape((Join-Path $root 'bin/CodexQuotaUpdater.exe'))
    $fixture=@{calls=0;xml=('<Task xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task"><Triggers><TimeTrigger><Repetition><Interval>PT17M</Interval></Repetition><StartBoundary>2026-12-08T12:00:00</StartBoundary></TimeTrigger></Triggers><Principals><Principal id="Author"><UserId>'+$sid+'</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals><Settings><Enabled>false</Enabled><ExecutionTimeLimit>PT10M</ExecutionTimeLimit></Settings><Actions Context="Author"><Exec><Command>'+$command+'</Command><Arguments>--apply</Arguments></Exec></Actions></Task>')}
    $read={param($name) $fixture.xml}.GetNewClosure()
    $register={param($name,$xml) $fixture.calls++;$fixture.xml=$xml}.GetNewClosure()
    $args=@{Root=$root;BootstrapPath=(Join-Path $BuildDirectory 'CodexQuotaBootstrap.exe');TaskName='Fixture';ReadTask=$read;RegisterTask=$register}
    Install-OtaBootstrapSupport @args
    if($fixture.calls -ne 0 -or (Test-Path (Join-Path $root 'ota/bootstrap.json'))){throw '预览发生写入。'}
    $collector=[OtaCore]::TryLock((Join-Path $root '.collector.lock'));$poll=[OtaCore]::TryLock((Join-Path $root 'ota/poll.lock'))
    Install-OtaBootstrapSupport @args -Apply
    if(-not [OtaBundleSupport]::Pinned($root)){throw '启动器摘要未固定。'}
    if([OtaTasks]::PollingMinutes($root,$fixture.xml) -ne 17 -or [WindowsQuotaTaskStore]::Parse($fixture.xml).SelectSingleNode("/*[local-name()='Task']/*[local-name()='Settings']/*[local-name()='Enabled']").InnerText -cne 'false'){throw '禁用或周期被改写。'}
    $calls=$fixture.calls;Install-OtaBootstrapSupport @args -Apply
    if($fixture.calls -ne $calls){throw '重复迁移修改任务。'}
    $held=[OtaCore]::TryLock((Join-Path $root 'ota/bootstrap.lock'));$failed=$false
    try{Install-OtaBootstrapSupport @args -Apply}catch{$failed=$true}finally{$held.Dispose()}
    if(-not $failed -or $fixture.calls -ne $calls){throw '运行中启动器被覆盖。'}
    [IO.File]::WriteAllText((Join-Path $root 'bin/CodexQuotaBootstrap.exe'),'third party')
    $failed=$false;try{Install-OtaBootstrapSupport @args -Apply}catch{$failed=$true}
    if(-not $failed){throw '未知启动器字节被覆盖。'}
    Write-Output 'PASS bootstrap installer: preview, migration, 17 minute disabled preservation, idempotence, lock and foreign bytes.'
}finally{
    if($poll){$poll.Dispose()};if($collector){$collector.Dispose()}
    $full=[IO.Path]::GetFullPath($root);$prefix=[IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')+'\'
    if(-not $full.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase) -or [IO.Path]::GetFileName($full) -notlike 'ota-bootstrap-test-*'){throw '临时清理路径拒绝。'}
    if(Test-Path -LiteralPath $full){Remove-Item -LiteralPath $full -Recurse -Force}
}
