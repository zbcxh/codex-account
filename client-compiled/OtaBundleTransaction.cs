using System;
using System.IO;
using System.Collections.Generic;

/// <summary>双程序替换与断电回滚原语，不启动进程或访问网络。参数：私有根和已绑定日志。返回：持久阶段。</summary>
public static class OtaBundleTransaction
{
    /// <summary>执行或恢复双文件事务。参数：根、日志、已验签清单、双健康回调、阶段持久化、故障点和任务重检。返回：无；冲突保留现场。</summary>
    public static void Run(string root, Dictionary<string,object> state, Dictionary<string,object> manifest, Func<bool> health, Action<string> persist, Action<string> checkpoint, Action guard)
    {
        string phase=QuotaClient.String(state,"phase"); if(OtaClient.Terminal(phase))return;
        if(phase!="verified"&&phase!="replacing"&&phase!="replaced"&&phase!="rolling_back")throw new InvalidOperationException("ota_transaction_stage");
        string[] names={"collector","updater"};
        guard();
        // 先核验两文件全部证据，不能发现第二份冲突时已经替换第一份。
        foreach(string name in names) Validate(root,state,manifest,name,phase=="rolling_back");
        if(phase!="rolling_back") {
            persist("replacing");
            foreach(string name in names) {
                guard(); string current=Current(root,name),next=Candidate(root,name),previous=Previous(root,name);
                // 单独升级升级器时采集器摘要可以不变；无需替换相同文件，也不能制造无法区分的前后像。
                if(Old(state,name)==Next(manifest,name)){if(File.Exists(next))File.Delete(next);continue;}
                if(OtaCore.Hash(current)==Old(state,name)) { checkpoint("before_"+name); File.Replace(next,current,previous);checkpoint("after_"+name); }
            }
            persist("replaced");bool healthy=health();checkpoint("after_health");
            if(healthy){persist("installed");return;}
            state["error"]="local_health_failed";persist("rolling_back");
        }
        // 回滚必须逆序；已恢复且上一版本已被消费是合法断电后像，第三方字节绝不覆盖。
        for(int i=names.Length-1;i>=0;i--){string name=names[i];guard();Validate(root,state,manifest,name,true);
            if(Old(state,name)!=Next(manifest,name)&&OtaCore.Hash(Current(root,name))==Next(manifest,name)){checkpoint("before_restore_"+name);File.Replace(Previous(root,name),Current(root,name),null);checkpoint("after_restore_"+name);}
        }
        persist("rolled_back");
    }
    /// <summary>返回固定当前文件路径。参数：根和内部枚举名。返回：受限路径。</summary>
    private static string Current(string root,string name){return OtaCore.PathIn(root,"bin/"+(name=="collector"?"CodexQuotaCollector.exe":"CodexQuotaUpdater.exe"));}
    /// <summary>返回固定候选路径。参数：根和内部枚举名。返回：受限路径。</summary>
    private static string Candidate(string root,string name){return OtaCore.PathIn(root,name=="collector"?"ota/candidate.exe":"ota/updater-candidate.exe");}
    /// <summary>返回固定备份路径。参数：根和内部枚举名。返回：受限路径。</summary>
    private static string Previous(string root,string name){return OtaCore.PathIn(root,name=="collector"?"ota/previous.exe":"ota/updater-previous.exe");}
    /// <summary>读取绑定的旧摘要。参数：状态和内部枚举。返回：摘要。</summary>
    private static string Old(Dictionary<string,object> state,string name){return QuotaClient.String(state,name=="collector"?"previous_hash":"previous_updater_hash");}
    /// <summary>读取已验签的新摘要。参数：清单和内部枚举。返回：摘要。</summary>
    private static string Next(Dictionary<string,object> manifest,string name){return QuotaClient.String(manifest,name=="collector"?"sha256":"updater_sha256");}
    /// <summary>验证某个文件的完整前后像。参数：根、日志、清单、枚举和是否回滚。返回：无，未知证据拒绝。</summary>
    private static void Validate(string root,Dictionary<string,object> state,Dictionary<string,object> manifest,string name,bool rollback){
        string current=Current(root,name),previous=Previous(root,name),candidate=Candidate(root,name),old=Old(state,name),next=Next(manifest,name);
        string actual=OtaCore.Hash(current);
        if(old==next&&actual==old&&!File.Exists(previous)&&(!File.Exists(candidate)||OtaCore.Hash(candidate)==next))return;
        if(actual==next&&File.Exists(previous)&&OtaCore.Hash(previous)==old&&!File.Exists(candidate))return;
        if(actual==old&&!File.Exists(previous)&&(rollback||File.Exists(candidate)&&OtaCore.Hash(candidate)==next))return;
        throw new InvalidOperationException("ota_bundle_artifact_conflict");
    }
}
