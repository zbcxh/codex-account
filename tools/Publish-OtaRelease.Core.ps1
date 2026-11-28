function Invoke-OtaReleasePublication {
    <#
    .SYNOPSIS
    预留递增序号后构建、签发、上传并单次登记发布，不下发设备任务。
    .PARAMETER Version
    目标三段版本号。
    .PARAMETER LocalSequence
    本地签发或预留的最高序号。
    .PARAMETER Api
    管理员接口边界，仅允许列表与发布。
    .PARAMETER Reserve
    独占预留序号，失败时不能复用。
    .PARAMETER Build
    同源ZIP构建边界，返回安装包证据。
    .PARAMETER Sign
    按安装包及序号签名，返回清单和信封。
    .PARAMETER Upload
    按摘要上传签名程序，不能覆盖不同内容。
    .OUTPUTS
    已经云端重新读取确认的发布摘要；任一步失败直接停止，不重试写入。
    #>
    param([string]$Version,[long]$LocalSequence,[scriptblock]$Api,[scriptblock]$Reserve,[scriptblock]$Build,[scriptblock]$Sign,[scriptblock]$Upload)
    $listing=& $Api '/api/ota/list' @{}
    if(-not $listing.ok -or $null -eq $listing.releases){throw 'release_list_not_confirmed'}
    $highest=$LocalSequence
    if($highest -lt 0){throw 'invalid_release_sequence'}
    # 序号不是版本号；兼顾其他发布者和本机失败预留，避免复用已签发清单的序号。
    foreach($release in @($listing.releases)){
        $value=0L
        if(-not [long]::TryParse([string]$release.release_seq,[ref]$value) -or $value -lt 1){throw 'invalid_release_sequence'}
        $highest=[Math]::Max($highest,$value)
    }
    if($highest -ge 9007199254740991L){throw 'release_sequence_exhausted'}
    $sequence=$highest+1
    & $Reserve $sequence
    Write-Host ('本次发布序号 #'+$sequence+'，版本 '+$Version)
    $package=& $Build
    $signed=& $Sign $package $sequence
    if($signed.manifest.release_seq -ne $sequence -or $signed.manifest.version -cne $Version){throw 'signed_release_identity_mismatch'}
    & $Upload $signed
    # 构建期间另一发布者可能抢先登记；不自动改号、重签或重复提交。
    $latest=& $Api '/api/ota/list' @{}
    if(-not $latest.ok -or $null -eq $latest.releases){throw 'release_list_not_confirmed'}
    foreach($release in @($latest.releases)){if([decimal]$release.release_seq -ge $sequence){throw 'concurrent_release_detected'}}
    $published=& $Api '/api/ota/releases' $signed.envelope
    if(-not $published.ok -or $published.release.release_seq -ne $sequence -or $published.release.sha256 -cne $signed.manifest.sha256){throw 'publish_result_not_confirmed'}
    $confirmed=& $Api '/api/ota/list' @{}
    $matches=@($confirmed.releases|Where-Object {$_.release_seq -eq $sequence})
    if(-not $confirmed.ok -or $matches.Count -ne 1){throw 'published_release_not_visible'}
    # 精确复核全部签名字段，不能仅以HTTP成功或相同版本号宣称登记成功。
    foreach($field in $signed.manifest.PSObject.Properties.Name){if($matches[0].$field -cne $signed.manifest.$field){throw 'published_manifest_mismatch'}}
    return [pscustomobject]@{registered=$true;release_seq=$sequence;version=$Version;collector_sha256=$signed.manifest.sha256;archive=$package.archive;archive_sha256=$package.sha256;device_jobs_created=0}
}
