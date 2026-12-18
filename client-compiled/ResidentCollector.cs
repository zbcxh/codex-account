using System;
using System.Collections.Generic;
using System.IO;
using System.Threading;
using System.Web.Script.Serialization;

/// <summary>常驻内部调度器，不将旧任务重复触发器当实际周期。参数：初始实际分钟数。返回：可读回的内存定时状态。</summary>
public sealed class ResidentTaskStore : IQuotaTaskStore
{
    private int minutes;
    private readonly string stateRoot;
    /// <summary>建立内部定时器。参数：一至一千四百四十分钟。返回：调度器。</summary>
    public ResidentTaskStore(int minutes) { SetMinutes(null, null, minutes); }
    /// <summary>恢复可持久读回的内部定时器。参数：实际分钟数与设备根。返回：调度器。</summary>
    public ResidentTaskStore(int minutes, string stateRoot) { this.stateRoot = stateRoot; SetMinutes(null, null, minutes); }
    /// <summary>读取本实例实际采用的等待周期。参数：兼容根目录和配置，均不访问。返回：实际分钟。</summary>
    public QuotaTaskSnapshot Read(string root, Dictionary<string, object> config) { return new QuotaTaskSnapshot { Minutes = minutes }; }
    /// <summary>仅调整内部等待周期，不修改 Windows 任务。参数：兼容根目录、配置及新分钟数。返回：无。</summary>
    public void SetMinutes(string root, Dictionary<string, object> config, int minutes) {
        if (minutes < 1 || minutes > 1440) throw new InvalidOperationException("invalid_task_interval");
        // 只有持久化成功才切换本实例周期，避免重启后使用旧周期却回报新确认。
        if (stateRoot != null) QuotaClient.Atomic(stateRoot, QuotaClient.Fence(stateRoot, Path.Combine(stateRoot, "resident.schedule.json")), new JavaScriptSerializer().Serialize(QuotaPrototype.Obj("interval_minutes", minutes)));
        this.minutes = minutes;
    }
}

/// <summary>限定冷启动重试次数与等待。参数：失败计数。返回：固定退避预算。</summary>
public static class ResidentRetry
{
    /// <summary>取得五、十五、三十分钟退避。参数：一至三次连续失败。返回：毫秒。</summary>
    public static int DelayMilliseconds(int failures) {
        if (failures < 1 || failures > 3) throw new InvalidOperationException("invalid_retry_count");
        return new[] { 300000, 900000, 1800000 }[failures - 1];
    }

    /// <summary>识别允许自动恢复的登录态和会话错误。参数：当前错误或旧版暂停原因。返回：是否允许低频重试。</summary>
    internal static bool CanRecover(string reason) {
        // 只迁移明确的故障暂停；人为暂停及未知原因保留。
        return reason == "account_unavailable" || reason == "rpc_error" || reason == "rpc_timeout" || reason == "rpc_closed" || reason == "process_tree_cleanup_failed";
    }
}

