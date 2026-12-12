<script setup lang="ts">
import {ref,watch} from 'vue';
import {api,request} from '../api';
import {useAuth} from '../auth';
import {useData} from '../store';
import {date} from '../domain';

interface Preview {reset_at:number;affected_count:number;preview_token:string;expires_at:number}
interface Result {request_id:string;reset_at:number;affected_count:number;notification:'pending'|'sending'|'sent'|'failed'}
const emit=defineEmits<{close:[]}>(),auth=useAuth(),data=useData();
const resetTime=ref<Date|null>(new Date(data.now*1000)),preview=ref<Preview|null>(null),result=ref<Result|null>(null);
const busy=ref(false),error=ref(''),uncertain=ref(false),requestId=crypto.randomUUID();
/** 功能：重新读取全账号影响数量；参数：无；返回值：异步预览，仅生成短期确认凭证，不重置额度。 */
async function loadPreview(){
 if(busy.value||uncertain.value||!auth.user?.is_admin)return;
 const time=resetTime.value?.getTime();if(!time||!Number.isFinite(time)||time>data.now*1000){error.value='请选择有效时间，不能晚于当前服务端时间';return;}
 busy.value=true;error.value='';preview.value=null;
 try{preview.value=await api.mutate<Preview>('/api/account-quota-reset/preview',{reset_at:Math.floor(time/1000)});}
 catch(e){error.value=e instanceof Error?e.message:'预览失败，请重新读取';}
 finally{busy.value=false;}
}
/** 功能：按已冻结预览执行一次重置；参数：无；返回值：异步结果，失败或超时禁止自动重试。 */
async function submit(){
 if(busy.value||uncertain.value||result.value||!preview.value||!auth.user?.is_admin)return;
 busy.value=true;error.value='';
 try{
  result.value=await api.mutate<Result>('/api/account-quota-reset/apply',{reset_at:preview.value.reset_at,preview_token:preview.value.preview_token,request_id:requestId,confirmation:'全量重置'});
  void data.refresh();
 }catch(e){uncertain.value=true;error.value=(e instanceof Error?e.message:'操作结果未确认')+'。请先核实结果，不要重复重置。';}
 finally{busy.value=false;}
}
/** 功能：只读核对结果不确定的操作；参数：无；返回值：已有审计结果，绝不重试重置或群推送。 */
async function checkResult(){
 if(busy.value||!auth.user?.is_admin)return;busy.value=true;error.value='';
 try{result.value=await request<Result>('/api/account-quota-reset/status/'+encodeURIComponent(requestId));void data.refresh();}
 catch{error.value='尚未查到操作结果。请刷新账号数据核实，勿重复重置。';}
 finally{busy.value=false;}
}
// 修改官方重置时间后必须重新预览；切换或撤回管理员身份则关闭旧上下文。
watch(resetTime,()=>{preview.value=null;error.value='';});
watch(()=>auth.user?.id,()=>emit('close'));
watch(()=>auth.user?.is_admin,value=>{if(!value)emit('close');});
</script>

<template>
 <el-dialog :model-value="true" title="全量重置账号额度" width="min(580px,95vw)" :close-on-click-modal="false" :close-on-press-escape="!busy" :show-close="!busy" @close="emit('close')">
  <el-form label-position="top" @submit.prevent="loadPreview">
   <el-form-item label="官方全量重置时间（本地时间）"><el-date-picker v-model="resetTime" type="datetime" format="YYYY-MM-DD HH:mm:ss" :disabled="busy||uncertain||Boolean(result)" :clearable="false" aria-label="官方全量重置时间" style="width:100%"/></el-form-item>
   <p class="small-label">覆盖全部未隐藏账号，不受搜索、账号池或分页限制。仅重置该时间之后尚未成功采集的账号；主、次窗口剩余额度暂记为100%，重置卡数量、原采集时间及设备在线状态不变。</p>
   <p class="small-label">人工暂估标注“待采集确认”，新官方采集自动接管。确认后向已配置的企业微信群发送时间、数量和操作人，不发送账号清单。</p>
   <el-alert v-if="preview&&!result" :title="`预览：${date(preview.reset_at)}，将重置 ${preview.affected_count} 个账号。请确认官方确已全量重置。`" type="warning" :closable="false" show-icon/>
   <el-alert v-if="result" :title="`已重置 ${result.affected_count} 个账号；${result.notification==='sent'?'企业微信群推送成功':result.notification==='failed'?'群推送失败或未配置，重置已保存': '群推送结果尚未确认，不会自动重发'}。`" :type="result.notification==='sent'?'success':'warning'" :closable="false" show-icon/>
   <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon/>
  </el-form>
  <template #footer>
   <el-button :disabled="busy" @click="emit('close')">关闭</el-button>
   <el-button v-if="uncertain&&!result" :loading="busy" @click="checkResult">核实操作结果</el-button>
   <el-button v-if="!uncertain&&!result" :loading="busy" @click="loadPreview">{{preview?'重新预览':'预览影响账号'}}</el-button>
   <el-button v-if="preview&&!result" type="danger" :loading="busy" :disabled="uncertain||!preview.affected_count||data.now>=preview.expires_at" @click="submit">确认重置 {{preview.affected_count}} 个账号并推送</el-button>
  </template>
 </el-dialog>
</template>
