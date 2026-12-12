using System;
using System.IO;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Text;
using System.Reflection;

/// <summary>双程序事务的隔离断电与回滚验证。参数：无。返回：进程退出码。</summary>
public static class OtaBundleTests
{
    /// <summary>验证布尔条件。参数：条件和固定说明。返回：无，失败抛异常。</summary>
    private static void Check(bool value, string message) { if (!value) throw new Exception(message); }
    /// <summary>验证双程序严格清单，不接受未知字段和路径。参数：无。返回：无，失败抛异常。</summary>
    private static void Manifests(){
        using(var rsa=new RSACryptoServiceProvider(3072)){
            rsa.PersistKeyInCsp=false;var key=rsa.ExportParameters(false);
            var trust=QuotaPrototype.Obj("key_id","temporary_test","modulus",Convert.ToBase64String(key.Modulus),"exponent",Convert.ToBase64String(key.Exponent));
            var m=QuotaPrototype.Obj("protocol",2,"release_seq",2,"version","1.0.8","platform","win-x64","min_updater",2,"filename","CodexQuotaCollector.exe","sha256",new string('1',64),"size",10,"issued_at",OtaCore.Now(),"expires_at",OtaCore.Now()+3600,"key_id","temporary_test","updater_filename","CodexQuotaUpdater.exe","updater_sha256",new string('2',64),"updater_size",10);
            // 所有负例都重新签名，确认拒绝源于结构与业务规则，而不是签名验证恰好失败。
            for(int scenario=0;scenario<4;scenario++){
                var value=new Dictionary<string,object>(m);
                if(scenario==1)value["extra"]=1;
                if(scenario==2)value["updater_filename"]="../untrusted.exe";
                if(scenario==3)value["updater_size"]=20*1024*1024+1;
                string raw=OtaCore.Json.Serialize(value),signature=Convert.ToBase64String(rsa.SignData(Encoding.UTF8.GetBytes(raw),CryptoConfig.MapNameToOID("SHA256")));
                bool accepted=true;try{OtaCore.Verify(raw,signature,trust,1,OtaCore.Now());}catch{accepted=false;}
                Check(accepted==(scenario==0),"strict bundle manifest");
            }
        }
    }
    /// <summary>在真实持久收尾回调处模拟断电及文件共享冲突。参数：临时根。返回：无，恢复失败抛异常。</summary>
    private static void Completion(string top){
        string root=Path.Combine(top,"completion");QuotaClient.PrivateDirectory(root,root);QuotaClient.PrivateDirectory(root,Path.Combine(root,"ota"));
        string id=Guid.NewGuid().ToString("D");var state=QuotaPrototype.Obj("job_id",id,"phase","installed");
        string stop=Path.Combine(root,"ota/stop.request");File.WriteAllText(stop,id);
        var complete=typeof(OtaUpdater).GetMethod("Complete",BindingFlags.Static|BindingFlags.NonPublic);bool interrupted=false;int resumed=0;
        try{complete.Invoke(null,new object[]{root,state,new Action(delegate{throw new IOException("synthetic_power_loss_before_resume");})});}catch(TargetInvocationException error){if(!(error.InnerException is IOException))throw;interrupted=true;}
        var saved=QuotaClient.Read(Path.Combine(root,"ota/state.json"),false);
        Check(interrupted&&!File.Exists(stop)&&QuotaClient.String(saved,"recovery_step")=="resume"&&OtaClient.PendingCompletion(saved),"durable resume cut must remain recoverable after stop removed");
        complete.Invoke(null,new object[]{root,saved,new Action(delegate{resumed++;})});
        Check(resumed==1&&!OtaClient.PendingCompletion(QuotaClient.Read(Path.Combine(root,"ota/state.json"),false)),"persisted completion must resume");
        string previous=Path.Combine(root,"ota/updater-previous.exe");File.WriteAllText(previous,"old updater");saved["previous_updater_hash"]=OtaCore.Hash(previous);
        using(var held=new FileStream(previous,FileMode.Open,FileAccess.Read,FileShare.Read)){
            complete.Invoke(null,new object[]{root,saved,new Action(delegate{})});
            Check(OtaClient.PendingCompletion(QuotaClient.Read(Path.Combine(root,"ota/state.json"),false)),"real sharing conflict must block next claim");
        }
        complete.Invoke(null,new object[]{root,saved,new Action(delegate{})});
        Check(!File.Exists(previous)&&!OtaClient.PendingCompletion(QuotaClient.Read(Path.Combine(root,"ota/state.json"),false)),"released sharing conflict must complete");
    }
    /// <summary>生成仅包含合成字节的事务目录并运行故障矩阵。参数：无。返回：零表示通过。</summary>
    public static int Main()
    {
        string top = Path.Combine(Path.GetTempPath(), "ota-bundle-tests-" + Guid.NewGuid().ToString("N"));
        int count = 0;
        try {
            Manifests();
            Completion(top);
            Check(OtaClient.PendingCompletion(QuotaPrototype.Obj("phase","installed","recovery_step","cleanup")),"cleanup power loss must recover");
            Check(OtaClient.PendingCompletion(QuotaPrototype.Obj("phase","installed","recovery_step","resume")),"resume power loss must recover");
            Check(OtaClient.PendingCompletion(QuotaPrototype.Obj("phase","installed","recovery_step","completed","cleanup_deferred",true)),"deferred cleanup must block next claim");
            Check(!OtaClient.PendingCompletion(QuotaPrototype.Obj("phase","installed","recovery_step","completed")),"completed transaction may claim");
            // 每个断电点重新建合成目录，恢复依赖磁盘摘要而不是前一次调用的局部变量。
            foreach (bool healthy in new[] { true, false }) foreach (string cut in new[] { "none", "before_collector", "after_collector", "before_updater", "after_updater", "after_health", "before_restore_updater", "after_restore_updater", "before_restore_collector", "after_restore_collector" }) {
                string root = Path.Combine(top, Guid.NewGuid().ToString("N")); Directory.CreateDirectory(Path.Combine(root,"bin")); Directory.CreateDirectory(Path.Combine(root,"ota"));
                string c=Path.Combine(root,"bin/CodexQuotaCollector.exe"),u=Path.Combine(root,"bin/CodexQuotaUpdater.exe");
                File.WriteAllText(c,"old collector");File.WriteAllText(u,"old updater");
                var state=QuotaPrototype.Obj("phase","verified","previous_hash",OtaCore.Hash(c),"previous_updater_hash",OtaCore.Hash(u));
                File.WriteAllText(Path.Combine(root,"ota/candidate.exe"),"new collector");File.WriteAllText(Path.Combine(root,"ota/updater-candidate.exe"),"new updater");
                var manifest=QuotaPrototype.Obj("sha256",OtaCore.Hash(Path.Combine(root,"ota/candidate.exe")),"updater_sha256",OtaCore.Hash(Path.Combine(root,"ota/updater-candidate.exe")));
                bool interrupted=false;
                try { OtaBundleTransaction.Run(root,state,manifest,delegate{return healthy;},delegate(string phase){state["phase"]=phase;},delegate(string point){if(point==cut){interrupted=true;throw new IOException("synthetic_power_loss");}},delegate{}); } catch(IOException) { }
                if(interrupted) OtaBundleTransaction.Run(root,state,manifest,delegate{return healthy;},delegate(string phase){state["phase"]=phase;},delegate(string point){},delegate{});
                Check(QuotaClient.String(state,"phase")== (healthy?"installed":"rolled_back"),"terminal phase");
                Check(File.ReadAllText(c)==(healthy?"new collector":"old collector"),"collector outcome");
                Check(File.ReadAllText(u)==(healthy?"new updater":"old updater"),"updater outcome");count++;
            }
            string conflict=Path.Combine(top,"conflict");Directory.CreateDirectory(Path.Combine(conflict,"bin"));Directory.CreateDirectory(Path.Combine(conflict,"ota"));
            string cc=Path.Combine(conflict,"bin/CodexQuotaCollector.exe"),uu=Path.Combine(conflict,"bin/CodexQuotaUpdater.exe");File.WriteAllText(cc,"old");File.WriteAllText(uu,"third party");
            var s=QuotaPrototype.Obj("phase","verified","previous_hash",OtaCore.Hash(cc),"previous_updater_hash",new string('0',64));
            var m=QuotaPrototype.Obj("sha256",new string('1',64),"updater_sha256",new string('2',64));bool rejected=false;
            try{OtaBundleTransaction.Run(conflict,s,m,delegate{return true;},delegate(string phase){s["phase"]=phase;},delegate(string point){},delegate{});}catch(InvalidOperationException){rejected=true;}
            Check(rejected&&File.ReadAllText(cc)=="old"&&File.ReadAllText(uu)=="third party","conflict must not change either file");
            string unchanged=Path.Combine(top,"unchanged");Directory.CreateDirectory(Path.Combine(unchanged,"bin"));Directory.CreateDirectory(Path.Combine(unchanged,"ota"));
            string nc=Path.Combine(unchanged,"bin/CodexQuotaCollector.exe"),nu=Path.Combine(unchanged,"bin/CodexQuotaUpdater.exe");File.WriteAllText(nc,"same collector");File.WriteAllText(nu,"old updater");
            File.Copy(nc,Path.Combine(unchanged,"ota/candidate.exe"));File.WriteAllText(Path.Combine(unchanged,"ota/updater-candidate.exe"),"new updater");
            var ns=QuotaPrototype.Obj("phase","verified","previous_hash",OtaCore.Hash(nc),"previous_updater_hash",OtaCore.Hash(nu));
            var nm=QuotaPrototype.Obj("sha256",OtaCore.Hash(nc),"updater_sha256",OtaCore.Hash(Path.Combine(unchanged,"ota/updater-candidate.exe")));
            OtaBundleTransaction.Run(unchanged,ns,nm,delegate{return true;},delegate(string phase){ns["phase"]=phase;},delegate(string point){},delegate{});
            Check(File.ReadAllText(nc)=="same collector"&&File.ReadAllText(nu)=="new updater"&&!File.Exists(Path.Combine(unchanged,"ota/previous.exe")),"unchanged collector must not require replacement");
            Console.WriteLine("PASS bundle transaction scenarios="+(count+1));return 0;
        }finally{if(Directory.Exists(top))Directory.Delete(top,true);}
    }
}
