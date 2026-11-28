<#
.SYNOPSIS
使用合成回调和本机测试接口验证配对窗口与错误提示，不访问真实配置或设备。
.PARAMETER BaseUri
隔离HTTP测试服务地址，只允许回环地址。
.OUTPUTS
通过提示；断言失败时抛出异常。
#>
param([string]$BaseUri)
$ErrorActionPreference='Stop'
. (Join-Path (Split-Path -Parent $PSScriptRoot) 'client-compiled\Install-Pairing.Core.ps1')
Add-Type -AssemblyName System.Web.Extensions
if(-not ([uri]$BaseUri).IsLoopback){throw '测试只允许回环服务'}
$code='a'*32
if((ConvertTo-InstallPairingCode (" `r`n"+$code+" `t")) -cne $code){throw '首尾空白未清理'}
foreach($invalid in @('',('a'*31),('a'*33),('a'*15+' '+'b'*16),('中'*32))){
    $rejected=$false
    try{ConvertTo-InstallPairingCode $invalid|Out-Null}catch{$rejected=$true}
    if(-not $rejected){throw '无效输入被接受'}
}
foreach($case in @('ok','used','unavailable','bad','unknown','invalid','redirect')){
    $result=Invoke-InstallPairingRequest -Uri ($BaseUri+'/'+$case) -Code $code -Payload '{"client_id":"fixture-client"}'
    if($case -eq 'ok'){
        if(-not $result.Success -or $result.Token -cne ('b'*48)){throw '有效响应未接受'}
    }else{
        if($result.Success -or $result.Message -match 'secret-fixture'){throw '错误响应泄露或误成功'}
        $expected=@{used='已被使用';unavailable='不可用';bad='格式无效';unknown='未成功';invalid='响应异常';redirect='响应异常'}
        if($result.Message -notmatch $expected[$case]){throw ('错误映射失败 '+$case)}
    }
}
Add-Type -AssemblyName System.Windows.Forms
$script:testState=@{Step=0;Calls=0;Failure=$null}
$timer=New-Object Windows.Forms.Timer
$timer.Interval=150
$timer.Add_Tick({
    try {
        $form=[Windows.Forms.Application]::OpenForms | Where-Object Text -EQ 'Codex 设备配对' | Select-Object -First 1
        if(-not $form){return}
        $codeInput=$form.Controls['PairingCode'];$button=$form.Controls['SubmitPairing']
        switch($script:testState.Step){
            0 {
                if($button.Enabled -or -not $codeInput.UseSystemPasswordChar){throw '初始状态错误'}
                $codeInput.Text='short'
                if($button.Enabled){throw '长度错误仍可提交'}
                $codeInput.Text=' '+('a'*32)+' '
                if(-not $button.Enabled -or $form.Controls['CodeLength'].Text -notmatch '32 位'){throw '输入反馈错误'}
                $show=$form.Controls | Where-Object {$_ -is [Windows.Forms.CheckBox]}
                $show.Checked=$true
                if($codeInput.UseSystemPasswordChar){throw '显示开关失效'}
                $script:testState.Step=1
                $button.PerformClick()
            }
            1 {
                if($form.Controls['PairingStatus'].Text -ne '合成失败，请重试' -or -not $button.Enabled){throw '失败后无法重试'}
                $script:testState.Step=2
                $button.PerformClick()
            }
            2 {
                if($button.Text -ne '继续安装' -or $codeInput.Text -ne '' -or -not $codeInput.UseSystemPasswordChar){throw '成功状态或输入清理错误'}
                $script:testState.Step=3
                $button.PerformClick()
            }
        }
    } catch {$script:testState.Failure=$_.Exception.Message;$timer.Stop();$form.Close()}
})
$timer.Start()
try {
    $token=Show-InstallPairingDialog -Submit {
        param($value)
        $script:testState.Calls++
        if($value -cne ('a'*32)){throw '回调未收到清理后的配对码'}
        if($script:testState.Calls -eq 1){return [pscustomobject]@{Success=$false;Message='合成失败，请重试'}}
        return [pscustomobject]@{Success=$true;Token=('b'*48)}
    }
    if($script:testState.Failure -or $script:testState.Calls -ne 2 -or $token -cne ('b'*48)){throw '窗口回归失败'}
} catch {
    if($script:testState.Failure){throw $script:testState.Failure}
    throw
} finally {$timer.Stop();$timer.Dispose()}
'PASS 配对格式、HTTP错误映射、窗口掩码与位数、失败重试和成功清理'
