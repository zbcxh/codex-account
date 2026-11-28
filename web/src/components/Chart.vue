<script setup lang="ts">
import {computed} from 'vue';import {fontSize} from '../font-size';
import {use} from 'echarts/core';import {BarChart,GraphChart} from 'echarts/charts';import {GridComponent,TooltipComponent,AriaComponent} from 'echarts/components';import {SVGRenderer} from 'echarts/renderers';import VChart from 'vue-echarts';
use([BarChart,GraphChart,GridComponent,TooltipComponent,AriaComponent,SVGRenderer]);
const props=defineProps<{option:Record<string,unknown>;label:string}>();
const emit=defineEmits<{roam:[event:{zoom?:number}];select:[accountId:string]}>();
/** 功能：转发容量柱图绑定的账号身份；参数：图表点击事件；返回值：无，无效及非柱形点击忽略。 */
function selectAccount(event:unknown){
 if(!event||typeof event!=='object'||!('seriesType' in event)||event.seriesType!=='bar'||!('data' in event))return;
 const value=event.data;
 if(value&&typeof value==='object'&&'accountId' in value&&typeof value.accountId==='string'&&value.accountId)emit('select',value.accountId);
}
/** 功能：安全转发拓扑缩放倍率；参数：ECharts漫游事件；返回值：无，平移事件不改变倍率。 */
function graphRoam(event:unknown){
 const zoom=event&&typeof event==='object'&&'zoom' in event?event.zoom:undefined;
 if(typeof zoom==='number'&&Number.isFinite(zoom))emit('roam',{zoom});
}
// 图表使用自身绘制的文字，显式传入字号才能与CSS正文同步。
const scaledOption=computed(()=>({...props.option,textStyle:{...(props.option.textStyle as Record<string,unknown>||{}),fontSize:12*fontSize.value/100}}));
</script><template><div class="chart-surface" role="img" :aria-label="label"><VChart :option="scaledOption" autoresize :init-options="{renderer:'svg'}" @graphroam="graphRoam" @click="selectAccount"/></div></template>
