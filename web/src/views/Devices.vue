<script setup lang="ts">
import DeviceDetails from '../components/DeviceDetails.vue';
import OwnershipEditor from '../components/OwnershipEditor.vue';import {computed,ref,watch} from 'vue';import {useRoute,useRouter} from 'vue-router';import PageHeading from '../components/PageHeading.vue';import {useData,useUI} from '../store';import DeviceMerge from '../components/DeviceMerge.vue';import type {Machine} from '../types';import {online,recentOffline,accountName,date,remaining} from '../domain';
import {ipLocationText} from '../ip-location';import {compareTableValue} from '../table-sorting';import type {TableSortOrder} from '../table-sorting';
import {api} from '../api';import {ElMessage,ElMessageBox} from 'element-plus';
const deleting=ref<number|null>(null);
/** 功能：确认后软删除或恢复设备，保留上报和关联；参数：设备及删除目标；返回值：异步完成，未知写入不重试。 */
async function setDeleted(machine:Machine,deleted:boolean){
 if(deleting.value!==null||!ui.can('devices.manage'))return;
 try{await ElMessageBox.confirm(deleted?`删除“${machine.label}”？将移入删除列表，保留配对、配置和历史，上报不会自动恢复。`:`恢复“${machine.label}”到正常设备列表？`,deleted?'删除设备':'恢复设备',{type:'warning',confirmButtonText:deleted?'删除':'恢复',cancelButtonText:'取消'});}catch{return;}
 deleting.value=machine.machine_id;
 try{await api.mutate(`/api/machine/${machine.machine_id}/deleted`,{deleted});await data.refresh();ElMessage.success(deleted?'设备已移入删除列表':'设备已恢复');}catch(error){ElMessage.error(error instanceof Error?error.message:'操作失败');}finally{deleting.value=null;}
}
const sorting=ref<{prop:string;order:TableSortOrder}>({prop:'online',order:'descending'});
/** 功能：按设备表头读取真实排序值；参数：设备与字段；返回值：文本数值或未知。 */
function sortValue(machine:Machine,key:string):number|string|null{switch(key){case 'label':return machine.label;case 'account':return machine.account_redacted?'无权查看账号':accountName(machine);case 'online':return Number(online(machine,data.now));case 'ip':return machine.last_ip??null;case 'location':return ipLocationText(machine.ip_location);case 'period':return machine.reporting.applied_interval_minutes;default:return machine.last_ok_at;}}
/** 功能：在完整设备结果上排序再分页；参数：表格排序事件；返回值：无。 */
function changeSort(event:{prop:string;order:TableSortOrder}){sorting.value=event.order?event:{prop:'online',order:'descending'};page.value=1;}
const data=useData(),ui=useUI(),route=useRoute(),router=useRouter(),selectedId=ref<number|null>(null),composing=ref(false),draft=ref(String(route.query.q||''));
// 只保存设备ID，详情随最新快照更新，不持有已过期的行对象。
const mergeSource=ref<Machine|null>(null),profileId=ref<number|null>(null);
const ownedMachine=computed(()=>data.snapshot?.machines.find(machine=>machine.owned&&machine.deleted_at==null)||null);
const selected=computed(()=>data.snapshot?.machines.find(machine=>machine.machine_id===selectedId.value)||null);
watch(()=>data.snapshot,()=>{if(selectedId.value!==null&&!selected.value)selectedId.value=null;});
const filter=computed({get:()=>String(route.query.status||'owned'),set:value=>{void router.replace({query:{...route.query,status:value,page:'1'}});}});
const page=computed({get:()=>Math.max(1,Number(route.query.page)||1),set:value=>{void router.replace({query:{...route.query,page:String(value)}});}});
const list=computed(()=>[...(data.snapshot?.machines||[])].filter(m=>(filter.value==='deleted'?m.deleted_at!=null:m.deleted_at==null)&&(filter.value==='deleted'||filter.value==='all'||filter.value==='owned'&&m.owned||filter.value==='online'&&online(m,data.now)||filter.value==='offline'&&recentOffline(m,data.now))&&`${m.label} ${m.hostname||''} ${accountName(m)} ${m.owner||''}`.toLocaleLowerCase('zh-CN').includes(String(route.query.q||'').toLocaleLowerCase('zh-CN'))).sort((a,b)=>compareTableValue(sortValue(a,sorting.value.prop),sortValue(b,sorting.value.prop),sorting.value.order)||a.label.localeCompare(b.label,'zh-CN')));
watch(()=>route.query.q,value=>draft.value=String(value||''));watch(()=>list.value.length,n=>{const max=Math.max(1,Math.ceil(n/10));if(page.value>max)page.value=max;});
/** 功能：管理员选择离线旧设备打开合并预览；参数：设备；返回值：无。 */
function openMerge(machine:Machine){if(!ui.can('devices.manage'))return;mergeSource.value=machine;}
/** 功能：提交本地搜索，避免输入法组合期间更新路由；参数：value；返回值：无。 */
function search(value:string){if(!composing.value)void router.replace({query:{...route.query,q:value||undefined,page:'1'}});}
</script>
<template><PageHeading title="设备监控" note="在线状态依据最近成功采集与实际周期；更多资料从操作查看。" eyebrow="DEVICE OPERATIONS"><RouterLink v-if="ui.can('pairing.manage')" to="/access"><el-button type="primary">接入新设备</el-button></RouterLink></PageHeading>
<div class="toolbar"><el-radio-group v-model="filter"><el-radio-button value="owned">我的设备</el-radio-button><el-radio-button value="all">全部设备</el-radio-button><el-radio-button value="online">在线</el-radio-button><el-radio-button value="offline">离线</el-radio-button><el-radio-button value="deleted">删除</el-radio-button></el-radio-group><el-input v-if="filter!=='owned'" v-model="draft" clearable placeholder="搜索设备、账号、负责人" aria-label="搜索设备" style="width:260px" @input="search" @clear="search('')" @compositionstart="composing=true" @compositionend="composing=false;search(draft)"/></div>
<DeviceDetails v-if="filter==='owned'&&ownedMachine" :machine="ownedMachine" inline/><el-empty v-if="filter==='owned'&&!ownedMachine" description="尚未关联设备，或关联设备已删除，请联系管理员配置或恢复。"/><section v-if="filter!=='owned'" class="table-panel compact-table"><el-table :data="list.slice((page-1)*10,page*10)" :default-sort="{prop:'online',order:'descending'}" @sort-change="changeSort" row-key="machine_id" empty-text="没有符合筛选条件的设备" size="small"><el-table-column prop="label" sortable="custom" label="设备名称" min-width="140" show-overflow-tooltip/><el-table-column prop="account" sortable="custom" label="核验账号" min-width="160" show-overflow-tooltip><template #default="{row}">{{row.account_redacted?'无权查看账号':accountName(row)}}</template></el-table-column><el-table-column prop="online" sortable="custom" label="状态" width="80"><template #default="{row}"><el-tag size="small" :type="online(row,data.now)?'success':'info'">{{online(row,data.now)?'在线':'离线'}}</el-tag></template></el-table-column><el-table-column prop="last_ok_at" sortable="custom" label="最近成功采集" min-width="165"><template #default="{row}">{{date(row.last_ok_at)}}</template></el-table-column><el-table-column v-if="ui.can('devices.manage')" prop="ip" sortable="custom" label="来源 IP" min-width="150" show-overflow-tooltip><template #default="{row}">{{row.last_ip||'未知'}}</template></el-table-column><el-table-column v-if="ui.can('devices.manage')" prop="location" sortable="custom" label="地区" min-width="200" show-overflow-tooltip><template #default="{row}">{{ipLocationText(row.ip_location)}}</template></el-table-column><el-table-column v-if="ui.can('devices.manage')" prop="period" sortable="custom" label="实际周期" width="95"><template #default="{row}">{{row.reporting.applied_interval_minutes}} 分钟</template></el-table-column><el-table-column label="操作" width="185" fixed="right"><template #default="{row}"><el-button link type="primary" @click="selectedId=row.machine_id">详情</el-button><el-button v-if="ui.can('devices.manage')" link :type="row.deleted_at==null?'danger':'primary'" :disabled="deleting!==null" @click="setDeleted(row,row.deleted_at==null)">{{row.deleted_at==null?'删除':'恢复'}}</el-button></template></el-table-column></el-table><el-pagination v-model:current-page="page" :page-size="10" :total="list.length" layout="total,prev,pager,next" class="pager"/></section>
<DeviceDetails v-if="filter!=='owned'" :machine="selected" @close="selectedId=null"/></template>









