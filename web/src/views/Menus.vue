<script setup lang="ts">
import {computed,onMounted,ref} from 'vue';
import {ElMessage} from 'element-plus';
import {request} from '../api';
import {useAuth} from '../auth';import type {SystemMenu} from '../auth';
import PageHeading from '../components/PageHeading.vue';
const auth=useAuth(),menus=ref<SystemMenu[]>([]),busy=ref(false),error=ref('');
const groups=computed(()=>menus.value.filter(menu=>!menu.path&&!menu.parent_key));
const editing=ref<SystemMenu|null>(null);const tree=computed(()=>groups.value.map(group=>({...group,children:menus.value.filter(menu=>menu.parent_key===group.key)})));
const protectedParent=computed(()=>auth.menus.find(menu=>menu.key==='menus')?.parent_key);
/** 功能：加载全部固定菜单配置；参数：无；返回值：异步完成。 */
async function load(){busy.value=true;error.value='';try{menus.value=(await request<{menus:SystemMenu[]}>('/api/menus/config')).menus;}catch(e){error.value=e instanceof Error?e.message:'读取失败';}finally{busy.value=false;}}
/** 功能：保存弹窗中固定菜单配置；参数：menu为独立编辑副本；返回值：异步完成，刷新列表和导航。 */
async function save(menu:SystemMenu){if(busy.value)return;busy.value=true;error.value='';try{await request('/api/menus/config',{method:'POST',body:{key:menu.key,label:menu.label,sort_order:menu.sort_order,enabled:menu.enabled,parent_key:menu.parent_key}});await auth.refresh();editing.value=null;await load();ElMessage.success('菜单配置已保存');}catch(e){error.value=e instanceof Error?e.message:'保存失败';}finally{busy.value=false;}}
onMounted(load);
</script>
<template><PageHeading title="菜单配置" note="一级分组可展开或收起；点击编辑调整标题、顺序和启停。"/><el-alert v-if="error" :title="error" type="error" :closable="false"/><section class="table-panel compact-table" v-loading="busy"><el-table :data="tree" row-key="key" default-expand-all size="small"><el-table-column prop="label" label="菜单名称" min-width="180" show-overflow-tooltip/><el-table-column prop="key" label="标识" min-width="130" show-overflow-tooltip/><el-table-column prop="path" label="固定路径" min-width="160" show-overflow-tooltip/><el-table-column prop="sort_order" label="排序" width="90"/><el-table-column label="状态" width="90"><template #default="{row}"><el-tag size="small" :type="row.enabled?'success':'info'">{{row.enabled?'启用':'禁用'}}</el-tag></template></el-table-column><el-table-column label="操作" width="90"><template #default="{row}"><el-button link type="primary" @click="editing={...row}">编辑</el-button></template></el-table-column></el-table></section>
<el-dialog :model-value="Boolean(editing)" title="编辑菜单" width="min(520px,94vw)" :close-on-click-modal="false" @close="editing=null"><el-form v-if="editing" label-position="top"><el-form-item label="菜单名称"><el-input v-model="editing.label" maxlength="40"/></el-form-item><el-form-item v-if="editing.path" label="一级分组"><el-select v-model="editing.parent_key"><el-option v-for="group in groups" :key="group.key" :value="group.key" :label="group.label"/></el-select></el-form-item><el-form-item label="排序"><el-input-number v-model="editing.sort_order" :min="0" :max="9999"/></el-form-item><el-form-item label="启用"><el-switch v-model="editing.enabled" :disabled="editing.key==='menus'||editing.key===protectedParent||editing.key===menus.find(menu=>menu.key==='menus')?.parent_key"/></el-form-item><p class="small-label">固定路径：{{editing.path||'顶层分组'}}</p></el-form><template #footer><el-button :disabled="busy" @click="editing=null">取消</el-button><el-button type="primary" :loading="busy" :disabled="!editing" @click="editing&&save(editing)">保存</el-button></template></el-dialog></template>
