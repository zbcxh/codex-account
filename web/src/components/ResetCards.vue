<script setup lang="ts">
import {ref,onMounted,computed,watch} from 'vue';
import {request} from '../api';
import {date} from '../domain';
import type {OfficialResetCards} from '../reset-cards';
const props=defineProps<{accountId:string;official?:OfficialResetCards}>();
interface ObservedCard {card_id:string;status:string;granted_at:number;expires_at:number|null;title:string|null;first_seen_at:number;last_seen_at:number}
interface Batch {id:number;remaining:number;quantity:number;received_at:number;expires_at:number|null;note:string}
interface Entry {id:number;batch_id:number;kind:string;quantity:number;occurred_at:number;recorded_at:number;actor_id:number;note:string}
interface Ledger {official:OfficialResetCards;observed_cards:ObservedCard[];available:number;batches:Batch[];history:Entry[]}
const ledger=ref<Ledger|null>(null),open=ref(false),busy=ref(false),error=ref('');
const summary=computed(()=>props.official??ledger.value?.official);
// 账号摘要随主快照轮询；打开详情时同步刷新，避免新余额与旧明细并列。
watch(()=>props.official,()=>{if(open.value&&!busy.value)void load();});
const path=`/api/account/${encodeURIComponent(props.accountId)}/reset-cards`;
const labels:Record<string,string>={receive:'领取',use:'使用',void:'作废'};
const statuses:Record<string,string>={available:'可用',redeeming:'兑换中',redeemed:'已兑换',unknown:'未知'};
/** 功能：读取自动重置卡及兼容人工历史；参数：无；返回值：异步完成，失败保留原记录。 */
async function load(){busy.value=true;error.value='';try{ledger.value=await request<Ledger>(path);}catch(e){error.value=e instanceof Error?e.message:'读取失败';}finally{busy.value=false;}}
onMounted(load);
</script>
<template>
 <div><el-button link type="primary" @click="open=true;load()">重置卡 · 当前可用 {{summary?.available_count??'未知'}} 张</el-button><small v-if="error&&!open" class="cell-sub">重置卡读取失败</small></div>
 <el-dialog v-model="open" title="账号重置卡" width="min(950px, 95vw)" append-to-body :close-on-click-modal="false">
  <p>当前可用 <b>{{summary?.available_count??'未知'}}</b> 张。{{ledger?.official?.collected_at?'采集于 '+date(ledger.official.collected_at):'尚未收到自动采集结果，请升级采集器。'}}</p>
  <p class="small-label">只读采集，不会使用重置卡。可用张数来自官方及待接管的管理员补录，明细可能不完整；卡片未返回不代表已使用或作废。</p>
  <p v-if="summary?.manual_pending_count" class="small-label">含人工补录 {{summary.manual_pending_count}} 张，官方数量 {{summary.official_available_count??'未知'}}；后续更新的官方采集接管后不再叠加。</p>
  <el-alert v-if="error" :title="error" type="error" :closable="false"/>
  <el-button :loading="busy" @click="load">刷新面板数据</el-button>
  <h4>本次官方明细</h4><p v-if="ledger?.official?.credits===null">官方未提供明细，无法判断每张卡的有效期。</p>
  <el-table :data="ledger?.official?.credits??[]" empty-text="本次无明细"><el-table-column prop="title" label="重置卡" min-width="140"/><el-table-column label="状态"><template #default="{row}">{{statuses[row.status]??'未知'}}</template></el-table-column><el-table-column label="领取时间" min-width="170"><template #default="{row}">{{date(row.granted_at)}}</template></el-table-column><el-table-column label="到期时间" min-width="170"><template #default="{row}">{{row.expires_at===null?'无到期时间':date(row.expires_at)}}</template></el-table-column></el-table>
  <h4>已观察到的卡片</h4><p class="small-label">保留曾由官方返回的卡片。状态为最后一次观察值，不代表当前仍可用；领取记录可能早于接入时间。</p>
  <el-table :data="ledger?.observed_cards??[]"><el-table-column prop="title" label="重置卡"/><el-table-column label="最后状态"><template #default="{row}">{{statuses[row.status]??'未知'}}</template></el-table-column><el-table-column label="领取时间" min-width="165"><template #default="{row}">{{date(row.granted_at)}}</template></el-table-column><el-table-column label="到期时间" min-width="165"><template #default="{row}">{{row.expires_at===null?'无到期时间':date(row.expires_at)}}</template></el-table-column><el-table-column label="最后观察" min-width="165"><template #default="{row}">{{date(row.last_seen_at)}}</template></el-table-column></el-table>
  <template v-if="ledger?.history.length"><h4>人工补录与操作历史（保留记录）</h4><el-table :data="ledger.history"><el-table-column label="操作"><template #default="{row}">{{labels[row.kind]}}</template></el-table-column><el-table-column prop="batch_id" label="批次"/><el-table-column prop="quantity" label="张数"/><el-table-column label="发生时间" min-width="165"><template #default="{row}">{{date(row.occurred_at)}}</template></el-table-column><el-table-column prop="actor_id" label="操作人编号"/><el-table-column prop="note" label="备注"/></el-table></template>
 </el-dialog>
</template>