/// <summary>常驻生命周期与可靠上报编排。参数：已有设备目录、本机程序与资源选择。返回：脱敏退出状态。</summary>
public static class ResidentCollector
{
    /// <summary>运行正式常驻模式，只有显式入口才会创建会话。参数：已有状态、官方路径、CPU百分比、恢复标记与停止事件。返回：退出状态。</summary>
    public static Dictionary<string, object> Run(string root, string codex, int cpuPercent, bool resume, WaitHandle stop) {
        return RunCore(root, cpuPercent, resume, stop,
            delegate(ResidentBudget budget) {
                var config = QuotaClient.Read(QuotaClient.Fence(root, Path.Combine(root, "config.json")), false);
                string exe = QuotaPrototype.ResolveCodex(codex ?? QuotaClient.String(config, "codex_path"));
                return new ResidentSession(exe, budget, 120000, 60000, 30000);
            }, delegate(WaitHandle[] events, int milliseconds) { return WaitWithOta(root, events, milliseconds); }, Int32.MaxValue);
    }
    /// <summary>分片检查本机升级退出请求，不增加网络或RPC频率。参数：私有根、停止及故障事件、总等待毫秒。返回：事件索引或超时；升级请求映射为停止。</summary>
    private static int WaitWithOta(string root, WaitHandle[] events, int milliseconds) {
        int remaining = milliseconds;
        while (remaining > 0) {
            if (OtaClient.StopRequested(root)) return 0;
            int slice = Math.Min(remaining, 1000), next = WaitHandle.WaitAny(events, slice);
            if (next != WaitHandle.WaitTimeout) return next;
            remaining -= slice;
        }
        return WaitHandle.WaitTimeout;
    }
    /// <summary>执行可替换会话与等待边界的状态机；测试不能通过命令行替换正式参数。参数：根、CPU、恢复、停止、会话工厂、等待器与轮数。返回：退出状态。</summary>
    internal static Dictionary<string, object> RunCore(string root, int cpuPercent, bool resume, WaitHandle stop, Func<ResidentBudget, IResidentSession> create, Func<WaitHandle[], int, int> wait, int maxSamples) {
        if (cpuPercent < 1 || cpuPercent > 10) throw new InvalidOperationException("invalid_cpu_percent");
        root = Path.GetFullPath(root).TrimEnd('\\'); QuotaClient.Fence(root, root);
        if (!Directory.Exists(root)) throw new InvalidOperationException("state_directory_missing"); QuotaClient.CheckPrivate(root);
        FileStream held;
        try { held = new FileStream(QuotaClient.Fence(root, Path.Combine(root, ".collector.lock")), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None); }
        catch (IOException) { return QuotaPrototype.Obj("ok", true, "skipped", "collector_busy", "exit_code", 0); }
        using (held) {
            string paused = QuotaClient.Fence(root, Path.Combine(root, "resident.paused.json"));
            if (File.Exists(paused)) {
                // 兼容旧版因 RPC 故障写入的暂停标记，只有持有生命周期锁的常驻入口可以迁移。
                if (!resume && !ResidentRetry.CanRecover(QuotaClient.String(QuotaClient.Read(paused, false), "reason")))
                    return QuotaPrototype.Obj("ok", false, "error", "resident_paused", "exit_code", 2);
                if (!resume && QuotaClient.String(QuotaClient.Read(paused,false),"reason")=="process_tree_cleanup_failed") OtaUpdater.VerifyRecoveryProcesses(root);
                File.Copy(paused, QuotaClient.Fence(root, Path.Combine(root,"resident.pause-backup-"+Guid.NewGuid().ToString("N")+".json")), false);
                File.Delete(paused);
            }
            var config = QuotaClient.Read(QuotaClient.Fence(root, Path.Combine(root, "config.json")), false);
            // 第一次启动即明确采用内部周期；缺失实际字段时兼容五分钟，不伪称期望值已应用。
            object interval; int minutes = config.TryGetValue("reporting_interval_minutes", out interval) ? (int)QuotaClient.Integer(interval, 1, 1440) : 5;
            string schedule = QuotaClient.Fence(root, Path.Combine(root, "resident.schedule.json"));
            if (File.Exists(schedule)) minutes = (int)QuotaClient.Integer(QuotaClient.Get(QuotaClient.Read(schedule, false), "interval_minutes"), 1, 1440);
            var timer = new ResidentTaskStore(minutes, root); int failures = 0, samples = 0;
            using (var budget = new ResidentBudget(cpuPercent)) {
                while (!stop.WaitOne(0) && !OtaClient.StopRequested(root)) {
                    bool goodSession = false;
                    try {
                        var session = create(budget);
                        Exception primary = null;
                        try {
                            while (!stop.WaitOne(0) && !OtaClient.StopRequested(root)) {
                                var report = session.Collect(); goodSession = true;
                                // 网络及可靠队列失败不销毁健康官方会话；下一次只按正常周期重试，不进行紧循环。
                                try { QuotaClient.RunCollected(root, report, timer); }
                                catch { QuotaClient.Log(root, "resident_report_failed"); }
                                WriteFault(root,"none",0,"healthy",0);
                                samples++; if (samples >= maxSamples) return QuotaPrototype.Obj("ok", true, "samples", samples, "exit_code", 0);
                                int next = wait(new[] { stop, session.Faulted }, checked(timer.Read(root, config).Minutes * 60000));
                                if (OtaClient.StopRequested(root)) return QuotaPrototype.Obj("ok", true, "stopped", true, "exit_code", 0);
                                if (next == 0) return QuotaPrototype.Obj("ok", true, "stopped", true, "exit_code", 0);
                                if (next == 1) throw new InvalidOperationException("resident_session_faulted");
                                // 必须健康度过完整正常等待周期才清零；一次短暂成功不能掩盖反复冷启动故障。
                                failures = 0;
                            }
                        }
                        catch (Exception error) { primary = error; throw; }
                        finally {
                            // 显式合并异常，防止 IDisposable 的清理错误覆盖账号切换或 RPC 的原始诊断。
                            try { session.Dispose(); }
                            catch (Exception cleanup) { throw new ResidentCleanupException(primary, "cleanup_stage=collector", cleanup); }
                        }
                    } catch (Exception error) {
                        failures = Math.Min(failures + 1, 3);
                        string code = error is InvalidOperationException ? error.Message : "resident_session_failed";
                        if (code.Length > 64 || !System.Text.RegularExpressions.Regex.IsMatch(code, "^[a-z_]+$")) code = "resident_session_failed";
                        var rpc = error as QuotaRpcException;
                        var cleanupFailure = error as ResidentCleanupException;
                        QuotaClient.Log(root, cleanupFailure != null ? code + " " + cleanupFailure.LogDetails : rpc == null ? code : code + " " + rpc.LogDetails);
                        if (code == "process_tree_cleanup_failed") {
                            // 仅线程收尾失败且已确认旧进程树退出时，按原退避预算有限重试。
                            if (cleanupFailure != null && (cleanupFailure.ProcessConfirmed || cleanupFailure.RetryCleanup != null)) {
                                // 未确认退出时只重试原会话清理，禁止创建新树；每轮固定上限三十分钟，停止请求仍可打断。
                                bool cleaned=cleanupFailure.RetryCleanup == null && cleanupFailure.ProcessConfirmed;
                                while (!cleaned) {
                                    WriteFault(root, code, failures, "cleanup_wait", 1800);
                                    if (wait(new[] { stop }, 1800000) == 0) return QuotaPrototype.Obj("ok",true,"stopped",true,"exit_code",0);
                                    try {cleanupFailure.RetryCleanup();cleaned=true;} catch {QuotaClient.Log(root,"owned_cleanup_retry_failed");}
                                }
                                WriteFault(root, code, failures, "retry_wait", ResidentRetry.DelayMilliseconds(failures)/1000);
                                if (wait(new[] { stop }, ResidentRetry.DelayMilliseconds(failures)) == 0)
                                    return QuotaPrototype.Obj("ok", true, "stopped", true, "exit_code", 0);
                                continue;
                            }
                            // 清理未知不属于可重试故障，立即暂停以免旧树与新树叠加。
                            QuotaClient.Atomic(root, paused, new JavaScriptSerializer().Serialize(QuotaPrototype.Obj("reason", code, "consecutive_failures", failures, "cleanup_details", cleanupFailure == null ? "unavailable" : cleanupFailure.LogDetails)));
                            return QuotaPrototype.Obj("ok", false, "error", "resident_paused", "exit_code", 2);
                        }
                        bool protocolError = rpc != null && rpc.IsProtocolError;
                        bool retryable=ResidentRetry.CanRecover(code)||protocolError||code=="resident_session_failed"||code=="resident_session_faulted"||code=="resource_state_unknown"||code=="memory_exceeded"||code=="ownership_mismatch";
                        bool shouldPause = failures == 3 && !retryable;
                        if (shouldPause) {
                            // 协议故障单独标记，避免下次启动按旧版通用 RPC 暂停自动恢复。
                            string reason = protocolError ? "rpc_protocol_error" : code;
                            QuotaClient.Atomic(root, paused, new JavaScriptSerializer().Serialize(QuotaPrototype.Obj("reason", reason, "consecutive_failures", failures)));
                        }
                        WriteFault(root, protocolError ? "rpc_protocol_error" : code, failures, shouldPause ? "paused" : "retry_wait", ResidentRetry.DelayMilliseconds(failures)/1000);
                        if (wait(new[] { stop }, ResidentRetry.DelayMilliseconds(failures)) == 0) return QuotaPrototype.Obj("ok", true, "stopped", true, "exit_code", 0);
                        if (shouldPause) return QuotaPrototype.Obj("ok", false, "error", "resident_paused", "exit_code", 2);
                    }
                    // 正常停止不会被当作启动失败；会话已回收后才允许下次冷启动。
                    if (goodSession && stop.WaitOne(0)) break;
                }
            }
            return QuotaPrototype.Obj("ok", true, "stopped", true, "exit_code", 0);
        }
    }
    /// <summary>持久化固定故障状态供独立升级器上传，不记录异常正文或刷新额度心跳。参数：根、固定原因、失败计数、状态及退避秒。返回：无。</summary>
    internal static void WriteFault(string root,string reason,int failures,string state,int seconds) {
        if(!System.Text.RegularExpressions.Regex.IsMatch(reason,"^[a-z_]{1,64}$"))reason="resident_session_failed";
        try {QuotaClient.Atomic(root,QuotaClient.Fence(root,Path.Combine(root,"collector.fault.json")),new JavaScriptSerializer().Serialize(QuotaPrototype.Obj("reason",reason,"state",state,"consecutive_failures",failures,"observed_at",OtaCore.Now(),"retry_at",OtaCore.Now()+seconds)));}catch {QuotaClient.Log(root,"fault_status_write_failed");}
    }
}
