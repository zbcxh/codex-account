<script setup lang="ts">
import {computed,onMounted,ref} from 'vue';
import {ElMessage} from 'element-plus';
import {request} from '../api';
import {useAuth} from '../auth';import type {SystemMenu} from '../auth';
import PageHeading from '../components/PageHeading.vue';
const auth=useAuth(),menus=ref<SystemMenu[]>([]),busy=ref(false),error=ref('');
const groups=computed(()=>menus.value.filter(menu=>!menu.path&&!menu.parent_key));
const protectedParent=computed(()=>auth.menus.find(menu=>menu.key==='menus')?.parent_key);
/** 功能：加载全部固定菜单配置；参数：无；返回值：异步完成。 */
async function load(){busy.value=true;error.value='';try{menus.value=(await request<{menus:SystemMenu[]}>('/api/menus/config')).menus;}catch(e){error.value=e instanceof Error?e.message:'读取失败';}finally{busy.value=false;}}
/** 功能：保存单个固定菜单的展示配置；参数：menu为当前编辑行；返回值：异步完成并刷新导航。 */
async function save(menu:SystemMenu){if(busy.value)return;busy.value=true;error.value='';try{await request('/api/menus/config',{method:'POST',body:{key:menu.key,label:menu.label,sort_order:menu.sort_order,enabled:menu.enabled,parent_key:menu.parent_key}});await auth.refresh();ElMessage.success('菜单配置已保存');}catch(e){error.value=e instanceof Error?e.message:'保存失败';}finally{busy.value=false;}}
onMounted(load);
</script>
<template><PageHeading title="菜单配置" note="一级菜单作为功能分组，二级菜单对应页面；可调整标题、顺序、启停和二级菜单所属分组。"/><el-alert v-if="error" :title="error" type="error" :closable="false"/><section class="table-panel" v-loading="busy"><el-table :data="menus" row-key="key"><el-table-column prop="key" label="菜单标识" min-width="110"/><el-table-column label="导航标题" min-width="180"><template #default="{row}"><el-input v-model="row.label" maxlength="40"/></template></el-table-column><el-table-column label="层级" width="100"><template #default="{row}">{{row.path?'二级菜单':'一级菜单'}}</template></el-table-column><el-table-column label="一级分组" min-width="170"><template #default="{row}"><el-select v-if="row.path" v-model="row.parent_key"><el-option v-for="group in groups" :key="group.key" :value="group.key" :label="group.label"/></el-select><span v-else>顶层分组</span></template></el-table-column><el-table-column prop="path" label="固定路径" min-width="130"/><el-table-column label="排序" width="160"><template #default="{row}"><el-input-number v-model="row.sort_order" :min="0" :max="9999" style="width:130px"/></template></el-table-column><el-table-column label="启用" width="100"><template #default="{row}"><el-switch v-model="row.enabled" :disabled="row.key==='menus'||row.key===protectedParent||row.key===menus.find(menu=>menu.key==='menus')?.parent_key"/></template></el-table-column><el-table-column label="操作" width="100"><template #default="{row}"><el-button link type="primary" :disabled="busy" @click="save(row)">保存</el-button></template></el-table-column></el-table></section></template>
