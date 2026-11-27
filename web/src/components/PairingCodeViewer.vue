<script setup lang="ts">
import {onMounted,onUnmounted,ref,watch} from 'vue';
import {ElMessage} from 'element-plus';
import {api} from '../api';
import {useUI} from '../store';
import SecretInput from './SecretInput.vue';

const props=defineProps<{codeId:number|null}>();
const emit=defineEmits<{close:[]}>();
const ui=useUI(),secret=ref(''),busy=ref(false);
const input=ref<{focus:()=>void;select:()=>void}>();
let generation=0,expiresAt:number|null=null,serverNow=0,origin=0;
let timer:ReturnType<typeof setInterval>,lastCheck=0;

/** 功能：清空秘密并关闭弹窗，使迟到响应失效；参数：无；返回值：无。 */
function close(){generation++;secret.value='';expiresAt=null;busy.value=false;emit('close');}

/** 功能：重新鉴权查询有效配对码，可在复制前重检；参数：copy是否复制；返回值：异步完成，失败清空秘密。 */
async function load(copy=false){
 const id=props.codeId;
 if(id===null||busy.value||!ui.can('pairing.manage'))return;
 const current=++generation;
 busy.value=true;
 try{
  const value=await api.mutate<{id:number;code:string;starts_at:number;expires_at:number|null;server_now:number}>(`/api/pairing-codes/${id}/reveal`,{});
  // 退出授权、切换记录或关闭后丢弃响应，避免旧请求重新显示秘密。
  if(current!==generation||props.codeId!==id||!ui.can('pairing.manage'))return;
  serverNow=value.server_now;origin=performance.now();expiresAt=value.expires_at;
  lastCheck=performance.now();secret.value=value.code;
  if(copy){
   try{await navigator.clipboard.writeText(value.code);ElMessage.success('配对码已复制');}
   catch{input.value?.focus();input.value?.select();ElMessage.info('剪贴板不可用，请按Ctrl+C复制已选中内容');}
  }
 }catch(error){
  if(current!==generation)return;
  close();ElMessage.error(error instanceof Error?error.message:'配对码读取失败');
 }finally{if(current===generation)busy.value=false;}
}

watch(()=>[props.codeId,ui.can('pairing.manage')],()=>{
 generation++;secret.value='';expiresAt=null;busy.value=false;
 if(props.codeId===null)return;
 if(!ui.can('pairing.manage')){close();return;}
 void load();
},{immediate:true});
// 列表刷新得知撤销或核销时立即清空；其他浏览器操作由定时重检和复制前重检确认。
watch(()=>ui.codes,()=>{
 const row=ui.codes.find(code=>code.id===props.codeId);
 if(row&&(row.revoked_at!==null||(row.kind==='single'&&row.uses>0)))close();
});
onMounted(()=>{
 timer=setInterval(()=>{
  if(props.codeId===null||!secret.value)return;
  if(expiresAt!==null&&serverNow+(performance.now()-origin)/1000>=expiresAt){close();return;}
  if(performance.now()-lastCheck>=15000)void load();
 },1000);
});
onUnmounted(()=>{clearInterval(timer);generation++;secret.value='';});
</script>
<template>
 <el-dialog :model-value="codeId!==null" title="查看配对码" width="min(520px,94vw)" :close-on-click-modal="false" @close="close">
  <p>有效期内可再次打开查看、复制。到期、撤销或单次码使用后停止提供。</p>
  <SecretInput ref="input" :model-value="secret" readonly aria-label="配对码"/>
  <el-button :loading="busy" :disabled="!secret||!ui.can('pairing.manage')" @click="load(true)">复制配对码</el-button>
  <template #footer><el-button @click="close">关闭</el-button></template>
 </el-dialog>
</template>
