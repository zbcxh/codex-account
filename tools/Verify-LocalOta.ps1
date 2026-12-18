<#
.SYNOPSIS
输入管理员凭据后，登记已签名版本并验证本机真实OTA；不修改配对、任务或周期。
.PARAMETER ReleaseDirectory
仅含release.json和摘要命名EXE的既有离线签发目录；不读取私钥。
.PARAMETER TimeoutMinutes
等待正常采集领取和升级后新上报的最长分钟数，默认30。
.OUTPUTS
脱敏验收报告，保存在设备私有verification目录；失败保留现场。
#>
[CmdletBinding()]
param([string]$ReleaseDirectory=(Join-Path $env:LOCALAPPDATA 'CodexQuotaSigning/production-20261128/release-1'),[ValidateRange(5,120)][int]$TimeoutMinutes=30)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'Verify-LocalOta.Core.ps1')
$quotaRoot=Join-Path $env:LOCALAPPDATA 'CodexQuota'
$session=$null;$credential=$null;$loginBody=$null;$reportPath=$null;$runLock=$null

function Invoke-OtaAdminApi {
    <#
    .SYNOPSIS
    通过正常HTTPS管理员会话执行一次固定路由请求，禁重定向且不重试。
    .PARAMETER Route
    仅允许登录、登出、状态和OTA管理固定路由。
    .PARAMETER Body
    单次请求正文，GET状态时为空。
    .OUTPUTS
    接口对象；失败只输出固定路由和HTTP状态，不输出正文或凭据。
    #>
    param([string]$Route,$Body)
    if($Route -notin @('/api/auth/login','/api/auth/logout','/api/state','/api/ota/list','/api/ota/releases','/api/ota/jobs')){throw 'route_not_allowed'}
    $options=@{Uri=($base+$Route);Headers=@{'X-Requested-With'='CodexAccounts'};WebSession=$script:session;TimeoutSec=25;MaximumRedirection=0;ErrorAction='Stop'}
    if($Route -eq '/api/state'){$options.Method='GET'}
    else{$options.Method='POST';$options.ContentType='application/json; charset=utf-8';$options.Body=[Text.Encoding]::UTF8.GetBytes(($Body|ConvertTo-Json -Depth 12 -Compress))}
    try{return Invoke-RestMethod @options}
    catch{
        $status='network';if($_.Exception.Response){$status=[int]$_.Exception.Response.StatusCode}
        throw ('api_not_confirmed '+$Route+' HTTP='+$status+'；不自动重试写入，请先核实云端列表。')
    }
}

function Read-OtaLocalEvidence {
    <#
    .SYNOPSIS
    检查配对文件摘要、任务XML和暂停标记保持原样，读取本机OTA阶段。
    .OUTPUTS
    仅含任务运行态、OTA关联及EXE摘要的对象，不返回配置或令牌。
    #>
    param()
    foreach($name in $baseline.Keys){
        $file=Join-Path $quotaRoot $name
        if(-not(Test-Path -LiteralPath $file) -or (Get-FileHash -LiteralPath $file).Hash -cne $baseline[$name]){throw ('preservation_changed '+$name)}
    }
    if((Export-ScheduledTask -TaskName $taskName) -cne $collectorXml -or (Export-ScheduledTask -TaskName ($taskName+'-OTA')) -cne $updaterXml){throw 'task_definition_changed'}
    if(Test-Path -LiteralPath (Join-Path $quotaRoot 'resident.paused.json')){throw 'collector_paused_preserve_state'}
    $statePath=Join-Path $quotaRoot 'ota/state.json';$state=$null
    if(Test-Path -LiteralPath $statePath){$state=Get-Content -LiteralPath $statePath -Raw -Encoding UTF8|ConvertFrom-Json}
    return [pscustomobject]@{job_id=$state.job_id;phase=$state.phase;highest_seq=$state.highest_seq;sha256=(Get-FileHash -LiteralPath $collector).Hash.ToLowerInvariant();running=((Get-ScheduledTask -TaskName $taskName).State -eq 'Running')}
}

