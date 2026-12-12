<#
.SYNOPSIS
一键构建同源安装包、离线签名并登记正式云端可信版本，保留旧包。
.PARAMETER Version
三段版本号；未指定时交互输入。
.PARAMETER SigningDirectory
仓库外已有正式密钥目录，默认当前用户正式签名目录。
.PARAMETER ValidDays
签名清单有效天数，默认90天。
.PARAMETER Bundle
显式签发同一安装包中的采集器和升级器为protocol 2；缺省保留protocol 1。
.PARAMETER NodePath
可选Node可执行文件；未指定时查找PATH及Codex本地运行时。
.OUTPUTS
releases下ZIP、SHA-256及脱敏登记报告；不创建任何设备升级任务。
#>
[CmdletBinding()]
param([string]$Version,[string]$SigningDirectory=(Join-Path $env:LOCALAPPDATA 'CodexQuotaSigning/production-20261128'),[ValidateRange(1,365)][int]$ValidDays=90,[string]$NodePath,[switch]$Bundle)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'Publish-OtaRelease.Core.ps1')
$repository=[IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))
$toolsRoot=$PSScriptRoot
$base='https://codex.zbcxh.fun';$session=$null;$credential=$null;$loginBody=$null;$lock=$null;$reportPath=$null
$stage=$null;$reserved=0L;$archive=$null;$signedDirectory=$null

function Invoke-PublishAdminApi {
    <#
    .SYNOPSIS
    使用正常管理员会话发送固定HTTPS路由，不重试和不跟随重定向。
    .PARAMETER Route
    登录、登出、发布列表或可信版本登记路由。
    .PARAMETER Body
    请求对象；密码仅在登录请求内存使用。
    .OUTPUTS
    接口对象；异常只包含固定路由及状态码，不含正文和凭据。
    #>
    param([string]$Route,$Body)
    if($Route -notin @('/api/auth/login','/api/auth/logout','/api/ota/list','/api/ota/releases')){throw 'route_not_allowed'}
    try{return Invoke-RestMethod -Uri ($base+$Route) -Method Post -Headers @{'X-Requested-With'='CodexAccounts'} -WebSession $script:session -TimeoutSec 30 -MaximumRedirection 0 -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes(($Body|ConvertTo-Json -Depth 10 -Compress))) -ErrorAction Stop}
    catch{$status='network';if($_.Exception.Response){$status=[int]$_.Exception.Response.StatusCode};throw ('api_not_confirmed '+$Route+' HTTP='+$status)}
}

function Build-PublishPackage {
    <#
    .SYNOPSIS
    调用统一打包入口并只提取已验证ZIP中的采集器和清单，避免二次构建漂移。
    .OUTPUTS
    同源ZIP交付对象；程序放入本次唯一私有暂存目录供签发。
    #>
    param()
    Write-Host '正在构建并生成ZIP和SHA-256校验文件……'
    $result=& $shell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $repository 'client-compiled/package.ps1') -Version $Version -BuildId $buildId
    if($LASTEXITCODE -ne 0){throw 'package_build_failed'}
    $package=($result|Select-Object -Last 1)|ConvertFrom-Json
    $expected=Join-Path $repository ('releases/codex-quota-client-'+$Version+'-'+$buildId+'.zip')
    if($package.archive -cne $expected -or -not(Test-Path -LiteralPath ($expected+'.sha256.txt'))){throw 'package_delivery_missing'}
    $digest=(Get-FileHash -LiteralPath $expected).Hash.ToLowerInvariant()
    $checksum=(Get-Content -LiteralPath ($expected+'.sha256.txt') -Raw).Trim()
    if($digest -cne $package.sha256 -or $checksum -cne ($digest+'  '+[IO.Path]::GetFileName($expected))){throw 'package_digest_mismatch'}
    $script:archive=$expected
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip=[IO.Compression.ZipFile]::OpenRead($expected)
    try{
        # 只读取固定白名单条目，不把归档路径当作可执行文件系统路径。
        $entries=@('manifest.json','bin/CodexQuotaCollector.exe');if($Bundle){$entries+='bin/CodexQuotaUpdater.exe'}
        foreach($name in $entries){
            $entry=$zip.GetEntry($name);if(-not $entry){throw 'package_entry_missing'}
            $destination=Join-Path $stage ([IO.Path]::GetFileName($name))
            $inputStream=$entry.Open();$outputStream=[IO.File]::Open($destination,[IO.FileMode]::CreateNew)
            try{$inputStream.CopyTo($outputStream)}finally{$inputStream.Dispose();$outputStream.Dispose()}
        }
    }finally{$zip.Dispose()}
    $manifest=Get-Content (Join-Path $stage 'manifest.json') -Raw -Encoding UTF8|ConvertFrom-Json
    $collectorDigest=(Get-FileHash (Join-Path $stage 'CodexQuotaCollector.exe')).Hash.ToLowerInvariant()
    if($manifest.version -cne $Version -or $manifest.build -cne $buildId -or $manifest.collector_sha256 -cne $collectorDigest){throw 'package_collector_mismatch'}
    if($Bundle -and $manifest.updater_sha256 -cne (Get-FileHash (Join-Path $stage 'CodexQuotaUpdater.exe')).Hash.ToLowerInvariant()){throw 'package_updater_mismatch'}
    return $package
}

