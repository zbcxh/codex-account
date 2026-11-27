<script setup lang="ts">
import { reactive, ref, watch } from 'vue';
import { api, ApiError } from '../api';
import { useUI } from '../store';
import SecretInput from './SecretInput.vue';

const ui = useUI();
const configured = ref<boolean | null>(null);
const webhook = ref('');
const busy = ref(false);
const error = ref('');
const notice = ref('');
interface Delivery { id: number; kind: string; triggered_at: number; status: string; result_code: string | null; device_name: string | null;channel?:string;user_id?:number|null }
interface Status { configured: boolean; deliveries: Delivery[] }
const deliveries = ref<Delivery[]>([]);
const kinds: Record<string, string> = { test: '测试消息', devices: '多设备上线', reset_primary: '主窗口重置', reset_secondary: '次窗口重置' };
const statuses: Record<string, string> = { sending: '发送中', sent: '企微已接收', failed: '发送失败', unknown: '结果未知',skipped:'未发送' };

/** 功能：显示触发时间；参数：seconds 为 Unix 秒；返回值：本机日期时间。 */
function date(seconds: number) { return new Date(seconds * 1000).toLocaleString(); }

/** 功能：显式发送测试消息并读取结果；参数：无；返回值：异步完成。 */
async function test() {
  if (busy.value || !ui.can('notifications.manage') || !configured.value) return;
  busy.value = true;
  error.value = '';
  notice.value = '';
  try {
    const result = await api.mutate<{ sent: boolean }>('/api/wecom/test', {});
    if (ui.can('notifications.manage')) {
      notice.value = result.sent ? '测试消息已被企业微信接收，请在群内查看。' : '';
      error.value = result.sent ? '' : '测试消息发送失败，请查看最近提醒记录。';
      const state = await api.mutate<Status>('/api/wecom/status', {});
      if (ui.can('notifications.manage')) deliveries.value = state.deliveries;
    }
  } catch (cause) {
    if (ui.can('notifications.manage')) error.value = cause instanceof Error ? cause.message : '测试失败';
  } finally { busy.value = false; }
}

/** 功能：在授权后读取或更新企微推送配置；参数：undefined 读取，null 停用，字符串保存；返回值：异步完成。 */
async function update(value?: string | null) {
  if (busy.value) return;
  if (!ui.can('notifications.manage')) {
    ui.authOpen = true;
    return;
  }
  busy.value = true;
  error.value = '';
  notice.value = '';
  try {
    const result = value === undefined
      ? await api.mutate<Status>('/api/wecom/status', {})
      : await api.mutate<Status>('/api/wecom/save', { webhook: value });
    if (ui.can('notifications.manage')) {
      configured.value = result.configured;
      deliveries.value = result.deliveries;
      if (value !== undefined) notice.value = value === null ? '提醒已停用，即时生效。' : 'Webhook 已保存，提醒即时启用。';
    }
  } catch (cause) {
    if (ui.can('notifications.manage')) error.value = cause instanceof Error ? cause.message : '操作失败';
  } finally {
    webhook.value = '';
    busy.value = false;
  }
}

/** 功能：描述专有池企业微信应用配置的脱敏状态；参数：状态接口响应；返回值：不包含应用Secret的配置摘要。 */
interface AppStatus {enabled:boolean;configured:boolean;corp_id:string|null;agent_id:string|null;secret_configured:boolean;configuration_error:string|null}
const appStatus=ref<AppStatus|null>(null),appBusy=ref(false),appError=ref(''),appNotice=ref('');
const app=reactive({enabled:false,corp_id:'',agent_id:'',secret:''});
/** 功能：读取或保存专有池私发应用配置；参数：mode为读取、保存或关闭；返回值：异步完成，Secret只在显式更新时发送且随后清空。 */
async function updateApp(mode:'load'|'save'|'disable'='load'){
 if(appBusy.value||!ui.can('notifications.manage'))return;
 appBusy.value=true;appError.value='';appNotice.value='';
 try{
  if(mode!=='load'){
   // 关闭只提交开关，避免清空已保存的应用身份和Secret；空Secret表示保留已有配置。
   const body=mode==='disable'||!app.enabled?{enabled:false}:{enabled:app.enabled,corp_id:app.corp_id.trim(),agent_id:app.agent_id.trim(),...(app.secret?{secret:app.secret}:{})};
   await api.mutate('/api/wecom/app/save',body);
  }
  const state=await api.mutate<AppStatus>('/api/wecom/app/status',{});
  if(!ui.can('notifications.manage'))return;
  appStatus.value=state;Object.assign(app,{enabled:state.enabled,corp_id:state.corp_id||'',agent_id:state.agent_id||''});
  if(mode!=='load')appNotice.value=mode==='disable'?'专有池私发已关闭，应用配置保留。':'专有池应用配置已保存。';
 }catch(cause){if(ui.can('notifications.manage'))appError.value=cause instanceof Error?cause.message:'应用配置操作失败';}
 finally{app.secret='';appBusy.value=false;}
}

