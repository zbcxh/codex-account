<script setup lang="ts">
import {computed,ref} from 'vue';import {useRoute,useRouter} from 'vue-router';
import PageHeading from '../components/PageHeading.vue';import QuotaCard from '../components/QuotaCard.vue';
import {useData} from '../store';import {risk,accountName,matchesAccountFilter} from '../domain';
const data=useData(),route=useRoute(),router=useRouter();
const quotaEnabled=ref(false),quotaRange=ref<[number,number]>([0,100]);
const statuses=computed({
 get:()=>{
  const value=String(route.query.status??'');
  // 兼容概览和旧链接的状态参数，新的状态选项明确区分离线与待采集。
  if(value==='active')return ['online'];if(value==='idle')return ['offline','pending'];
  return value.split(',').filter(status=>['online','offline','pending'].includes(status));
 },
 set:(value:string[])=>{void router.replace({query:{...route.query,status:value.length?value.join(','):undefined}});}
});
const query=computed({get:()=>String(route.query.q||''),set:value=>{void router.replace({query:{...route.query,q:value||undefined}});}});
const pool=computed({get:()=>['public','private'].includes(String(route.query.pool))?String(route.query.pool):'all',set:value=>{void router.replace({query:{...route.query,pool:value==='all'?undefined:value}});}});
const riskOnly=computed({get:()=>route.query.risk==='1'||route.query.status==='risk',set:value=>{void router.replace({query:{...route.query,risk:value?'1':undefined,status:route.query.status==='risk'?undefined:route.query.status}});}});
const poolAccounts=computed(()=>data.accounts.filter(account=>pool.value==='all'||(account.pool??'public')===pool.value));
const list=computed(()=>poolAccounts.value.filter(account=>matchesAccountFilter(account,statuses.value,quotaEnabled.value?quotaRange.value:null,riskOnly.value)&&`${accountName(account)} ${account.owner??''}`.toLocaleLowerCase('zh-CN').includes(query.value.toLocaleLowerCase('zh-CN'))).sort((a,b)=>Number(b.in_use)-Number(a.in_use)||Number(risk(b))-Number(risk(a))||accountName(a).localeCompare(accountName(b),'zh-CN')));
const counts=computed(()=>({online:poolAccounts.value.filter(account=>account.in_use).length,offline:poolAccounts.value.filter(account=>!account.in_use&&account.collected_at!==null).length,pending:poolAccounts.value.filter(account=>!account.in_use&&account.collected_at===null).length,warnings:poolAccounts.value.filter(risk).length}));
/** 功能：格式化额度滑块提示；参数：百分比数值；返回值：剩余额度文案。 */
function quotaLabel(value:number){return `${value}% 剩余`;}
</script>
<template>
 <PageHeading title="账号额度" note="仅展示当前人员有权查看的账号；多个设备不叠加额度，设备切号不移除历史账号。" eyebrow="ACCOUNT CAPACITY"/>
 <div class="quota-account-summary"><span>当前账号池 <b>{{poolAccounts.length}}</b></span><span>在线 <b>{{counts.online}}</b></span><span>离线 <b>{{counts.offline}}</b></span><span>待采集 <b>{{counts.pending}}</b></span><span>额度预警 <b>{{counts.warnings}}</b></span></div>
 <div class="toolbar"><el-radio-group v-model="pool" aria-label="账号池"><el-radio-button value="all">全部账号池</el-radio-button><el-radio-button value="public">公共池</el-radio-button><el-radio-button value="private">专属池</el-radio-button></el-radio-group><el-select v-model="statuses" multiple clearable collapse-tags collapse-tags-tooltip aria-label="账号状态多选" placeholder="全部状态" style="width:260px"><el-option value="online" label="在线"/><el-option value="offline" label="离线"/><el-option value="pending" label="待采集"/></el-select><el-checkbox v-model="riskOnly">仅额度预警</el-checkbox><el-input v-model="query" clearable aria-label="搜索账号或负责人" placeholder="搜索账号或负责人" style="width:260px"/></div>
 <section class="quota-range-panel"><div class="range-heading"><el-checkbox v-model="quotaEnabled">按剩余额度范围筛选</el-checkbox><strong>{{quotaRange[0]}}% – {{quotaRange[1]}}%</strong></div><el-slider v-model="quotaRange" range :min="0" :max="100" :step="1" :format-tooltip="quotaLabel" range-start-label="剩余额度下限" range-end-label="剩余额度上限" @input="quotaEnabled=true"/><div class="range-caption"><span>0%</span><span>{{quotaEnabled?'包含区间两端；未知额度不参与范围筛选':'当前显示全部额度，包含未知；拖动任一端点启用筛选'}}</span><span>100%</span></div></section>
 <p class="small-label">符合当前筛选：{{list.length}} 个账号</p>
 <div v-if="list.length" class="account-capacity-grid"><QuotaCard v-for="account in list" :key="account.key" :item="account"/></div><el-empty v-else description="没有符合条件的可见账号"/>
</template>
<style scoped>
.quota-account-summary{display:flex;gap:24px;flex-wrap:wrap;padding:16px 20px;margin-bottom:18px;background:var(--panel);border:1px solid var(--line);border-radius:10px;color:var(--muted)}.quota-account-summary b{font-size:calc(20px * var(--app-font-scale, 1.2));margin-left:8px;color:var(--text)}.quota-range-panel{padding:14px 24px 18px;background:var(--panel);border:1px solid var(--line);border-radius:10px;margin-bottom:18px}.range-heading,.range-caption{display:flex;justify-content:space-between;align-items:center;gap:16px}.range-heading strong{font-variant-numeric:tabular-nums}.range-caption{font-size:12px;color:var(--muted)}.range-caption span:nth-child(2){text-align:center}.account-capacity-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;align-items:stretch}@media(max-width:1200px){.account-capacity-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:760px){.account-capacity-grid{grid-template-columns:1fr}.quota-account-summary{gap:14px}.range-caption{font-size:11px;gap:8px}}
</style>
