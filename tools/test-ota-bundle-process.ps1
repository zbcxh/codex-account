<#
.SYNOPSIS
在随机私有目录构建并验证真实双程序启动链；仅显式执行时注册随机临时任务，不操作正式采集器。
.PARAMETER DriverDirectory
已构建测试驱动目录，只使用QuotaClientTestDriver.exe生成合成DPAPI令牌。
.PARAMETER NodePath
仅生成本轮临时RSA3072公钥和签名的Node路径。
.OUTPUTS
两种真实进程场景断言；临时任务仅删除本轮记录名称，失败现场目录保留。
#>
param([string]$DriverDirectory=(Join-Path $env:TEMP 'quota-bundle-tests'),[string]$NodePath=(Join-Path $env:USERPROFILE '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe'))
$ErrorActionPreference='Stop'
$repository=Split-Path $PSScriptRoot -Parent
$fixture=Join-Path (Get-Item -LiteralPath $env:TEMP).FullName ('quota-bundle-process-'+[Guid]::NewGuid().ToString('N'))
$base=Join-Path $fixture 'base';$candidate=Join-Path $fixture 'candidate'
$created=New-Object 'System.Collections.Generic.List[string]'
$service=$null;$folder=$null
try {
    [void][IO.Directory]::CreateDirectory($fixture)
    # 两个版本来自同一当前源码的独立真实编译，不使用正式安装文件或配置。
    & (Join-Path $repository 'client-compiled/build.ps1') -OutputDirectory $base -Version '1.0.8' -BuildId 'process-base'
    & (Join-Path $repository 'client-compiled/build.ps1') -OutputDirectory $candidate -Version '1.0.9' -BuildId 'process-candidate'
    $driver=Join-Path $DriverDirectory 'QuotaClientTestDriver.exe'
    if(-not(Test-Path -LiteralPath $driver)){throw 'synthetic_driver_missing'}
    $service=New-Object -ComObject Schedule.Service;$service.Connect();$folder=$service.GetFolder('\')
    foreach($scenario in @('success','rollback')){
        $root=Join-Path $fixture $scenario
        & $driver seed $root
        if($LASTEXITCODE){throw 'synthetic_seed_failed'}
        foreach($directory in @('bin','ota')){[void][IO.Directory]::CreateDirectory((Join-Path $root $directory))}
        foreach($name in @('CodexQuotaCollector.exe','CodexQuotaUpdater.exe','CodexQuotaBootstrap.exe')){Copy-Item -LiteralPath (Join-Path $base $name) -Destination (Join-Path $root ('bin/'+$name))}
        $taskName='QuotaBundleProcess-'+[Guid]::NewGuid().ToString('N')
        $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
        $taskSnapshots=@{}
        # 不设置任何自动触发器，采集任务始终禁用；OTA任务只可由本脚本直接启动固定Bootstrap。
        foreach($isUpdater in @($false,$true)){
            $name=$taskName;if($isUpdater){$name+='-OTA'}
            $definition=$service.NewTask(0)
            $definition.Principal.Id='Author';$definition.Actions.Context='Author';$definition.Principal.UserId=$sid;$definition.Principal.LogonType=3;$definition.Principal.RunLevel=0
            $definition.Settings.Enabled=$isUpdater;$definition.Settings.MultipleInstances=2
            $definition.Settings.ExecutionTimeLimit='PT10M';$definition.Settings.DisallowStartIfOnBatteries=$false;$definition.Settings.StopIfGoingOnBatteries=$false
            $action=$definition.Actions.Create(0)
            $action.Path=Join-Path $root ('bin/'+$(if($isUpdater){'CodexQuotaBootstrap.exe'}else{'CodexQuotaCollector.exe'}))
            $action.Arguments=$(if($isUpdater){'--apply'}else{'--resident'});$action.WorkingDirectory=$root
            # TASK_CREATE禁止覆盖；删除清单只在本次创建成功后增加，既有名称绝不触碰。
            $registered=$folder.RegisterTaskDefinition($name,$definition,2,$sid,$null,3,$null)
            $created.Add($name)
            $taskSnapshots[$name]=$registered.Xml
            if($registered.State -eq 4 -or (-not $isUpdater -and $registered.Enabled)){throw 'unexpected_fixture_task_state'}
            [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($registered)
        }
        & python (Join-Path $PSScriptRoot 'test-ota-bundle-process.py') --root $root --candidate $candidate --node $NodePath --task-name $taskName --scenario $scenario
        if($LASTEXITCODE){throw ('process_scenario_failed_'+$scenario)}
        foreach($name in $taskSnapshots.Keys){if($folder.GetTask($name).Xml -cne $taskSnapshots[$name]){throw 'fixture_task_definition_changed'}}
        if($folder.GetTask($taskName).Enabled -or $folder.GetTask($taskName).State -eq 4){throw 'collector_task_was_started'}
    }
    Write-Output ('PASS 真进程双程序升级及健康故障回滚；现场='+$fixture)
} finally {
    # 只删除本轮成功创建的随机任务；不枚举、不按通配符删除任何任务，现场文件留给审计。
    if($folder){foreach($name in $created){if($name -cnotmatch '^QuotaBundleProcess-[a-f0-9]{32}(-OTA)?$'){throw 'cleanup_name_rejected'};$folder.DeleteTask($name,0)}}
    foreach($item in @($folder,$service)){if($item -and [Runtime.InteropServices.Marshal]::IsComObject($item)){[void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($item)}}
}
