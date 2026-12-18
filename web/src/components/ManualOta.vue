<script setup lang="ts">
import {computed,onUnmounted,ref,watch} from 'vue';
import {ElMessageBox} from 'element-plus';
import type {TableInstance} from 'element-plus';
import {api} from '../api';
import {useData,useUI} from '../store';
import {date,online} from '../domain';
import {createOtaJobs,otaEligibility,otaError,otaStatus,otaUpdateScope,otaBundleCapability} from '../ota';
import type {Machine,OtaCapability,OtaCreateResponse,OtaList,OtaRelease} from '../types';

const props=defineProps<{machineId?:number}>();
const data=useData(),ui=useUI(),state=ref<OtaList|null>(null),busy=ref(false),error=ref(''),notice=ref(''),uncertain=ref(false);
const recover=ref(false);
const releaseSeq=ref<number>(),selectedIds=ref<number[]>([]),results=ref<OtaCreateResponse['results']>([]);
const deviceTable=ref<TableInstance>();
const defaultPolling=ref(5),pollingTarget=ref<{machine_id:number;label:string}|null>(null),inheritPolling=ref(true),devicePolling=ref(5);

const activeTab=ref('list'),jobPage=ref(1),recoveryPage=ref(1);
const confirmation=ref<{recover:boolean;release:OtaRelease;machines:{machine_id:number;client_id:string;label:string}[]}|null>(null);
/** 功能：检查设备独立恢复能力；参数：设备；返回值：是否支持，旧升级器不猜测支持。 */
function canRestore(machine:Machine):boolean{return Boolean(state.value?.recovery_capabilities?.some(cap=>cap.machine_id===machine.machine_id&&cap.client_id===machine.client_id));}
/** 功能：确认后仅提交一次恢复指令；参数：目标设备；返回值：异步完成，未知写入后需刷新核实。 */
async function restoreCollector(machine:Machine){
 if(busy.value||uncertain.value||!canRestore(machine))return;
 try{await ElMessageBox.confirm('恢复 '+machine.label+' 的故障暂停？采集器版本、配对和常驻配置保留，人为禁用保持。旧进程残留或状态不明时拒绝执行。','恢复采集',{type:'warning',confirmButtonText:'确认恢复',cancelButtonText:'取消'});}catch{return;}
 busy.value=true;error.value='';notice.value='';
 try{
  await api.mutate('/api/ota/recovery',{machine_id:machine.machine_id});
  notice.value='恢复指令已创建，等待独立升级器领取。成功上报后才确认恢复。';
 }catch(e){uncertain.value=true;error.value=e instanceof Error?e.message:'恢复结果未确认，请刷新核实';}
 finally{busy.value=false;}
}
let generation=0;
const release=computed(()=>state.value?.releases.find(item=>item.release_seq===releaseSeq.value));
const machines=computed(()=>(data.snapshot?.machines||[]).filter(machine=>props.machineId===undefined||machine.machine_id===props.machineId));
const chosen=computed(()=>machines.value.filter(machine=>selectedIds.value.includes(machine.machine_id)));
const jobs=computed(()=>(state.value?.jobs||[]).filter(job=>props.machineId===undefined||job.machine_id===props.machineId));

