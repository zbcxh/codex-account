using System;
using System.Collections.Generic;
/// <summary>验证共用归一化的自动重置卡字段。参数：无。返回：仅合成测试入口。</summary>
public static class ResetCardsCollectorTests {
    /// <summary>构造合成身份和额度并核对重置卡。参数：无。返回：零代表通过。</summary>
    public static int Main() {
        string id="11111111-1111-1111-1111-111111111111";
        var identity=QuotaPrototype.Obj("account",QuotaPrototype.Obj("type","chatgpt","email","fixture@example.invalid"),"workspaceRouting",QuotaPrototype.Obj("chatgptAccountId",id));
        var limits=QuotaPrototype.Obj("accountId",id,"rateLimits",QuotaPrototype.Obj("limitId","codex","primary",QuotaPrototype.Obj("usedPercent",20,"windowDurationMins",300,"resetsAt",1900000000)));
        var card=QuotaPrototype.Obj("id","synthetic-card-id","status","available","grantedAt",1000,"expiresAt",2000,"title","合成重置卡");
        limits["rateLimitResetCredits"]=QuotaPrototype.Obj("availableCount",3,"credits",new object[]{card});
        var result=QuotaPrototype.Normalize(identity,limits,identity,"fixture");
        var summary=(Dictionary<string,object>)result["reset_cards"];
        if(Convert.ToInt64(summary["available_count"])!=3)throw new Exception("count_failed");
        var rows=(object[])summary["credits"];var row=(Dictionary<string,object>)rows[0];
        if(((string)row["card_id"]).Length!=64||(string)row["card_id"]=="synthetic-card-id")throw new Exception("id_not_hashed");
        limits["rateLimitResetCredits"]=null;if(QuotaPrototype.Normalize(identity,limits,identity,"fixture")["reset_cards"]!=null)throw new Exception("unknown_not_null");
        limits["rateLimitResetCredits"]=QuotaPrototype.Obj("availableCount",0,"credits",new object[0]);
        if(Convert.ToInt64(((Dictionary<string,object>)QuotaPrototype.Normalize(identity,limits,identity,"fixture")["reset_cards"])["available_count"])!=0)throw new Exception("zero_failed");
        limits["rateLimitResetCredits"]=QuotaPrototype.Obj("availableCount","3","credits",null);
        if(QuotaPrototype.Normalize(identity,limits,identity,"fixture")["reset_cards"]!=null)throw new Exception("invalid_not_unknown");
        Console.WriteLine("reset_card_collector_tests_passed");return 0;
    }
}
