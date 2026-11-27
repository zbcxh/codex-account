<script setup lang="ts">
import {reactive,ref} from 'vue';
import {useAuth} from '../auth';
import SecretInput from './SecretInput.vue';
const auth=useAuth(),busy=ref(false),error=ref(''),setup=ref(false);
const form=reactive({bootstrap:'',username:'',name:'',password:''});
/** 功能：显式切换登录与首位用户初始化；参数：无；返回值：无，清除密码与授权码避免混用。 */
function toggleSetup(){setup.value=!setup.value;form.password='';form.bootstrap='';error.value='';}
/** 功能：提交人员登录或初始用户创建；参数：无；返回值：异步完成并清除临时密码。 */
async function submit(){
 if(busy.value)return;
 busy.value=true;error.value='';
 try{await auth.login(setup.value?{...form}:{username:form.username,password:form.password},setup.value);form.password='';form.bootstrap='';}
 catch(e){error.value=e instanceof Error?e.message:'登录失败';form.password='';form.bootstrap='';}
 finally{busy.value=false;}
}
</script>
<template><main class="login-wrap"><section class="panel login-panel"><div class="panel-head"><h1>{{setup?'初始化系统用户':'登录额度控制台'}}</h1></div><div class="panel-body"><p v-if="setup">使用现有管理员口令创建首位用户，随后以用户名和密码登录。</p><el-alert v-if="error||auth.error" :title="error||auth.error" type="error" :closable="false"/><el-form label-position="top" @submit.prevent="submit"><el-form-item v-if="setup" label="现有管理员口令"><SecretInput v-model="form.bootstrap" autocomplete="off"/></el-form-item><el-form-item label="用户名"><el-input v-model="form.username" autocomplete="username" maxlength="64"/></el-form-item><el-form-item v-if="setup" label="姓名"><el-input v-model="form.name" maxlength="80"/></el-form-item><el-form-item :label="setup?'密码（至少12位）':'密码'"><SecretInput v-model="form.password" :autocomplete="setup?'new-password':'current-password'"/></el-form-item><el-button type="primary" native-type="submit" :loading="busy" :disabled="!form.username||!form.password||(setup&&(!form.name||!form.bootstrap))">{{setup?'创建初始用户':'登录'}}</el-button><el-button v-if="!auth.initialized" link :disabled="busy" @click="toggleSetup">{{setup?'返回登录':'初始化用户'}}</el-button></el-form></div></section></main></template>
<style scoped>.login-wrap{min-height:100vh;display:grid;place-items:center;padding:24px}.login-panel{width:min(460px,100%)}h1{font-size:22px;margin:0}</style>
