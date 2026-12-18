param([string]$StateDirectory=(Join-Path $env:LOCALAPPDATA 'CodexQuota'),[string]$OutputDirectory=$PSScriptRoot,[string]$IncidentAt)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'Collector-ProcessEvidence.ps1')
# 权限不足时保留可读取项目；文件存在性不能越过用户权限边界。
$PSDefaultParameterValues=@{'Test-Path:ErrorAction'='SilentlyContinue'}

<# 功能：读取有界JSON而不执行内容；参数：文件路径；返回值：对象，缺失或读取失败为null。 #>
function Read-SafeJson([string]$Path){
    try{if((Get-Item -LiteralPath $Path).Length -gt 1048576){return $null}; return (Get-Content -LiteralPath $Path -Raw|ConvertFrom-Json)}catch{return $null}
}
<# 功能：获取程序静态元数据，不启动或加载程序集；参数：程序路径；返回值：存在性、文件版本和SHA256。 #>
function Get-BinaryEvidence([string]$Path){
    if(-not(Test-Path -LiteralPath $Path -PathType Leaf)){return @{exists=$false}}
    try{$v=[Diagnostics.FileVersionInfo]::GetVersionInfo($Path);return @{exists=$true;file_version=$v.FileVersion;product_version=$v.ProductVersion;sha256=(Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()}}catch{return @{exists=$true;readable=$false}}
}
<# 功能：生成凭据与配置的内部完整性基线，摘要不写入报告；参数：状态目录；返回值：相对文件到摘要或读取状态的字典。 #>
function Get-ConfigurationBaseline([string]$Root){
    $result=@{}
    # 只读哈希用于确认脚本未改动身份与周期；不解密、不返回原始配置。
    foreach($name in @('config.json','token.bin','resident.schedule.json','resident.paused.json','ota.trust.json')){
        $path=Join-Path $Root $name
        try{if(Test-Path -LiteralPath $path -ErrorAction Stop){$result[$name]=(Get-FileHash -LiteralPath $path).Hash}else{$result[$name]='missing'}}catch{$result[$name]='unreadable'}
    }
    return $result
}
<# 功能：投影任务的安全状态，隐藏用户名、完整路径及原始命令参数；参数：任务对象及当前配置目录；返回值：白名单任务摘要。 #>
function Get-TaskEvidence($Task,[string]$Root){
    $info=$null;try{$info=Get-ScheduledTaskInfo -TaskName $Task.TaskName -TaskPath $Task.TaskPath}catch{}
    $actions=@()
    foreach($action in $Task.Actions){
        $expected=Join-Path $Root 'bin\CodexQuotaCollector.exe';$updater=Join-Path $Root 'bin\CodexQuotaUpdater.exe'
        $kind='other';if($action.Execute -eq $expected){$kind='current_user_collector'}elseif($action.Execute -eq $updater){$kind='current_user_updater'}elseif($action.Execute -like '*Collect-CodexQuota.ps1*' -or $action.Arguments -like '*Collect-CodexQuota.ps1*'){$kind='legacy_powershell'}elseif($action.Execute -like '*CodexQuotaCollector.exe'){$kind='collector_other_location'}
        $mode='unknown';if($action.Arguments -eq '--resident'){$mode='resident'}elseif($action.Arguments -eq '--run'){$mode='single'}elseif($action.Arguments -eq '--apply'){$mode='updater'}
        $actions+=@{kind=$kind;mode=$mode}
    }
    return @{name= $(if($Task.TaskName -eq 'CodexQuotaMonitor' -or $Task.TaskName -eq 'CodexQuotaMonitor-OTA'){$Task.TaskName}else{'custom_quota_task'});state=[string]$Task.State;enabled=[bool]$Task.Settings.Enabled;last_run= $(if($info){$info.LastRunTime.ToString('o')}else{$null});last_result= $(if($info){$info.LastTaskResult}else{$null});actions=$actions}
}

$before=Get-ConfigurationBaseline $StateDirectory
$report=[ordered]@{schema_version=2;generated_at=[DateTimeOffset]::Now.ToString('o');read_only=$true;scope='current_windows_user';state_directory_exists=(Test-Path -LiteralPath $StateDirectory -PathType Container);config_present=(Test-Path -LiteralPath (Join-Path $StateDirectory 'config.json'));collector=(Get-BinaryEvidence (Join-Path $StateDirectory 'bin\CodexQuotaCollector.exe'));updater=(Get-BinaryEvidence (Join-Path $StateDirectory 'bin\CodexQuotaUpdater.exe'));tasks=@();task_query='unverified';processes=@();process_query='unverified';ota=@{};recent_log_codes=@();findings=@()}
try{
    # 按名称或明确采集器动作识别任务，不导出任务XML及主体账号。
    $tasks=@(Get-ScheduledTask|Where-Object {$_.TaskName -like '*CodexQuota*' -or @($_.Actions|Where-Object {$_.Execute -like '*CodexQuotaCollector.exe' -or $_.Execute -like '*CodexQuotaUpdater.exe' -or $_.Arguments -like '*Collect-CodexQuota.ps1*'}).Count -gt 0})
    $report.tasks=@($tasks|ForEach-Object {Get-TaskEvidence $_ $StateDirectory});$report.task_query='ok'
}catch{$report.findings+='任务读取失败：当前用户可能无权限，不能据此认定任务不存在。'}
try{
    $report.processes=@(Get-CimInstance Win32_Process -Filter "Name='CodexQuotaCollector.exe' OR Name='CodexQuotaUpdater.exe'"|ForEach-Object {
        $expected=Join-Path $StateDirectory ('bin\'+$_.Name)
        @{name=$_.Name;pid=$_.ProcessId;path_verified=[bool]$_.ExecutablePath;current_user_install= $(if($_.ExecutablePath){$_.ExecutablePath -eq $expected}else{$null});created_at= $(if($_.CreationDate){$_.CreationDate.ToString('o')}else{$null})}
    });$report.process_query='ok'
}catch{$report.findings+='进程读取失败，实际运行版本未核实。'}
$state=Read-SafeJson (Join-Path $StateDirectory 'ota\state.json')
$report.schema_version=3
$report.recovery_process_check=Get-RecoveryProcessEvidence $StateDirectory
$report.ota=@{state_present=(Test-Path -LiteralPath (Join-Path $StateDirectory 'ota\state.json'));state_readable=($null -ne $state);stop_requested=(Test-Path -LiteralPath (Join-Path $StateDirectory 'ota\stop.request'));paused=(Test-Path -LiteralPath (Join-Path $StateDirectory 'resident.paused.json'));trust_present=(Test-Path -LiteralPath (Join-Path $StateDirectory 'ota.trust.json'))}
if($state){
    # OTA日志含令牌相关身份、任务XML及签名，只取固定枚举与布尔值，禁止整份导出。
    if($state.phase -in @('pending','downloading','downloaded','verified','waiting_exit','replaced','checking','installed','failed','rolled_back')){$report.ota.phase=$state.phase}
    if($state.error -in @('recovery_required','resume_unconfirmed','ota_task_changed','ota_stop_conflict','ota_previous_conflict','health_failed','manifest_expired')){$report.ota.error=$state.error}elseif($state.error){$report.ota.error='other_redacted'}
    foreach($key in @('was_running','was_paused','resume_attempted')){if($state.$key -is [bool]){$report.ota[$key]=$state.$key}}
    $manifest=$null;try{$manifest=$state.manifest|ConvertFrom-Json}catch{}
    if($manifest -and $manifest.version -match '^\d+\.\d+\.\d+$' -and $manifest.sha256 -match '^[a-f0-9]{64}$'){$report.ota.target_version=$manifest.version;$report.ota.installed_hash_matches_target=($report.collector.sha256 -eq $manifest.sha256)}
}
try{
    # 只统计已知诊断码，不保留日志正文、RPC消息、邮箱、地址、路径或令牌。
    $tail=Get-Content -LiteralPath (Join-Path $StateDirectory 'logs\report.log') -Tail 200
    $known=@('rpc_error','rpc_protocol_error','ota_recovery_required','ota_poll_deferred','ota_start_deferred','report_queued_http_0','report_ok','automatic_login_and_rpc_recovery')
    foreach($code in $known){$count=@($tail|Where-Object {$_ -match ('(?<![a-z_])'+[regex]::Escape($code)+'(?![a-z_])')}).Count;if($count){$report.recent_log_codes+=@{code=$code;count=$count}}}
}catch{$report.findings+='最近200行日志未读取，不能据此认定无错误。'}

# 只允许输出固定诊断枚举，未知原因可能包含本机数据，统一遮盖。
$codes=@('rpc_error','rpc_protocol_error','rpc_timeout','rpc_closed','account_unavailable','ownership_mismatch','process_tree_cleanup_failed','resident_session_failed','resident_paused','ota_recovery_required','ota_poll_deferred','ota_start_deferred','report_queued_http_0','report_ok','automatic_login_and_rpc_recovery')
$pausePath=Join-Path $StateDirectory 'resident.paused.json'
$pause=Read-SafeJson $pausePath
$report.pause=@{present=$report.ota.paused;readable=($null -ne $pause)}
if($pause){
    $report.pause.reason=if($pause.reason -cin $codes){$pause.reason}else{'other_redacted'}
    if($pause.consecutive_failures -is [int] -and $pause.consecutive_failures -ge 0){$report.pause.consecutive_failures=$pause.consecutive_failures}
}
if($IncidentAt){
    $anchor=[DateTimeOffset]::ParseExact($IncidentAt,'yyyy-MM-ddTHH:mm:sszzz',[Globalization.CultureInfo]::InvariantCulture)
    $from=$anchor.AddHours(-2)
    $to=$anchor.AddHours(24)
    $report.incident_log=@{from=$from.ToString('o');to=$to.ToString('o');files_read=0;earliest_retained=$null;latest_retained=$null;events=@();matched=0}
    $events=New-Object 'System.Collections.Generic.List[object]'
    $earliest=$null
    $latest=$null
    # 同时检查当前日志和上一份轮转日志；只投影时间、固定事件码及白名单 RPC 方法和数字错误码。
    foreach($name in @('report.log.1','report.log')){
        try{
            $logPath=Join-Path $StateDirectory ('logs\'+$name)
            if((Get-Item -LiteralPath $logPath).Length -gt 2097152){continue}
            $lines=Get-Content -LiteralPath $logPath -Encoding UTF8
            $report.incident_log.files_read++
            foreach($line in $lines){
                if($line -cnotmatch '^(\S{33}) compiled ([a-z_0-9]+)(?: (.*))?$'){continue}
                $stamp=$Matches[1];$code=$Matches[2];$details=$Matches[3]
                $at=[DateTimeOffset]::MinValue
                if(-not [DateTimeOffset]::TryParseExact($stamp,'o',[Globalization.CultureInfo]::InvariantCulture,[Globalization.DateTimeStyles]::None,[ref]$at)){continue}
                if($null -eq $earliest -or $at -lt $earliest){$earliest=$at}
                if($null -eq $latest -or $at -gt $latest){$latest=$at}
                if($at -lt $from -or $at -gt $to -or $code -cnotin $codes){continue}
                $event=[ordered]@{at=$at.ToString('o');code=$code}
                # 仅匹配消息前的结构化字段，避免把错误正文当作诊断字段。
                if(($details -csplit ' rpc_message=',2)[0] -cmatch '(?:^| )rpc_method=(initialize|account/read|account/rateLimits/read|account/usage/read) rpc_code=(-?\d{1,10})(?: |$)'){
                    $event.rpc_method=$Matches[1];$event.rpc_code=[long]$Matches[2]
                }
                $events.Add([pscustomobject]$event)
            }
        }catch{continue}
    }
    if($null -ne $earliest){$report.incident_log.earliest_retained=$earliest.ToString('o');$report.incident_log.latest_retained=$latest.ToString('o')}
    $report.incident_log.matched=$events.Count
    $report.incident_log.events=@($events | Sort-Object at | Select-Object -Last 300)
}
if(-not $report.updater.exists -or -not $report.ota.trust_present){$report.findings+='OTA支持不完整：升级器或可信公钥缺失。'}
if($report.ota.stop_requested){$report.findings+='存在OTA停止请求，需核实升级器退出及恢复状态；本工具未删除标记。'}
if($report.ota.paused){$report.findings+='存在暂停标记；本工具未恢复或清除。'}
if(@($report.tasks|Where-Object {$_.actions.kind -contains 'legacy_powershell' -or $_.actions.kind -contains 'collector_other_location'}).Count){$report.findings+='任务仍指向旧脚本或其他位置，磁盘更新不代表任务已使用新程序。'}
$after=Get-ConfigurationBaseline $StateDirectory
$changed=@($before.Keys|Where-Object {$before[$_] -ne $after[$_]})
$report.configuration_unchanged=($changed.Count -eq 0)
$report.configuration_readable=(@($before.Values|Where-Object {$_ -eq 'unreadable'}).Count -eq 0)
if(-not $report.configuration_readable){$report.configuration_unchanged=$null;$report.findings+='部分配置无读取权限，配置完整性未核实；未提权或修改访问权限。'}
if($changed.Count){$report.findings+='检查期间配置有并发变化；本工具未写入配置，请结合采集器运行状态核实。'}
# 仅在用户指定的输出位置新增报告，失败不尝试提权、不改采集目录。
$stamp=Get-Date -Format 'yyyyMMdd-HHmmss-fff';$path=Join-Path $OutputDirectory ('采集器排查报告-'+$stamp+'.json')
$report|ConvertTo-Json -Depth 9|Set-Content -LiteralPath $path -Encoding UTF8
Write-Host ('报告已生成：'+$path)
Write-Host '请将此JSON报告发回排查。脚本未启动采集器、未启停任务、未修改配对和常驻配置。'
