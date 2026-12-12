<#
.SYNOPSIS
在合成私有根验证手动安装归档旧终态，禁止访问真实配置或任务。
.PARAMETER BuildDirectory
隔离构建目录。
.OUTPUTS
通过的场景数量；失败时抛出异常。
#>
param([Parameter(Mandatory=$true)][string]$BuildDirectory)
$ErrorActionPreference='Stop'
[void][Reflection.Assembly]::LoadFrom((Join-Path $BuildDirectory 'CodexQuotaCollector.exe'))
. (Join-Path $PSScriptRoot '..\Install-OtaSupport.Core.ps1')
$temporary=Join-Path ([IO.Path]::GetTempPath()) ('ota-archive-test-'+[Guid]::NewGuid().ToString('N'))
$count=0
try {
    # 各场景独立，确保拒绝分支保留原事务和凭据，不靠前一场景的清理结果通过。
    foreach($scenario in @('installed','failed','pending','stop.request','candidate.exe','previous.exe','unlocked')){
        $root=Join-Path $temporary $scenario
        [void][QuotaClient]::PrivateDirectory($root,$root)
        [void][QuotaClient]::PrivateDirectory($root,(Join-Path $root 'ota'))
        [IO.File]::WriteAllText((Join-Path $root 'token.bin'),'synthetic-token')
        [IO.File]::WriteAllText((Join-Path $root 'ota/highest.json'),'synthetic-sequence')
        $phase=if($scenario -eq 'pending'){'pending'}elseif($scenario -eq 'failed'){'failed'}else{'installed'}
        [IO.File]::WriteAllText((Join-Path $root 'ota/state.json'),(@{phase=$phase;error='recovery_required';resume_attempted=$true}|ConvertTo-Json),[Text.UTF8Encoding]::new($false))
        if($scenario -in @('stop.request','candidate.exe','previous.exe')){[IO.File]::WriteAllText((Join-Path $root ('ota/'+$scenario)),'synthetic')}
        $lifecycle=$null;$poll=$null;$failed=$false
        try{
            if($scenario -ne 'unlocked'){
                $lifecycle=[OtaCore]::TryLock((Join-Path $root '.collector.lock'))
                $poll=[OtaCore]::TryLock((Join-Path $root 'ota/poll.lock'))
            }
            $backup=Join-Path $root 'backup'
            Move-CompletedOtaState -Root $root -BackupDirectory $backup -CheckOnly
            if(-not(Test-Path (Join-Path $root 'ota/state.json'))){throw '预检移动了状态。'}
            Move-CompletedOtaState -Root $root -BackupDirectory $backup
        }catch{$failed=$true}finally{if($poll){$poll.Dispose()};if($lifecycle){$lifecycle.Dispose()}}
        $allowed=$scenario -in @('installed','failed')
        if($failed -eq $allowed){throw ('归档场景结果错误：'+$scenario)}
        if((Test-Path (Join-Path $root 'ota/state.json')) -eq $allowed){throw '原事务状态未按预期保留。'}
        if($allowed -and -not(Test-Path (Join-Path $root 'backup/ota-state-before-install.json'))){throw '事务证据备份缺失。'}
        if([IO.File]::ReadAllText((Join-Path $root 'token.bin')) -cne 'synthetic-token' -or [IO.File]::ReadAllText((Join-Path $root 'ota/highest.json')) -cne 'synthetic-sequence'){throw '凭据或最高序号改变。'}
        $count++
    }
    Write-Output ('PASS: OTA state archive scenarios='+$count)
} finally {
    $full=[IO.Path]::GetFullPath($temporary)
    $prefix=[IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')+'\'
    if(-not $full.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase) -or [IO.Path]::GetFileName($full) -notlike 'ota-archive-test-*'){throw '临时清理路径拒绝。'}
    if(Test-Path -LiteralPath $full){Remove-Item -LiteralPath $full -Recurse -Force}
}