function Sign-PublishPackage {
    <#
    .SYNOPSIS
    用仓库外私钥签发ZIP内同一程序，并校验正式公钥匹配；私钥不上传。
    .PARAMETER Package
    已校验的ZIP交付信息。
    .PARAMETER Sequence
    本轮已预留的递增序号。
    .OUTPUTS
    原始信封及已签名清单；只保留公开发布资产。
    #>
    param($Package,[long]$Sequence)
    $script:signedDirectory=Join-Path $SigningDirectory ('release-'+$Sequence)
    $expiry=[DateTimeOffset]::UtcNow.AddDays($ValidDays).ToUnixTimeSeconds()
    $bundleOptions=@();if($Bundle){$bundleOptions=@('--updater',(Join-Path $stage 'CodexQuotaUpdater.exe'))}
    $null=& $NodePath (Join-Path $toolsRoot 'build-ota-release.mjs') --exe (Join-Path $stage 'CodexQuotaCollector.exe') --private-key (Join-Path $SigningDirectory 'private.pem') --public-key (Join-Path $SigningDirectory 'public.pem') --seq $Sequence --version $Version --key-id $trust.key_id --expires-at $expiry --out $signedDirectory @bundleOptions
    if($LASTEXITCODE -ne 0){throw 'release_signing_failed'}
    $envelope=Get-Content (Join-Path $signedDirectory 'release.json') -Raw -Encoding UTF8|ConvertFrom-Json
    $manifest=$envelope.manifest|ConvertFrom-Json
    if($manifest.sha256 -cne (Get-FileHash (Join-Path $stage 'CodexQuotaCollector.exe')).Hash.ToLowerInvariant()){throw 'signed_program_mismatch'}
    if($Bundle -and ($manifest.protocol -ne 2 -or $manifest.updater_sha256 -cne (Get-FileHash (Join-Path $stage 'CodexQuotaUpdater.exe')).Hash.ToLowerInvariant())){throw 'signed_updater_mismatch'}
    return [pscustomobject]@{manifest=$manifest;envelope=$envelope}
}

function Invoke-PublishWorkbench {
    <#
    .SYNOPSIS
    执行一次Workbench命令，兼容Windows PowerShell 5.1的stderr进度输出。
    .PARAMETER Arguments
    已由调用处构造的固定命令参数数组，不包含管理员密码或私钥。
    .OUTPUTS
    标准输出与进度文本；非零退出码抛出固定错误，调用后恢复错误策略。
    #>
    param([string[]]$Arguments)
    $previousPreference=$ErrorActionPreference
    try{
        # 原生stderr不是业务失败；仅在本次调用内收集输出，仍以真实退出码严格失败。
        $ErrorActionPreference='Continue'
        $output=@(& $workbench @Arguments 2>&1);$nativeExit=$LASTEXITCODE
    }finally{$ErrorActionPreference=$previousPreference}
    if($nativeExit -ne 0){throw 'workbench_operation_failed'}
    return ($output -join "`n")
}

