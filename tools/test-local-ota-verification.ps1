<#
.SYNOPSIS
使用合成设备和内存接口验证一键OTA流程，不联网、不操作真实任务。
.OUTPUTS
隔离场景通过数量。
#>
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'Verify-LocalOta.Core.ps1')
$count=0
foreach($scenario in @('success','deadline_overshoot','foreign','duplicate','busy','write_unknown','failed','no_report','changed')) {
    # 每个场景重新建立替身，确保失败不会污染其他场景。
    $box=@{time=100;writes=0;published=$false;created=$false}
    $manifest=[pscustomobject]@{release_seq=1;sha256=('a'*64);key_id='synthetic-root';expires_at=999}
    $machine=[pscustomobject]@{machine_id=7;client_id='synthetic-client';last_ok_at=90;online_window_sec=720;collector_sha256=('a'*64)}
    $fixtureCapability=[pscustomobject]@{machine_id=7;client_id='synthetic-client';seq=0;key_id='synthetic-root'}
    $fixtureJob=[pscustomobject]@{job_id='synthetic-job';machine_id=7;client_id='synthetic-client';seq=1;state='installed';updated_at=101;error=$null}
    $api={param($route,$body)
        switch($route) {
            '/api/state' {
                if($box.created -and $scenario -ne 'no_report'){$machine.last_ok_at=102}
                $machines=@($machine)
                if($scenario -eq 'foreign'){$machines=@()}
                if($scenario -eq 'duplicate'){$machines=@($machine,$machine)}
                return [pscustomobject]@{machines=$machines}
            }
            '/api/ota/list' {
                $jobs=@();if($scenario -eq 'busy' -and -not $box.created){$jobs=@([pscustomobject]@{machine_id=7;state='pending';seq=2})}
                if($box.created){if($scenario -eq 'failed'){$fixtureJob.state='failed'};$jobs=@($fixtureJob);$fixtureCapability.seq=1}
                $releases=@();if($box.published){$releases=@($manifest)}
                return [pscustomobject]@{ok=$true;capabilities=@($fixtureCapability);jobs=$jobs;releases=$releases}
            }
            '/api/ota/releases' {$box.writes++;$box.published=$true;return [pscustomobject]@{ok=$true;release=$manifest}}
            '/api/ota/jobs' {
                $box.writes++;if($scenario -eq 'write_unknown'){throw 'synthetic_network_timeout'}
                if(@($body.machine_ids).Count -ne 1 -or $body.machine_ids[0] -ne 7){throw 'wrong_device'}
                $box.created=$true;return [pscustomobject]@{ok=$true;results=@([pscustomobject]@{machine_id=7;job=$fixtureJob})}
            }
            default {throw 'unexpected_route'}
        }
    }
    $readLocal={
        if($scenario -eq 'changed' -and $box.created){throw 'local_preservation_changed'}
        return [pscustomobject]@{job_id='synthetic-job';phase='installed';highest_seq=1;sha256=('a'*64);running=$true}
    }
    $caught=$null
    try{ $result=Invoke-LocalOtaVerification -ClientId 'synthetic-client' -Manifest $manifest -Envelope @{} -Api $api -ReadLocal $readLocal -Upload {} -Now {$box.time} -Wait {if($scenario -eq 'deadline_overshoot'){$box.time+=7}else{$box.time+=5}} -TimeoutSeconds 20 }
    catch{$caught=$_.Exception.Message}
    if($scenario -eq 'success'){if($caught -or -not $result.verified){throw ('success_not_verified: '+$caught)};if($box.time -ne 160){throw 'installed_did_not_wait_60_seconds'}}
    # 用不能整除60秒的轮询模拟网络和调度延迟。
    elseif($scenario -eq 'deadline_overshoot'){if($caught -or -not $result.verified -or $box.time -ne 163){throw 'installed_deadline_overshoot_not_verified'}}
    elseif(-not $caught){throw ('expected_failure_'+$scenario)}
    if($scenario -in @('foreign','duplicate','busy') -and $box.writes -ne 0){throw 'preflight_wrote'}
    if($scenario -eq 'write_unknown' -and $box.writes -ne 2){throw 'uncertain_write_retried'}
    $count++
}
Write-Output ('Local OTA verification isolated scenarios='+$count)
# 验证器不能通过文件路径加载运行中的程序，否则 Windows 会阻止 OTA 删除上一版本。
$mainSource=Get-Content (Join-Path $PSScriptRoot 'Verify-LocalOta.ps1') -Raw
if($mainSource -match 'Assembly\]::LoadFrom'){throw 'live_collector_assembly_file_lock'}
