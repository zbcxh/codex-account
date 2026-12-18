<script setup lang="ts">
import AccountQuotaReset from '../components/AccountQuotaReset.vue';
import ResetCardAdd from '../components/ResetCardAdd.vue';import {useAuth} from '../auth';
import {computed,ref,watch} from 'vue';import {useRoute,useRouter} from 'vue-router';
import type {Account} from '../types';import {resetCardUrgency} from '../reset-cards';
import PageHeading from '../components/PageHeading.vue';import QuotaCard from '../components/QuotaCard.vue';
import {useData} from '../store';import {risk,accountName,matchesAccountFilter,matchesAccountPool,date,remaining} from '../domain';
import {resetDays} from '../reset-days';
import {compareTableValue} from '../table-sorting';import type {TableSortOrder} from '../table-sorting';
const auth=useAuth(),addCards=ref(false),resetAll=ref(false);
const sorting=ref<{prop:string;order:TableSortOrder}>({prop:'remaining',order:'descending'});
/** 功能：按账号联合状态列出设备名称；参数：账号和是否在线；返回值：完整名称文本，表格负责省略及提示。 */
function deviceNames(account:Account,active:boolean){return account.machines.filter(machine=>(machine.stale==='green')===active).map(machine=>machine.label).join('、')||'无';}
/** 功能：读取账号表头对应的真实排序值；参数：账号及字段；返回值：数值文本或未知。 */
function sortValue(account:Account,key:string):number|string|null{switch(key){case 'account':return accountName(account);case 'remaining':return remaining(account);case 'resetDays':case 'reset':return account.windows[0]?.resets_at??null;case 'cards':return account.reset_cards?.available_count??null;case 'onlineDevices':return deviceNames(account,true);case 'offlineDevices':return deviceNames(account,false);case 'online':return account.active_machine_count;case 'owners':return (account.owner_names??[]).join('、');case 'pool':return account.pool??'public';case 'plan':return account.plan_type;default:return account.collected_at;}}
/** 功能：按表头排序全部结果后再分页；参数：表格排序事件；返回值：无。 */
function changeSort(event:{prop:string;order:TableSortOrder}){sorting.value=event.order?event:{prop:'remaining',order:'descending'};page.value=1;}
const selectedKey=ref<string|null>(null),page=ref(1);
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
const query=computed({get:()=>String(route.query.q||''),set:value=>{void router.replace({query:{...route.query,q:value||undefined,account_id:undefined}});}});
const pool=computed({get:()=>['public','private','expired'].includes(String(route.query.pool))?String(route.query.pool):'all',set:value=>{void router.replace({query:{...route.query,pool:value==='all'?undefined:value}});}});
const riskOnly=computed({get:()=>route.query.risk==='1'||route.query.status==='risk',set:value=>{void router.replace({query:{...route.query,risk:value?'1':undefined,status:route.query.status==='risk'?undefined:route.query.status}});}});
const poolAccounts=computed(()=>data.accounts.filter(account=>matchesAccountPool(account,pool.value)));
const list=computed(()=>poolAccounts.value.filter(account=>(!route.query.account_id||account.account_id===route.query.account_id)&&matchesAccountFilter(account,statuses.value,quotaEnabled.value?quotaRange.value:null,riskOnly.value)&&`${accountName(account)} ${account.owner??''}`.toLocaleLowerCase('zh-CN').includes(query.value.toLocaleLowerCase('zh-CN'))).sort((a,b)=>compareTableValue(sortValue(a,sorting.value.prop),sortValue(b,sorting.value.prop),sorting.value.order)||accountName(a).localeCompare(accountName(b),'zh-CN')));
const counts=computed(()=>({online:poolAccounts.value.filter(account=>account.in_use).length,offline:poolAccounts.value.filter(account=>!account.in_use&&account.collected_at!==null).length,pending:poolAccounts.value.filter(account=>!account.in_use&&account.collected_at===null).length,warnings:poolAccounts.value.filter(risk).length}));
/** 功能：格式化额度滑块提示；参数：百分比数值；返回值：剩余额度文案。 */
function quotaLabel(value:number){return `${value}% 剩余`;}