function Send-PublishArtifact {
    <#
    .SYNOPSIS
    通过既有Workbench认证上传摘要命名程序，以硬链接原子落盘且拒绝覆盖。
    .PARAMETER Signed
    已验签清单及信封，不含私钥。
    .OUTPUTS
    无；网络结果未知时停止，保留已上传程序和本地发布。
    #>
    param($Signed)
    # 双程序逐项按签名摘要上传，缺省单程序流程保持原样。
    $digests=@([string]$Signed.manifest.sha256);if($Signed.manifest.protocol -eq 2){$digests+=([string]$Signed.manifest.updater_sha256)}
    foreach($digest in $digests){
    if($digest -cnotmatch '^[a-f0-9]{64}$'){throw 'invalid_artifact_digest'}
    $remote='/var/lib/codex-accounts/ota-artifacts/'+$digest+'.exe'
    $text=Invoke-PublishWorkbench -Arguments @('exec','-i','i-wz9gvc5yusaoavrvurpz','-r','cn-shenzhen','--timeout','30','-c',('if test -e '+$remote+'; then sha256sum '+$remote+'; else echo ARTIFACT_MISSING; fi'))
    if($text -match ('(?m)^'+$digest+'\s')){continue}
    if($text -notmatch '(?m)^ARTIFACT_MISSING\s*$'){throw 'remote_artifact_conflict'}
    $remoteStage='/var/lib/codex-accounts/ota-artifacts/.publish-'+[Guid]::NewGuid().ToString('N')
    $null=Invoke-PublishWorkbench -Arguments @('upload',(Join-Path $signedDirectory ($digest+'.exe')),$remoteStage,'-i','i-wz9gvc5yusaoavrvurpz','-r','cn-shenzhen')
    $command='test "$(sha256sum '+$remoteStage+' | cut -d " " -f 1)" = '+$digest+' && chmod 644 '+$remoteStage+' && ln '+$remoteStage+' '+$remote+' && rm '+$remoteStage
    $null=Invoke-PublishWorkbench -Arguments @('exec','-i','i-wz9gvc5yusaoavrvurpz','-r','cn-shenzhen','--timeout','30','-c',$command)
    }
}