// 退出授权时清空界面里的地址和配置状态。
watch(() => ui.can('notifications.manage'), authorized => {
  if (!authorized) {
    configured.value = null;
    webhook.value = '';
    error.value = '';
    notice.value = '';
    deliveries.value = [];
    appStatus.value=null;app.secret='';appError.value='';appNotice.value='';
  } else {
    void update();void updateApp();
  }
}, { immediate: true });
</script>

<template>
  <section class="panel" style="margin-top:20px">
    <div class="panel-head">
      <span class="panel-title">公共池群提醒</span>
      <el-button :loading="busy" @click="update()">{{ ui.can('notifications.manage') ? '刷新状态' : '管理授权' }}</el-button>
    </div>
    <div class="panel-body" v-if="ui.can('notifications.manage')">
      <p><el-tag :type="configured ? 'success' : 'info'">{{ configured === null ? '正在读取状态' : configured ? '提醒已启用' : '提醒已停用' }}</el-tag></p>
      <p>公共池账号使用此全局群机器人配置。专有池提醒通过下方应用私发，不回退到公共群。</p>
      <p>同账号第 3 台设备上线时提醒，之后每新增一台提醒一次。重复上报不发，降回 2 台后可再次触发。</p>
      <p>额度按主、次窗口实际返回的重置时间提醒，同账号同窗口同时间只提醒一次。重置消息表示已到预计时间。</p>
      <el-input v-model="webhook" type="password" autocomplete="off" :disabled="busy"
        aria-label="企业微信 Webhook 地址" placeholder="输入新的企业微信群机器人 Webhook 地址" />
      <div style="margin-top:12px">
        <el-button type="primary" :disabled="busy || !webhook.trim()" @click="update(webhook)">保存地址</el-button>
        <el-button :disabled="busy || !configured" @click="test">发送测试消息</el-button>
        <el-button type="danger" plain :disabled="busy || !configured" @click="update(null)">停用提醒</el-button>
      </div>
      <el-alert v-if="error" :title="error" type="error" :closable="false" />
      <el-alert v-if="notice" :title="notice" type="success" :closable="false" />
      <h3>最近提醒记录</h3>
      <el-table :data="deliveries" empty-text="暂无触发记录" style="width:100%">
        <el-table-column label="通知渠道" min-width="120"><template #default="{ row }">{{row.channel==='application'?'专属应用私发':row.channel==='group'?'公共池群机器人':'历史记录'}}</template></el-table-column>
        <el-table-column label="触发时间" min-width="180"><template #default="{ row }">{{ date(row.triggered_at) }}</template></el-table-column>
        <el-table-column label="类型" min-width="120"><template #default="{ row }">{{ kinds[row.kind] || row.kind }}</template></el-table-column>
        <el-table-column label="触发设备" min-width="140"><template #default="{ row }">{{ row.device_name || '—' }}</template></el-table-column>
        <el-table-column label="结果" min-width="120"><template #default="{ row }">{{ statuses[row.status] || row.status }}</template></el-table-column>
        <el-table-column prop="result_code" label="结果码" min-width="150" />
      </el-table>
    </div>
  </section>
  <section v-if="ui.can('notifications.manage')" class="panel" style="margin-top:20px">
    <div class="panel-head"><span class="panel-title">专有池应用私发</span><el-button :loading="appBusy" @click="updateApp()">刷新应用状态</el-button></div>
    <div class="panel-body">
      <p>专有池提醒私发给账号归属的启用人员，使用用户管理中明确填写的企业微信成员ID。缺少应用配置或成员ID时，不回退公共群。</p>
      <p><el-tag :type="appStatus?.enabled&&appStatus?.configured?'success':'info'">{{!appStatus?'正在读取状态':!appStatus.enabled?'私发已关闭':appStatus.configured?'应用已配置':'配置不完整'}}</el-tag></p>
      <el-form label-position="top" @submit.prevent="updateApp('save')">
        <el-form-item label="启用专有池私发"><el-switch v-model="app.enabled" :disabled="appBusy"/></el-form-item>
        <el-form-item label="企业ID（CorpID）"><el-input v-model="app.corp_id" autocomplete="off" :disabled="appBusy"/></el-form-item>
        <el-form-item label="应用ID（AgentID）"><el-input v-model="app.agent_id" autocomplete="off" :disabled="appBusy"/></el-form-item>
        <el-form-item :label="appStatus?.secret_configured?'应用Secret（已配置，留空保留）':'应用Secret'"><SecretInput v-model="app.secret" autocomplete="off" :disabled="appBusy"/></el-form-item>
        <el-button type="primary" :disabled="appBusy" @click="updateApp('save')">保存应用配置</el-button>
        <el-button type="danger" plain :disabled="appBusy||!appStatus?.enabled" @click="updateApp('disable')">关闭私发</el-button>
      </el-form>
      <el-alert v-if="appStatus?.configuration_error" :title="new ApiError(400,appStatus.configuration_error).message" type="warning" :closable="false"/>
      <el-alert v-if="appError" :title="appError" type="error" :closable="false"/>
      <el-alert v-if="appNotice" :title="appNotice" type="success" :closable="false"/>
    </div>
  </section>
</template>