/** 功能：检查当前设备选择约束；参数：设备最新快照；返回值：禁止选择原因或空字符串。 */
function reason(machine:Machine):string{
 return otaEligibility(machine,state.value?.capabilities.find(cap=>cap.machine_id===machine.machine_id),release.value,jobs.value,data.now,recover.value);
}
/** 功能：展示与设备当前身份匹配的OTA最高接受序号；参数：设备快照；返回值：单行能力文本。 */
function capabilityText(machine:Machine):string{
 const capability=state.value?.capabilities.find(item=>item.machine_id===machine.machine_id&&item.client_id===machine.client_id);
 return capability?`#${capability.seq}`:'未上报';
}
/** 功能：显示独立联系上传的故障和退避时间；参数：当前设备；返回值：快照文本，不作为在线依据。 */
function faultText(machine:Machine):string{
 const fault=state.value?.collector_faults?.find(item=>item.machine_id===machine.machine_id&&item.client_id===machine.client_id);
 if(!fault)return '未上报';
 const names:Record<string,string>={healthy:'采集正常',retry_wait:'低频重试',cleanup_wait:'等待自有会话清理',paused:'故障暂停'};
 return `${names[fault.state]??fault.state} · ${fault.reason} · 快照 ${date(fault.observed_at)}${fault.state==='retry_wait'||fault.state==='cleanup_wait'?` · 下次 ${date(fault.retry_at)}`:''}`;
}
/** 功能：限制表格勾选，服务端仍会复核；参数：设备行；返回值：能否选择。 */
function selectable(machine:Machine):boolean{return !busy.value&&!confirmation.value&&!uncertain.value&&!reason(machine);}
/** 功能：保留本次显式勾选的设备编号；参数：勾选设备行；返回值：无。 */
function selectionChanged(rows:Machine[]){selectedIds.value=rows.map(row=>row.machine_id);}
/** 功能：读取管理员升级快照，失败保留上次数据，忽略失效授权期间的迟到响应；参数：无；返回值：异步完成。 */
async function load(){
 if(busy.value)return;
 if(!ui.authorized){ui.authOpen=true;return;}
 const current=++generation;busy.value=true;error.value='';
 try{
  const response=await api.mutate<OtaList>('/api/ota/list',{});
  if(current!==generation||!ui.authorized)return;
  if(!response.ok||!Array.isArray(response.releases)||!Array.isArray(response.jobs)||!Array.isArray(response.capabilities))throw new Error('升级列表格式不兼容');
  state.value=response;defaultPolling.value=response.polling_policy?.default_interval_minutes??5;uncertain.value=false;deviceTable.value?.clearSelection();selectedIds.value=[];
 }catch(e){if(current===generation)error.value=e instanceof Error?e.message:'读取升级列表失败';}
 finally{if(current===generation)busy.value=false;}
}
/** 功能：展示期望、实际及应用状态；参数：能力记录；返回值：单行说明，未知不补值。 */
function pollingText(cap:OtaCapability|undefined):string{
 const c=cap?.polling_config;if(!c)return '未确认';
 return `期望 ${c.desired_interval_minutes} 分钟 / 实际 ${c.applied_interval_minutes??'未知'}${c.applied_interval_minutes==null?'':' 分钟'} · ${c.apply_error?'应用失败：'+c.apply_error:c.pending?'待应用':'已生效'}`;
}
/** 功能：打开设备周期编辑副本；参数：设备；返回值：无，不提交写入。 */
function editPolling(machine:Machine):void{
 const c=state.value?.capabilities.find(cap=>cap.machine_id===machine.machine_id&&cap.client_id===machine.client_id)?.polling_config;
 pollingTarget.value={machine_id:machine.machine_id,label:machine.label};inheritPolling.value=c?.override_interval_minutes==null;devicePolling.value=c?.override_interval_minutes??defaultPolling.value;
}
/** 功能：单次保存全局或设备领取周期；参数：是否保存全局；返回值：异步完成，失败不自动重试。 */
async function savePolling(global=false):Promise<void>{
 if(busy.value||uncertain.value||!ui.authorized||(!global&&!pollingTarget.value))return;
 const minutes=global?defaultPolling.value:inheritPolling.value?null:devicePolling.value;
 if(minutes!==null&&(!Number.isInteger(minutes)||minutes<1||minutes>1440)){error.value='请输入1至1440的整数分钟';return;}
 const current=++generation;busy.value=true;error.value='';notice.value='';
 try{
  await api.mutate('/api/ota/polling',{machine_id:global?null:pollingTarget.value!.machine_id,interval_minutes:minutes});
  if(current!==generation||!ui.authorized)return;pollingTarget.value=null;
  notice.value='领取周期已保存，等待升级器按原周期下次联系后应用；不会启用被禁用的任务。';
 }catch(e){if(current===generation){error.value=e instanceof Error?e.message:'保存结果未确认，请刷新核实';uncertain.value=true;}}
 finally{if(current===generation)busy.value=false;}
 if(!uncertain.value&&current===generation)await load();
}
/** 功能：冻结用户人工选择供最终确认，不创建任务；参数：无；返回值：无。 */
function review(){
 if(!ui.authorized){ui.authOpen=true;return;}
 if(busy.value||uncertain.value||!release.value||!chosen.value.length)return;
 if(chosen.value.some(machine=>reason(machine))){error.value='设备或发布状态已变化，请重新选择';return;}
 confirmation.value={recover:recover.value,release:{...release.value},machines:chosen.value.map(machine=>({machine_id:machine.machine_id,client_id:machine.client_id,label:machine.label}))};
}
/** 功能：明确确认后只发送一次管理写入，失败要求先读取核实；参数：无；返回值：异步完成，创建任务不表示已安装。 */
async function submit(){
 const draft=confirmation.value;if(busy.value||uncertain.value||!draft)return;
 if(!ui.authorized){ui.authOpen=true;return;}
 // 确认弹层期间设备可能刷新或发布过期，按冻结身份复核，不能悄悄改成另一设备或版本。
 if(recover.value!==draft.recover||releaseSeq.value!==draft.release.release_seq||draft.machines.some(item=>{const machine=machines.value.find(row=>row.machine_id===item.machine_id);return !machine||machine.client_id!==item.client_id||Boolean(reason(machine));})){error.value='确认期间状态已变化，请取消并重新读取';return;}
 const current=++generation;busy.value=true;error.value='';notice.value='';results.value=[];
 try{
  const response=await createOtaJobs((path,body)=>api.mutate<OtaCreateResponse>(path,body),draft.machines.map(item=>item.machine_id),draft.release.release_seq,draft.recover);
  if(current!==generation||!ui.authorized)return;
  if(!response.ok||!Array.isArray(response.results))throw new Error('任务响应无法识别，请读取列表核实');
  results.value=response.results;confirmation.value=null;deviceTable.value?.clearSelection();selectedIds.value=[];
  // 仅合并服务端确认的任务，部分失败保留逐设备原因，避免把批量 HTTP 成功误报全部完成。
  if(state.value)for(const result of response.results){if(result.job)state.value.jobs=[result.job,...state.value.jobs.filter(job=>job.job_id!==result.job!.job_id)];}
  notice.value='任务创建请求已返回。独立升级器约五分钟检查一次；仅显式恢复故障暂停，人为禁用保持，成功以服务端确认的目标版本上报为准；双程序任务还须确认目标升级器版本与摘要。';
 }catch(e){if(current===generation){error.value=e instanceof Error?e.message:'创建结果未确认';uncertain.value=true;}}
 finally{if(current===generation)busy.value=false;}
}
/** 功能：关闭确认弹层时保留未提交选择；参数：无；返回值：无。 */
function closeConfirmation(){if(!busy.value)confirmation.value=null;}
/** 功能：用最新快照显示设备名，缺失时保留编号；参数：设备编号；返回值：显示名称。 */
function machineName(id:number):string{return machines.value.find(machine=>machine.machine_id===id)?.label||`设备 #${id}`;}
/** 功能：按任务绑定身份计算在线展示，避免借其他身份上报推断领取；参数：设备编号和client_id；返回值：当前是否在线。 */
function jobOnline(id:number,client:string):boolean{const machine=machines.value.find(item=>item.machine_id===id&&item.client_id===client);return Boolean(machine&&online(machine,data.now));}
// 授权清除后丢弃管理元数据，迟到响应不能重新填充；不持久化口令或升级选择。
watch(()=>ui.authorized,value=>{if(!value){generation++;busy.value=false;state.value=null;confirmation.value=null;results.value=[];notice.value='';selectedIds.value=[];pollingTarget.value=null;}else void load();},{immediate:true});
// 更换目标版本需重新勾选；普通15秒快照刷新保留同一编号选择，提交时仍重新核对身份。
watch([releaseSeq,recover],()=>{deviceTable.value?.clearSelection();selectedIds.value=[];});
watch(()=>jobs.value.length,count=>{jobPage.value=Math.min(jobPage.value,Math.max(1,Math.ceil(count/10)));});
onUnmounted(()=>{generation++;});
</script>

