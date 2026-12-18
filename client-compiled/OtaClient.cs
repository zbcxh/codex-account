using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Threading;

/// <summary>当前上报之后的可选 OTA 通道，不处理历史队列响应。参数：私有设备根。返回：能力或任务结果。</summary>
public static class OtaClient
{
    /// <summary>加载手工固定信任根。参数：根。返回：公钥或空。</summary>
    public static Dictionary<string, object> Trust(string root) { string p = OtaCore.PathIn(root, "ota.trust.json"); if (!File.Exists(p)) return null; QuotaClient.CheckPrivate(root); return QuotaClient.Read(p, false); }
    /// <summary>加载持久阶段。参数：根。返回：记录。</summary>
    public static Dictionary<string, object> State(string root) { return QuotaClient.Read(OtaCore.PathIn(root, "ota/state.json"), true); }
    /// <summary>读取最高接受序号；无根时不宣称支持。参数：根。返回：能力或空。</summary>
    public static Dictionary<string, object> Capability(string root) { var t = Trust(root); if (t == null) return null; var s = State(root); return QuotaPrototype.Obj("protocol", 1, "release_seq", Math.Max(s.ContainsKey("highest_seq") ? Convert.ToInt64(s["highest_seq"]) : 0, Math.Max(InstalledFloor(root),AcceptedFloor(root))), "key_id", QuotaClient.String(t, "key_id")); }
    /// <summary>读取独立的手工安装接受序号。参数：根。返回：最高序号；不覆盖已有OTA事务。</summary>
    private static long InstalledFloor(string root) { var value = QuotaClient.Read(OtaCore.PathIn(root, "ota/installed-release.json"), true); return value.ContainsKey("highest_seq") ? QuotaClient.Integer(value["highest_seq"], 0, 9007199254740991) : 0; }
    /// <summary>读取手动安装归档保留的最高已验签序号。参数：根。返回：经固定公钥核验的序号或零。</summary>
    private static long AcceptedFloor(string root){
        var saved=QuotaClient.Read(OtaCore.PathIn(root,"ota/accepted-release.json"),true);string raw=QuotaClient.String(saved,"manifest");if(raw==null)return 0;
        var parsed=OtaCore.Json.Deserialize<Dictionary<string,object>>(raw);
        var m=OtaCore.Verify(raw,QuotaClient.String(saved,"signature"),Trust(root),0,Math.Min(OtaCore.Now(),Convert.ToInt64(parsed["expires_at"])-1));
        return Convert.ToInt64(m["release_seq"]);
    }
    /// <summary>归档旧事务前保留已接受的签名序号，不声称当前安装版本。参数：根及旧状态。返回：无。</summary>
    public static void PreserveAccepted(string root,Dictionary<string,object> state){
        OtaCore.RequireHeldLock(OtaCore.PathIn(root,".collector.lock"));OtaCore.RequireHeldLock(OtaCore.PathIn(root,"ota/poll.lock"));
        string raw=QuotaClient.String(state,"manifest");if(raw==null)return;
        var parsed=OtaCore.Json.Deserialize<Dictionary<string,object>>(raw);long seq=Convert.ToInt64(parsed["release_seq"]);
        if(!state.ContainsKey("highest_seq")||Convert.ToInt64(state["highest_seq"])<seq||seq<=Math.Max(AcceptedFloor(root),InstalledFloor(root)))return;
        OtaCore.Verify(raw,QuotaClient.String(state,"signature"),Trust(root),0,Math.Min(OtaCore.Now(),Convert.ToInt64(parsed["expires_at"])-1));
        QuotaClient.Atomic(root,OtaCore.PathIn(root,"ota/accepted-release.json"),OtaCore.Json.Serialize(QuotaPrototype.Obj("manifest",raw,"signature",state["signature"])));
    }
    /// <summary>读取实际安装文件身份，不启动程序。参数：根。返回：采集器版本摘要、可选升级器版本摘要及核验后的bundle_protocol；缺失保持未知。</summary>
    public static Dictionary<string, object> InstalledIdentity(string root)
    {
        string path = OtaCore.PathIn(root, "bin/CodexQuotaCollector.exe"); if (!File.Exists(path)) return null; string version = FileVersionInfo.GetVersionInfo(path).ProductVersion;
        if (String.IsNullOrEmpty(version)) return null;
        var identity=QuotaPrototype.Obj("version", version.Split('+')[0], "sha256", OtaCore.Hash(path));
        string updater=OtaCore.PathIn(root,"bin/CodexQuotaUpdater.exe");
        if(File.Exists(updater)){
            string updaterVersion=FileVersionInfo.GetVersionInfo(updater).ProductVersion;
            if(!String.IsNullOrEmpty(updaterVersion)){identity["updater_version"]=updaterVersion.Split('+')[0];identity["updater_sha256"]=OtaCore.Hash(updater);}
        }
        if(OtaBundleSupport.Enabled(root))identity["bundle_protocol"]=2;
        return identity;
    }
    /// <summary>验签后单调同步已安装发布序号，双协议须两份程序匹配。参数：根、信封及实际身份。返回：是否前移；不下载、不运行或覆盖原事务。</summary>
    public static bool AcceptInstalledRelease(string root, Dictionary<string, object> envelope, Dictionary<string, object> installed)
    {
        if (envelope == null) return false;

                var state = State(root); string phase = QuotaClient.String(state, "phase"); if (phase != null && !Terminal(phase)) return false;
        long floor = Convert.ToInt64(Capability(root)["release_seq"]);
        string raw = QuotaClient.String(envelope, "manifest"); var parsed = OtaCore.Json.Deserialize<Dictionary<string, object>>(raw);
        // 仅确认已经安装的同摘要程序，历史清单可以过期；仍验证签名和严格序号，绝不据此安装过期目标。
        var manifest = OtaCore.Verify(raw, QuotaClient.String(envelope, "signature"), Trust(root), floor, Math.Min(OtaCore.Now(), Convert.ToInt64(parsed["expires_at"]) - 1));
        if (QuotaClient.String(manifest, "version") != QuotaClient.String(installed, "version") || QuotaClient.String(manifest, "sha256") != QuotaClient.String(installed, "sha256") || OtaCore.Hash(OtaCore.PathIn(root, "bin/CodexQuotaCollector.exe")) != QuotaClient.String(manifest, "sha256")) throw new InvalidOperationException("ota_installed_release_mismatch");
        if(OtaBundleSupport.Bundle(manifest)&&(QuotaClient.String(installed,"updater_version")!=QuotaClient.String(manifest,"version")||OtaCore.Hash(OtaCore.PathIn(root,"bin/CodexQuotaUpdater.exe"))!=QuotaClient.String(manifest,"updater_sha256")))throw new InvalidOperationException("ota_installed_release_mismatch");
        QuotaClient.Atomic(root, OtaCore.PathIn(root, "ota/installed-release.json"), OtaCore.Json.Serialize(QuotaPrototype.Obj("highest_seq", manifest["release_seq"], "version", manifest["version"], "sha256", manifest["sha256"], "manifest", raw, "signature", envelope["signature"])));
        return true;
    }
    /// <summary>统一安装持锁后只同步接受序号，不领取任务。参数：根。返回：是否获得匹配签名并同步；网络失败由安装器显示待同步。</summary>
    public static bool SynchronizeInstalled(string root)
    {
        OtaCore.RequireHeldLock(OtaCore.PathIn(root, "ota/poll.lock")); OtaCore.RequireHeldLock(OtaCore.PathIn(root, ".collector.lock"));
        var config = QuotaClient.Read(OtaCore.PathIn(root, "config.json"), false); var installed = InstalledIdentity(root); var environment = new WindowsOtaEnvironment(); string token = environment.Token(root);
        var response = environment.Post(Endpoint(config, "poll"), token, OtaCore.Json.Serialize(QuotaPrototype.Obj("capability", Capability(root), "installed", installed, "sync_only", true)));
        var data = QuotaClient.Get(response, "data") as Dictionary<string, object>;
        if (!Object.Equals(QuotaClient.Get(response, "ok"), true) || Object.Equals(QuotaClient.Get(data, "replay"), true)) return false;
        bool changed = AcceptInstalledRelease(root, QuotaClient.Get(data, "installed_release") as Dictionary<string, object>, installed);
        if (changed) environment.Post(Endpoint(config, "poll"), token, OtaCore.Json.Serialize(QuotaPrototype.Obj("capability", Capability(root), "installed", installed, "sync_only", true)));
        return changed;
    }
    /// <summary>识别最终阶段。参数：阶段名称。返回：是否最终。</summary>
    public static bool Terminal(string phase) { return phase == "installed" || phase == "rolled_back" || phase == "failed"; }
    /// <summary>判断终态事务是否仍须清理或恢复，不能被新任务覆盖。参数：持久日志。返回：需要继续收尾的标记。</summary>
    public static bool PendingCompletion(Dictionary<string,object> state){
        string step=QuotaClient.String(state,"recovery_step");
        return Terminal(QuotaClient.String(state,"phase"))&&(Object.Equals(QuotaClient.Get(state,"cleanup_deferred"),true)||QuotaClient.String(state,"error")=="recovery_required"||(step!=null&&step!="completed"));
    }
    /// <summary>尽力确认当前本地阶段，不重试不确定写入。参数：根及日志。返回：无，网络失败留待正常联系。</summary>
    public static void Ack(string root, Dictionary<string, object> state)
    {
        try { var config = QuotaClient.Read(OtaCore.PathIn(root, "config.json"), false); string phase = QuotaClient.String(state, "phase"); if (phase == "downloading") phase = "pending"; if (phase == "replacing") phase = "waiting_exit"; if (phase == "replaced" || phase == "rolling_back") phase = "checking"; var body = QuotaPrototype.Obj("job_id", state["job_id"], "state", phase); if (state.ContainsKey("error")) body["error"] = state["error"]; QuotaClient.Post(Endpoint(config, "ack"), QuotaClient.Token(root), OtaCore.Json.Serialize(body)); } catch { QuotaClient.Log(root, "ota_ack_pending"); }
    }
    /// <summary>构建同源固定 API。参数：配置及 API 后缀。返回：URI。</summary>
    private static Uri Endpoint(Dictionary<string, object> config, string suffix) { return new Uri(QuotaPrototype.Endpoint(QuotaClient.String(config, "server_url")), "client/ota/" + suffix); }
    /// <summary>从当前成功上报后查询并暂存唯一任务。参数：根及配置。返回：无；故障仅写脱敏日志。</summary>
    public static void PollAfterCurrentReport(string root, Dictionary<string, object> config)
    { Poll(root, config, new WindowsOtaEnvironment()); }
    /// <summary>执行当前联系的 OTA 流程，外部边界可供隔离测试替换，CLI 不提供替换入口。参数：根、配置、环境及是否独立执行（缺省false）。返回：无。</summary>
    public static void Poll(string root, Dictionary<string, object> config, IOtaEnvironment environment, bool independent = false)
    {
        if (Trust(root) == null) return;
        string taskToStart = null;
        try {
            QuotaClient.PrivateDirectory(root, OtaCore.PathIn(root, "ota"));
            using (var held = new FileStream(OtaCore.PathIn(root, "ota/poll.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None)) {
                var capability = Capability(root); if (independent) {capability["independent_poll"] = 1;capability["restore_protocol"]=1;if(OtaBundleSupport.Enabled(root))capability["bundle_protocol"]=2;}
                var state = State(root); string phase = QuotaClient.String(state, "phase"), token = environment.Token(root);
                if (Terminal(phase)) { var ack = QuotaPrototype.Obj("job_id", state["job_id"], "state", phase); if (state.ContainsKey("error")) ack["error"] = state["error"]; environment.Post(Endpoint(config, "ack"), token, OtaCore.Json.Serialize(ack)); }
                // 未决任务只恢复同一固定升级器，不能用新任务覆盖断电证据。
                if ((phase != null && !Terminal(phase)) || PendingCompletion(state) || StopRequested(root)) { taskToStart = QuotaClient.String(state, "updater_task"); return; }
                var response = environment.Post(Endpoint(config, "poll"), token, OtaCore.Json.Serialize(QuotaPrototype.Obj("capability", capability, "collector_fault", independent ? FaultStatus(root) : null, "polling_status", independent ? PollingStatus(root) : null, "installed", InstalledIdentity(root))));
                if (!Object.Equals(QuotaClient.Get(response, "ok"), true)) return;
                var data = QuotaClient.Get(response, "data") as Dictionary<string, object>; if (Object.Equals(QuotaClient.Get(data, "replay"), true)) return; if (AcceptInstalledRelease(root, QuotaClient.Get(data, "installed_release") as Dictionary<string, object>, InstalledIdentity(root))) { capability = Capability(root); if (independent) {capability["independent_poll"] = 1;capability["restore_protocol"]=1;if(OtaBundleSupport.Enabled(root))capability["bundle_protocol"]=2;} response = environment.Post(Endpoint(config, "poll"), token, OtaCore.Json.Serialize(QuotaPrototype.Obj("capability", capability, "collector_fault", independent ? FaultStatus(root) : null, "polling_status", independent ? PollingStatus(root) : null, "installed", InstalledIdentity(root)))); data = QuotaClient.Get(response, "data") as Dictionary<string, object>; if (!Object.Equals(QuotaClient.Get(response, "ok"), true) || Object.Equals(QuotaClient.Get(data, "replay"), true)) return; } if (independent && QuotaClient.Get(data,"polling_config") is Dictionary<string,object>) {
                    var target = (Dictionary<string,object>)data["polling_config"];
                    string name = (QuotaClient.String(config,"task_name") ?? "CodexQuotaMonitor") + "-OTA";
                    Dictionary<string,object> status;
                    try {
                        string expectedXml = environment.Task(name,root,true,false);
                        status = ApplyPollingConfiguration(root,target,delegate { return environment.Task(name,root,true,false); },
                            delegate(string nextXml) { OtaTasks.ReplacePollingTask(name,root,expectedXml,nextXml); });
                    } catch { status = QuotaPrototype.Obj("version",target["version"],"interval_minutes",null,"error","ota_polling_apply_failed"); }
                    environment.Post(Endpoint(config,"poll"),token,OtaCore.Json.Serialize(QuotaPrototype.Obj("capability",capability,"polling_status",status,"sync_only",true)));
                }
                var recovery=QuotaClient.Get(data,"recovery_command") as Dictionary<string,object>;
                if(independent&&recovery!=null) {
                    var result=OtaUpdater.RestoreCollector(root,recovery,environment,delegate { OtaUpdater.VerifyRecoveryProcesses(root); });
                    environment.Post(Endpoint(config,"recovery-ack"),token,OtaCore.Json.Serialize(result));
                    return;
                }
                var job = QuotaClient.Get(data, "job") as Dictionary<string, object>; if (job == null) return;
                bool recover = Object.Equals(QuotaClient.Get(job, "recover"), 1) || Object.Equals(QuotaClient.Get(job, "recover"), 1L);
                if (recover && !independent) throw new InvalidOperationException("ota_recovery_not_supported");
                string id = QuotaClient.String(job, "job_id"); Guid parsed;
                if (!Guid.TryParseExact(id, "D", out parsed) || QuotaClient.String(job, "client_id") != QuotaClient.String(config, "client_id") || id == QuotaClient.String(state, "job_id")) return;
                long floor = Convert.ToInt64(Capability(root)["release_seq"]);
                string manifest = QuotaClient.String(job, "manifest"), signature = QuotaClient.String(job, "signature");
                var m = OtaCore.Verify(manifest, signature, Trust(root), floor, OtaCore.Now());
                if(OtaBundleSupport.Bundle(m)&&(!independent||!OtaBundleSupport.Enabled(root)))throw new InvalidOperationException("ota_bundle_not_supported");
                if (Convert.ToInt64(job["seq"]) != Convert.ToInt64(m["release_seq"]) || QuotaClient.String(job, "download_path") != "/api/client/ota/download/" + id) throw new InvalidOperationException("ota_job_mismatch");
                string taskName = (QuotaClient.String(config, "task_name") ?? "CodexQuotaMonitor") + "-OTA";
                string taskXml = environment.Task(QuotaClient.String(config, "task_name") ?? "CodexQuotaMonitor", root, false, false);
                string updaterXml = environment.Task(taskName, root, true, false);
                string staged = OtaCore.PathIn(root, "ota/candidate.exe"); if (File.Exists(staged)) throw new InvalidOperationException("ota_orphan_candidate");
                state = QuotaPrototype.Obj("job_id", id, "phase", "downloading", "manifest", manifest, "signature", signature, "highest_seq", floor, "previous_hash", OtaCore.Hash(OtaCore.PathIn(root, "bin/CodexQuotaCollector.exe")), "task_xml", taskXml, "task_name", QuotaClient.String(config, "task_name") ?? "CodexQuotaMonitor", "updater_task", taskName, "updater_xml", updaterXml, "recover", recover, "pause_hash", File.Exists(OtaCore.PathIn(root, "resident.paused.json")) ? OtaCore.Hash(OtaCore.PathIn(root, "resident.paused.json")) : null, "was_paused", File.Exists(OtaCore.PathIn(root, "resident.paused.json")), "was_running", environment.IsRunning(QuotaClient.String(config, "task_name") ?? "CodexQuotaMonitor", root));
                if(OtaBundleSupport.Bundle(m))state["previous_updater_hash"]=OtaCore.Hash(OtaCore.PathIn(root,"bin/CodexQuotaUpdater.exe"));
                OtaCore.Save(root, state); environment.Post(Endpoint(config, "ack"), token, OtaCore.Json.Serialize(QuotaPrototype.Obj("job_id", id, "state", "pending")));
                environment.Download(Endpoint(config, "download/" + id), token, staged, m);
                if(OtaBundleSupport.Bundle(m))environment.Download(Endpoint(config,"download/"+id+"/updater"),token,OtaCore.PathIn(root,"ota/updater-candidate.exe"),OtaBundleSupport.UpdaterArtifact(m));
                state["phase"] = "verified"; state["highest_seq"] = m["release_seq"];
                OtaCore.Save(root, state); environment.Post(Endpoint(config, "ack"), token, OtaCore.Json.Serialize(QuotaPrototype.Obj("job_id", id, "state", "verified"))); taskToStart = taskName;
            }
        } catch { QuotaClient.Log(root, "ota_poll_deferred"); }
        finally {
            // 启动请求必须晚于 poll.lock 释放，否则快速启动的升级器会把本次正常领取误判为并发下载。
            if (!independent && taskToStart != null) { try { environment.Task(taskToStart, root, true, true); } catch { QuotaClient.Log(root, "ota_start_deferred"); } }
        }
    }
    /// <summary>读取固定故障快照供独立联系上传，不包含日志正文。参数：状态根。返回：白名单字段或null。</summary>
    private static Dictionary<string,object> FaultStatus(string root) {
        var data=QuotaClient.Read(OtaCore.PathIn(root,"collector.fault.json"),true);
        string reason=QuotaClient.String(data,"reason"),state=QuotaClient.String(data,"state");
        if(reason!="none"&&!ResidentRetry.CanRecover(reason)&&reason!="rpc_protocol_error"&&reason!="resident_session_failed"&&reason!="ownership_mismatch"&&reason!="resource_state_unknown"&&reason!="memory_exceeded")return null;
        if(state!="healthy"&&state!="retry_wait"&&state!="cleanup_wait"&&state!="paused")return null;
        return QuotaPrototype.Obj("reason",reason,"state",state,"consecutive_failures",QuotaClient.Get(data,"consecutive_failures"),"observed_at",QuotaClient.Get(data,"observed_at"),"retry_at",QuotaClient.Get(data,"retry_at"));
    }    /// <summary>读取上次真实任务确认，不存在时保持未知。参数：私有根。返回：确认或null。</summary>
    private static Dictionary<string,object> PollingStatus(string root) {
        var status=QuotaClient.Read(OtaCore.PathIn(root,"ota/polling.json"),true); return status.ContainsKey("version") ? status : null;
    }
    /// <summary>应用领取周期并读回，不运行或启用任务。参数：根、目标配置、任务读取和替换边界。返回：真实周期及安全错误码。</summary>
    public static Dictionary<string,object> ApplyPollingConfiguration(string root, Dictionary<string,object> target, Func<string> read, Action<string> replace) {
        long version=QuotaClient.Integer(QuotaClient.Get(target,"version"),1,9007199254740991);
        int minutes=(int)QuotaClient.Integer(QuotaClient.Get(target,"interval_minutes"),1,1440);
        var status=QuotaPrototype.Obj("version",version,"interval_minutes",null);
        try {
            string before=read();int actual=OtaTasks.PollingMinutes(root,before);status["interval_minutes"]=actual;
            // 更新前留存私有任务定义，失败不宣称期望周期已生效。
            if(actual!=minutes){QuotaClient.Atomic(root,OtaCore.PathIn(root,"ota/polling-before.xml"),before);replace(OtaTasks.WithPollingMinutes(root,before,minutes));}
            actual=OtaTasks.PollingMinutes(root,read());status["interval_minutes"]=actual;
            if(actual!=minutes)throw new InvalidOperationException("ota_polling_readback_failed");
        } catch { status["error"]="ota_polling_apply_failed";try{status["interval_minutes"]=OtaTasks.PollingMinutes(root,read());}catch{} }
        QuotaClient.Atomic(root,OtaCore.PathIn(root,"ota/polling.json"),OtaCore.Json.Serialize(status));return status;
    }
    /// <summary>检查升级器停止请求，不删除暂停标记。参数：根。返回：是否请求退出。</summary>
    public static bool StopRequested(string root) { return File.Exists(OtaCore.PathIn(root, "ota/stop.request")); }
    /// <summary>等待日志绑定的升级器退出，不按进程名处理其他实例。参数：根。返回：无，身份冲突或超时拒绝启动。</summary>
    public static void WaitForUpdater(string root)
    {
        var s = State(root); if (!s.ContainsKey("updater_pid")) { if (StopRequested(root)) throw new InvalidOperationException("ota_recovery_required"); return; }
        try { using (var process = Process.GetProcessById(Convert.ToInt32(s["updater_pid"]))) {
            // PID 创建时间改变说明原实例已经退出；不能把复用该 PID 的新进程当作升级器。
            if (process.StartTime.ToUniversalTime().Ticks != Convert.ToInt64(s["updater_start_ticks"])) { if (StopRequested(root)) throw new InvalidOperationException("ota_recovery_required"); return; }
            if (!String.Equals(process.MainModule.FileName, OtaCore.PathIn(root, "bin/CodexQuotaUpdater.exe"), StringComparison.OrdinalIgnoreCase) && !(OtaBundleSupport.Pinned(root)&&String.Equals(process.MainModule.FileName,OtaCore.PathIn(root,"bin/CodexQuotaBootstrap.exe"),StringComparison.OrdinalIgnoreCase))) throw new InvalidOperationException("ota_updater_identity");
            if (!process.WaitForExit(300000)) throw new InvalidOperationException("ota_updater_busy");
        } } catch (ArgumentException) { }
        if (StopRequested(root)) throw new InvalidOperationException("ota_recovery_required");
    }
    /// <summary>只读健康检查，不读取令牌、不创建身份、不启动官方进程。参数：根。返回：脱敏结果。</summary>
    public static Dictionary<string, object> HealthCheck(string root)
    {
        QuotaClient.CheckPrivate(root); QuotaClient.CheckPrivate(OtaCore.PathIn(root, "bin")); var config = QuotaClient.Read(OtaCore.PathIn(root, "config.json"), false);
        if (String.IsNullOrEmpty(QuotaClient.String(config, "client_id"))) throw new InvalidOperationException("ota_config_identity"); QuotaPrototype.Endpoint(QuotaClient.String(config, "server_url"));
        var s = State(root); if (QuotaClient.String(s, "phase") != "replaced") throw new InvalidOperationException("ota_health_stage");
        var m = OtaCore.Verify(QuotaClient.String(s, "manifest"), QuotaClient.String(s, "signature"), Trust(root), Convert.ToInt64(s["highest_seq"]) - 1, Math.Min(OtaCore.Now(), Convert.ToInt64(OtaCore.Json.Deserialize<Dictionary<string, object>>(QuotaClient.String(s, "manifest"))["expires_at"]) - 1));
        if (OtaCore.Hash(OtaCore.PathIn(root, "bin/CodexQuotaCollector.exe")) != QuotaClient.String(m, "sha256")) throw new InvalidOperationException("ota_health_version");
        if(OtaBundleSupport.Bundle(m)&&OtaCore.Hash(OtaCore.PathIn(root,"bin/CodexQuotaUpdater.exe"))!=QuotaClient.String(m,"updater_sha256"))throw new InvalidOperationException("ota_health_version");
        // 健康子进程只初始化自有空资源边界，不采集、不配对、不读取令牌。
        using (var budget = new ResidentBudget(5)) { if (budget.CpuPercent != 5 || budget.MemoryLimitMiB != 300 || budget.Snapshot().PrivateBytes >= 300L * 1048576) throw new InvalidOperationException("ota_health_resource"); }
        OtaCore.RequireHeldLock(OtaCore.PathIn(root, "ota/upgrade.lock")); OtaCore.RequireHeldLock(OtaCore.PathIn(root, ".collector.lock"));
        if (!StopRequested(root)) throw new InvalidOperationException("ota_health_lock");
        using (var updater = Process.GetProcessById(Convert.ToInt32(s["updater_pid"]))) { if (updater.StartTime.ToUniversalTime().Ticks != Convert.ToInt64(s["updater_start_ticks"]) || !String.Equals(updater.MainModule.FileName, OtaCore.PathIn(root, OtaBundleSupport.Bundle(m)?"bin/CodexQuotaBootstrap.exe":"bin/CodexQuotaUpdater.exe"), StringComparison.OrdinalIgnoreCase)) throw new InvalidOperationException("ota_updater_identity"); }
        return QuotaPrototype.Obj("ok", true, "protocol", m["protocol"], "version", m["version"], "release_seq", m["release_seq"], "local_only", true);
    }
}

/// <summary>固定任务调用的独立领取替换器。参数：--apply、内部--stage或只读健康参数。返回：退出码；双程序交稳定启动器，不采集或重配。</summary>
public static class OtaUpdater
{
    /// <summary>设置阶段并持久化。参数：根、日志和阶段。返回：无。</summary>
    private static void Phase(string root, Dictionary<string, object> state, string phase) { state["phase"] = phase; OtaCore.Save(root, state); OtaClient.Ack(root, state); }
    /// <summary>独立任务单轮联系与执行，不采集额度、不刷新设备在线时间。参数：私有根。返回：无。</summary>
    public static void PollAndApply(string root) {
        QuotaClient.CheckPrivate(root);
        // 每次任务触发只联系一轮；poll锁和upgrade锁沿用原协议，互斥或网络失败交给五分钟后再试。
        OtaClient.Poll(root, QuotaClient.Read(OtaCore.PathIn(root, "config.json"), false), new WindowsOtaEnvironment(), true);
        Apply(root);
    }
    /// <summary>恢复或执行单次替换，持锁期间禁止另一升级。参数：根。返回：无。</summary>
    public static void Apply(string root)
    {
        QuotaClient.CheckPrivate(root); QuotaClient.CheckPrivate(OtaCore.PathIn(root, "bin")); string area = OtaCore.PathIn(root, "ota"); QuotaClient.CheckPrivate(area);
        // 先与领取者使用同一把锁，登录恢复不得删除仍在下载的候选或覆盖正在提交的阶段。
        using (var polling = OtaCore.TryLock(OtaCore.PathIn(root, "ota/poll.lock"))) {
        if (polling == null) return;
        using (var held = OtaCore.TryLock(OtaCore.PathIn(root, "ota/upgrade.lock"))) {
            if (held == null) return;
            var s = OtaClient.State(root); string phase = QuotaClient.String(s, "phase"); if (phase == null) return;
            var rawStateManifest=QuotaClient.String(s,"manifest");
            bool bundle=rawStateManifest!=null&&OtaBundleSupport.Bundle(OtaCore.Json.Deserialize<Dictionary<string,object>>(rawStateManifest));
            if(bundle&&!OtaBundleSupport.IsHost(root))throw new InvalidOperationException("ota_bootstrap_required");
            var self = Process.GetCurrentProcess(); s["updater_pid"] = self.Id; s["updater_start_ticks"] = self.StartTime.ToUniversalTime().Ticks; OtaCore.Save(root, s);
            if (OtaClient.Terminal(phase)) { if (phase == "installed") ValidateInstalled(root); Complete(root, s, delegate { Resume(root, s); }); return; }
            if (phase == "downloading") { string partial = OtaCore.PathIn(root, "ota/candidate.exe"); if (File.Exists(partial)) File.Delete(partial); string partialUpdater=OtaCore.PathIn(root,"ota/updater-candidate.exe");if(File.Exists(partialUpdater))File.Delete(partialUpdater); s["error"] = "download_interrupted"; Phase(root, s, "failed"); return; }
            if (OtaTasks.Access(QuotaClient.String(s, "task_name"), root, false, false) != QuotaClient.String(s, "task_xml") || OtaTasks.Access(QuotaClient.String(s, "updater_task"), root, true, false) != QuotaClient.String(s, "updater_xml")) throw new InvalidOperationException("ota_task_changed");
            var rawManifest = OtaCore.Json.Deserialize<Dictionary<string, object>>(QuotaClient.String(s, "manifest"));
            // 已进入原子替换的本地恢复不能因断电后清单过期失去唯一回滚机会；签名和摘要仍必须通过。
            long verificationTime = Math.Min(OtaCore.Now(), Convert.ToInt64(rawManifest["expires_at"]) - 1);
            var m = OtaCore.Verify(QuotaClient.String(s, "manifest"), QuotaClient.String(s, "signature"), OtaClient.Trust(root), Convert.ToInt64(s["highest_seq"]) - 1, verificationTime);
            if (OtaCore.ExpireVerified(root, s, m, OtaCore.Now())) { OtaClient.Ack(root, s); Finish(root, s); return; }
            string current = OtaCore.PathIn(root, "bin/CodexQuotaCollector.exe"), next = OtaCore.PathIn(root, "ota/candidate.exe"), previous = OtaCore.PathIn(root, "ota/previous.exe"), stop = OtaCore.PathIn(root, "ota/stop.request"); string hash = QuotaClient.String(m, "sha256");
            QuotaClient.Atomic(root, stop, QuotaClient.String(s, "job_id"));
            // 只等待已有生命周期锁；不终止任何按名称发现的未知进程。
            FileStream lifecycle = null; DateTime deadline = DateTime.UtcNow.AddMinutes(5);
            while (lifecycle == null) { try { lifecycle = new FileStream(OtaCore.PathIn(root, ".collector.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None); } catch (IOException) { if (DateTime.UtcNow >= deadline) { s["error"] = "stop_timeout"; Phase(root, s, "failed"); File.Delete(stop); return; } Thread.Sleep(250); } }
            using (lifecycle) {
                if(bundle)OtaBundleTransaction.Run(root,s,m,
                    delegate {return OtaCore.RunHealth(current,root)&&OtaCore.RunHealth(OtaCore.PathIn(root,"bin/CodexQuotaUpdater.exe"),root);},
                    delegate(string value){Phase(root,s,value);},delegate(string point){},
                    delegate {if(OtaTasks.Access(QuotaClient.String(s,"task_name"),root,false,false)!=QuotaClient.String(s,"task_xml")||OtaTasks.Access(QuotaClient.String(s,"updater_task"),root,true,false)!=QuotaClient.String(s,"updater_xml"))throw new InvalidOperationException("ota_task_changed");});
                else OtaTransaction.Run(root, s, hash,
                    delegate { return OtaCore.RunHealth(current, root); },
                    delegate(string value) { Phase(root, s, value); }, delegate(string point) { },
                    delegate { if (OtaTasks.Access(QuotaClient.String(s, "task_name"), root, false, false) != QuotaClient.String(s, "task_xml") || OtaTasks.Access(QuotaClient.String(s, "updater_task"), root, true, false) != QuotaClient.String(s, "updater_xml")) throw new InvalidOperationException("ota_task_changed"); });
            }
            Complete(root, s, delegate { Resume(root, s); });
        }
        }
    }
    /// <summary>验证已安装状态及固定信任根，允许已过期安装记录恢复但不接受新发布。参数：根。返回：无，摘要或签名冲突抛出异常。</summary>
    public static void ValidateInstalled(string root)
    {
        var state = OtaClient.State(root); if (QuotaClient.String(state, "phase") != "installed") throw new InvalidOperationException("ota_repair_stage");
        var raw = OtaCore.Json.Deserialize<Dictionary<string, object>>(QuotaClient.String(state, "manifest"));
        var manifest = OtaCore.Verify(QuotaClient.String(state, "manifest"), QuotaClient.String(state, "signature"), OtaClient.Trust(root), Convert.ToInt64(state["highest_seq"]) - 1, Math.Min(OtaCore.Now(), Convert.ToInt64(raw["expires_at"]) - 1));
        if (OtaCore.Hash(OtaCore.PathIn(root, "bin/CodexQuotaCollector.exe")) != QuotaClient.String(manifest, "sha256")) throw new InvalidOperationException("ota_current_conflict");
        if(OtaBundleSupport.Bundle(manifest)&&OtaCore.Hash(OtaCore.PathIn(root,"bin/CodexQuotaUpdater.exe"))!=QuotaClient.String(manifest,"updater_sha256"))throw new InvalidOperationException("ota_current_conflict");
    }
    /// <summary>完成安装收尾并恢复任务，记录准确步骤。参数：根、状态和任务恢复边界。返回：无；安全冲突仍抛出并保留现场。</summary>
    internal static void Complete(string root, Dictionary<string, object> state, Action resume)
    {
        state["recovery_step"] = "cleanup"; OtaCore.Save(root, state);
        Finish(root, state);
        state["recovery_step"] = "resume"; OtaCore.Save(root, state);
        resume();
        state["recovery_step"] = "completed";
        if (QuotaClient.String(state, "error") == "recovery_required") state["error"] = null;
        OtaCore.Save(root, state);
    }
    /// <summary>最终阶段至多请求一次原来运行的任务，保持暂停与禁用。参数：根及日志。返回：无。</summary>
    private static void Resume(string root, Dictionary<string, object> state)
    {
        if (!OtaClient.Terminal(QuotaClient.String(state, "phase")) || QuotaClient.String(state, "phase") == "failed" || Object.Equals(QuotaClient.Get(state, "resume_attempted"), true)) return;
        if (Object.Equals(QuotaClient.Get(state, "recover"), true) && QuotaClient.String(state, "phase") == "installed") {
            string taskName = QuotaClient.String(state, "task_name");
            string xml = OtaTasks.Access(taskName, root, false, false);
            if (xml != QuotaClient.String(state, "task_xml")) throw new InvalidOperationException("ota_task_changed");
            bool recovered;
            using (var held = OtaCore.TryLock(OtaCore.PathIn(root, ".collector.lock"))) {
                if (held == null) throw new InvalidOperationException("ota_recovery_collector_busy");
                recovered = RecoverPause(root, state, xml, delegate { VerifyRecoveryProcesses(root); });
            }
            if (recovered) {
                // 启动请求仍绑定冻结XML；不修改Enabled，也不使用--resume绕过新产生的暂停。
                if (OtaTasks.Access(taskName, root, false, false) != xml || File.Exists(OtaCore.PathIn(root, "resident.paused.json"))) throw new InvalidOperationException("ota_task_changed");
                state["resume_attempted"] = true; OtaCore.Save(root, state); OtaTasks.Access(taskName, root, false, true);
                return;
            }
        }
        if (Object.Equals(QuotaClient.Get(state, "was_running"), true) && !Object.Equals(QuotaClient.Get(state, "was_paused"), true) && !File.Exists(OtaCore.PathIn(root, "resident.paused.json"))) {
            if (OtaTasks.Access(QuotaClient.String(state, "task_name"), root, false, false) != QuotaClient.String(state, "task_xml")) throw new InvalidOperationException("ota_task_changed");
            state["resume_attempted"] = true; OtaCore.Save(root, state); OtaTasks.Access(QuotaClient.String(state, "task_name"), root, false, true);
        }
    }
    /// <summary>在生命周期锁内核验并备份恢复故障暂停。参数：根、已安装状态、冻结任务XML、进程核验边界。返回：是否允许启动，禁用任务永不恢复。</summary>
    public static bool RecoverPause(string root, Dictionary<string, object> state, string taskXml, Action verifyProcesses) {
        OtaCore.RequireHeldLock(OtaCore.PathIn(root, ".collector.lock"));
        if (!Object.Equals(QuotaClient.Get(state, "recover"), true) || QuotaClient.String(state, "phase") != "installed") return false;
        var doc = WindowsQuotaTaskStore.Parse(taskXml);
        var enabled = doc.SelectSingleNode("/*[local-name()='Task']/*[local-name()='Settings']/*[local-name()='Enabled']");
        if (enabled != null && enabled.InnerText == "false") { state["recovery_result"] = "disabled_preserved"; OtaCore.Save(root, state); return false; }
        string pause = OtaCore.PathIn(root, "resident.paused.json"), id = QuotaClient.String(state, "job_id"); Guid parsed;
        if (!Guid.TryParseExact(id, "D", out parsed)) throw new InvalidOperationException("ota_job_mismatch");
        string backup = OtaCore.PathIn(root, "ota/pause-before-" + id + ".json");
        if (!File.Exists(pause)) {
            // 清暂停后断电只允许同一备份摘要恢复，不把原本无暂停的停止任务当作故障启动。
            if (File.Exists(backup) && OtaCore.Hash(backup) == QuotaClient.String(state, "pause_hash")) { verifyProcesses(); return true; }
            return false;
        }
        string expectedHash = QuotaClient.String(state, "pause_hash");
        if (expectedHash == null || OtaCore.Hash(pause) != expectedHash) throw new InvalidOperationException("ota_recovery_pause_changed");
        string reason = QuotaClient.String(QuotaClient.Read(pause, false), "reason");
        bool known = ResidentRetry.CanRecover(reason) || reason == "process_tree_cleanup_failed" || reason == "ownership_mismatch"
            || reason == "resident_session_faulted" || reason == "rpc_protocol_error" || reason == "memory_exceeded" || reason == "resource_state_unknown" || reason == "resident_session_failed";
        if (!known) throw new InvalidOperationException("ota_recovery_pause_unknown");
        // 旧版只记录清理失败，无法证明旧树已退出；仅进程回收已确认而线程收尾失败才允许远程恢复。
        if (reason == "process_tree_cleanup_failed" && !System.Text.RegularExpressions.Regex.IsMatch(
            QuotaClient.String(QuotaClient.Read(pause, false), "cleanup_details") ?? "", @"(?:^|\s)process_confirmed=1(?:\s|$)"))
            throw new InvalidOperationException("ota_recovery_cleanup_unconfirmed");
        verifyProcesses();
        if (OtaCore.Hash(pause) != expectedHash) throw new InvalidOperationException("ota_recovery_pause_changed");
        if (File.Exists(backup)) { if (OtaCore.Hash(backup) != expectedHash) throw new InvalidOperationException("ota_recovery_backup_conflict"); }
        else File.Copy(pause, backup, false);
        File.Delete(pause); state["recovery_result"] = "fault_pause_cleared"; OtaCore.Save(root, state); return true;
    }

    /// <summary>执行不替换程序的独立恢复指令并幂等记录。参数：私有根、指令、已核验任务边界及进程检查。返回：脱敏执行结果，启动请求不等同于成功上报。</summary>
    public static Dictionary<string,object> RestoreCollector(string root, Dictionary<string,object> command, IOtaEnvironment environment, Action verifyProcesses) {
        string id=QuotaClient.String(command,"command_id"); Guid parsed;
        if(!Guid.TryParseExact(id,"D",out parsed))throw new InvalidOperationException("bad_recovery_command");
        string journal=OtaCore.PathIn(root,"ota/recovery-"+id+".json");
        if(File.Exists(journal))return QuotaClient.Read(journal,false);
        var result=QuotaPrototype.Obj("command_id",id,"state","failed","error","interrupted");
        bool start=false;string frozenXml=null;
        using(var upgrade=OtaCore.TryLock(OtaCore.PathIn(root,"ota/upgrade.lock"))) {
            if(upgrade==null)throw new InvalidOperationException("ota_recovery_busy");
            using(var held=OtaCore.TryLock(OtaCore.PathIn(root,".collector.lock"))) {
                if(held==null)throw new InvalidOperationException("ota_recovery_busy");
                try {
                    var config=QuotaClient.Read(OtaCore.PathIn(root,"config.json"),false);
                    if(QuotaClient.String(command,"client_id")!=QuotaClient.String(config,"client_id"))throw new InvalidOperationException("collector_changed");
                    if(QuotaClient.Integer(QuotaClient.Get(command,"expires_at"),0,253402300799L)<=OtaCore.Now())throw new InvalidOperationException("command_expired");
                    string digest=QuotaClient.String(command,"sha256");
                    if(digest==null||digest!=OtaCore.Hash(OtaCore.PathIn(root,"bin/CodexQuotaCollector.exe")))throw new InvalidOperationException("collector_changed");
                    string name=QuotaClient.String(config,"task_name")??"CodexQuotaMonitor";
                    string xml=environment.Task(name,root,false,false);frozenXml=xml;
                    var doc=WindowsQuotaTaskStore.Parse(xml);
                    var enabled=doc.SelectSingleNode("/*[local-name()='Task']/*[local-name()='Settings']/*[local-name()='Enabled']");
                    string pause=OtaCore.PathIn(root,"resident.paused.json");
                    if(enabled!=null&&enabled.InnerText=="false") {result["state"]="disabled_preserved";result["error"]=null;}
                    else if(!File.Exists(pause)) {result["state"]="not_paused";result["error"]=null;}
                    else {
                        var data=QuotaClient.Read(pause,false);string reason=QuotaClient.String(data,"reason");
                        bool fault=ResidentRetry.CanRecover(reason)||reason=="process_tree_cleanup_failed"||reason=="resident_session_failed"||reason=="rpc_protocol_error"||reason=="memory_exceeded"||reason=="resource_state_unknown"||reason=="resident_session_faulted";
                        if(!fault)throw new InvalidOperationException("pause_unknown");
                        string hash=OtaCore.Hash(pause);
                        // 旧暂停没有进程证明时重新检查当前同用户进程，未知或残留一律拒绝，不按名称终止。
                        verifyProcesses();
                        if(environment.Task(name,root,false,false)!=xml)throw new InvalidOperationException("task_changed");
                        if(OtaCore.Hash(pause)!=hash)throw new InvalidOperationException("pause_changed");
                        if(OtaCore.Hash(OtaCore.PathIn(root,"bin/CodexQuotaCollector.exe"))!=digest)throw new InvalidOperationException("collector_changed");
                        string backup=OtaCore.PathIn(root,"ota/recovery-pause-"+id+".json");
                        if(File.Exists(backup))throw new InvalidOperationException("pause_changed");
                        File.Copy(pause,backup,false);
                        // 写入中断结果后才清标记；断电重放只回传结果，不重复启动或覆盖新暂停。
                        QuotaClient.Atomic(root,journal,OtaCore.Json.Serialize(result));
                        File.Delete(pause);
                        start=true;result["state"]="start_requested";result["error"]=null;
                    }
                } catch(Exception error) {
                    string code=error.Message;
                    if(code.StartsWith("ota_recovery_process",StringComparison.Ordinal))code="process_busy";
                    if(code!="process_busy"&&code!="pause_unknown"&&code!="pause_changed"&&code!="task_changed"&&code!="collector_changed"&&code!="command_expired")code="recovery_check_failed";
                    result["state"]="failed";result["error"]=code;
                }
                QuotaClient.Atomic(root,journal,OtaCore.Json.Serialize(result));
            }
            if(start) {
                try {
                    var config=QuotaClient.Read(OtaCore.PathIn(root,"config.json"),false);
                    string name=QuotaClient.String(config,"task_name")??"CodexQuotaMonitor";
                    if(environment.Task(name,root,false,false)!=frozenXml||File.Exists(OtaCore.PathIn(root,"resident.paused.json")))throw new InvalidOperationException("task_changed");
                    environment.Task(name,root,false,true);
                } catch {result["state"]="failed";result["error"]="recovery_check_failed";QuotaClient.Atomic(root,journal,OtaCore.Json.Serialize(result));}
            }
        }
        return result;
    }

    /// <summary>识别MSIX官方桌面应用直接托管的独立会话。参数：进程路径、父PID及子进程创建时间。返回：是否可证明属于桌面应用，未知返回false。</summary>
    private static bool IsDesktopSession(string path, uint parentId, string created) {
        try {
            string apps=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),"WindowsApps")+Path.DirectorySeparatorChar;
            if(String.IsNullOrEmpty(path)||!path.StartsWith(apps+"OpenAI.Codex_",StringComparison.OrdinalIgnoreCase))return false;
            string directory=Path.GetDirectoryName(path);
            if(!String.Equals(Path.GetFileName(directory),"resources",StringComparison.OrdinalIgnoreCase))return false;
            string parentPath=Path.Combine(Path.GetDirectoryName(directory),"ChatGPT.exe");
            using(var parent=Process.GetProcessById((int)parentId)) {
                // 限定受保护包内的直接桌面父进程，并防止父PID已复用。
                return String.Equals(parent.MainModule.FileName,parentPath,StringComparison.OrdinalIgnoreCase)
                    &&parent.StartTime.ToUniversalTime()<=System.Management.ManagementDateTimeConverter.ToDateTime(created).ToUniversalTime();
            }
        } catch {return false;}
    }
    /// <summary>仅核验当前安装采集器，不扫描或操作其他官方会话。参数：私有根。返回：无；当前采集器仍运行或身份未知时拒绝恢复。</summary>
    internal static void VerifyRecoveryProcesses(string root) {
        string expected=OtaCore.PathIn(root,"bin/CodexQuotaCollector.exe");
        using(var search=new System.Management.ManagementObjectSearcher("SELECT ProcessId,ExecutablePath FROM Win32_Process WHERE Name='CodexQuotaCollector.exe'"))
        using(var rows=search.Get()) {
            foreach(System.Management.ManagementObject row in rows) using(row) {
                if(Convert.ToUInt32(row["ProcessId"])==(uint)Process.GetCurrentProcess().Id)continue;
                string path=Convert.ToString(row["ExecutablePath"]);
                // 无法读取路径时不能证明不是当前安装实例；生命周期锁仍由调用方持有。
                if(String.IsNullOrEmpty(path)||String.Equals(path,expected,StringComparison.OrdinalIgnoreCase))
                    throw new InvalidOperationException("ota_recovery_collector_busy");
            }
        }
    }    /// <summary>幂等清理最终阶段的自有停止标记与旧包。参数：根及日志。返回：无。</summary>
    private static void Finish(string root, Dictionary<string, object> state)
    {
        // 每次根据本轮真实清理结果重算，避免上一轮共享冲突标记永远阻止后续领取。
        state["cleanup_deferred"]=false;
        string stop = OtaCore.PathIn(root, "ota/stop.request"), previous = OtaCore.PathIn(root, "ota/previous.exe");
        if (File.Exists(stop)) { if (File.ReadAllText(stop) != QuotaClient.String(state, "job_id")) throw new InvalidOperationException("ota_stop_conflict"); File.Delete(stop); }
        if (QuotaClient.String(state, "phase") == "installed" && File.Exists(previous)) {
            if (OtaCore.Hash(previous) != QuotaClient.String(state, "previous_hash")) throw new InvalidOperationException("ota_previous_conflict");
            // 旧映像可能已释放生命周期锁但尚未关闭文件句柄；仅共享冲突延后清理，不阻止已安装程序恢复。摘要冲突和其他IO错误仍拒绝。
            try { File.Delete(previous); state["cleanup_deferred"] = false; }
            catch (IOException error) { int code = error.HResult & 65535; if (code != 32 && code != 33) throw; state["cleanup_deferred"] = true; }
        }
        string previousUpdater=OtaCore.PathIn(root,"ota/updater-previous.exe");
        if(QuotaClient.String(state,"phase")=="installed"&&File.Exists(previousUpdater)){
            if(OtaCore.Hash(previousUpdater)!=QuotaClient.String(state,"previous_updater_hash"))throw new InvalidOperationException("ota_previous_conflict");
            try{File.Delete(previousUpdater);}catch(IOException error){int code=error.HResult&65535;if(code!=32&&code!=33)throw;state["cleanup_deferred"]=true;}
        }
        if (QuotaClient.String(state, "error") == "manifest_expired") {
            string updaterCandidate=OtaCore.PathIn(root,"ota/updater-candidate.exe");
            if(File.Exists(updaterCandidate)){
                var m=OtaCore.Json.Deserialize<Dictionary<string,object>>(QuotaClient.String(state,"manifest"));
                if(OtaCore.Hash(updaterCandidate)!=QuotaClient.String(m,"updater_sha256"))throw new InvalidOperationException("ota_artifact_conflict");File.Delete(updaterCandidate);
            } string candidate = OtaCore.PathIn(root, "ota/candidate.exe"); if (File.Exists(candidate)) { var manifest = OtaCore.Json.Deserialize<Dictionary<string, object>>(QuotaClient.String(state, "manifest")); if (OtaCore.Hash(candidate) != QuotaClient.String(manifest, "sha256")) throw new InvalidOperationException("ota_artifact_conflict"); File.Delete(candidate); } }
    }
    /// <summary>保存固定错误码和恢复证据，不输出凭据。参数：根与异常。返回：无。</summary>
    public static void RecordFailure(string root,Exception error){
        try { var state=OtaClient.State(root);if(state.ContainsKey("job_id")){state["error"]="recovery_required";
            string reason=error is InvalidOperationException?error.Message:"ota_recovery_failed";
            if(!System.Text.RegularExpressions.Regex.IsMatch(reason,"^[a-z_]{1,64}$"))reason="ota_recovery_failed";
            state["recovery_reason"]=reason;state["recovery_error_type"]=error.GetType().Name;state["recovery_error_code"]=error.HResult&65535;OtaCore.Save(root,state);OtaClient.Ack(root,state);}
        }catch{}
    }
    /// <summary>独立无窗口入口及只读健康检查。参数：固定动作，健康根须为本机程序根。返回：零成功，75交接稳定启动器。</summary>
    public static int Main(string[] args){
        string root=Directory.GetParent(AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\')).FullName;
        try {
            if(args.Length==3&&args[0]=="--ota-health-check"&&args[1]=="--root"&&String.Equals(Path.GetFullPath(args[2]),root,StringComparison.OrdinalIgnoreCase)){OtaClient.HealthCheck(root);return 0;}
            if(args.Length!=1||(args[0]!="--apply"&&args[0]!="--stage"))return 2;
            Process.GetCurrentProcess().PriorityClass=ProcessPriorityClass.Idle;
            if(args[0]=="--stage"){
                if(!OtaBundleSupport.Enabled(root))return 2;
                using(var stage=OtaCore.TryLock(OtaCore.PathIn(root,"ota/stage.lock"))){
                    if(stage==null)return 0;
                    var self=Process.GetCurrentProcess();
                    QuotaClient.Atomic(root,OtaCore.PathIn(root,"ota/stage-process.json"),OtaCore.Json.Serialize(QuotaPrototype.Obj("pid",self.Id,"ticks",self.StartTime.ToUniversalTime().Ticks)));
                    OtaClient.Poll(root,QuotaClient.Read(OtaCore.PathIn(root,"config.json"),false),new WindowsOtaEnvironment(),true);return 0;
                }
            }
            OtaClient.Poll(root,QuotaClient.Read(OtaCore.PathIn(root,"config.json"),false),new WindowsOtaEnvironment(),true);
            var state=OtaClient.State(root);string raw=QuotaClient.String(state,"manifest");
            if(raw!=null&&OtaBundleSupport.Bundle(OtaCore.Json.Deserialize<Dictionary<string,object>>(raw)))return 75;
            Apply(root);return 0;
        }catch(Exception error){RecordFailure(root,error);return 1;}
    }
}