const selected=computed(()=>data.accounts.find(account=>account.key===selectedKey.value));
/** 功能：显示指定额度窗口剩余百分比；参数：账号窗口及窗口序号；返回值：未知或已钳制百分比。 */
function windowRemaining(windows:{used_percent:number|null;quota_estimated?:boolean}[],index:number){const used=windows[index]?.used_percent;return typeof used==='number'&&Number.isFinite(used)?(windows[index]?.quota_estimated?'预计 ':'')+Math.max(0,Math.min(100,100-used)).toFixed(1)+'%':'未知';}
/** 功能：按可用重置卡到期级别设置表格行提示；参数：当前账号行；返回值：语义样式类或空串。 */
function rowClass({row}:{row:Account}){const level=resetCardUrgency(row.reset_cards,data.now);return level?'reset-'+level:'';}
/** 功能：说明重置卡数量来源和临时补录接管规则；参数：账号；返回值：完整提示文本，不将未知官方数量补零。 */
function cardHint(account:Account):string{
 const cards=account.reset_cards;
 if(cards?.manual_pending_count)return `含人工补录 ${cards.manual_pending_count} 张；官方数量 ${cards.official_available_count??'未知'}；更新官方采集后接管，不重复叠加`;
 const urgency=resetCardUrgency(cards,data.now);
 return urgency?'可用重置卡'+(urgency==='danger'?'2':'5')+'天内到期':'官方可用张数；未知不代表没有';
}
watch([query,pool,statuses,riskOnly,quotaEnabled,quotaRange],()=>{page.value=1;},{deep:true});
</script>
<template><PageHeading title="账号额度" note="账号额度不按设备叠加；更多额度桶和监控信息从详情查看。" eyebrow="ACCOUNT CAPACITY"/>
<div class="quota-account-summary"><span>账号 <b>{{poolAccounts.length}}</b></span><span>在线 {{counts.online}}</span><span>离线 {{counts.offline}}</span><span>待采集 {{counts.pending}}</span><span>额度预警 {{counts.warnings}}</span></div>
<div class="toolbar account-toolbar"><el-radio-group v-model="pool" aria-label="账号池"><el-radio-button value="all">全部账号池</el-radio-button><el-radio-button value="public">公共池</el-radio-button><el-radio-button value="private">专属池</el-radio-button><el-radio-button value="expired">已过期</el-radio-button></el-radio-group><el-select v-model="statuses" multiple collapse-tags clearable placeholder="全部状态" aria-label="账号状态多选" style="width:160px"><el-option label="在线" value="online"/><el-option label="离线" value="offline"/><el-option label="待采集" value="pending"/></el-select><el-checkbox v-model="riskOnly">仅额度预警</el-checkbox><div class="quota-inline"><el-checkbox v-model="quotaEnabled" aria-label="按剩余额度范围筛选">剩余</el-checkbox><el-slider v-model="quotaRange" range :min="0" :max="100" :format-tooltip="quotaLabel" aria-label="剩余额度范围" @input="quotaEnabled=true"/><span>{{quotaRange[0]}}–{{quotaRange[1]}}%</span></div><el-button v-if="auth.user?.is_admin" type="primary" @click="addCards=true">添加重置卡</el-button><el-input v-model="query" clearable placeholder="搜索账号或负责人" aria-label="搜索账号或负责人" style="width:210px"/><el-button v-if="auth.user?.is_admin" type="warning" @click="resetAll=true">全量重置</el-button></div>
<section class="table-panel compact-table"><el-table :data="list.slice((page-1)*10,page*10)" :row-class-name="rowClass" :default-sort="{prop:'remaining',order:'descending'}" @sort-change="changeSort" row-key="key" size="small" empty-text="没有符合条件的可见账号"><el-table-column prop="account" sortable="custom" label="账号" min-width="140" show-overflow-tooltip><template #default="{row}"><span :title="row.quota_manual_reset?`管理员全量重置于 ${date(row.quota_manual_reset.reset_at)}，双窗口100%为暂估，待采集确认`:accountName(row)">{{accountName(row)}}{{row.quota_manual_reset?' · 待采集确认':''}}</span></template></el-table-column><el-table-column prop="plan" sortable="custom" label="套餐" width="90" show-overflow-tooltip><template #default="{row}">{{row.plan_type||'未知'}}</template></el-table-column><el-table-column prop="pool" sortable="custom" label="账号池" width="90"><template #default="{row}">{{row.pool==='private'?'专属':'公共'}}</template></el-table-column><el-table-column prop="owners" sortable="custom" label="专属人" min-width="130" show-overflow-tooltip><template #default="{row}"><span v-if="row.pool!=='private'">—</span><span v-else>{{row.owner_names===undefined?'未知':row.owner_names.join('、')||'未设置'}}</span></template></el-table-column><el-table-column label="账号状态" width="105" show-overflow-tooltip><template #default="{row}"><el-tag :type="row.account_status==='expired'?'danger':'info'">{{row.account_status==='expired'?'已过期':row.account_status==='normal'?'正常':row.account_status==='restricted'?'受限':'未知'}}</el-tag></template></el-table-column><el-table-column prop="remaining" sortable="custom" label="主窗口剩余" width="115"><template #default="{row}">{{windowRemaining(row.windows,0)}}</template></el-table-column><el-table-column prop="reset" sortable="custom" label="主窗口重置" min-width="165"><template #default="{row}"><el-tooltip :content="row.windows[0]?.reset_estimated?'推算重置时间，待新上报确认':'官方重置时间'">{{row.windows[0]?.reset_estimated?'推算 ':''}}{{date(row.windows[0]?.resets_at??null)}}</el-tooltip></template></el-table-column><el-table-column prop="resetDays" sortable="custom" label="距重置天数" width="130" show-overflow-tooltip><template #default="{row}"><span v-if="row.windows[0]?.reset_estimated">预计 </span>{{resetDays(row.windows[0]?.resets_at,data.now)}}</template></el-table-column><el-table-column prop="cards" sortable="custom" label="重置卡" width="125"><template #default="{row}"><el-tooltip :content="cardHint(row)"><el-tag size="small" :type="resetCardUrgency(row.reset_cards,data.now)??'info'">{{row.reset_cards?.available_count??'未知'}}{{row.reset_cards?.available_count==null?'':' 张'}}</el-tag></el-tooltip></template></el-table-column><el-table-column prop="online" sortable="custom" label="在线设备" width="95"><template #default="{row}">{{row.active_machine_count}} 台</template></el-table-column><el-table-column prop="onlineDevices" sortable="custom" label="在线设备列表" min-width="180" show-overflow-tooltip><template #default="{row}">{{deviceNames(row,true)}}</template></el-table-column><el-table-column prop="offlineDevices" sortable="custom" label="离线设备列表" min-width="180" show-overflow-tooltip><template #default="{row}">{{deviceNames(row,false)}}</template></el-table-column><el-table-column prop="collected" sortable="custom" label="最近采集" min-width="165"><template #default="{row}">{{date(row.collected_at)}}</template></el-table-column><el-table-column label="操作" width="85" fixed="right"><template #default="{row}"><el-button link type="primary" @click="selectedKey=row.key">详情</el-button></template></el-table-column></el-table><el-pagination v-model:current-page="page" :total="list.length" :page-size="10" layout="total,prev,pager,next" class="pager"/></section>
<el-dialog :model-value="Boolean(selected)" title="账号详细信息" width="min(700px,96vw)" destroy-on-close @close="selectedKey=null"><QuotaCard v-if="selected" :item="selected"/></el-dialog><AccountQuotaReset v-if="resetAll&&auth.user?.is_admin" @close="resetAll=false"/><ResetCardAdd v-if="addCards&&auth.user?.is_admin" @close="addCards=false"/></template>
<style scoped>.quota-account-summary{display:flex;gap:24px;flex-wrap:wrap;padding:12px 16px;background:var(--panel);border:1px solid var(--line);margin-bottom:14px}.account-toolbar{gap:14px}.quota-inline{display:flex;align-items:center;gap:10px;width:260px}.quota-inline .el-slider{width:125px;flex-shrink:0}.quota-inline>span{font-size:12px;white-space:nowrap}:deep(.reset-warning){--el-table-tr-bg-color:color-mix(in srgb,var(--panel) 90%,#e6a23c)}:deep(.reset-danger){--el-table-tr-bg-color:color-mix(in srgb,var(--panel) 88%,#f56c6c)}</style>

