<# 功能：在同用户、已安装且无运行实例时更新升级器；参数：私有根、候选升级器及受限任务读取和启动边界；返回值：安全修复结果，不修改配对周期或任务定义。 #>
function Invoke-InstalledOtaRepair {
    param([string]$Root,[string]$Candidate,[scriptblock]$ReadTask,[scriptblock]$IsRunning,[scriptblock]$StartUpdater)
    $Root=[IO.Path]::GetFullPath($Root)
    [QuotaClient]::CheckPrivate($Root)
    [QuotaClient]::CheckPrivate((Join-Path $Root 'bin'))
    [QuotaClient]::CheckPrivate((Join-Path $Root 'ota'))
    $locks=@();$changed=$false;$backup=$null
    try{
        # 与领取、替换、采集使用相同锁；任何一个锁忙都拒绝，不终止进程或删除锁。
        foreach($name in @('ota/poll.lock','ota/upgrade.lock','.collector.lock')){
            $lock=[OtaCore]::TryLock([OtaCore]::PathIn($Root,$name));if($null -eq $lock){throw 'repair_busy'};$locks+=,$lock
        }
        $state=[OtaClient]::State($Root)
        if($state['phase'] -ne 'installed' -or $state['error'] -ne 'recovery_required'){throw 'repair_not_applicable'}
        if($state['was_running'] -ne $true -or $state['was_paused'] -eq $true -or $state['resume_attempted'] -eq $true){throw 'repair_manual_review_required'}
        if(Test-Path -LiteralPath (Join-Path $Root 'resident.paused.json')){throw 'repair_paused'}
        [OtaUpdater]::ValidateInstalled($Root)
        $config=[QuotaClient]::Read((Join-Path $Root 'config.json'),$false)
        $name=[QuotaClient]::String($config,'task_name');if(-not $name){$name='CodexQuotaMonitor'}
        if($state['task_name'] -ne $name -or $state['updater_task'] -ne ($name+'-OTA')){throw 'repair_task_identity'}
        $collectorXml=& $ReadTask $name $false;$updaterXml=& $ReadTask ($name+'-OTA') $true
        [OtaTasks]::Validate($Root,$collectorXml,$false);[OtaTasks]::Validate($Root,$updaterXml,$true)
        if($collectorXml -ne $state['task_xml'] -or $updaterXml -ne $state['updater_xml']){throw 'repair_task_changed'}
        # 禁用、暂停和身份变化不通过修复绕过；不修改任务设置，只启动已有同用户任务。
        foreach($xml in @($collectorXml,$updaterXml)){
            $doc=[xml]$xml;$enabled=$doc.SelectSingleNode('/*[local-name()="Task"]/*[local-name()="Settings"]/*[local-name()="Enabled"]')
            if($enabled -and $enabled.InnerText -eq 'false'){throw 'repair_disabled'}
        }
        if((& $IsRunning $name $false) -or (& $IsRunning ($name+'-OTA') $true)){throw 'repair_busy'}
        $target=[OtaCore]::PathIn($Root,'bin/CodexQuotaUpdater.exe')
        $backup=[OtaCore]::PathIn($Root,('ota/updater-before-repair-'+[Guid]::NewGuid().ToString('N')+'.exe'))
        $stateBackup=[OtaCore]::PathIn($Root,('ota/state-before-repair-'+[Guid]::NewGuid().ToString('N')+'.json'))
        [IO.File]::Copy((Join-Path $Root 'ota/state.json'),$stateBackup,$false)
        $staged=[OtaCore]::PathIn($Root,('bin/updater-repair-'+[Guid]::NewGuid().ToString('N')+'.tmp'))
        [IO.File]::Copy($Candidate,$staged,$false)
        if([OtaCore]::Hash($Candidate) -ne [OtaCore]::Hash($staged)){throw 'repair_copy_mismatch'}
        if((& $ReadTask $name $false) -ne $collectorXml -or (& $ReadTask ($name+'-OTA') $true) -ne $updaterXml){throw 'repair_task_changed'}
        [IO.File]::Replace($staged,$target,$backup);$changed=$true
    }finally{foreach($lock in $locks){$lock.Dispose()}}
    # 释放三把锁后才启动升级器，保留其独立任务边界，不在当前脚本内伪装执行升级器。
    if($changed){& $StartUpdater ($name+'-OTA')}
    return @{updater_replaced=$changed;original_updater_backup_preserved=($null -ne $backup);resume_requested=$changed}
}
