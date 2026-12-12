<#
.SYNOPSIS
使用 Windows 调度服务的仅验证标志检查真实任务 XML，不注册或运行任务。
.PARAMETER BuildDirectory
用于加载任务 XML 解析类型的隔离构建目录。
.OUTPUTS
真实调度服务验证结果；失败时抛出异常。
#>
param([Parameter(Mandatory=$true)][string]$BuildDirectory)
$ErrorActionPreference='Stop'
[void][Reflection.Assembly]::LoadFrom((Join-Path $BuildDirectory 'CodexQuotaCollector.exe'))
. (Join-Path $PSScriptRoot '..\Install-OtaSupport.Core.ps1')
$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$root=Join-Path ([IO.Path]::GetTempPath()) 'ota-xml-validation-only'
$command=[Security.SecurityElement]::Escape((Join-Path $root 'bin\CodexQuotaUpdater.exe'))
$xml='<Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task"><Triggers><LogonTrigger><Enabled>true</Enabled><UserId>'+$sid+'</UserId></LogonTrigger></Triggers><Principals><Principal id="Author"><UserId>'+$sid+'</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals><Settings><Enabled>false</Enabled></Settings><Actions Context="Author"><Exec><Command>'+$command+'</Command><Arguments>--apply</Arguments></Exec></Actions></Task>'
$service=$null;$folder=$null
try {
    $service=New-Object -ComObject Schedule.Service
    $service.Connect();$folder=$service.GetFolder('\')
    $converted=ConvertTo-OtaPeriodicTask $xml
    # TASK_VALIDATE_ONLY=1 只提交给真实解析器检查，不创建任务、不启动程序。
    $null=$folder.RegisterTask('CodexQuota-Validation-Only',$converted,1,$sid,$null,3,$null)
    $changed=[OtaTasks]::WithPollingMinutes($root,$converted,17)
    $null=$folder.RegisterTask('CodexQuota-Validation-Only',$changed,1,$sid,$null,3,$null)
    if((ConvertTo-OtaPeriodicTask $changed) -cne $changed){throw '重新安装改变合法领取周期。'}
    Write-Output 'PASS: Windows scheduler validates initial and configured OTA XML; no tasks registered or run.'
} finally {
    if($folder){[void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($folder)}
    if($service){[void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($service)}
}
