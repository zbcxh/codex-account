<script setup lang="ts">
import {onMounted,ref} from 'vue';import {request} from '../api';
const minutes=ref(5),loaded=ref(false),busy=ref(false),error=ref(''),notice=ref('');
/** 功能：读取独立默认上报策略；参数：无；返回值：异步完成，不依赖总览权限。 */
async function load(){busy.value=true;try{const value=await request<{reporting_config:{default_interval_minutes:number}}>('/api/reporting-config');minutes.value=value.reporting_config.default_interval_minutes;loaded.value=true;}catch(e){error.value=e instanceof Error?e.message:'读取失败';}finally{busy.value=false;}}
/** 功能：保存默认上报周期；参数：无；返回值：异步完成，下次设备确认后才作为实际周期。 */
async function save(){
 if(busy.value||!loaded.value)return;error.value='';notice.value='';
 if(!Number.isInteger(minutes.value)||minutes.value<1||minutes.value>1440){error.value='请输入1至1440的整数';return;}
 busy.value=true;try{await request('/api/reporting-config',{method:'POST',body:{interval_minutes:minutes.value}});notice.value='默认周期已保存，等待设备下次上报并确认。';}catch(e){error.value=e instanceof Error?e.message:'保存失败，请核实后再操作';}finally{busy.value=false;}
}
onMounted(load);
</script>
<template><section class="panel"><div class="panel-body"><p>默认周期适用于没有单台覆盖的设备。单台周期在设备监控中维护；在线状态仍按设备已确认的实际周期计算。</p><el-form label-position="top" @submit.prevent="save"><el-form-item label="默认上报周期（分钟）"><el-input-number v-model="minutes" :min="1" :max="1440" :precision="0" :disabled="busy||!loaded"/></el-form-item><el-button v-if="!loaded" :loading="busy" @click="load">重新读取</el-button><el-button type="primary" native-type="submit" :loading="busy" :disabled="!loaded">保存周期</el-button></el-form><el-alert v-if="error" :title="error" type="error" :closable="false"/><el-alert v-if="notice" :title="notice" type="success" :closable="false"/></div></section></template>
