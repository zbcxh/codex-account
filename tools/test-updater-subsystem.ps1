<#
.SYNOPSIS
验证独立升级器使用 Windows 子系统，定时启动不会自动分配控制台。
.PARAMETER ExecutablePath
本轮候选升级器的完整路径，不运行程序、不读取设备配置。
.OUTPUTS
子系统验证结果；不是 Windows 子系统时抛出异常。
#>
param([Parameter(Mandatory=$true)][string]$ExecutablePath)
$ErrorActionPreference='Stop'
$bytes=[IO.File]::ReadAllBytes([IO.Path]::GetFullPath($ExecutablePath))
if($bytes.Length -lt 64 -or $bytes[0] -ne 77 -or $bytes[1] -ne 90){throw '无效的程序文件。'}
$pe=[BitConverter]::ToInt32($bytes,60)
# PE 可选头的 Subsystem 固定偏移为 68，2 表示 Windows GUI，3 会创建控制台。
if($pe -lt 0 -or $pe+94 -gt $bytes.Length -or [BitConverter]::ToUInt32($bytes,$pe) -ne 17744){throw '无效的PE文件头。'}
$subsystem=[BitConverter]::ToUInt16($bytes,$pe+24+68)
if($subsystem -ne 2){throw ('升级器仍为控制台子系统：'+$subsystem)}
Write-Output 'PASS: updater PE subsystem=Windows GUI; no automatic console allocation.'
