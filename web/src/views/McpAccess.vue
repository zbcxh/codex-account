<script setup lang="ts">
import {ref} from 'vue';import SecretInput from '../components/SecretInput.vue';import PageHeading from '../components/PageHeading.vue';import {request} from '../api';
const busy=ref(false),error=ref(''),notice=ref(''),token=ref('');
/** 功能：签发或撤销当前用户MCP令牌；参数：是否撤销；返回值：异步完成，令牌仅在当前页面内存展示。 */
async function manageToken(revoke=false){
 if(busy.value)return;busy.value=true;error.value='';token.value='';notice.value='';
 try{const result=await request<{token?:string}>('/api/auth/'+(revoke?'mcp-revoke':'mcp-token'),{method:'POST',body:{}});token.value=result.token??'';notice.value=revoke?'当前用户的 MCP 令牌已全部撤销':'请复制令牌，离开页面后不再显示';}
 catch(e){error.value=e instanceof Error?e.message:'操作失败';}finally{busy.value=false;}
}
</script>
<template><PageHeading title="MCP 接入" note="个人令牌只读取当前用户有权查看的账号，不授予修改权限。"/><section class="panel"><div class="panel-body"><p>令牌有效期30天。权限、归属变化实时生效，修改密码或禁用用户会撤销令牌。</p><el-button type="primary" :loading="busy" @click="manageToken()">生成个人令牌</el-button><el-button :disabled="busy" @click="manageToken(true)">撤销全部个人令牌</el-button><div v-if="token" class="token-field"><SecretInput v-model="token" readonly/></div><el-alert v-if="error" :title="error" type="error" :closable="false"/><el-alert v-if="notice" :title="notice" type="success" :closable="false"/></div></section></template>
<style scoped>.token-field{margin:20px 0;max-width:720px}.el-alert{margin-top:16px}</style>
