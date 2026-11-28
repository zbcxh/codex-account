<#
.SYNOPSIS
用内存边界验证发布序号、登记及失败不重试，不访问云端或真实密钥。
.OUTPUTS
通过场景数；断言失败抛出异常。
#>
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'Publish-OtaRelease.Core.ps1')
$count=0
foreach($scenario in @('success','local_ahead','cloud_ahead','concurrent','unknown_write','build_failed','sign_failed','upload_failed','confirmation_missing','bad_sequence')){
    # 所有写入使用替身计数，证明失败后不会偷偷换序号重试发布。
    $box=@{lists=0;writes=0;builds=0;signs=0;uploads=0;reserved=0;registered=$false}
    $cloud=if($scenario -eq 'cloud_ahead'){8}elseif($scenario -eq 'bad_sequence'){-1}else{1}
    $local=if($scenario -eq 'local_ahead'){10}else{3}
    $expected=[Math]::Max($cloud,$local)+1
    $api={param($route,$body)
        if($route -eq '/api/ota/list'){
            $box.lists++;$seq=$cloud
            if($scenario -eq 'concurrent' -and $box.lists -gt 1){$seq=$expected}
            $items=@([pscustomobject]@{release_seq=$seq})
            if($box.registered -and $scenario -ne 'confirmation_missing'){$items+= $box.manifest}
            return [pscustomobject]@{ok=$true;releases=$items}
        }
        if($route -ne '/api/ota/releases'){throw 'forbidden_route'}
        $box.writes++;if($scenario -eq 'unknown_write'){throw 'publish_result_unknown'}
        $box.registered=$true;return [pscustomobject]@{ok=$true;release=$box.manifest}
    }
    $caught=$null
    try{
        $result=Invoke-OtaReleasePublication -Version '1.0.1' -LocalSequence $local -Api $api `
            -Reserve {param($seq) $box.reserved=$seq} `
            -Build {$box.builds++;if($scenario -eq 'build_failed'){throw 'build_failed'};return @{archive='synthetic.zip';sha256=('b'*64)}} `
            -Sign {param($package,$seq) $box.signs++;if($scenario -eq 'sign_failed'){throw 'sign_failed'};$box.manifest=[pscustomobject]@{release_seq=$seq;version='1.0.1';sha256=('a'*64);key_id='test'};return @{manifest=$box.manifest;envelope=@{manifest='synthetic';signature='synthetic'}}} `
            -Upload {param($signed) $box.uploads++;if($scenario -eq 'upload_failed'){throw 'upload_failed'}}
    }catch{$caught=$_.Exception.Message}
    if($scenario -in @('success','local_ahead','cloud_ahead')){
        if($caught -or -not $result.registered -or $result.release_seq -ne $expected -or $box.reserved -ne $expected -or $box.writes -ne 1){throw ('success_failed_'+$scenario+' '+$caught)}
    }elseif(-not $caught){throw ('expected_failure_'+$scenario)}
    if($box.writes -gt 1){throw 'publish_was_retried'}
    if($scenario -in @('concurrent','build_failed','sign_failed','upload_failed','bad_sequence') -and $box.writes -ne 0){throw 'failed_preflight_published'}
    if($scenario -eq 'bad_sequence' -and $box.builds -ne 0){throw 'invalid_sequence_built'}
    $count++
}
Write-Output ('OTA publication isolated scenarios='+$count)
# Windows PowerShell 5.1 会把原生命令的stderr进度当作错误记录；应按退出码判定成功。
$parseErrors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot 'Publish-OtaRelease.ps1'),[ref]$null,[ref]$parseErrors)
$wrapper=$ast.Find({param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Invoke-PublishWorkbench'},$true)
if(-not $wrapper){throw 'workbench_wrapper_missing'}
Invoke-Expression $wrapper.Extent.Text
$workbench=Join-Path $env:WINDIR 'System32/WindowsPowerShell/v1.0/powershell.exe'
$fixture=Join-Path $env:TEMP ('quota-native-progress-'+[Guid]::NewGuid().ToString('N')+'.ps1')
try{
    [IO.File]::WriteAllText($fixture,'[Console]::Error.WriteLine("synthetic progress");Write-Output "completed";exit 0')
    $output=Invoke-PublishWorkbench -Arguments @('-NoProfile','-File',$fixture)
    if($output -notmatch 'completed'){throw 'native_success_not_confirmed'}
    [IO.File]::WriteAllText($fixture,'[Console]::Error.WriteLine("synthetic failure");exit 7')
    $failed=$false;try{Invoke-PublishWorkbench -Arguments @('-NoProfile','-File',$fixture)|Out-Null}catch{$failed=$true}
    if(-not $failed -or $ErrorActionPreference -ne 'Stop'){throw 'native_failure_or_preference_not_preserved'}
    Write-Output 'Windows PowerShell native progress/exit-code regression=passed'
}finally{if(Test-Path -LiteralPath $fixture){Remove-Item -LiteralPath $fixture}}
