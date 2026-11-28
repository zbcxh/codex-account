<script setup lang="ts">
import {computed,ref,onMounted,onUnmounted,watch} from 'vue';import type {Machine} from '../types';import {accountName,date,online} from '../domain';
const props=defineProps<{machines:Machine[];now:number;zoom:number;paused:boolean;rotationSpeed?:number}>(),emit=defineEmits<{select:[id:number];roam:[event:{zoom:number}]}>();
/** 功能：规范连续速度；参数：可选0至100速度；返回值：限界速度，缺省25沿用120秒一圈。 */
const speed=computed(()=>typeof props.rotationSpeed==='number'&&Number.isFinite(props.rotationSpeed)?Math.max(0,Math.min(100,props.rotationSpeed)):25);
/** 功能：计算设备与太极共同的周期；参数：连续速度；返回值：秒数，0速为无限周期并停止调度。 */
const rotationDuration=computed(()=>speed.value>0?3000/speed.value:Infinity);
const hovered=ref<Machine|null>(null),focused=ref(false),dragging=ref(false),pan=ref({x:0,y:0});let last={x:0,y:0};
const track=ref<SVGPathElement|null>(null),trackLength=ref(0),phase=ref(0),hidden=ref(document.hidden),reduced=ref(false);
let frame=0,previous=0,motion:MediaQueryList|null=null;
const running=computed(()=>speed.value>0&&trackLength.value>0&&!props.paused&&!hovered.value&&!focused.value&&!dragging.value&&!hidden.value&&!reduced.value);
// 两条阴阳鱼轮廓组成连续闭合轨迹；节点和连线共用同一点，中心服务不参与运动。
const trajectory='M200 50 A125 125 0 0 1 200 300 A62.5 62.5 0 0 1 200 175 A62.5 62.5 0 0 0 200 50 A125 125 0 0 0 200 300 A62.5 62.5 0 0 0 200 175 A62.5 62.5 0 0 1 200 50 Z';
const nodes=computed(()=>props.machines.map((machine,index)=>{
 const point=track.value&&trackLength.value?track.value.getPointAtLength(((phase.value+index/props.machines.length)%1)*trackLength.value):{x:200,y:50};
 return {machine,x:point.x,y:point.y};
}));
/** 功能：同步页面可见及减少动态偏好；参数：无；返回值：无。 */
function syncMotion(){hidden.value=document.hidden;reduced.value=Boolean(motion?.matches);}
/** 功能：以最多约30帧推进轨迹相位；参数：动画时间戳毫秒；返回值：无，暂停不累积跳跃。 */
function animate(timestamp:number){
 if(!running.value)return;
 if(!previous)previous=timestamp;
 const elapsed=timestamp-previous;
 if(elapsed>=1000/30){phase.value=(phase.value+Math.min(elapsed,100)/1000/rotationDuration.value)%1;previous=timestamp;}
 frame=requestAnimationFrame(animate);
}
watch(running,value=>{cancelAnimationFrame(frame);previous=0;if(value)frame=requestAnimationFrame(animate);});
onMounted(()=>{trackLength.value=track.value?.getTotalLength()??0;motion=window.matchMedia('(prefers-reduced-motion: reduce)');motion.addEventListener('change',syncMotion);document.addEventListener('visibilitychange',syncMotion);syncMotion();});
onUnmounted(()=>{cancelAnimationFrame(frame);motion?.removeEventListener('change',syncMotion);document.removeEventListener('visibilitychange',syncMotion);});
/** 功能：开始拖动当前拓扑视图；参数：指针事件；返回值：无。 */
function start(event:PointerEvent){if(event.button!==0)return;dragging.value=true;last={x:event.clientX,y:event.clientY};(event.currentTarget as SVGElement).setPointerCapture(event.pointerId);}
/** 功能：按SVG比例平移视图；参数：指针事件；返回值：无。 */
function move(event:PointerEvent){if(!dragging.value)return;const box=(event.currentTarget as SVGElement).getBoundingClientRect();pan.value={x:pan.value.x+(event.clientX-last.x)*400/box.width,y:pan.value.y+(event.clientY-last.y)*350/box.height};last={x:event.clientX,y:event.clientY};}
/** 功能：结束平移并恢复悬停判断；参数：无；返回值：无。 */
function stop(){dragging.value=false;}
</script>
<template><div class="device-topology" :class="{paused:paused||Boolean(hovered)||focused||dragging}" @focusin="focused=true" @focusout="focused=false">
 <svg viewBox="0 0 400 350" aria-label="额度服务固定居中，近七天设备沿太极轨迹运动，在线实线离线虚线" @pointerdown="start" @pointermove="move" @pointerup="stop" @pointercancel="stop" @wheel.prevent="emit('roam',{zoom:$event.deltaY<0?1.1:1/1.1})">
  <g :transform="`translate(${200+pan.x} ${175+pan.y}) scale(${zoom}) translate(-200 -175)`">
   <!-- 太极仅为装饰背景，不拦截设备点击，并与拓扑共同暂停及调速。 -->
   <g class="taichi" :transform="`rotate(${phase*360} 200 175)`" aria-hidden="true"><circle cx="200" cy="175" r="103" fill="#f8fafc" stroke="#0f172a" stroke-width="1"/><path d="M200 72 A103 103 0 0 1 200 278 A51.5 51.5 0 0 1 200 175 A51.5 51.5 0 0 0 200 72Z" fill="#0f172a"/><circle cx="200" cy="123.5" r="13" fill="#f8fafc"/><circle cx="200" cy="226.5" r="13" fill="#0f172a"/></g>
   <path ref="track" :d="trajectory" class="orbit" visibility="hidden"/>
   <g class="rotating"><g v-for="node in nodes" :key="node.machine.machine_id"><line x1="200" y1="175" :x2="node.x" :y2="node.y" :class="online(node.machine,now)?'connected':'disconnected'"/>
    <g :transform="`translate(${node.x} ${node.y})`"><g class="upright" role="button" tabindex="0" :aria-label="node.machine.label+'，查看详情'" @pointerdown.stop @mouseenter="hovered=node.machine" @mouseleave="hovered=null" @focus="hovered=node.machine" @blur="hovered=null" @click="emit('select',node.machine.machine_id)" @keydown.enter="emit('select',node.machine.machine_id)" @keydown.space.prevent="emit('select',node.machine.machine_id)"><circle r="15" :class="online(node.machine,now)?'device online':'device offline'"/><text y="33" text-anchor="middle">{{node.machine.label.length>12?node.machine.label.slice(0,11)+'…':node.machine.label}}</text><title>{{node.machine.label}} · {{online(node.machine,now)?'在线':'离线'}} · 最近成功采集 {{date(node.machine.last_ok_at)}}</title></g></g>
   </g></g><circle cx="200" cy="175" r="10" class="server"/><text x="200" y="199" text-anchor="middle" class="server-label">额度服务</text>
  </g>
 </svg>
 <div v-if="hovered" class="topology-tooltip"><b>{{hovered.label}}</b><span>{{online(hovered,now)?'在线':'离线'}} · {{hovered.hostname??'主机名不可见'}}</span><span>账号：{{hovered.account_redacted?'无权查看':accountName(hovered)}}</span><span>最近采集：{{date(hovered.last_ok_at)}}</span><span v-if="hovered.last_ip">来源 IP：{{hovered.last_ip}}</span><small>点击查看设备详情</small></div>
