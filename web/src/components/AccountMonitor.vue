<script setup lang="ts">
import {computed,ref} from 'vue';
import {date} from '../domain';
import {useAuth} from '../auth';
const auth=useAuth();
const props=defineProps<{value?:Record<string,unknown>}>();const open=ref(false);
interface Bucket {key:string;limit_name:string|null;normal_model_slug:string|null;plan_type:string|null;spend_control_reached:boolean|null;primary:{used_percent:number|null;resets_at:number|null}|null;secondary:{used_percent:number|null;resets_at:number|null}|null;credits:{balance:string|null;has_credits:boolean|null;unlimited:boolean|null}|null;individual_limit:{limit:string|null;used:string|null;remaining_percent:number|null;resets_at:number|null}|null}
const buckets=computed(()=>Array.isArray(props.value?.buckets)?props.value.buckets as Bucket[]:[]);
const activity=computed(()=>props.value?.usage_summary as Record<string,string|null>|null|undefined);
const days=computed(()=>Array.isArray(props.value?.daily_usage_buckets)?props.value.daily_usage_buckets:[]);
/** 功能：显示可空布尔监控状态；参数：字段值；返回值：是、否或未知。 */
function knownBool(value:unknown){return value===true?'是':value===false?'否':'未知';}
</script>
<template>
 <template v-if="auth.user?.is_admin">
 <el-button link type="primary" @click="open=true">账号采集详情</el-button>
 <el-dialog v-model="open" title="账号采集详情" width="min(1100px, 96vw)" append-to-body>
  <p class="small-label">采集于 {{date(typeof value?.collected_at==='number'?value.collected_at:null)}}；只读监控，未知不代表零或已恢复。</p>
  <el-descriptions :column="2" border><el-descriptions-item label="邮箱">{{value?.email??'未知'}}</el-descriptions-item><el-descriptions-item label="工作区">{{value?.workspace_name??'未知'}}</el-descriptions-item><el-descriptions-item label="用户 ID">{{value?.user_id??'未知'}}</el-descriptions-item><el-descriptions-item label="认证方式">{{value?.auth_type??'未知'}}</el-descriptions-item><el-descriptions-item label="需 OpenAI 认证">{{knownBool(value?.requires_openai_auth)}}</el-descriptions-item><el-descriptions-item label="普通套餐额度允许使用">{{knownBool(value?.ordinary_usage_allowed)}}</el-descriptions-item></el-descriptions>
  <h4>各额度桶（不叠加）</h4><p v-if="value?.truncated" class="small-label">返回数量超过展示上限，当前为部分结果。</p>
  <el-table :data="buckets"><el-table-column label="额度 / 模型" min-width="160"><template #default="{row}">{{row.limit_name??row.key}}<small class="cell-sub">{{row.normal_model_slug??'模型未知'}} · {{row.plan_type??'套餐未知'}}</small></template></el-table-column><el-table-column label="主窗口" min-width="150"><template #default="{row}">已用 {{row.primary?.used_percent??'未知'}}%<small class="cell-sub">重置 {{date(row.primary?.resets_at??null)}}</small></template></el-table-column><el-table-column label="次窗口" min-width="150"><template #default="{row}">已用 {{row.secondary?.used_percent??'未知'}}%<small class="cell-sub">重置 {{date(row.secondary?.resets_at??null)}}</small></template></el-table-column><el-table-column label="Credits" min-width="125"><template #default="{row}">余额 {{row.credits?.balance??'未知'}}<small class="cell-sub">有余额 {{knownBool(row.credits?.has_credits)}} · 不限量 {{knownBool(row.credits?.unlimited)}}</small></template></el-table-column><el-table-column label="消费控制" min-width="145"><template #default="{row}">触顶 {{knownBool(row.spend_control_reached)}}<small class="cell-sub">限制 {{row.individual_limit?.limit??'未知'}} · 已用 {{row.individual_limit?.used??'未知'}}</small><small class="cell-sub">剩余 {{row.individual_limit?.remaining_percent??'未知'}}%</small></template></el-table-column></el-table>
  <h4>官方 Token 活动统计（非账单）</h4><el-descriptions :column="2" border><el-descriptions-item label="累计 Tokens">{{activity?.lifetime_tokens??'未知'}}</el-descriptions-item><el-descriptions-item label="单日最高 Tokens">{{activity?.peak_daily_tokens??'未知'}}</el-descriptions-item><el-descriptions-item label="最长运行秒数">{{activity?.longest_running_turn_sec??'未知'}}</el-descriptions-item><el-descriptions-item label="当前 / 最长连续天数">{{activity?.current_streak_days??'未知'}} / {{activity?.longest_streak_days??'未知'}}</el-descriptions-item></el-descriptions>
  <el-table :data="days" max-height="260"><el-table-column prop="start_date" label="官方统计日期"/><el-table-column prop="tokens" label="Tokens"/></el-table>
  <el-collapse><el-collapse-item title="完整监控字段与来源时间"><pre style="white-space:pre-wrap;max-height:360px;overflow:auto">{{JSON.stringify(value??{},null,2)}}</pre></el-collapse-item></el-collapse>
 </el-dialog>
 </template>
</template>