<template>
 <section class="panel ota-panel" aria-labelledby="manual-ota-title">
  <div class="panel-head"><h2 id="manual-ota-title" class="panel-title">升级列表</h2><el-button :loading="busy" :disabled="Boolean(confirmation)" @click="load">{{ui.authorized?'刷新升级列表':'管理授权'}}</el-button></div>
  <div class="panel-body">
   <p>选择已验签发布和设备，确认后创建任务；不会自动追随最新版。按发布范围更新采集器或采集器与升级器两个程序，不升级官方 Codex，保留账号、周期和模式。普通升级保留暂停；“升级并恢复”只恢复故障暂停，人为禁用保持。</p>
   <p class="muted">旧设备需先手动安装支持版、独立升级器和可信根；双程序自更新须先完整安装启动器支持并成功上报能力。独立升级器按实际生效周期领取任务（初始五分钟），不依赖采集成功；旧版需手动安装一次新支持。人为禁用保持；无法确认旧进程退出时不会恢复。</p>
   <el-alert v-if="error" :title="error" :description="state?'保留上次快照。创建结果不确定时请先关闭确认窗口，再读取列表核实。':undefined" type="error" :closable="false" show-icon role="alert"/>
   <el-alert v-if="notice" :title="notice" type="info" :closable="false" show-icon class="global-alert"/>
   <template v-if="state&&ui.authorized">
    <el-tabs v-model="activeTab"><el-tab-pane label="升级列表" name="list">
    <el-form label-position="top" novalidate class="ota-form" @submit.prevent="review">
     <el-form-item v-if="state.polling_policy" label="独立升级器默认领取周期（分钟）"><el-input-number v-model="defaultPolling" :min="1" :max="1440" :precision="0" :disabled="busy||uncertain||Boolean(confirmation)"/><el-button :disabled="busy||uncertain||Boolean(confirmation)" @click="savePolling(true)">保存默认周期</el-button></el-form-item>
     <p v-if="state.polling_policy" class="muted">未设置单台覆盖的设备继承默认周期。实际周期以升级器读回确认为准，修改后需等下一次原周期触发；不影响额度采集周期或在线判定。</p>
     <el-form-item label="升级方式"><el-radio-group v-model="recover" :disabled="busy||Boolean(confirmation)"><el-radio-button :value="false">普通升级</el-radio-button><el-radio-button :value="true">升级并恢复</el-radio-button></el-radio-group></el-form-item>
     <el-form-item label="可信发布版本（须手动选择）"><el-select v-model="releaseSeq" clearable placeholder="选择版本，不自动选择最新版本" :disabled="busy||Boolean(confirmation)" aria-label="可信发布版本"><el-option v-for="item in state.releases" :key="item.release_seq" :value="item.release_seq" :label="`${item.version} · #${item.release_seq} · ${item.platform} · ${otaUpdateScope(item)}`" :disabled="item.expires_at<=data.now||item.platform!=='win-x64'"/></el-select></el-form-item>
     <p v-if="!state.releases.length" role="status">暂无已验签发布。正式信任根及发布尚未配置时不能升级。</p>
     <p v-if="release" class="small-label">可信根 {{release.key_id}} · 有效至 {{date(release.expires_at)}} · 序号 #{{release.release_seq}} · {{otaUpdateScope(release)}}</p>
     <el-table ref="deviceTable" :data="machines" row-key="machine_id" empty-text="暂无设备" @selection-change="selectionChanged">
      <el-table-column type="selection" width="48" :selectable="selectable" :reserve-selection="true"/>
      <el-table-column prop="label" label="设备" min-width="150" show-overflow-tooltip/>
      <el-table-column label="状态" width="95" show-overflow-tooltip><template #default="{row}">{{online(row,data.now)?'在线':'离线'}}</template></el-table-column>
      <el-table-column label="当前版本" width="120" show-overflow-tooltip><template #default="{row}">{{row.collector_version||'未知'}}</template></el-table-column><el-table-column label="OTA最高接受序号" min-width="180" show-overflow-tooltip><template #default="{row}">{{capabilityText(row)}}</template></el-table-column>
      <el-table-column label="当前升级器版本" min-width="160" show-overflow-tooltip><template #default="{row}">{{state.capabilities.find(cap=>cap.machine_id===row.machine_id&&cap.client_id===row.client_id)?.updater_version||'未上报'}}</template></el-table-column>
      <el-table-column label="采集故障 / 重试" min-width="250" show-overflow-tooltip><template #default="{row}">{{faultText(row)}}</template></el-table-column>
      <el-table-column label="自更新能力" min-width="210" show-overflow-tooltip><template #default="{row}">{{otaBundleCapability(state.capabilities.find(cap=>cap.machine_id===row.machine_id&&cap.client_id===row.client_id))}}</template></el-table-column>
      <el-table-column label="独立定时领取" width="150" show-overflow-tooltip><template #default="{row}">{{state.capabilities.find(cap=>cap.machine_id===row.machine_id&&cap.client_id===row.client_id)?.independent_poll===1?'已接入':'需安装新支持'}}</template></el-table-column>
      <el-table-column label="领取周期 / 应用状态" min-width="300" show-overflow-tooltip><template #default="{row}">{{pollingText(state.capabilities.find(cap=>cap.machine_id===row.machine_id&&cap.client_id===row.client_id))}}</template></el-table-column>
      <el-table-column v-if="state.polling_policy" label="周期配置" width="120"><template #default="{row}"><el-button link :disabled="busy||uncertain||Boolean(confirmation)" @click="editPolling(row)">配置周期</el-button></template></el-table-column>
      <el-table-column label="恢复采集" width="140"><template #default="{row}"><el-button link :disabled="busy||uncertain||!canRestore(row)" :title="canRestore(row)?'仅恢复故障暂停，保留版本与配置':'需更新独立升级器支持'" @click="restoreCollector(row)">恢复采集</el-button></template></el-table-column>
      <el-table-column label="选择条件" min-width="220" show-overflow-tooltip><template #default="{row}">{{reason(row)||'可创建任务'}}</template></el-table-column>
     </el-table>
     <el-button type="primary" :disabled="busy||uncertain||!release||!chosen.length" @click="review">确认所选设备与版本（{{chosen.length}} 台）</el-button>
     <p v-if="uncertain" role="status">创建结果尚未核实，已阻止再次提交。请读取升级列表。</p>
    </el-form>
    <div v-if="results.length" class="ota-results" aria-live="polite"><h3>本次逐设备结果</h3><p v-for="result in results" :key="result.machine_id">{{machineName(result.machine_id)}}：{{result.error?otaError(result.error):result.job?'任务已创建 · '+result.job.job_id:'服务端未返回任务，请读取核实'}}</p></div>
    </el-tab-pane><el-tab-pane label="升级任务快照" name="tasks">
    <h3>升级任务快照</h3><p class="small-label">点击“刷新升级列表”核实最新阶段。本地检查通过不代表真实额度已送达。</p>
    <el-table :data="jobs.slice((jobPage-1)*10,jobPage*10)" row-key="job_id" empty-text="尚无升级任务">
     <el-table-column label="设备" min-width="150" show-overflow-tooltip><template #default="{row}">{{machineName(row.machine_id)}}</template></el-table-column>
     <el-table-column prop="job_id" label="任务" min-width="180" show-overflow-tooltip/>
     <el-table-column label="升级方式" min-width="150" show-overflow-tooltip><template #default="{row}">{{row.recover?'升级并恢复':'普通升级'}}</template></el-table-column>
     <el-table-column label="目标序号" width="110"><template #default="{row}">#{{row.seq}}</template></el-table-column>
     <el-table-column label="阶段" min-width="180" show-overflow-tooltip><template #default="{row}">{{otaStatus(row,jobOnline(row.machine_id,row.client_id))}}</template></el-table-column>
     <el-table-column label="错误" min-width="180" show-overflow-tooltip><template #default="{row}">{{row.error?otaError(row.error):'无'}}</template></el-table-column>
     <el-table-column label="更新时间" min-width="170"><template #default="{row}">{{date(row.updated_at)}}</template></el-table-column>
    </el-table>
    <el-pagination v-model:current-page="jobPage" :total="jobs.length" :page-size="10" layout="total,prev,pager,next" class="pager"/>
    </el-tab-pane><el-tab-pane label="恢复采集记录" name="recovery">
    <el-table :data="(state?.recovery_commands??[]).slice((recoveryPage-1)*10,recoveryPage*10)" row-key="command_id" empty-text="尚无恢复指令">
      <el-table-column label="设备" min-width="150" show-overflow-tooltip><template #default="{row}">{{machineName(row.machine_id)}}</template></el-table-column>
      <el-table-column prop="command_id" label="指令" min-width="220" show-overflow-tooltip/>
      <el-table-column label="状态" min-width="160" show-overflow-tooltip><template #default="{row}">{{row.success_reported_at?'已恢复，成功上报':({pending:'等待领取',start_requested:'已请求启动，等待上报',disabled_preserved:'人为禁用保持',not_paused:'当前无故障暂停',failed:'恢复失败'} as Record<string,string>)[row.state]??row.state}}</template></el-table-column>
      <el-table-column prop="error" label="诊断码" min-width="190" show-overflow-tooltip/>
      <el-table-column label="更新时间" min-width="170"><template #default="{row}">{{date(row.updated_at)}}</template></el-table-column>
    </el-table>
    <el-pagination v-model:current-page="recoveryPage" :total="state?.recovery_commands?.length??0" :page-size="10" layout="total,prev,pager,next" class="pager"/>
    </el-tab-pane></el-tabs>
   </template>
   <p v-else class="muted" role="status">{{busy?'正在读取升级列表…':ui.authorized?'升级列表读取失败，请刷新重试。':'请先完成管理授权。'}}</p>
  </div>
 </section>
 <el-dialog :model-value="Boolean(pollingTarget)" title="独立升级器领取周期" width="min(480px,94vw)" :close-on-click-modal="false" :show-close="!busy" @close="pollingTarget=null">
  <p>{{pollingTarget?.label}}</p><el-checkbox v-model="inheritPolling" :disabled="busy||uncertain">继承全局默认（{{state?.polling_policy?.default_interval_minutes??5}} 分钟）</el-checkbox>
  <el-form label-position="top" @submit.prevent="savePolling(false)"><el-form-item label="单台覆盖周期（分钟）"><el-input-number v-model="devicePolling" :min="1" :max="1440" :precision="0" :disabled="inheritPolling||busy||uncertain"/></el-form-item></el-form>
  <p class="muted">下次独立升级器联系后应用。原任务禁用状态保持，设备离线状态不会因周期确认而改变。</p>
  <el-alert v-if="error" :title="error" type="error" :closable="false"/>
  <template #footer><el-button :disabled="busy" @click="pollingTarget=null">取消</el-button><el-button type="primary" :loading="busy" :disabled="uncertain" @click="savePolling(false)">保存周期</el-button></template>
 </el-dialog>
 <el-dialog :model-value="Boolean(confirmation)" title="确认创建升级任务" width="min(560px,94vw)" :close-on-click-modal="false" :close-on-press-escape="!busy" :show-close="!busy" @close="closeConfirmation">
  <template v-if="confirmation"><p>目标版本：<strong>{{confirmation.release.version}}</strong> · #{{confirmation.release.release_seq}} · {{confirmation.release.platform}}</p><p>更新范围：<strong>{{otaUpdateScope(confirmation.release)}}</strong></p><p>可信根：{{confirmation.release.key_id}}</p><p>升级方式：<strong>{{confirmation.recover?'升级并恢复故障暂停':'普通升级，保留暂停'}}</strong></p><ul><li v-for="machine in confirmation.machines" :key="machine.machine_id">{{machine.label}}（#{{machine.machine_id}}）</li></ul><el-alert :title="confirmation.recover?'仅恢复已核验故障暂停；人为禁用保持。旧进程无法确认退出时拒绝恢复。':'仅为以上设备创建普通升级任务，保留原禁用和暂停状态。'" type="warning" :closable="false"/><p>任务会在客户端正常联系服务器时领取。创建成功不表示安装或真实上报验收完成。</p></template>
  <el-alert v-if="error" :title="error" type="error" :closable="false" role="alert"/>
  <template #footer><el-button :disabled="busy" @click="closeConfirmation">取消</el-button><el-button type="primary" :loading="busy" :disabled="uncertain||!ui.authorized" @click="submit">明确确认，创建任务</el-button></template>
 </el-dialog>
</template>

<style scoped>
.ota-panel{margin-top:20px}.ota-form{margin-top:20px}.ota-form .el-button{margin-top:16px}.ota-results{margin-top:20px}.cell-sub{overflow-wrap:anywhere}h3{font-size:1rem;margin-top:20px}
</style>