function Send-OtaVerifiedArtifact {
    <#
    .SYNOPSIS
    通过既有Workbench认证上传固定摘要程序，仅目标缺失时原子安装，拒绝覆盖冲突。
    .OUTPUTS
    无；上传失败即停止，不修改云端认证或服务配置。
    #>
    param()
    $workbench='C:\Program Files\workbench\workbench.exe'
    if(-not(Test-Path -LiteralPath $workbench)){throw 'workbench_not_installed'}
    $remote='/var/lib/codex-accounts/ota-artifacts/'+$manifest.sha256+'.exe'
    $probe='if test -e '+$remote+'; then sha256sum '+$remote+'; else echo ARTIFACT_MISSING; fi'
    $output=@(& $workbench exec -i i-wz9gvc5yusaoavrvurpz -r cn-shenzhen --timeout 30 -c $probe 2>&1)
    if($LASTEXITCODE -ne 0){throw 'artifact_probe_failed'}
    $text=$output -join "`n"
    if($text -match ('(?m)^'+$manifest.sha256+'\s')){Write-Host '云端已有一致摘要的程序。';return}
    if($text -notmatch '(?m)^ARTIFACT_MISSING\s*$'){throw 'remote_artifact_conflict'}
    # 暂存路径由随机安全字符组成；硬链接仅在目标不存在时建立，不覆盖既有产物。
    $remoteStage='/var/lib/codex-accounts/ota-artifacts/.verify-'+[Guid]::NewGuid().ToString('N')
    $null=& $workbench upload $artifact $remoteStage -i i-wz9gvc5yusaoavrvurpz -r cn-shenzhen 2>&1
    if($LASTEXITCODE -ne 0){throw 'artifact_upload_failed'}
    $command='test "$(sha256sum '+$remoteStage+' | cut -d " " -f 1)" = '+$manifest.sha256+' && chmod 644 '+$remoteStage+' && ln '+$remoteStage+' '+$remote+' && rm '+$remoteStage
    $null=& $workbench exec -i i-wz9gvc5yusaoavrvurpz -r cn-shenzhen --timeout 30 -c $command 2>&1
    if($LASTEXITCODE -ne 0){throw 'artifact_install_not_confirmed'}
    Write-Host '程序上传及云端摘要核对完成。'
}

