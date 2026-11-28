$ErrorActionPreference='Stop'
$result=[ordered]@{generated_at=[DateTimeOffset]::Now.ToString('o');ok=$false;configuration_unchanged=$null;collector_running=$false;error=$null}
$exitCode=1
try{
    $root=Join-Path $env:LOCALAPPDATA 'CodexQuota'
    $candidate=Join-Path $PSScriptRoot 'CodexQuotaUpdater.exe'
    $manifest=Get-Content -LiteralPath (Join-Path $PSScriptRoot '修复包清单.json') -Raw -Encoding UTF8|ConvertFrom-Json
    # 清单用于发现传输损坏；正式安装的程序仍由本机固定公钥和原签名清单校验。
    foreach($file in @('CodexQuotaUpdater.exe','修复OTA恢复.Core.ps1')){
        if((Get-FileHash -LiteralPath (Join-Path $PSScriptRoot $file)).Hash.ToLowerInvariant() -ne $manifest.$file){throw 'repair_package_mismatch'}
    }
    Add-Type -AssemblyName System.Web.Extensions
    [void][Reflection.Assembly]::Load([IO.File]::ReadAllBytes($candidate))
    . (Join-Path $PSScriptRoot '修复OTA恢复.Core.ps1')
    $before=@{}
    foreach($file in @('config.json','token.bin','token.lm.bin','resident.schedule.json','resident.paused.json','ota.trust.json')){
        $path=Join-Path $root $file;if(Test-Path -LiteralPath $path){$before[$file]=(Get-FileHash -LiteralPath $path).Hash}else{$before[$file]='missing'}
    }
    $result.repair=Invoke-InstalledOtaRepair -Root $root -Candidate $candidate -ReadTask {param($name,$updater) [OtaTasks]::Access($name,$root,$updater,$false)} -IsRunning {param($name,$updater) [OtaTasks]::IsRunning($name,$root,$updater)} -StartUpdater {param($name) [void][OtaTasks]::Access($name,$root,$true,$true)}
    $deadline=[DateTime]::UtcNow.AddSeconds(60)
    do{
        Start-Sleep -Milliseconds 1000
        $state=[OtaClient]::State($root)
        $result.collector_running=[OtaTasks]::IsRunning($state['task_name'],$root)
        if($result.collector_running -and $state['recovery_step'] -eq 'completed'){break}
    }while([DateTime]::UtcNow -lt $deadline)
    $result.configuration_unchanged=$true
    foreach($file in $before.Keys){$path=Join-Path $root $file;$after='missing';if(Test-Path -LiteralPath $path){$after=(Get-FileHash -LiteralPath $path).Hash};if($after -ne $before[$file]){$result.configuration_unchanged=$false}}
    $result.ok=$result.collector_running -and $state['recovery_step'] -eq 'completed'
    if(-not $result.ok){throw 'repair_resume_unconfirmed'}
    $exitCode=0
}catch{
    # 仅输出固定安全码和异常类别，不导出路径、任务XML、配置及令牌。
    $safe=@('repair_busy','repair_not_applicable','repair_manual_review_required','repair_paused','repair_task_identity','repair_task_changed','repair_disabled','repair_copy_mismatch','repair_package_mismatch','repair_resume_unconfirmed')
    $message=$_.Exception.Message;if($safe -contains $message){$result.error=$message}else{$result.error='repair_failed_private_evidence_preserved'}
    $result.error_type=$_.Exception.GetType().Name
}finally{
    $path=Join-Path $PSScriptRoot ('OTA修复报告-'+(Get-Date -Format 'yyyyMMdd-HHmmss-fff')+'.json')
    $result|ConvertTo-Json -Depth 5|Set-Content -LiteralPath $path -Encoding UTF8
    if($result.ok){Write-Host '常驻任务已恢复运行。请管理员确认面板出现新的成功上报。'}else{Write-Host ('修复未完成：'+$result.error+'；请将修复报告发回。不要删除配置或重新配对。')}
    Write-Host ('报告：'+$path)
}
exit $exitCode
