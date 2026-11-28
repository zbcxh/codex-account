function ConvertTo-InstallPairingCode {
    <#
    .SYNOPSIS
    清理配对码首尾空白并校验服务端格式。
    .PARAMETER Text
    用户输入的配对码。
    .OUTPUTS
    有效的配对码；无效时抛出固定提示。
    #>
    param([AllowEmptyString()][string]$Text)
    $code=$Text.Trim()
    # 与服务端的固定字符集一致，内部空白和全角字符须由用户修正。
    if($code -cnotmatch '^[A-Za-z0-9_-]{32}$'){throw '请输入完整的32位配对码，仅支持英文字母、数字、下划线和短横线。'}
    return $code
}

function Invoke-InstallPairingRequest {
    <#
    .SYNOPSIS
    提交一次配对请求并将服务端错误转换为安全提示。
    .PARAMETER Uri
    已校验的配对接口地址。
    .PARAMETER Code
    已校验的配对码，仅通过请求头传输。
    .PARAMETER Payload
    固定设备身份及名称的JSON正文，重试时复用。
    .OUTPUTS
    Success、Message和可选Token；不返回原始响应或异常。
    #>
    param([uri]$Uri,[string]$Code,[string]$Payload)
    $response=$null
    try {
        $request=[Net.HttpWebRequest]::Create($Uri)
        $request.Method='POST';$request.ContentType='application/json; charset=utf-8';$request.AllowAutoRedirect=$false
        $request.Timeout=20000;$request.ReadWriteTimeout=20000
        [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
        $request.Headers['x-quota-bootstrap']=$Code
        $bytes=[Text.Encoding]::UTF8.GetBytes($Payload)
        $request.ContentLength=$bytes.Length
        $stream=$request.GetRequestStream()
        try{$stream.Write($bytes,0,$bytes.Length)}finally{$stream.Dispose()}
        try{$response=$request.GetResponse()}catch [Net.WebException]{
            $response=$_.Exception.Response
            if(-not $response){throw}
        }
        $reader=New-Object IO.StreamReader($response.GetResponseStream(),[Text.Encoding]::UTF8)
        try {
            # 有界读取成功和错误响应，避免代理异常页面占用过多内存。
            $chars=New-Object char[] 65537;$count=0
            while($count -lt $chars.Length -and ($got=$reader.Read($chars,$count,$chars.Length-$count)) -gt 0){$count+=$got}
            if($count -eq 0 -or $count -gt 65536){throw 'invalid_response'}
            $serializer=New-Object Web.Script.Serialization.JavaScriptSerializer
            $reply=$serializer.DeserializeObject((-join $chars[0..($count-1)]))
            if($reply -isnot [Collections.IDictionary]){throw 'invalid_response'}
        } finally {$reader.Dispose()}
        if([int]$response.StatusCode -eq 200 -and $reply['token'] -is [string] -and $reply['token'] -cmatch '^[a-f0-9]{48}$'){
            return [pscustomobject]@{Success=$true;Token=$reply['token'];Message='配对成功，请点击“继续安装”。'}
        }
        # 只映射固定业务错误，服务端自由文本可能包含凭据或代理诊断内容。
        $message=switch($reply['error']){
            'bad_pairing_code' {'配对码格式无效，请重新粘贴完整的32位配对码。'}
            'pairing_code_unavailable' {'配对码不可用，可能未生效、已过期或已撤销，请联系管理员。'}
            'pairing_code_used' {'配对码已被使用，请联系管理员领取新码。'}
            default {'配对未成功，请核对服务地址或联系管理员。'}
        }
        return [pscustomobject]@{Success=$false;Message=$message}
    } catch {
        return [pscustomobject]@{Success=$false;Message='网络连接失败或服务器响应异常。可使用同一配对码重试；若提示已使用，请联系管理员。'}
    } finally {if($response){$response.Dispose()};$Code=$null}
}

function Show-InstallPairingDialog {
    <#
    .SYNOPSIS
    显示可粘贴、掩码切换及失败重试的配对窗口。
    .PARAMETER Submit
    接收配对码并返回Success、Message和Token的提交回调。
    .OUTPUTS
    配对成功的令牌；取消时抛出固定提示。
    #>
    param([scriptblock]$Submit)
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -AssemblyName System.Drawing
    $form=New-Object Windows.Forms.Form
    $form.Text='Codex 设备配对';$form.ClientSize=New-Object Drawing.Size(520,270)
    $form.StartPosition='CenterScreen';$form.FormBorderStyle='FixedDialog'
    $form.MaximizeBox=$false;$form.MinimizeBox=$false
    $form.Font=New-Object Drawing.Font('Microsoft YaHei UI',10)
    $label=New-Object Windows.Forms.Label
    $label.Text='请粘贴管理员提供的设备配对码';$label.SetBounds(20,18,480,28)
    $codeInput=New-Object Windows.Forms.TextBox
    $codeInput.Name='PairingCode';$codeInput.UseSystemPasswordChar=$true;$codeInput.SetBounds(20,55,480,30)
    $codeInput.ShortcutsEnabled=$true
    $show=New-Object Windows.Forms.CheckBox
    $show.Text='显示配对码';$show.SetBounds(20,95,140,25)
    $count=New-Object Windows.Forms.Label
    $count.Name='CodeLength';$count.SetBounds(280,95,220,25)
    $status=New-Object Windows.Forms.Label
    $status.Name='PairingStatus';$status.SetBounds(20,132,480,65)
    $status.Text='支持 Ctrl+V 粘贴，输入后点击配对。'
    $button=New-Object Windows.Forms.Button
    $button.Name='SubmitPairing';$button.Text='配对';$button.SetBounds(285,215,100,32)
    $cancel=New-Object Windows.Forms.Button
    $cancel.Text='取消';$cancel.SetBounds(400,215,100,32);$cancel.DialogResult='Cancel'
    $form.Controls.AddRange(@($label,$codeInput,$show,$count,$status,$button,$cancel))
    $form.AcceptButton=$button;$form.CancelButton=$cancel
    $state=@{Token=$null;Busy=$false}
    $update={
        $length=$codeInput.Text.Trim().Length
        $count.Text='已输入 '+$length+' 位 / 需要32位'
        $button.Enabled=$codeInput.Text.Trim() -cmatch '^[A-Za-z0-9_-]{32}$'
    }
    $codeInput.Add_TextChanged($update)
    $show.Add_CheckedChanged({$codeInput.UseSystemPasswordChar=-not $show.Checked})
    $form.Add_Shown({$codeInput.Focus();& $update})
    $form.Add_FormClosing({param($sender,$event) if($state.Busy){$event.Cancel=$true}})
    $button.Add_Click({
        if($state.Token){$form.DialogResult='OK';$form.Close();return}
        try{$code=ConvertTo-InstallPairingCode $codeInput.Text}catch{$status.Text=$_.Exception.Message;return}
        $state.Busy=$true;$button.Enabled=$false;$cancel.Enabled=$false;$codeInput.Enabled=$false;$show.Enabled=$false
        $status.Text='正在配对，请稍候（网络等待可能需要约20秒）…'
        $form.Refresh()
        try {
            $result=& $Submit $code
            if($result.Success -eq $true -and $result.Token -is [string] -and $result.Token -cmatch '^[a-f0-9]{48}$'){
                $state.Token=$result.Token;$codeInput.Clear();$show.Checked=$false
                $button.Text='继续安装';$status.Text='配对成功，请点击“继续安装”。'
            }else{$status.Text=$result.Message}
        } catch {$status.Text='配对未完成，请重试或联系管理员。'}
        finally {
            $code=$null;$result=$null;$state.Busy=$false
            $cancel.Enabled=-not [bool]$state.Token;$codeInput.Enabled=-not [bool]$state.Token;$show.Enabled=-not [bool]$state.Token
            if($state.Token){$button.Enabled=$true}else{& $update;$codeInput.Focus()}
        }
    })
    try {
        if($form.ShowDialog() -ne 'OK' -or -not $state.Token){throw '已取消配对，请保留现有配置。'}
        return $state.Token
    } finally {$codeInput.Clear();$state.Token=$null;$form.Dispose()}
}
