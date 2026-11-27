<script setup lang="ts">
import {ref,watch} from 'vue';import SecretInput from './SecretInput.vue';import {request} from '../api';import {useAuth} from '../auth';
const props=defineProps<{open:boolean}>(),emit=defineEmits<{close:[]}>(),auth=useAuth();
const current=ref(''),password=ref(''),confirm=ref(''),busy=ref(false),error=ref('');
/** 功能：清空临时密码；参数：无；返回值：无。 */
function clear(){current.value='';password.value='';confirm.value='';error.value='';}
/** 功能：修改本人密码并刷新会话；参数：无；返回值：异步完成，成功后需要重新登录。 */
async function save(){if(busy.value)return;error.value='';if(password.value!==confirm.value){error.value='两次新密码不一致';return;}busy.value=true;try{await request('/api/auth/password',{method:'POST',body:{current_password:current.value,new_password:password.value}});clear();emit('close');await auth.refresh();}catch(e){error.value=e instanceof Error?e.message:'修改失败';}finally{busy.value=false;}}
watch(()=>props.open,clear);
</script>
<template><el-dialog :model-value="open" title="修改我的密码" width="min(480px,94vw)" :close-on-click-modal="false" @close="emit('close')"><el-form label-position="top" @submit.prevent="save"><el-form-item label="当前密码"><SecretInput v-model="current" autocomplete="current-password"/></el-form-item><el-form-item label="新密码（至少12位）"><SecretInput v-model="password" autocomplete="new-password"/></el-form-item><el-form-item label="确认新密码"><SecretInput v-model="confirm" autocomplete="new-password"/></el-form-item><p class="small-label">修改后所有网页及 MCP 会话失效，请重新登录。</p><el-alert v-if="error" :title="error" type="error" :closable="false"/></el-form><template #footer><el-button :disabled="busy" @click="emit('close')">取消</el-button><el-button type="primary" :loading="busy" @click="save">修改密码</el-button></template></el-dialog></template>
