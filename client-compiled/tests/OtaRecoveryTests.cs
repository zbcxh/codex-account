using System;
using System.IO;
using System.Collections.Generic;
/// <summary>验证故障暂停恢复的显式权限及证据保护。参数：无。返回：通过零。</summary>
public static class OtaRecoveryTests {
    /// <summary>替代任务与网络，仅用于独立恢复测试。参数：无。返回：内存边界。</summary>
    private sealed class RecoveryEnvironment : IOtaEnvironment {
        public bool Enabled=true;public int Starts;
        /// <summary>禁止测试联网。参数：接口参数。返回：不返回。</summary>
        public Dictionary<string,object> Post(Uri endpoint,string token,string body){throw new Exception("unexpected_network");}
        /// <summary>禁止测试下载。参数：下载参数。返回：无。</summary>
        public void Download(Uri endpoint,string token,string destination,Dictionary<string,object> manifest){throw new Exception("unexpected_download");}
        /// <summary>读取或计数启动替身任务。参数：任务名称根与标志。返回：合成XML。</summary>
        public string Task(string name,string root,bool updater,bool run){if(run)Starts++;return "<Task><Settings><Enabled>"+(Enabled?"true":"false")+"</Enabled></Settings></Task>";}
        /// <summary>返回替身运行态。参数：任务和根。返回：false。</summary>
        public bool IsRunning(string name,string root){return false;}
        /// <summary>禁止读取真实令牌。参数：根。返回：合成令牌。</summary>
        public string Token(string root){return "synthetic";}
    }
    /// <summary>验证纯恢复指令幂等、原字节保留和安全拒绝。参数：无。返回：无。</summary>
    private static void TestStandaloneRecovery(){
        string root=Path.Combine(Path.GetTempPath(),"standalone-recovery-"+Guid.NewGuid().ToString("N"));
        QuotaClient.PrivateDirectory(root,root);QuotaClient.PrivateDirectory(root,Path.Combine(root,"ota"));QuotaClient.PrivateDirectory(root,Path.Combine(root,"bin"));
        File.WriteAllText(Path.Combine(root,"config.json"),"{\"client_id\":\"synthetic\",\"task_name\":\"fixture\"}");
        File.WriteAllText(Path.Combine(root,"bin","CodexQuotaCollector.exe"),"synthetic-collector");
        string before=OtaCore.Hash(Path.Combine(root,"config.json")),pause=Path.Combine(root,"resident.paused.json");
        var env=new RecoveryEnvironment();
        foreach(string mode in new[]{"disabled","manual","busy","success"}){
            string reason=mode=="manual"?"manual_pause":"process_tree_cleanup_failed";
            File.WriteAllText(pause,"{\"reason\":\""+reason+"\"}");
            env.Enabled=mode!="disabled";
            var cmd=QuotaPrototype.Obj("command_id",Guid.NewGuid().ToString("D"),"client_id","synthetic","sha256",OtaCore.Hash(Path.Combine(root,"bin","CodexQuotaCollector.exe")),"expires_at",OtaCore.Now()+600);
            var result=OtaUpdater.RestoreCollector(root,cmd,env,delegate {if(mode=="busy")throw new InvalidOperationException("ota_recovery_process_busy");});
            string status=Convert.ToString(result["state"]);
            if(mode=="success"){
                if(status!="start_requested"||File.Exists(pause)||env.Starts!=1)throw new Exception("standalone_not_started");
                OtaUpdater.RestoreCollector(root,cmd,env,delegate {throw new Exception("replay_rechecked");});
                if(env.Starts!=1)throw new Exception("replayed_start");
            }else if(!File.Exists(pause)||env.Starts!=0||status!=(mode=="disabled"?"disabled_preserved":"failed"))throw new Exception("standalone_unsafe_recovery");
            if(OtaCore.Hash(Path.Combine(root,"config.json"))!=before)throw new Exception("pairing_changed");
        }
    }
    /// <summary>执行合成暂停和任务测试。参数：无。返回：失败非零。</summary>
    public static int Main() {
        TestStandaloneRecovery();
        string root=Path.Combine(Path.GetTempPath(),"ota-recovery-"+Guid.NewGuid().ToString("N"));
        QuotaClient.PrivateDirectory(root,root); QuotaClient.PrivateDirectory(root,Path.Combine(root,"ota"));
        string pause=Path.Combine(root,"resident.paused.json");File.WriteAllText(pause,"{\"reason\":\"process_tree_cleanup_failed\",\"cleanup_details\":\"process_confirmed=1\"}");
        var state=new Dictionary<string,object>{{"phase","installed"},{"recover",true},{"job_id",Guid.NewGuid().ToString("D")},{"pause_hash",OtaCore.Hash(pause)}};
        using(var held=File.Open(Path.Combine(root,".collector.lock"),FileMode.OpenOrCreate,FileAccess.ReadWrite,FileShare.None)) {
            string disabled="<Task><Settings><Enabled>false</Enabled></Settings></Task>";
            if(OtaUpdater.RecoverPause(root,state,disabled,delegate {throw new Exception("must_not_inspect_disabled");})||!File.Exists(pause))throw new Exception("disabled_not_preserved");
            string enabled="<Task><Settings><Enabled>true</Enabled></Settings></Task>";
            bool refused=false;try{OtaUpdater.RecoverPause(root,state,enabled,delegate {throw new InvalidOperationException("ota_recovery_process_busy");});}catch{refused=true;}
            if(!refused||!File.Exists(pause))throw new Exception("unknown_tree_cleared");
            File.AppendAllText(pause," ");refused=false;try{OtaUpdater.RecoverPause(root,state,enabled,delegate {});}catch{refused=true;}
            if(!refused||!File.Exists(pause))throw new Exception("pause_drift_cleared");
            File.WriteAllText(pause,"{\"reason\":\"process_tree_cleanup_failed\"}");state["pause_hash"]=OtaCore.Hash(pause);
            refused=false;try{OtaUpdater.RecoverPause(root,state,enabled,delegate {});}catch{refused=true;}
            if(!refused||!File.Exists(pause))throw new Exception("legacy_cleanup_without_proof_recovered");
            File.WriteAllText(pause,"{\"reason\":\"manual_pause\"}");state["pause_hash"]=OtaCore.Hash(pause);
            refused=false;try{OtaUpdater.RecoverPause(root,state,enabled,delegate {});}catch{refused=true;}
            if(!refused||!File.Exists(pause))throw new Exception("manual_pause_recovered");
            File.WriteAllText(pause,"{\"reason\":\"process_tree_cleanup_failed\",\"cleanup_details\":\"process_confirmed=1\"}");state["pause_hash"]=OtaCore.Hash(pause);
            if(!OtaUpdater.RecoverPause(root,state,enabled,delegate {})||File.Exists(pause))throw new Exception("fault_not_recovered");
            if(!File.Exists(Path.Combine(root,"ota","pause-before-"+state["job_id"]+".json")))throw new Exception("backup_missing");
        }
        Console.WriteLine("PASS recovery disabled, unknown process, drift, backup and explicit fault recovery");return 0;
    }
}
