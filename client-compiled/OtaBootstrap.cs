using System;
using System.IO;
using System.Diagnostics;
using System.Collections.Generic;

/// <summary>核验首次手动固定的启动器和自更新能力。参数：设备私有根。返回：能力或固定程序身份。</summary>
public static class OtaBundleSupport
{
    /// <summary>核验固定启动器文件摘要。参数：根。返回：是否已经完整人工安装；不联网。</summary>
    public static bool Pinned(string root){
        try { var pin=QuotaClient.Read(OtaCore.PathIn(root,"ota/bootstrap.json"),true);
            return Object.Equals(QuotaClient.Get(pin,"protocol"),2) && OtaCore.Hash(OtaCore.PathIn(root,"bin/CodexQuotaBootstrap.exe"))==QuotaClient.String(pin,"sha256");
        }catch{return false;}
    }
    /// <summary>核验同用户任务动作指向固定启动器。参数：根。返回：是否可上报双程序能力。</summary>
    public static bool Enabled(string root){
        if(!Pinned(root))return false;
        try { var config=QuotaClient.Read(OtaCore.PathIn(root,"config.json"),false);
            string xml=OtaTasks.Access((QuotaClient.String(config,"task_name")??"CodexQuotaMonitor")+"-OTA",root,true,false);
            var command=WindowsQuotaTaskStore.Parse(xml).SelectSingleNode("/*[local-name()='Task']/*[local-name()='Actions']/*[local-name()='Exec']/*[local-name()='Command']");
            return command!=null&&String.Equals(command.InnerText,OtaCore.PathIn(root,"bin/CodexQuotaBootstrap.exe"),StringComparison.OrdinalIgnoreCase);
        }catch{return false;}
    }
    /// <summary>返回已验证双程序清单对应的升级器文件描述。参数：完整双程序清单。返回：下载原语使用的摘要和大小。</summary>
    public static Dictionary<string,object> UpdaterArtifact(Dictionary<string,object> manifest){return QuotaPrototype.Obj("sha256",manifest["updater_sha256"],"size",manifest["updater_size"]);}
    /// <summary>判断签名清单协议是否为双程序。参数：清单。返回：协议2标记。</summary>
    public static bool Bundle(Dictionary<string,object> manifest){return Object.Equals(QuotaClient.Get(manifest,"protocol"),2);}
    /// <summary>判断当前进程是否为私有根的固定启动器。参数：根。返回：真实文件身份匹配。</summary>
    public static bool IsHost(string root){return Pinned(root)&&String.Equals(Process.GetCurrentProcess().MainModule.FileName,OtaCore.PathIn(root,"bin/CodexQuotaBootstrap.exe"),StringComparison.OrdinalIgnoreCase);}
}

/// <summary>不可由普通OTA替换的固定无窗口启动器。参数：固定--apply。返回：退出码。</summary>
public static class OtaBootstrap
{
    /// <summary>运行固定升级器并等待本次实例退出，不继承采集器Job。参数：根和固定动作。返回：退出码；超时不按名字强杀。</summary>
    private static int Child(string root,string action){
        using(var process=Process.Start(new ProcessStartInfo(OtaCore.PathIn(root,"bin/CodexQuotaUpdater.exe"),action){UseShellExecute=false,CreateNoWindow=true,WorkingDirectory=root})){
            if(process==null||!process.WaitForExit(300000))throw new InvalidOperationException("ota_stage_exit_unconfirmed");
            return process.ExitCode;
        }
    }
    /// <summary>识别私有未决状态是否属于双程序事务。参数：状态。返回：标记，非法JSON拒绝。</summary>
    private static bool BundleState(Dictionary<string,object> state){
        string raw=QuotaClient.String(state,"manifest");return raw!=null&&OtaBundleSupport.Bundle(OtaCore.Json.Deserialize<Dictionary<string,object>>(raw));
    }
    /// <summary>先等待升级器退出，再由稳定进程应用双程序事务。参数：根。返回：无。</summary>
    private static void Apply(string root){
        var state=OtaClient.State(root);string phase=QuotaClient.String(state,"phase");
        if(phase==null||(OtaClient.Terminal(phase)&&!OtaClient.PendingCompletion(state)&&!OtaClient.StopRequested(root)))return;
        if(BundleState(state)){
            // 领取锁释放不代表升级器映像已经退出；交接锁及PID创建时间共同阻止过早替换任何程序。
            using(var stage=OtaCore.TryLock(OtaCore.PathIn(root,"ota/stage.lock"))){if(stage==null)return;WaitStage(root);OtaUpdater.Apply(root);}
        }
        else {int code=Child(root,"--apply");if(code==75)OtaUpdater.Apply(root);else if(code!=0)throw new InvalidOperationException("ota_child_failed");}
    }
    /// <summary>等待领取日志绑定的升级器真实退出。参数：根。返回：无，PID复用视为旧实例已退出，未知映像拒绝。</summary>
    private static void WaitStage(string root){
        string path=OtaCore.PathIn(root,"ota/stage-process.json");var marker=QuotaClient.Read(path,true);if(!marker.ContainsKey("pid"))return;
        try{using(var process=Process.GetProcessById(Convert.ToInt32(marker["pid"]))){
            if(process.StartTime.ToUniversalTime().Ticks==Convert.ToInt64(marker["ticks"])){
                if(!String.Equals(process.MainModule.FileName,OtaCore.PathIn(root,"bin/CodexQuotaUpdater.exe"),StringComparison.OrdinalIgnoreCase))throw new InvalidOperationException("ota_stage_identity");
                if(!process.WaitForExit(300000))throw new InvalidOperationException("ota_stage_exit_unconfirmed");
            }
        }}catch(ArgumentException){}
        File.Delete(path);
    }
    /// <summary>执行一轮领取或断电恢复。参数：固定--apply，不接受根或任意程序路径。返回：零成功，非零保留恢复证据。</summary>
    public static int Main(string[] args){
        string root=Directory.GetParent(AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\')).FullName;
        try {
            if(args.Length!=1||args[0]!="--apply"||!OtaBundleSupport.IsHost(root))return 2;
            QuotaClient.CheckPrivate(root);Process.GetCurrentProcess().PriorityClass=ProcessPriorityClass.Idle;
            // 固定锁覆盖领取子进程及整个恢复过程，定时重入不能并发启动第二个升级器。
            using(var held=OtaCore.TryLock(OtaCore.PathIn(root,"ota/bootstrap.lock"))){
                if(held==null)return 0;
                var state=OtaClient.State(root);string phase=QuotaClient.String(state,"phase");
                if(phase!=null&&(!OtaClient.Terminal(phase)||OtaClient.PendingCompletion(state)||OtaClient.StopRequested(root))){Apply(root);return 0;}
                if(Child(root,"--stage")!=0)throw new InvalidOperationException("ota_stage_failed");
                Apply(root);return 0;
            }
        }catch(Exception error){OtaUpdater.RecordFailure(root,error);return 1;}
    }
}
