<# 功能：分类进程路径而不泄露完整路径；参数：路径、安装根；返回值：固定分类。 #>
function Get-ProcessLocation([string]$Path,[string]$Root){
    if(-not $Path){return 'unavailable'}
    if($Path -eq (Join-Path $Root 'bin\CodexQuotaCollector.exe')){return 'current_collector'}
    $apps=Join-Path $env:ProgramFiles 'WindowsApps'
    if($Path.StartsWith($apps+'\OpenAI.Codex_',[StringComparison]::OrdinalIgnoreCase)){return 'codex_msix'}
    return 'other_location'
}
<# 功能：投影单个进程的恢复阻塞证据，不输出命令行或用户标识；参数：进程、父进程、归属分类、安装根；返回值：脱敏证据。 #>
function ConvertTo-ProcessEvidence($Process,$Parent,[string]$Owner,[string]$Root){
    $location=Get-ProcessLocation $Process.ExecutablePath $Root
    $parentKind='other';if(-not $Parent){$parentKind='missing_or_unreadable'}elseif($Parent.Name -in @('ChatGPT.exe','Codex.exe','CodexQuotaCollector.exe','CodexQuotaUpdater.exe','node.exe','powershell.exe','cmd.exe')){$parentKind=$Parent.Name}
    $role='other_codex';if($Process.Name -eq 'CodexQuotaCollector.exe'){$role='collector'}elseif(-not $Process.CommandLine){$role='arguments_unreadable'}elseif($Process.CommandLine -match '(?:^|\s)app-server(?:\s|$)'){$role='app_server'}
    $desktop=$false
    # 与当前升级器一致：仅认可受保护包内同目录直接桌面父进程，时间检查防止父PID复用。
    if($location -eq 'codex_msix' -and $Parent -and $Process.ExecutablePath -and $Parent.ExecutablePath -and $Process.CreationDate -and $Parent.CreationDate){
        $directory=Split-Path $Process.ExecutablePath
        $expected=Join-Path (Split-Path $directory) 'ChatGPT.exe'
        $desktop=((Split-Path $directory -Leaf) -eq 'resources' -and $Parent.ExecutablePath -eq $expected -and $Parent.CreationDate -le $Process.CreationDate)
    }
    $block='none'
    # 未读取不能当作没有进程；不同用户不阻塞，当前用户未知会话保守保留。
    if($Owner -eq 'unknown'){$block='owner_unverified'}elseif($Owner -eq 'current_user'){
        if($role -eq 'collector' -and $location -in @('current_collector','unavailable')){$block='collector_running'}
        elseif($role -in @('app_server','arguments_unreadable') -and -not $desktop){$block=if($role -eq 'arguments_unreadable'){'command_line_unreadable'}else{'app_server_not_recognized_as_desktop'}}
    }
    return @{pid=[uint32]$Process.ProcessId;parent_pid=[uint32]$Process.ParentProcessId;role=$role;owner=$Owner;location=$location;parent_kind=$parentKind;parent_location=$(if($Parent){Get-ProcessLocation $Parent.ExecutablePath $Root}else{'unavailable'});desktop_session_recognized=$desktop;blocking_reason=$block;created_at=$(if($Process.CreationDate){$Process.CreationDate.ToString('o')}else{$null})}
}
<# 功能：只读查询当前恢复保护涉及的进程归属与父进程；参数：安装根；返回值：脱敏进程列表与快照阻塞码。 #>
function Get-RecoveryProcessEvidence([string]$Root){
    $result=@{query='unverified';processes=@();blocking_reasons=@();snapshot_only=$true}
    try{
        $currentSid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
        $rows=@(Get-CimInstance Win32_Process -Filter "Name='codex.exe' OR Name='CodexQuotaCollector.exe'")
        foreach($row in $rows){
            $owner='unknown';$parent=$null
            try{$owned=Invoke-CimMethod -InputObject $row -MethodName GetOwnerSid;if($owned.ReturnValue -eq 0 -and $owned.Sid){$owner=if($owned.Sid -eq $currentSid){'current_user'}else{'other_user'}}}catch{}
            try{$parent=Get-CimInstance Win32_Process -Filter ('ProcessId='+[uint32]$row.ParentProcessId)}catch{}
            $result.processes+=ConvertTo-ProcessEvidence $row $parent $owner $Root
        }
        $result.query='ok'
        $result.blocking_reasons=@($result.processes|Where-Object {$_.blocking_reason -ne 'none'}|ForEach-Object {$_.blocking_reason}|Sort-Object -Unique)
    }catch{$result.query='failed';$result.blocking_reasons=@('process_query_failed')}
    return $result
}
