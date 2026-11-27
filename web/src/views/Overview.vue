<script setup lang="ts">
import {fontSize} from '../font-size';
import {computed,ref,watch} from 'vue';
import {Refresh,Plus,Minus} from '@element-plus/icons-vue';
import PageHeading from '../components/PageHeading.vue';import Chart from '../components/Chart.vue';
import {useData} from '../store';import {useAuth} from '../auth';import {menuPages} from '../menus';
import {overviewScope} from '../overview';import {accountName,remaining,risk,date,online} from '../domain';import {theme} from '../theme';
const data=useData(),auth=useAuth(),pool=ref('all'),zoom=ref(1),graphVersion=ref(0);
const scope=computed(()=>overviewScope(data.accounts,data.snapshot?.machines??[],pool.value));
const active=computed(()=>scope.value.machines.filter(machine=>online(machine,data.now)));
const allowedPages=computed(()=>menuPages(auth.menus));
const summaries=computed(()=>['public','private'].map(key=>{
 const accounts=data.accounts.filter(account=>(account.pool??'public')===key);
 return {key,label:key==='public'?'公共池':'专属池',count:accounts.length,active:accounts.filter(account=>account.in_use).length,warnings:accounts.filter(risk).length};
}));
const metrics=computed(()=>[{label:'在线设备',value:active.value.length,unit:`/ ${scope.value.machines.length} 台`},{label:'在用账号',value:scope.value.accounts.filter(account=>account.in_use).length,unit:'个'},{label:'额度预警',value:scope.value.accounts.filter(risk).length,unit:'个'},{label:'设备在线率',value:scope.value.machines.length?Math.round(active.value.length/scope.value.machines.length*100):'—',unit:'%'}]);
const bars=computed(()=>{
 const list=scope.value.accounts.filter(account=>remaining(account)!==null);
 return {aria:{enabled:true},grid:{left:8,right:45,top:8,bottom:8,containLabel:true},tooltip:{trigger:'axis',renderMode:'richText'},xAxis:{type:'value',max:100,axisLabel:{color:'#7991a7',formatter:'{value}%'},splitLine:{lineStyle:{color:theme.value==='light'?'#e3edf5':'#214354'}}},yAxis:{type:'category',data:list.map(accountName),axisLabel:{color:theme.value==='light'?'#365675':'#bad9e9',width:140,overflow:'truncate'},axisLine:{show:false},axisTick:{show:false}},series:[{type:'bar',data:list.map(account=>({value:remaining(account),itemStyle:{color:(remaining(account)??100)<20?'#d99a45':'#26a4b9'}})),barWidth:12,label:{show:true,position:'right',formatter:'{c}%',color:'#7991a7'}}]};
});
const graph=computed(()=>{
 const nodes=[{id:'server',name:'额度服务',value:active.value.length,symbolSize:54,itemStyle:{color:'#149db8'}}],links:{source:string;target:string}[]=[];
 // 只从服务端已授权并经过池筛选的设备建图，不通过设备关系反查其他账号。
 for(const machine of scope.value.machines){nodes.push({id:String(machine.machine_id),name:machine.label,value:online(machine,data.now)?1:0,symbolSize:30,itemStyle:{color:online(machine,data.now)?'#38b993':'#8295a7'}});links.push({source:'server',target:String(machine.machine_id)});}
 return {aria:{enabled:true},tooltip:{renderMode:'richText'},series:[{type:'graph',layout:'circular',roam:true,zoom:zoom.value,scaleLimit:{min:.5,max:3},data:nodes,links,label:{show:true,position:'bottom',color:theme.value==='light'?'#365675':'#a8ccdd',fontSize:10*fontSize.value/100},lineStyle:{color:'#539eb1',type:'dashed',opacity:.6},emphasis:{focus:'adjacency'}}]};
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
   <section class="panel trend-panel"><div class="panel-head"><span class="panel-title">账号剩余容量</span><el-tag size="small">{{scope.accounts.some(account=>account.windows.some(window=>window.quota_estimated))?'含推算恢复值':'最新读数 · 非历史趋势'}}</el-tag></div><div class="panel-body"><Chart v-if="scope.accounts.some(account=>remaining(account)!==null)" :option="bars" label="当前账号池各账号主窗口剩余额度百分比"/><el-empty v-else description="当前范围没有可用额度读数"/><p class="small-label">到达重置时间的已知额度按预计恢复展示，待新上报确认。</p></div></section>
   <section class="panel"><div class="panel-head topology-head"><span class="panel-title">设备连接拓扑</span><div class="zoom-controls"><el-button :icon="Minus" size="small" :disabled="zoom<=.5||!scope.machines.length" aria-label="缩小拓扑" @click="setZoom(zoom/1.25)"/><span class="mono">{{Math.round(zoom*100)}}%</span><el-button :icon="Plus" size="small" :disabled="zoom>=3||!scope.machines.length" aria-label="放大拓扑" @click="setZoom(zoom*1.25)"/><el-button size="small" :disabled="!scope.machines.length" @click="resetGraph">还原</el-button></div></div><Chart v-if="scope.machines.length" :key="graphVersion" :option="graph" label="当前范围设备在线拓扑，支持滚轮缩放和拖动平移" @roam="roam"/><el-empty v-else description="当前范围没有可见设备"/><p class="small-label topology-note">滚轮缩放 · 拖动平移 · 缩放范围 50%–300%</p></section>
   <section class="panel"><div class="panel-head"><span class="panel-title">账号概况</span><RouterLink v-if="allowedPages.some(page=>page.path==='/accounts')" :to="{path:'/accounts',query:{pool:pool==='all'?undefined:pool}}">查看全部</RouterLink></div><div class="panel-body"><div v-for="account in scope.accounts" :key="account.key" class="account-mini"><div class="flex-between"><span>{{accountName(account)}} <el-tag size="small">{{account.pool==='private'?'专属池':'公共池'}}</el-tag></span><span class="cyan mono">{{account.windows.some(window=>window.quota_estimated)?'预计 ':''}}{{remaining(account)===null?'未知':remaining(account)+'%'}}</span></div><div class="mini-footer">在线 {{account.active_machine_count}} 台 · {{account.plan_type||'套餐未知'}}</div></div><el-empty v-if="!scope.accounts.length" description="当前范围没有可见账号"/></div></section>
   <section class="panel"><div class="panel-head"><span class="panel-title">在线设备</span><RouterLink v-if="allowedPages.some(page=>page.path==='/devices')" to="/devices">查看详情</RouterLink></div><div class="panel-body"><div v-for="machine in active" :key="machine.machine_id" class="device-line"><span class="status-pill">在线</span><div class="device-info"><b>{{machine.label}}</b><small>{{machine.account_redacted?'无权查看账号':accountName(machine)}}</small></div></div><el-empty v-if="!active.length" description="当前范围没有在线设备"/></div></section>
   <section class="panel"><div class="panel-head"><span class="panel-title">最近成功上报</span></div><div class="panel-body"><div v-for="machine in [...scope.machines].filter(item=>item.last_ok_at).sort((a,b)=>(b.last_ok_at??0)-(a.last_ok_at??0)).slice(0,4)" :key="machine.machine_id" class="event"><time>{{date(machine.last_ok_at)}}</time><p>{{machine.label}}<small>{{machine.source==='app_server'?'app-server核验来源':'历史或未知来源，不能确认当前身份'}}</small></p></div><p class="small-label">展示当前范围最新记录，不作为完整审计日志。</p></div></section>
  </div>
 </template><el-empty v-else description="等待可用服务数据"/>
</template>
<style scoped>
.pool-summary{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;margin-bottom:18px}.pool-card{display:flex;align-items:center;gap:20px;padding:18px;flex-wrap:wrap}.pool-card strong{font-size:22px;color:var(--cyan)}.topology-head{flex-wrap:wrap;gap:10px}.zoom-controls{display:flex;align-items:center;gap:8px}.zoom-controls .el-button+.el-button{margin-left:0}.zoom-controls .mono{min-width:48px;text-align:center}.topology-note{padding:0 18px 12px}@media(max-width:760px){.pool-summary{grid-template-columns:1fr}.pool-card{gap:12px}}
</style>
