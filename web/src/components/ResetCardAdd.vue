<script setup lang="ts">
import {computed,ref,watch} from 'vue';
import {ElMessage} from 'element-plus';
import {api} from '../api';
import {useAuth} from '../auth';
import {useData} from '../store';
import {accountName} from '../domain';

const emit=defineEmits<{close:[]}>(),auth=useAuth(),data=useData();
const accountId=ref<string>(),quantity=ref<number|undefined>(1),busy=ref(false),error=ref(''),uncertain=ref(false);
const requestId=crypto.randomUUID();
const accounts=computed(()=>data.accounts.filter(account=>Boolean(account.account_id)));
/** 功能：管理员提交一次新增重置卡请求；参数：无；返回值：异步完成，结果不确定时禁止重复提交，凭据不落盘。 */
async function submit(){
 if(busy.value||uncertain.value||!auth.user?.is_admin)return;
 if(!accountId.value||!accounts.value.some(account=>account.account_id===accountId.value)||!Number.isSafeInteger(quantity.value)||quantity.value!<1||quantity.value!>10000){error.value='请选择账号，并填写1至10000之间的整数张数';return;}
 busy.value=true;error.value='';
 try{
  await api.mutate(`/api/account/${encodeURIComponent(accountId.value)}/reset-cards/manual`,{request_id:requestId,quantity:quantity.value});
  emit('close');void data.refresh();ElMessage.success('重置卡已补录，后续官方采集接管后不再重复叠加');
 }catch(e){error.value=(e instanceof Error?e.message:'补录未确认')+'。请刷新账号数据核实，勿重复补录。';uncertain.value=true;}
 finally{busy.value=false;}
}
// 管理员退出、禁用或降权时关闭窗口，服务端仍在读取正文后独立重验身份。
watch(()=>auth.user?.is_admin,value=>{if(!value)emit('close');});
</script>

<template>
 <el-dialog :model-value="true" title="添加重置卡" width="min(500px,95vw)" :close-on-click-modal="false" :close-on-press-escape="!busy" :show-close="!busy" @close="emit('close')">
  <el-form label-position="top" novalidate @submit.prevent="submit">
   <el-form-item label="添加账号"><el-select v-model="accountId" filterable placeholder="请选择账号" style="width:100%" :disabled="busy||uncertain" aria-label="添加重置卡账号"><el-option v-for="account in accounts" :key="account.key" :value="account.account_id!" :label="accountName(account)"/></el-select></el-form-item>
   <el-form-item label="新增重置卡数量"><el-input-number v-model="quantity" :min="1" :max="10000" :precision="0" :step="1" :disabled="busy||uncertain" aria-label="新增重置卡数量"/></el-form-item>
   <p class="small-label">按新增张数补录；更新的官方采集结果接管后不再叠加，补录历史保留。官方原数量未知时，仅显示已知补录张数。</p>
   <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon/>
  </el-form>
  <template #footer><el-button :disabled="busy" @click="emit('close')">关闭</el-button><el-button type="primary" :loading="busy" :disabled="uncertain||!accountId" @click="submit">确认添加</el-button></template>
 </el-dialog>
</template>
