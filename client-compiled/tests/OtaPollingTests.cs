using System;
using System.IO;
using System.Security.Principal;
using System.Collections.Generic;
/// <summary>独立领取周期的纯任务替身回归。参数：无。返回：通过零。</summary>
public static class OtaPollingTests {
    /// <summary>验证禁用保持、期望实际分离及故障不抹原周期。参数：无。返回：失败非零。</summary>
    public static int Main() {
        string root=Path.Combine(Path.GetTempPath(),"ota-polling-"+Guid.NewGuid().ToString("N"));QuotaClient.PrivateDirectory(root,root);QuotaClient.PrivateDirectory(root,Path.Combine(root,"ota"));
        string sid=WindowsIdentity.GetCurrent().User.Value;
        string xml="<Task><Triggers><TimeTrigger><Repetition><Interval>PT5M</Interval></Repetition><StartBoundary>2026-01-01T00:00:00</StartBoundary></TimeTrigger></Triggers><Principals><Principal id=\"Author\"><UserId>"+sid+"</UserId><LogonType>InteractiveToken</LogonType></Principal></Principals><Settings><Enabled>false</Enabled></Settings><Actions Context=\"Author\"><Exec><Command>"+System.Security.SecurityElement.Escape(Path.Combine(root,"bin","CodexQuotaUpdater.exe"))+"</Command><Arguments>--apply</Arguments></Exec></Actions></Task>";
        var target=new Dictionary<string,object>{{"version",1},{"interval_minutes",17}};
        var status=OtaClient.ApplyPollingConfiguration(root,target,delegate{return xml;},delegate(string next){xml=next;});
        if(Convert.ToInt32(status["interval_minutes"])!=17||xml.IndexOf("<Enabled>false</Enabled>")<0||xml.IndexOf("PT17M")<0)throw new Exception("disabled_or_actual_lost");
        target["version"]=2;target["interval_minutes"]=30;
        status=OtaClient.ApplyPollingConfiguration(root,target,delegate{return xml;},delegate(string next){throw new InvalidOperationException("task_changed");});
        if(!status.ContainsKey("error")||Convert.ToInt32(status["interval_minutes"])!=17)throw new Exception("failed_apply_claimed_success");
        Console.WriteLine("PASS polling scheduler disabled preserved, applied readback and failure retains actual");return 0;
    }
}
