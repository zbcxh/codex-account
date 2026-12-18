function Invoke-LocalOtaVerification {
    <#
    .SYNOPSIS
    为唯一匹配本机身份的设备登记版本、创建一次任务并验证安装及新上报。
    .PARAMETER ClientId
    现有配对配置中的设备身份，不按名称猜测目标。
    .PARAMETER Manifest
    已由固定公钥验签的清单。
    .PARAMETER Envelope
    原始签名信封，保持签名字节。
    .PARAMETER Api
    标准管理员会话接口边界，参数为路由及正文。
    .PARAMETER ReadLocal
    只读核对配置与任务基线并返回本地OTA状态。
    .PARAMETER Upload
    仅上传清单绑定程序的边界，不含凭据或私钥。
    .PARAMETER Now
    返回当前Unix秒。
    .PARAMETER Wait
    有界轮询等待边界。
    .PARAMETER TimeoutSeconds
    领取与安装最长等待秒数；观察到installed后改为固定60秒收尾窗口。
    .OUTPUTS
    不含身份凭据的成功验收摘要；不确定写入直接停止。
    #>
    param([string]$ClientId,$Manifest,$Envelope,[scriptblock]$Api,[scriptblock]$ReadLocal,[scriptblock]$Upload,[scriptblock]$Now,[scriptblock]$Wait,[int]$TimeoutSeconds=1800)
    $snapshot=& $Api '/api/state' $null
    $matches=@($snapshot.machines|Where-Object {$_.client_id -ceq $ClientId})
    if($matches.Count -ne 1){throw 'device_identity_not_unique'}
    $machine=$matches[0];$id=$machine.machine_id;$beforeReport=[long]$machine.last_ok_at
    $list=& $Api '/api/ota/list' @{}
    $cap=@($list.capabilities|Where-Object {$_.machine_id -eq $id -and $_.client_id -ceq $ClientId})
    if($cap.Count -ne 1 -or $cap[0].key_id -cne $Manifest.key_id){throw 'ota_capability_missing'}
    if(@($list.jobs|Where-Object {$_.machine_id -eq $id -and $_.state -notin @('installed','failed','rolled_back')}).Count){throw 'ota_job_already_active'}
    if([long]$cap[0].seq -ge [long]$Manifest.release_seq){throw 'ota_release_already_accepted'}
    $existing=@($list.releases|Where-Object {$_.release_seq -eq $Manifest.release_seq})
    if($existing.Count -gt 1){throw 'ota_release_conflict'}
    if($existing.Count -eq 1 -and ($existing[0].sha256 -cne $Manifest.sha256 -or $existing[0].key_id -cne $Manifest.key_id)){throw 'ota_release_conflict'}
    # 相同序号必须绑定同一份清单全部字段，不能仅凭相同程序摘要复用不同有效期或版本。
    if($existing.Count -eq 1){foreach($field in @('protocol','release_seq','version','platform','min_updater','filename','sha256','size','issued_at','expires_at','key_id')){if($existing[0].$field -cne $Manifest.$field){throw 'ota_release_conflict'}}}
    # 所有无写入资格检查完成后才上传；管理写入无自动重试。
    & $ReadLocal | Out-Null
    & $Upload
    if(-not $existing.Count){
        $published=& $Api '/api/ota/releases' $Envelope
        if(-not $published.ok -or $published.release.sha256 -cne $Manifest.sha256 -or $published.release.release_seq -ne $Manifest.release_seq){throw 'ota_publish_not_confirmed'}
    }
    & $ReadLocal | Out-Null
    $response=& $Api '/api/ota/jobs' @{machine_ids=@($id);release_seq=$Manifest.release_seq}
    $results=@($response.results)
    if(-not $response.ok -or $results.Count -ne 1 -or $results[0].machine_id -ne $id -or -not $results[0].job){throw 'ota_job_not_confirmed'}
    $job=$results[0].job
    if($job.machine_id -ne $id -or $job.client_id -cne $ClientId -or $job.seq -ne $Manifest.release_seq -or -not $job.job_id){throw 'ota_job_identity_mismatch'}
    $deadline=(& $Now)+$TimeoutSeconds;$lastPhase='';$installedDeadline=$null;$verifiedResult=$null
    # 已安装后即使轮询跨过截止秒，也必须再核验一次并保存明确结论。
    while($null -ne $installedDeadline -or (& $Now) -le $deadline){
        # 只重读状态，不重复提交发布或任务；超时保留现场。
        $list=& $Api '/api/ota/list' @{}
        $jobs=@($list.jobs|Where-Object {$_.job_id -ceq $job.job_id -and $_.machine_id -eq $id -and $_.client_id -ceq $ClientId -and $_.seq -eq $Manifest.release_seq})
        if($jobs.Count -ne 1){throw 'ota_job_disappeared'}
        $current=$jobs[0]
        # 安装后始终留出一分钟核对恢复与上报，完成时退出；不能把仅安装成功当成验收通过。
        if($current.state -eq 'installed' -and $null -eq $installedDeadline){$installedDeadline=(& $Now)+60;$deadline=$installedDeadline;Write-Host '已安装，60秒后自动关闭并保存验收报告。'}
        if($current.state -ne $lastPhase){Write-Host ('OTA阶段：'+$current.state);$lastPhase=$current.state}
        if($current.state -in @('failed','rolled_back')){throw ('ota_terminal_'+$current.state)}
        $local=& $ReadLocal
        if($current.state -eq 'installed' -and $local.job_id -ceq $job.job_id -and $local.phase -eq 'installed' -and [long]$local.highest_seq -ge [long]$Manifest.release_seq -and $local.sha256 -ceq $Manifest.sha256 -and $local.running){
            $snapshot=& $Api '/api/state' $null
            $fresh=@($snapshot.machines|Where-Object {$_.machine_id -eq $id -and $_.client_id -ceq $ClientId})
            $caps=@($list.capabilities|Where-Object {$_.machine_id -eq $id -and $_.client_id -ceq $ClientId -and $_.key_id -ceq $Manifest.key_id -and $_.seq -ge $Manifest.release_seq})
            if($fresh.Count -ne 1){throw 'device_identity_changed'}
            $age=(& $Now)-[long]$fresh[0].last_ok_at
            if($caps.Count -eq 1 -and $fresh[0].collector_sha256 -ceq $Manifest.sha256 -and [long]$fresh[0].last_ok_at -gt [Math]::Max($beforeReport,[long]$current.updated_at) -and $age -ge 0 -and $fresh[0].online_window_sec -gt 0 -and $age -le $fresh[0].online_window_sec){
                $verifiedResult=[pscustomobject]@{verified=$true;machine_id=$id;job_id=$job.job_id;release_seq=$Manifest.release_seq;reported_at=$fresh[0].last_ok_at;collector_sha256=$Manifest.sha256;pairing_and_resident_preserved=$true}
            }
        }
        if($null -ne $installedDeadline -and (& $Now) -ge $installedDeadline){if($verifiedResult -and $local.running){return $verifiedResult};throw 'ota_installed_report_not_verified_preserve_evidence'}
        & $Wait
    }
    throw 'ota_verification_timeout_preserve_evidence'
}