try {
    $stage='windows_identity'
    $identity=[Security.Principal.WindowsIdentity]::GetCurrent()
    if(-not(New-Object Security.Principal.WindowsPrincipal($identity)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){throw '请以当前配对Windows用户的管理员权限运行本脚本。'}
    $collector=Join-Path $quotaRoot 'bin/CodexQuotaCollector.exe'
    # 只加载内存字节，避免验证进程占用正在被 OTA 替换及删除的程序文件。
    $stage='load_collector'
    [void][Reflection.Assembly]::Load([IO.File]::ReadAllBytes($collector))
    $stage='state_permissions'
    [QuotaClient]::CheckPrivate($quotaRoot)
    $config=[QuotaClient]::Read((Join-Path $quotaRoot 'config.json'),$false)
    $stage='paired_endpoint'
    $endpoint=[QuotaPrototype]::Endpoint([string]$config['server_url'])
    # 本次工具限定既有正式站点，禁止把管理员凭据发给任意配置地址。
    if($endpoint.Scheme -ne 'https' -or $endpoint.Host -cne 'codex.zbcxh.fun' -or $endpoint.Port -ne 443){throw 'unexpected_paired_server'}
    $base='https://codex.zbcxh.fun';$clientId=[string]$config['client_id']
    if(-not $clientId){throw 'existing_client_id_missing'}
    $taskName=if($config.ContainsKey('task_name')){[string]$config['task_name']}else{'CodexQuotaMonitor'}
    $stage='collector_task'
    [void][OtaTasks]::Access($taskName,$quotaRoot,$false,$false)
    $stage='updater_task'
    [void][OtaTasks]::Access(($taskName+'-OTA'),$quotaRoot,$true,$false)
    $task=Get-ScheduledTask -TaskName $taskName
    $stage='read_task_definition'
    $collectorXml=Export-ScheduledTask -TaskName $taskName;$updaterXml=Export-ScheduledTask -TaskName ($taskName+'-OTA')
    $xml=[xml]$collectorXml
    if($task.State -ne 'Running' -or -not $task.Settings.Enabled -or $xml.Task.Actions.Exec.Arguments -cne '--resident'){throw '需要原常驻任务已启用并正在运行；本工具不启用或切换模式。'}
    if(Test-Path -LiteralPath (Join-Path $quotaRoot 'ota/stop.request')){throw 'existing_ota_stop_request_preserve_evidence'}
    $stage='configuration_baseline'
    $baseline=@{}
    foreach($name in @('config.json','token.bin','resident.schedule.json','ota.trust.json','bin/CodexQuotaUpdater.exe')){$baseline[$name]=(Get-FileHash -LiteralPath (Join-Path $quotaRoot $name)).Hash}
    if(Test-Path -LiteralPath (Join-Path $quotaRoot 'token.lm.bin')){$baseline['token.lm.bin']=(Get-FileHash -LiteralPath (Join-Path $quotaRoot 'token.lm.bin')).Hash}
    $stage='verification_directory'
    $area=[QuotaClient]::PrivateDirectory($quotaRoot,(Join-Path $quotaRoot 'verification'))
    $stage='verification_lock'
    $runLock=New-Object IO.FileStream((Join-Path $area '.verification.lock'),[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
    $reportPath=Join-Path $area ((Get-Date -Format 'yyyyMMdd-HHmmss')+'-'+[Guid]::NewGuid().ToString('N')+'.json')
    $stage='read_signed_release'
    $envelope=Get-Content -LiteralPath (Join-Path $ReleaseDirectory 'release.json') -Raw -Encoding UTF8|ConvertFrom-Json
    $trust=[QuotaClient]::Read((Join-Path $quotaRoot 'ota.trust.json'),$false)
    $stage='verify_signature'
    $verified=[OtaCore]::Verify([string]$envelope.manifest,[string]$envelope.signature,$trust,0,[OtaCore]::Now())
    $manifest=[pscustomobject]$verified
    $artifact=Join-Path $ReleaseDirectory ($manifest.sha256+'.exe')
    if((Get-Item -LiteralPath $artifact).Length -ne $manifest.size -or (Get-FileHash -LiteralPath $artifact).Hash.ToLowerInvariant() -cne $manifest.sha256){throw 'local_artifact_hash_or_size_mismatch'}
    $stage='check_baseline'
    Read-OtaLocalEvidence|Out-Null
    Write-Host ('将仅验证本机身份对应设备，版本 '+$manifest.version+'，序号 #'+$manifest.release_seq+'。最长等待 '+$TimeoutMinutes+' 分钟。')
    $stage='administrator_prompt'
    # 使用控制台安全输入，避免 Windows PowerShell 5.1 的凭据对话框隐藏在其他窗口后。
    $adminUser=Read-Host '请输入正式面板系统管理员账号'
    if([string]::IsNullOrWhiteSpace($adminUser)){throw 'login_cancelled'}
    $adminSecret=Read-Host '请输入正式面板管理员密码（输入不会显示）' -AsSecureString
    $credential=New-Object System.Management.Automation.PSCredential($adminUser,$adminSecret)
    $adminSecret=$null
    if(-not $credential){throw 'login_cancelled'}
    [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
    $script:session=New-Object Microsoft.PowerShell.Commands.WebRequestSession
    $loginBody=@{username=$credential.UserName;password=$credential.GetNetworkCredential().Password}
    $stage='administrator_login'
    try{$login=Invoke-OtaAdminApi '/api/auth/login' $loginBody}finally{$loginBody=$null;$credential=$null}
    if(-not $login.user.is_admin){throw 'system_administrator_required'}
    $stage='cloud_registration_and_local_ota'
    $result=Invoke-LocalOtaVerification -ClientId $clientId -Manifest $manifest -Envelope $envelope -TimeoutSeconds ($TimeoutMinutes*60) `
        -Api {param($route,$body) Invoke-OtaAdminApi $route $body} -ReadLocal {Read-OtaLocalEvidence} -Upload {Send-OtaVerifiedArtifact} -Now {[OtaCore]::Now()} -Wait {Start-Sleep -Seconds 10}
    $result|ConvertTo-Json -Depth 5|Set-Content -LiteralPath $reportPath -Encoding UTF8
    Write-Host '验证通过：真实OTA已安装、升级后新上报成功、设备在线、配对与常驻配置保持。' -ForegroundColor Green
    Write-Host ('脱敏报告：'+$reportPath)
} catch {
    # 不输出底层异常对象或HTTP正文；只保存固定错误信息，保留安装现场不重配。
    $message=$_.Exception.Message
    if($message -notmatch '^[a-z_]+(?:[ /A-Za-z0-9_=.-]*|；.*)$' -and $message -notmatch '^(请以|需要原)'){$message='verification_stopped_at_'+$stage}
    if($reportPath){
        $safeState=$null
        try{$local=Get-Content -LiteralPath (Join-Path $quotaRoot 'ota/state.json') -Raw -Encoding UTF8|ConvertFrom-Json;$safeState=@{job_id=$local.job_id;phase=$local.phase;highest_seq=$local.highest_seq}}catch{}
        @{verified=$false;error=$message;ota=$safeState}|ConvertTo-Json -Depth 4|Set-Content -LiteralPath $reportPath -Encoding UTF8
    }
    Write-Host ('验证未完成：'+$message) -ForegroundColor Red
    Write-Host '保留当前配对、配置和OTA现场；不要重复创建任务或执行 --resume。'
    if($reportPath){Write-Host ('脱敏报告：'+$reportPath)}
    exit 1
} finally {
    $credential=$null;$loginBody=$null
    if($session){try{Invoke-OtaAdminApi '/api/auth/logout' @{}|Out-Null}catch{Write-Host '登出请求未确认；请在面板核对会话。'};$script:session=$null}
    if($runLock){$runLock.Dispose()}
}
