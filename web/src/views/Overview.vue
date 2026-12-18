<script setup lang="ts">
import {matchesAccountPool} from '../domain';
import {fontSize} from '../font-size';
import {computed,ref,watch,onMounted,onUnmounted} from 'vue';
import {Refresh,Plus,Minus} from '@element-plus/icons-vue';
import DeviceTopology from '../components/DeviceTopology.vue';import DeviceDetails from '../components/DeviceDetails.vue';
import PageHeading from '../components/PageHeading.vue';import Chart from '../components/Chart.vue';
import {useData} from '../store';import {useAuth} from '../auth';import {menuPages} from '../menus';
import {overviewScope,topologyMachines,capacityDeviceText} from '../overview';import {accountName,remaining,risk,date,online} from '../domain';import {theme} from '../theme';
import {capacityOrder} from '../table-sorting';
import {useRouter} from 'vue-router';
const router=useRouter(),rotationSpeed=ref(25);
/** 功能：点击容量柱图跳转到对应账号额度；参数：账号编号；返回值：无，只允许当前可见账号及已授权页面。 */
function openAccount(accountId:string){
 const account=scope.value.accounts.find(item=>item.account_id===accountId);
 if(account&&auth.can('menu.accounts'))void router.push({path:'/accounts',query:{account_id:accountId,q:accountName(account)}});
}
const data=useData(),auth=useAuth(),pool=ref('all'),zoom=ref(1),graphVersion=ref(0);
const scope=computed(()=>overviewScope(data.accounts,data.snapshot?.machines??[],pool.value));
const selectedId=ref<number|null>(null),paused=ref(false),pageHidden=ref(document.hidden);const selected=computed(()=>data.snapshot?.machines.find(machine=>machine.machine_id===selectedId.value));
const topology=computed(()=>topologyMachines(scope.value.machines,data.now));
/** 功能：页面不可见时停止拓扑动画，避免后台消耗；参数：无；返回值：无。 */
function visibility(){pageHidden.value=document.hidden;}
onMounted(()=>document.addEventListener('visibilitychange',visibility));onUnmounted(()=>document.removeEventListener('visibilitychange',visibility));
const active=computed(()=>scope.value.machines.filter(machine=>online(machine,data.now)));
const allowedPages=computed(()=>menuPages(auth.menus));
const summaries=computed(()=>['public','private'].map(key=>{
 const accounts=data.accounts.filter(account=>matchesAccountPool(account,key));
 return {key,label:key==='public'?'公共池':'专属池',count:accounts.length,active:accounts.filter(account=>account.in_use).length,warnings:accounts.filter(risk).length};
}));
const metrics=computed(()=>[{label:'在线设备',value:active.value.length,unit:`/ ${scope.value.machines.length} 台`},{label:'在用账号',value:scope.value.accounts.filter(account=>account.in_use).length,unit:'个'},{label:'额度预警',value:scope.value.accounts.filter(risk).length,unit:'个'},{label:'设备在线率',value:scope.value.machines.length?Math.round(active.value.length/scope.value.machines.length*100):'—',unit:'%'}]);
const bars=computed(()=>{
 const list=[...scope.value.accounts].sort((a,b)=>capacityOrder(a,b,remaining(a),remaining(b)));
 return {aria:{enabled:true},grid:{left:45,right:20,top:28,bottom:90},tooltip:{trigger:'axis',renderMode:'richText',formatter:(items:{dataIndex:number}[])=>{const account=list[items[0]?.dataIndex??-1];return account?`${accountName(account)}\n${account.in_use?'在线':'离线'} · 剩余 ${remaining(account)??'未知'}%\n${capacityDeviceText(account.machines)}`:'';}},xAxis:{type:'category',data:list.map(accountName),axisLabel:{color:'#7991a7',rotate:35,width:110,overflow:'truncate',interval:0}},yAxis:{type:'value',max:100,axisLabel:{formatter:'{value}%'}},series:[{type:'bar',data:list.map(account=>({accountId:account.account_id,value:remaining(account),itemStyle:{color:(remaining(account)??100)<20?'#d99a45':'#26a4b9'}})),barMaxWidth:36,label:{show:true,position:'top',formatter:(item:{value:number|null})=>item.value===null?'未知':item.value+'%',color:'#7991a7'}}]};
});
/** 功能：调整拓扑缩放并限制可用范围；参数：目标倍率；返回值：无。 */
function setZoom(value:number){zoom.value=Math.max(.5,Math.min(3,value));}
/** 功能：同步滚轮缩放，避免数据刷新跳回旧倍率；参数：ECharts漫游事件；返回值：无。 */
function roam(event:{zoom?:number}){if(typeof event.zoom==='number'&&Number.isFinite(event.zoom))setZoom(zoom.value*event.zoom);}
/** 功能：还原缩放和平移；参数：无；返回值：无，重建拓扑视图。 */
function resetGraph(){zoom.value=1;graphVersion.value++;}
watch(pool,resetGraph);
</script>
<template>
 <PageHeading title="额度运行态势" note="仅统计当前用户有权查看的账号和设备，设备关联不会额外开放专属账号。" eyebrow="LIVE OPERATIONS CENTER"><el-button :icon="Refresh" :loading="data.loading" @click="data.refresh">刷新数据</el-button></PageHeading>
 <template v-if="data.snapshot">
  <div class="pool-summary"><section v-for="summary in summaries" :key="summary.key" class="panel pool-card"><b>{{summary.label}}</b><span>可见账号 <strong>{{summary.count}}</strong></span><span>在用 {{summary.active}} · 额度预警 {{summary.warnings}}</span></section></div>
  <div class="toolbar"><el-radio-group v-model="pool" aria-label="概览账号池"><el-radio-button value="all">全部账号池</el-radio-button><el-radio-button value="public">公共池</el-radio-button><el-radio-button value="private">专属池</el-radio-button></el-radio-group><span class="small-label">统计与图表随账号池同步筛选</span></div>
  <div class="metrics"><div v-for="metric in metrics" :key="metric.label" class="metric"><div class="metric-top">{{metric.label}}</div><div class="metric-value">{{metric.value}}<small>{{metric.unit}}</small></div><div class="metric-bottom">当前可见范围</div></div></div>
  <div class="dashboard-grid">
   <section class="panel trend-panel"><div class="panel-head"><span class="panel-title">账号剩余容量</span><el-tag size="small">{{scope.accounts.some(account=>account.windows.some(window=>window.quota_estimated))?'含推算恢复值':'最新读数 · 非历史趋势'}}</el-tag></div><div class="panel-body"><div v-if="scope.accounts.length" class="capacity-scroll"><div :style="{minWidth:Math.max(450,scope.accounts.length*70)+'px'}"><Chart :option="bars" label="全部可见账号主窗口剩余容量柱状图，点击查看账号额度" @select="openAccount"/></div></div><p v-if="scope.accounts.some(account=>remaining(account)===null)" class="small-label">未知额度账号：{{scope.accounts.filter(account=>remaining(account)===null).map(accountName).join('、')}}</p><el-empty v-if="!scope.accounts.length" description="当前范围没有账号"/><p class="small-label">到达重置时间的已知额度按预计恢复展示，待新上报确认。</p></div></section>
   <section class="panel"><div class="panel-head topology-head"><span class="panel-title">设备连接拓扑</span><div class="zoom-controls"><label class="topology-speed"><span>速度 {{rotationSpeed}}</span><el-slider v-model="rotationSpeed" :min="0" :max="100" aria-label="拓扑旋转速度"/></label><el-button size="small" @click="paused=!paused">{{paused?'继续旋转':'暂停旋转'}}</el-button><el-button :icon="Minus" size="small" :disabled="zoom<=.5||!scope.machines.length" aria-label="缩小拓扑" @click="setZoom(zoom/1.25)"/><span class="mono">{{Math.round(zoom*100)}}%</span><el-button :icon="Plus" size="small" :disabled="zoom>=3||!scope.machines.length" aria-label="放大拓扑" @click="setZoom(zoom*1.25)"/><el-button size="small" :disabled="!scope.machines.length" @click="resetGraph">还原</el-button></div></div><DeviceTopology v-if="topology.length" :key="graphVersion" :machines="topology" :now="data.now" :zoom="zoom" :paused="paused||pageHidden" :rotation-speed="rotationSpeed" @roam="roam" @select="selectedId=$event"/><el-empty v-else description="近7天没有成功采集的可见设备"/><p class="small-label topology-note">悬停摘要 · 点击详情 · 在线实线 / 离线虚线 · 仅近7天采集设备</p></section>
   <section class="panel"><div class="panel-head"><span class="panel-title">在线设备</span><RouterLink v-if="allowedPages.some(page=>page.path==='/devices')" to="/devices">查看详情</RouterLink></div><div class="panel-body"><div v-for="machine in active" :key="machine.machine_id" class="device-line"><span class="status-pill">在线</span><div class="device-info"><b>{{machine.label}}</b><small>{{machine.account_redacted?'无权查看账号':accountName(machine)}}</small></div></div><el-empty v-if="!active.length" description="当前范围没有在线设备"/></div></section>
   <section class="panel"><div class="panel-head"><span class="panel-title">最近成功上报</span></div><div class="panel-body"><div v-for="machine in [...scope.machines].filter(item=>item.last_ok_at).sort((a,b)=>(b.last_ok_at??0)-(a.last_ok_at??0)).slice(0,4)" :key="machine.machine_id" class="event"><time>{{date(machine.last_ok_at)}}</time><p>{{machine.label}}<small>{{machine.source==='app_server'?'app-server核验来源':'历史或未知来源，不能确认当前身份'}}</small></p></div><p class="small-label">展示当前范围最新记录，不作为完整审计日志。</p></div></section>
  </div>
 </template><el-empty v-else description="等待可用服务数据"/>
<DeviceDetails :machine="selected" @close="selectedId=null"/></template>
<style scoped>
.dashboard-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.trend-panel{grid-column:auto}.capacity-scroll{overflow-x:auto}.capacity-scroll :deep(.chart-surface){height:350px}.pool-summary{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;margin-bottom:18px}.pool-card{display:flex;align-items:center;gap:20px;padding:18px;flex-wrap:wrap}.pool-card strong{font-size:22px;color:var(--cyan)}.topology-head{flex-wrap:wrap;gap:10px}.zoom-controls{display:flex;align-items:center;gap:8px}.zoom-controls .el-button+.el-button{margin-left:0}.zoom-controls .mono{min-width:48px;text-align:center}.topology-note{padding:0 18px 12px}@media(max-width:760px){.dashboard-grid{grid-template-columns:1fr}.pool-summary{grid-template-columns:1fr}.pool-card{gap:12px}}
</style>




<style scoped>.topology-speed{display:flex;align-items:center;gap:10px;font-size:12px;white-space:nowrap}.topology-speed .el-slider{width:110px}</style>

