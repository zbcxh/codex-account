<script setup lang="ts">
import {ref,onMounted} from 'vue';
import {request} from '../api';
import {useUI} from '../store';
import {date} from '../domain';
const props=defineProps<{accountId:string}>(),ui=useUI();
interface Batch {id:number;remaining:number;quantity:number;received_at:number;expires_at:number|null;note:string}
interface Entry {id:number;batch_id:number;kind:string;quantity:number;occurred_at:number;recorded_at:number;actor_id:number;note:string}
interface Ledger {available:number;batches:Batch[];history:Entry[]}
const ledger=ref<Ledger|null>(null),open=ref(false),busy=ref(false),error=ref('');
const kind=ref('receive'),quantity=ref(1),batch=ref<number|null>(null),occurred=ref(new Date()),expires=ref<Date|null>(null),note=ref('');
const path=`/api/account/${encodeURIComponent(props.accountId)}/reset-cards`;
const labels:Record<string,string>={receive:'领取',use:'使用',void:'作废'};
/** 功能：读取账号重置卡记录；参数：无；返回值：异步完成，失败保留原记录。 */
async function load(){busy.value=true;error.value='';try{ledger.value=await request<Ledger>(path);}catch(e){error.value=e instanceof Error?e.message:'读取失败';}finally{busy.value=false;}}
/** 功能：保存一次人工登记，不自动重试未知结果；参数：无；返回值：异步完成。 */
async function save(){
 if(busy.value)return;busy.value=true;error.value='';
 try{ledger.value=await request<Ledger>(path,{method:'POST',body:{request_id:crypto.randomUUID(),kind:kind.value,quantity:quantity.value,batch_id:kind.value==='receive'?null:batch.value,occurred_at:Math.floor(occurred.value.getTime()/1000),expires_at:kind.value==='receive'&&expires.value?Math.floor(expires.value.getTime()/1000):null,note:note.value}});note.value='';quantity.value=1;}
 catch(e){error.value=e instanceof Error?e.message:'保存失败';}finally{busy.value=false;}
}
onMounted(load);
</script>
<template>
 <div><el-button link type="primary" @click="open=true;load()">重置卡 · 可用 {{ledger?.available??'未知'}} 张</el-button><small v-if="error&&!open" class="cell-sub">重置卡读取失败</small></div>
 <el-dialog v-model="open" title="账号重置卡" width="min(900px, 95vw)" append-to-body :close-on-click-modal="false">
  <p>可用 <b>{{ledger?.available??'未知'}}</b> 张。此处只记录人工领取和使用情况，额度以采集上报为准；过期卡不计入可用张数。</p>
  <el-alert v-if="error" :title="error" type="error" :closable="false"/>
  <el-button :loading="busy" @click="load">刷新记录</el-button>
  <el-form v-if="ui.can('accounts.edit')" label-width="90px" @submit.prevent="save">
   <el-form-item label="操作"><el-select v-model="kind"><el-option v-for="(label,key) in labels" :key="key" :value="key" :label="label"/></el-select></el-form-item>
   <el-form-item v-if="kind!=='receive'" label="领取批次"><el-select v-model="batch" placeholder="选择批次"><el-option v-for="b in ledger?.batches.filter(b=>b.remaining>0)" :key="b.id" :value="b.id" :label="`批次 ${b.id} · 剩余 ${b.remaining} 张 · ${date(b.received_at)}`"/></el-select></el-form-item>
   <el-form-item label="张数"><el-input-number v-model="quantity" :min="1" :max="10000" :precision="0"/></el-form-item>
   <el-form-item label="发生时间"><el-date-picker v-model="occurred" type="datetime" :clearable="false"/></el-form-item>
   <el-form-item v-if="kind==='receive'" label="有效期至"><el-date-picker v-model="expires" type="datetime" placeholder="可选，留空为未设置"/></el-form-item>
   <el-form-item label="备注"><el-input v-model="note" maxlength="500" show-word-limit/></el-form-item>
   <el-form-item><el-button type="primary" native-type="submit" :loading="busy" :disabled="kind!=='receive'&&!batch">登记{{labels[kind]}}</el-button></el-form-item>
  </el-form>
  <h4>领取批次</h4><el-table :data="ledger?.batches??[]"><el-table-column prop="id" label="批次" width="70"/><el-table-column prop="quantity" label="领取"/><el-table-column prop="remaining" label="未使用/作废"/><el-table-column label="有效期" min-width="165"><template #default="{row}">{{row.expires_at===null?'未设置':date(row.expires_at)}}</template></el-table-column><el-table-column prop="note" label="备注"/></el-table>
  <h4>操作历史</h4><el-table :data="ledger?.history??[]"><el-table-column label="操作"><template #default="{row}">{{labels[row.kind]}}</template></el-table-column><el-table-column prop="batch_id" label="批次"/><el-table-column prop="quantity" label="张数"/><el-table-column label="发生时间" min-width="165"><template #default="{row}">{{date(row.occurred_at)}}</template></el-table-column><el-table-column prop="actor_id" label="操作人编号"/><el-table-column prop="note" label="备注"/></el-table>
 </el-dialog>
</template>