</div></template>
<style scoped>
.device-topology{position:relative;min-height:350px;overflow:hidden}.device-topology svg{display:block;width:100%;height:350px;touch-action:none;cursor:grab}.device-topology svg:active{cursor:grabbing}.orbit{fill:none;stroke:var(--line);stroke-dasharray:3 6}.connected{stroke:#38b993;stroke-width:1.5}.disconnected{stroke:#8295a7;stroke-width:1.5;stroke-dasharray:5 5}.server{fill:#149db8;stroke:var(--panel);stroke-width:3}.server-label{fill:var(--text);font-size:10px;font-weight:600}.device{stroke:var(--panel);stroke-width:3}.online{fill:#38b993}.offline{fill:#8295a7}.upright{cursor:pointer}.upright:focus{outline:none}.upright:focus circle{stroke:var(--text);stroke-width:4}text{fill:var(--text);font-size:11px;pointer-events:none}.rotating{transform-origin:200px 175px;}.upright{transform-origin:0 0;}.taichi{opacity:.1;filter:blur(3px);pointer-events:none;}.paused .rotating,.paused .upright,.paused .taichi{animation-play-state:paused}.topology-tooltip{position:absolute;top:8px;left:12px;display:grid;gap:5px;background:var(--panel);border:1px solid var(--line);box-shadow:0 4px 15px #0002;border-radius:4px;padding:12px;pointer-events:none;max-width:90%;font-size:12px;z-index:2;overflow-wrap:anywhere}@keyframes orbit{to{transform:rotate(360deg)}}@keyframes counter{to{transform:rotate(-360deg)}}@media(prefers-reduced-motion:reduce){.rotating,.upright,.taichi{animation:none}}
</style>





