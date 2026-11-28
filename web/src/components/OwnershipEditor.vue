<script setup lang="ts">
import {reactive,ref,watch} from 'vue';
import {ElMessage} from 'element-plus';
import {api,request} from '../api';
import {useData} from '../store';
const props=defineProps<{accountId?:string|null;machineId?:number|null}>(),emit=defineEmits<{close:[]}>(),data=useData();
const people=ref<{id:number;username:string;name:string}[]>([]),busy=ref(false),loading=ref(false),loaded=ref(false),error=ref('');
const form=reactive({pool:'public' as 'public'|'private',user_ids:[] as number[],asset_code:'',name:'',note:''});
let generation=0;
/** 功能：读取当前对象资料及人员选项；参数：无；返回值：异步完成，忽略切换后的迟到结果。 */
async function load(){
 const current=++generation;loading.value=true;loaded.value=false;error.value='';
 const path=props.accountId?`/api/account/${encodeURIComponent(props.accountId)}/profile`:`/api/machine/${props.machineId}/profile`;
 try{const [profile,list]=await Promise.all([request<Record<string,unknown>>(path),request<{users:{id:number;name:string;username:string}[]}>('/api/people')]);if(current!==generation)return;loaded.value=true;people.value=list.users;Object.assign(form,{pool:'public',user_ids:[],asset_code:'',name:'',note:''},profile);}
 catch(e){if(current===generation)error.value=e instanceof Error?e.message:'读取失败';}finally{if(current===generation)loading.value=false;}
}
/** 功能：保存账号池与归属或设备资料与关联人员；参数：无；返回值：异步完成。 */
async function save(){
 if(busy.value||loading.value||!loaded.value)return;if(props.accountId&&form.pool==='private'&&!form.user_ids.length){error.value='专有池至少关联一名人员';return;}
 busy.value=true;error.value='';
 try{const path=props.accountId?`/api/account/${encodeURIComponent(props.accountId)}/profile`:`/api/machine/${props.machineId}/profile`;await api.mutate(path,props.accountId?{pool:form.pool,user_ids:form.pool==='private'?form.user_ids:[]}:{asset_code:form.asset_code,name:form.name,note:form.note,user_ids:form.user_ids});await data.refresh();emit('close');ElMessage.success('归属信息已保存');}
 catch(e){error.value=e instanceof Error?e.message:'保存失败';}finally{busy.value=false;}
}
watch(()=>[props.accountId,props.machineId],()=>{generation++;if(props.accountId||props.machineId)void load();},{immediate:true});
</script>
<template><el-dialog :model-value="Boolean(accountId||machineId)" :title="accountId?'账号池与归属人员':'编辑设备资料'" width="min(560px,94vw)" :close-on-click-modal="false" @close="emit('close')"><el-form label-position="top"><el-form-item v-if="accountId" label="所属池"><el-radio-group v-model="form.pool"><el-radio value="public">公共池</el-radio><el-radio value="private">专有池</el-radio></el-radio-group></el-form-item><template v-else><el-form-item label="资产编号"><el-input v-model="form.asset_code" maxlength="80"/></el-form-item><el-form-item label="设备显示名称"><el-input v-model="form.name" maxlength="120"/></el-form-item><el-form-item label="备注"><el-input v-model="form.note" type="textarea" maxlength="500"/></el-form-item></template><el-form-item v-if="!accountId||form.pool==='private'" :label="accountId?'归属人员（可多选）':'可查看此设备的人员（可多选）'"><el-select v-model="form.user_ids" multiple filterable style="width:100%"><el-option v-for="person in people" :key="person.id" :value="person.id" :label="`${person.name}（${person.username}）`"/></el-select></el-form-item><p v-if="!accountId" class="small-label">这里维护可见设备列表；“我的设备”在用户管理中单独关联。账号信息仍按账号权限展示。</p><el-alert v-if="error" :title="error" type="error" :closable="false"/></el-form><template #footer><el-button @click="emit('close')">取消</el-button><el-button :loading="busy" :disabled="loading||!loaded" type="primary" @click="save">保存</el-button></template></el-dialog></template>

