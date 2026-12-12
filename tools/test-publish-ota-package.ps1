<#
.SYNOPSIS
在临时合成仓库中执行真实打包与签名函数，验证同源程序及旧包保留，不访问正式服务或密钥。
.PARAMETER Bundle
同时验证同包双程序签发。
.PARAMETER NodePath
用于生成临时测试密钥和调用离线签发工具的Node路径。
.OUTPUTS
实际构建与验签断言结果。
#>
param([string]$NodePath=(Join-Path $env:USERPROFILE '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe'),[switch]$Bundle)
$ErrorActionPreference='Stop'
$sourceRoot=Split-Path $PSScriptRoot -Parent
$toolsRoot=$PSScriptRoot
# 使用规范长路径，避免子PowerShell解析脚本路径后与8.3短路径字符串不一致。
$fixture=Join-Path (Get-Item -LiteralPath $env:TEMP).FullName ('quota-publish-test-'+[Guid]::NewGuid().ToString('N'))
$repository=Join-Path $fixture 'repository';$SigningDirectory=Join-Path $fixture 'signing';$stage=Join-Path $fixture 'stage'
$shell=Join-Path $env:WINDIR 'System32/WindowsPowerShell/v1.0/powershell.exe'
$Version='1.0.9';$buildId='20990101T010203000Z';$ValidDays=1;$trust=[pscustomobject]@{key_id='synthetic-root'}
try{
    foreach($directory in @((Join-Path $repository 'client-compiled'),(Join-Path $repository 'releases'),$SigningDirectory,$stage)){[void][IO.Directory]::CreateDirectory($directory)}
    foreach($file in Get-ChildItem (Join-Path $sourceRoot 'client-compiled') -File){if($file.Extension -in '.cs','.ps1','.cmd' -or $file.Name -in @('README.txt','ota.production.trust.json')){Copy-Item $file.FullName (Join-Path $repository 'client-compiled')}}
    & git -C $repository init --quiet
    if($LASTEXITCODE){throw 'fixture_git_init_failed'}
    & git -C $repository -c user.name=Fixture -c user.email=fixture@example.invalid commit --allow-empty -qm fixture
    if($LASTEXITCODE){throw 'fixture_git_commit_failed'}
    $old=Join-Path $repository 'releases/old.zip';[IO.File]::WriteAllText($old,'old-package');[IO.File]::WriteAllText(($old+'.sha256.txt'),'old-checksum')
    # 仅抽取已知两个真实函数，避免执行入口中的登录、上传或正式密钥读取。
    $errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot 'Publish-OtaRelease.ps1'),[ref]$null,[ref]$errors)
    if($errors.Count){throw 'script_parse_failed'}
    foreach($function in $ast.FindAll({param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -in @('Build-PublishPackage','Sign-PublishPackage')},$true)){Invoke-Expression $function.Extent.Text}
    $keyScript=Join-Path $fixture 'synthetic-key.mjs'
    [IO.File]::WriteAllText($keyScript,'import fs from "node:fs"; import crypto from "node:crypto"; import path from "node:path"; const key=crypto.generateKeyPairSync("rsa",{modulusLength:3072});fs.writeFileSync(path.join(process.argv[2],"private.pem"),key.privateKey.export({type:"pkcs8",format:"pem"}));fs.writeFileSync(path.join(process.argv[2],"public.pem"),key.publicKey.export({type:"spki",format:"pem"}));')
    & $NodePath $keyScript $SigningDirectory
    if($LASTEXITCODE){throw 'synthetic_key_failed'}
    $package=Build-PublishPackage
    $signed=Sign-PublishPackage $package 5
    if($signed.manifest.release_seq -ne 5 -or $signed.manifest.version -cne $Version){throw 'signed_metadata_mismatch'}
    $zipDigest=(Get-FileHash $package.archive).Hash.ToLowerInvariant()
    if($zipDigest -cne $package.sha256 -or (Get-Content ($package.archive+'.sha256.txt') -Raw).Trim() -cne ($zipDigest+'  '+[IO.Path]::GetFileName($package.archive))){throw 'zip_digest_mismatch'}
    $artifact=Join-Path $signedDirectory ($signed.manifest.sha256+'.exe')
    if((Get-FileHash $artifact).Hash -cne (Get-FileHash (Join-Path $stage 'CodexQuotaCollector.exe')).Hash){throw 'zip_signed_program_differ'}
    if([IO.File]::ReadAllText($old) -cne 'old-package' -or [IO.File]::ReadAllText(($old+'.sha256.txt')) -cne 'old-checksum'){throw 'old_package_changed'}
    if($Bundle){
        $updaterArtifact=Join-Path $signedDirectory ($signed.manifest.updater_sha256+'.exe')
        if($signed.manifest.protocol -ne 2 -or (Get-FileHash $updaterArtifact).Hash -cne (Get-FileHash (Join-Path $stage 'CodexQuotaUpdater.exe')).Hash){throw 'zip_signed_updater_differ'}
    }
    $expectedFiles=2;if($Bundle){$expectedFiles=3}
    if(@(Get-ChildItem $signedDirectory -File).Count -ne $expectedFiles){throw 'signing_output_leaked_files'}
    Write-Output 'OTA real package/sign integration=passed; same_program=true; old_packages_preserved=true'
}finally{
    $absolute=[IO.Path]::GetFullPath($fixture);$temporaryRoot=[IO.Path]::GetFullPath($env:TEMP).TrimEnd('\')+'\'
    if((Test-Path $absolute) -and $absolute.StartsWith($temporaryRoot,[StringComparison]::OrdinalIgnoreCase) -and [IO.Path]::GetFileName($absolute) -match '^quota-publish-test-[a-f0-9]{32}$'){Remove-Item -LiteralPath $absolute -Recurse -Force}
}
