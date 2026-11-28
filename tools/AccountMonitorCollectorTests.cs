using System;
using System.Collections.Generic;
using System.Web.Script.Serialization;
/// <summary>验证账号监控共用归一化，只使用合成响应。参数：无。返回：测试入口。</summary>
public static class AccountMonitorCollectorTests {
    /// <summary>断言全部额度桶、身份与消费控制字段被白名单提取。参数：无。返回：零代表通过。</summary>
    public static int Main() {
        string id="11111111-1111-1111-1111-111111111111";
        var identity=QuotaPrototype.Obj("account",QuotaPrototype.Obj("type","chatgpt","email","fixture@example.invalid","workspaceName","合成工作区"),"userId","synthetic-user","requiresOpenaiAuth",true,"workspaceRouting",QuotaPrototype.Obj("chatgptAccountId",id,"backendOrigin","https://chatgpt.com","accountRoutingOverride","NO_CONSTRAINT"),"token","sensitive-canary");
        var bucket=QuotaPrototype.Obj("limitId","codex","limitName","Codex","normalModelSlug","synthetic-model","planType","pro","primary",QuotaPrototype.Obj("usedPercent",20,"windowDurationMins",300,"resetsAt",1900000000),"spendControlReached",true,"individualLimit",QuotaPrototype.Obj("limit","100","used","20","remainingPercent",80,"resetsAt",1900000000));
        var limits=QuotaPrototype.Obj("accountId",id,"rateLimits",bucket,"rateLimitsByLimitId",QuotaPrototype.Obj("codex",bucket,"another",bucket),"ordinaryUsageAllowed",false);
        var usage=QuotaPrototype.Obj("summary",QuotaPrototype.Obj("lifetimeTokens",9007199254740993L),"dailyUsageBuckets",new object[]{QuotaPrototype.Obj("startDate","2026-11-28","tokens",100L)});
        var report=QuotaPrototype.Normalize(identity,limits,identity,"fixture",usage);var monitor=(Dictionary<string,object>)report["account_monitor"];
        if((bool)monitor["ordinary_usage_allowed"]||(string)monitor["workspace_name"]!="合成工作区")throw new Exception("monitor_failed");
        var buckets=(object[])monitor["buckets"];if(buckets.Length!=2||!(bool)((Dictionary<string,object>)buckets[0])["spend_control_reached"])throw new Exception("buckets_missing");
        if(new JavaScriptSerializer().Serialize(monitor).Contains("sensitive-canary"))throw new Exception("credential_leaked");
        if((string)((Dictionary<string,object>)monitor["usage_summary"])["lifetime_tokens"]!="9007199254740993")throw new Exception("counter_precision_lost");
        Console.WriteLine("account_monitor_collector_tests_passed");return 0;
    }
}
