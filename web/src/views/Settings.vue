<script setup lang="ts">
import {computed,ref,watch} from 'vue';import {useAuth} from '../auth';import PageHeading from '../components/PageHeading.vue';
import ReportingSettings from '../components/ReportingSettings.vue';import ServerMigration from '../components/ServerMigration.vue';import HistoryCleanup from '../components/HistoryCleanup.vue';
const auth=useAuth(),active=ref('');
const tabs=computed(()=>[{key:'reporting',label:'上报周期',permission:'settings.reporting'},{key:'migration',label:'服务器迁移',permission:'settings.migration'},{key:'cleanup',label:'历史清理',permission:'settings.cleanup'}].filter(tab=>auth.can(tab.permission)));
watch(tabs,value=>{if(!value.some(tab=>tab.key===active.value))active.value=value[0]?.key??'';},{immediate:true});
</script>
<template><PageHeading title="系统配置" note="统一维护服务器配置，仅显示当前人员获准使用的功能。"/><el-tabs v-model="active"><el-tab-pane v-for="tab in tabs" :key="tab.key" :label="tab.label" :name="tab.key"/></el-tabs><ReportingSettings v-if="active==='reporting'"/><ServerMigration v-else-if="active==='migration'"/><HistoryCleanup v-else-if="active==='cleanup'"/></template>
