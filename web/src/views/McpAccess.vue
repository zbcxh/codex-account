<script setup lang="ts">
import {ref} from 'vue';import SecretInput from '../components/SecretInput.vue';import PageHeading from '../components/PageHeading.vue';import {request} from '../api';
import {date} from '../domain';
const kind=ref<'timed'|'permanent'>('timed'),ends=ref<Date|null>(new Date(Date.now()+30*86400000)),expiresAt=ref<number|null|undefined>();
const busy=ref(false),error=ref(''),notice=ref(''),token=ref('');
/** 功能：签发限时或永久个人MCP令牌或撤销全部；参数：是否撤销；返回值：异步完成，期限Unix秒或null，令牌仅在当前页面内存展示。 */
async function manageToken(revoke=false){
 if(busy.value)return;if(!revoke&&kind.value==='timed'&&(!ends.value||ends.value.getTime()<=Date.now())){error.value='请选择未来到期时间';return;}busy.value=true;error.value='';token.value='';notice.value='';
 try{const result=await request<{token?:string;expires_at?:number|null}>('/api/auth/'+(revoke?'mcp-revoke':'mcp-token'),{method:'POST',body:revoke?{}:{kind:kind.value,...(kind.value==='timed'?{expires_at:Math.floor(ends.value!.getTime()/1000)}:{})}});token.value=result.token??'';expiresAt.value=result.expires_at;notice.value=revoke?'当前用户的 MCP 令牌已全部撤销':'请复制令牌，离开页面后不再显示';}
 catch(e){error.value=e instanceof Error?e.message:'操作失败';}finally{busy.value=false;}
}
</script>
<template><PageHeading title="MCP 接入" note="个人令牌只读取当前用户有权查看的账号，不授予修改权限。"/><section class="panel"><div class="panel-body"><p>限时令牌到期后需重新生成并更新调用端。永久令牌不自动到期；权限、归属变化实时生效，修改密码、禁用用户或撤销仍会使令牌失效。</p><el-form inline><el-form-item label="有效方式"><el-radio-group v-model="kind"><el-radio value="timed">限时</el-radio><el-radio value="permanent">永久</el-radio></el-radio-group></el-form-item><el-form-item v-if="kind==='timed'" label="到期时间"><el-date-picker v-model="ends" type="datetime" placeholder="选择到期时间"/></el-form-item></el-form><el-button type="primary" :loading="busy" @click="manageToken()">生成个人令牌</el-button><el-button :disabled="busy" @click="manageToken(true)">撤销全部个人令牌</el-button><div v-if="token" class="token-field"><SecretInput v-model="token" readonly/><p>{{expiresAt===null?'永久有效，直到撤销':'有效至 '+date(expiresAt??null)}}</p></div><el-alert v-if="error" :title="error" type="error" :closable="false"/><el-alert v-if="notice" :title="notice" type="success" :closable="false"/></div></section></template>
<style scoped>.token-field{margin:20px 0;max-width:720px}.el-alert{margin-top:16px}</style>
