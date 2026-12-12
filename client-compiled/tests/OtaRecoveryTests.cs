using System;
using System.IO;
using System.Collections.Generic;
/// <summary>验证故障暂停恢复的显式权限及证据保护。参数：无。返回：通过零。</summary>
public static class OtaRecoveryTests {
    /// <summary>执行合成暂停和任务测试。参数：无。返回：失败非零。</summary>
    public static int Main() {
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