try{
    if(-not $Version){$Version=Read-Host '请输入发布版本号，例如 1.0.1'}
    if($Version -notmatch '^\d{1,4}\.\d{1,4}\.\d{1,4}$'){throw 'invalid_version'}
    $SigningDirectory=[IO.Path]::GetFullPath($SigningDirectory).TrimEnd('\')
    if($SigningDirectory -eq $repository -or $SigningDirectory.StartsWith($repository+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'signing_key_must_be_outside_repository'}
    foreach($name in @('private.pem','public.pem','trust.json')){if(-not(Test-Path -LiteralPath (Join-Path $SigningDirectory $name) -PathType Leaf)){throw 'formal_signing_assets_missing'}}
    $trust=Get-Content (Join-Path $SigningDirectory 'trust.json') -Raw -Encoding UTF8|ConvertFrom-Json
    if($trust.key_id -cne 'codexquota-prod-20261128'){throw 'unexpected_signing_key_id'}
    $workbench='C:\Program Files\workbench\workbench.exe'
    if(-not(Test-Path -LiteralPath $workbench)){throw 'workbench_not_installed'}
    if(-not $NodePath){$command=Get-Command node.exe -ErrorAction SilentlyContinue;if($command){$NodePath=$command.Source}else{$NodePath=Join-Path $env:USERPROFILE '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe'}}
    $null=& $NodePath --version;if($LASTEXITCODE -ne 0){throw 'node_not_available'}
    $shell=Join-Path $env:WINDIR 'System32/WindowsPowerShell/v1.0/powershell.exe'
    # 本机发布串行，序号预留文件即使失败也保留，避免将同一序号签给不同程序。
    $lock=New-Object IO.FileStream((Join-Path $SigningDirectory '.publication.lock'),[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
    $localSequence=0L
    foreach($item in Get-ChildItem -LiteralPath $SigningDirectory -Force){
        if($item.Name -match '^release-([1-9][0-9]*)(?:\.reserved)?$'){$value=0L;if(-not [long]::TryParse($Matches[1],[ref]$value)){throw 'invalid_local_sequence'};$localSequence=[Math]::Max($localSequence,$value)}
    }
    $buildId=[DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ')
    $stage=Join-Path $SigningDirectory ('.build-'+[Guid]::NewGuid().ToString('N'));[void][IO.Directory]::CreateDirectory($stage)
    $reportPath=Join-Path $repository ('releases/ota-publication-'+$buildId+'.json')
    # 直接使用宿主标准凭据提示，避免部分环境自动加载Security模块格式文件失败。
    $credential=$Host.UI.PromptForCredential('发布云端可信版本','请输入正式面板系统管理员账号密码，仅内存使用。','','')
    if(-not $credential){throw 'login_cancelled'}
    [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
    $script:session=New-Object Microsoft.PowerShell.Commands.WebRequestSession
    $loginBody=@{username=$credential.UserName;password=$credential.GetNetworkCredential().Password}
    try{$login=Invoke-PublishAdminApi '/api/auth/login' $loginBody}finally{$loginBody=$null;$credential=$null}
    if(-not $login.user.is_admin){throw 'system_administrator_required'}
    $result=Invoke-OtaReleasePublication -Version $Version -LocalSequence $localSequence -Api {param($route,$body) Invoke-PublishAdminApi $route $body} `
        -Reserve {param($seq) $script:reserved=$seq;$reservation=[IO.File]::Open((Join-Path $SigningDirectory ('release-'+$seq+'.reserved')),[IO.FileMode]::CreateNew);$reservation.Dispose()} `
        -Build {Build-PublishPackage} -Sign {param($package,$seq) Sign-PublishPackage $package $seq} -Upload {param($signed) Send-PublishArtifact $signed}
    $result|ConvertTo-Json -Depth 5|Set-Content -LiteralPath $reportPath -Encoding UTF8
    Write-Host ('发布成功，可信版本 #'+$result.release_seq+' 已登记；可在面板选择设备手动升级。') -ForegroundColor Green
    Write-Host ('安装包：'+$result.archive);Write-Host ('报告：'+$reportPath)
}catch{
    # 不输出HTTP正文、底层密钥错误或异常对象；保留已生成的包、签名和序号供核实。
    $message=$_.Exception.Message;if($message -notmatch '^[a-z_]+(?:[ /A-Za-z0-9_=.-]*)$'){$message='publication_stopped_check_local_assets_and_cloud_list'}
    if($reportPath -and (Test-Path (Split-Path $reportPath -Parent))){@{registered=$false;error=$message;reserved_seq=$reserved;archive=$archive;signed_directory=$signedDirectory}|ConvertTo-Json|Set-Content $reportPath -Encoding UTF8}
    Write-Host ('发布未完成：'+$message+'。保留旧包及本次产物，不自动重试登记。') -ForegroundColor Red
    exit 1
}finally{
    $credential=$null;$loginBody=$null
    if($session){try{Invoke-PublishAdminApi '/api/auth/logout' @{}|Out-Null}catch{Write-Host '登出未确认，请在面板核对会话。'};$script:session=$null}
    if($lock){$lock.Dispose()}
    # 只清理本次随机暂存目录；签名发布、预留序号及所有历史安装包永久保留。
    if($stage -and (Test-Path -LiteralPath $stage)){
        $resolved=[IO.Path]::GetFullPath($stage)
        if([IO.Path]::GetDirectoryName($resolved) -ceq $SigningDirectory -and [IO.Path]::GetFileName($resolved) -match '^\.build-[a-f0-9]{32}$'){Remove-Item -LiteralPath $resolved -Recurse -Force}
    }
}
