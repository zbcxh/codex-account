<script setup lang="ts">
import {computed,ref,watch} from 'vue';import {useAuth} from '../auth';import PageHeading from '../components/PageHeading.vue';import WecomSettings from '../components/WecomSettings.vue';import McpAccess from './McpAccess.vue';
const auth=useAuth(),active=ref('');
const tabs=computed(()=>[{key:'wecom',label:'企业微信机器人',permission:'notifications.manage'},{key:'mcp',label:'MCP 接入',permission:'mcp.access'}].filter(tab=>auth.can(tab.permission)));
watch(tabs,value=>{if(!value.some(tab=>tab.key===active.value))active.value=value[0]?.key??'';},{immediate:true});
</script>
<template><PageHeading title="消息推送配置" note="统一配置企业微信机器人通知及个人 MCP 查询接入，分别校验权限。"/><el-tabs v-model="active"><el-tab-pane v-for="tab in tabs" :key="tab.key" :label="tab.label" :name="tab.key"/></el-tabs><WecomSettings v-if="active==='wecom'"/><McpAccess v-else-if="active==='mcp'"/></template>
