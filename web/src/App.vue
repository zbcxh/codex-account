<script setup lang="ts">
import {computed,onMounted,onUnmounted,ref,watch} from 'vue';
import zhCn from 'element-plus/es/locale/lang/zh-cn';
import {useRoute,useRouter,RouterLink,RouterView} from 'vue-router';
import {DataBoard,User,Monitor,Connection,Key,Setting,Refresh,FullScreen,Lock,Unlock,TopRight,Fold,Expand,ArrowRight} from '@element-plus/icons-vue';
import {menuGroups,menuPages} from './menus';
import LoginPanel from './components/LoginPanel.vue';import {useAuth} from './auth';
import ExternalWorkspace from './components/ExternalWorkspace.vue';
import {externalTarget} from './external-links';import type {ExternalTab} from './external-links';
import {useData,useUI} from './store';import {fontSize,fontSizes} from './font-size';import {theme} from './theme';import ManageDialog from './components/ManageDialog.vue';
const data=useData(),ui=useUI(),auth=useAuth(),route=useRoute(),router=useRouter();const logoutBusy=ref(false),logoutError=ref('');
const demo=import.meta.env.VITE_DEMO==='true';
const externalTabs=ref<ExternalTab[]>([]),activeExternal=ref('');
/** 功能：拦截普通外链点击，复用嵌入页签或保留浏览器新窗口行为；参数：点击事件；返回值：无，不拦截修饰键或显式新窗口按钮。 */
function handleExternalClick(event:MouseEvent){
 if(event.defaultPrevented||event.button!==0||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
 const anchor=event.target instanceof Element?event.target.closest<HTMLAnchorElement>('a[href]'):null;
 if(!anchor||anchor.hasAttribute('download')||anchor.hasAttribute('data-external-window'))return;
 const target=externalTarget(anchor.href,window.location.href);if(target.mode==='ignore'||!target.url)return;
 if(target.mode==='window'){anchor.target='_blank';anchor.rel='noopener noreferrer';return;}
 event.preventDefault();const url=target.url;
 if(!externalTabs.value.some(tab=>tab.url===url))externalTabs.value.push({url,title:anchor.textContent?.trim()||new URL(url).hostname});
 activeExternal.value=url;
}
/** 功能：关闭指定外链并选择邻近页签，全部关闭后返回面板；参数：规范外链地址；返回值：无。 */
function closeExternal(url:string){const index=externalTabs.value.findIndex(tab=>tab.url===url);if(index<0)return;externalTabs.value.splice(index,1);if(activeExternal.value===url)activeExternal.value=externalTabs.value[Math.min(index,externalTabs.value.length-1)]?.url||'';}
// 返回内部路由时仅隐藏外链；保持各 iframe 和当前面板实例，避免重复加载及丢失草稿。
watch(()=>route.fullPath,()=>{activeExternal.value='';});
const menuIcons:Record<string,typeof DataBoard>={overview:DataBoard,accounts:User,devices:Monitor,mapping:Connection,access:Key,settings:Setting,users:User,menus:Setting};
const needsSnapshot=computed(()=>auth.menus.some(menu=>['overview','accounts','devices','mapping'].includes(menu.key)));
const pages=computed(()=>menuPages(auth.menus));
const navigation=computed(()=>menuGroups(auth.menus).map(group=>({...group,children:group.children.map(menu=>({...menu,icon:menuIcons[menu.key]||Setting}))})));

const sidebarCollapsed=ref(false),openGroups=ref<Record<string,boolean>>({});
const currentGroup=computed(()=>pages.value.find(menu=>menu.path===route.path)?.parent_key);
/** 功能：展开或收起指定一级菜单；参数：key为分组标识；返回值：无，仅改变当前页面显示状态。 */
function toggleGroup(key:string){openGroups.value={...openGroups.value,[key]:!openGroups.value[key]};}
/** 功能：切换整个侧栏的宽窄布局；参数：无；返回值：无，保留当前分组展开状态。 */
function toggleSidebar(){sidebarCollapsed.value=!sidebarCollapsed.value;}
// 路由切换后自动展开当前页面所在组，其他组保留人员刚才的选择。
watch(()=>`${route.path}:${currentGroup.value??''}`,()=>{if(currentGroup.value)openGroups.value={...openGroups.value,[currentGroup.value]:true};},{immediate:true});
watch(()=>auth.user?.id,()=>{sidebarCollapsed.value=false;openGroups.value=currentGroup.value?{[currentGroup.value]:true}:{};});

const clock=computed(()=>new Date(data.now*1000).toLocaleString('zh-CN',{hour12:false}));let timer:ReturnType<typeof setInterval>,refreshTimer:ReturnType<typeof setInterval>;
/** 功能：切换全屏；参数：无；返回值：异步完成，失败时保留当前布局。 */
async function fullscreen(){try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen();}catch{/* 浏览器不支持时不改变页面。 */}}
/** 功能：清除过期管理授权，不删除编辑草稿；参数：无；返回值：无。 */
function expired(){auth.clear();}
/** 功能：退出人员会话，成功后清空数据；参数：无；返回值：异步完成。 */
async function logout(){if(logoutBusy.value)return;logoutBusy.value=true;logoutError.value='';try{await auth.logout();}catch(e){logoutError.value=e instanceof Error?e.message:'退出失败，请重试';}finally{logoutBusy.value=false;}}
watch(()=>`${auth.user?.id??''}:${auth.user?.permissions.join(',')??''}:${auth.menus.map(menu=>`${menu.key}:${menu.parent_key}:${menu.enabled}`).join(',')}`,()=>{data.reset();ui.reset();externalTabs.value=[];activeExternal.value='';if(auth.user){if(needsSnapshot.value)void data.refresh();if(pages.value.length&&!pages.value.some(menu=>menu.path===route.path))void router.replace(pages.value[0]!.path);}});
const routeAllowed=computed(()=>pages.value.some(menu=>menu.path===route.path)&&(route.path==='/access'?auth.can('pairing.manage'):route.path==='/menus'?auth.can('menus.manage'):true));
onMounted(()=>{void auth.refresh();timer=setInterval(()=>data.tick=performance.now(),1000);refreshTimer=setInterval(()=>{if(!document.hidden&&auth.user){void auth.refresh().then(()=>{if(auth.user){if(needsSnapshot.value)void data.refresh();if(pages.value.length&&!pages.value.some(menu=>menu.path===route.path))void router.replace(pages.value[0]!.path);}});}},15000);window.addEventListener('quota-session-expired',expired);});
onUnmounted(()=>{clearInterval(timer);clearInterval(refreshTimer);data.dispose();window.removeEventListener('quota-session-expired',expired);});
</script>
<template>
<el-config-provider :locale="zhCn" :z-index="2000"><div v-if="!auth.ready" class="initial-loading">正在读取登录状态…</div><LoginPanel v-else-if="!auth.user"/><template v-else><div class="ambient" aria-hidden="true"/><aside class="rail" :class="{'sidebar-collapsed':sidebarCollapsed}"><RouterLink to="/" class="brand" aria-label="Codex总览">N<span>✦</span></RouterLink><button type="button" class="sidebar-toggle" :aria-label="sidebarCollapsed?'展开侧栏':'收起侧栏'" :title="sidebarCollapsed?'展开侧栏':'收起侧栏'" :aria-expanded="!sidebarCollapsed" aria-controls="primary-navigation" @click="toggleSidebar"><el-icon><Expand v-if="sidebarCollapsed"/><Fold v-else/></el-icon><span v-if="!sidebarCollapsed">收起侧栏</span></button><nav id="primary-navigation" aria-label="主导航" @click="handleExternalClick"><section v-for="group in navigation" :key="group.key" class="nav-group"><h2 class="nav-group-title"><button type="button" class="nav-group-toggle" :aria-expanded="Boolean(openGroups[group.key])" :aria-controls="`menu-group-${group.key}`" :aria-label="`${openGroups[group.key]?'收起':'展开'}${group.label}`" :title="group.label" @click="toggleGroup(group.key)"><el-icon :class="{'group-expanded':openGroups[group.key]}"><ArrowRight/></el-icon><span v-if="!sidebarCollapsed">{{group.label}}</span></button></h2><div v-show="openGroups[group.key]" :id="`menu-group-${group.key}`" class="nav-group-links"><el-tooltip v-for="item in group.children" :key="item.path" :content="item.label" placement="right" :disabled="!sidebarCollapsed"><RouterLink :to="item.path" :aria-label="item.label" :title="item.label" class="nav-item" active-class="" :class="{active:!activeExternal&&route.path===item.path}" :aria-current="!activeExternal&&route.path===item.path?'page':undefined" @click="activeExternal=''"><el-icon><component :is="item.icon"/></el-icon><span v-if="!sidebarCollapsed">{{item.label}}</span></RouterLink></el-tooltip></div></section><a href="https://codex-reset.com/zh" target="_blank" rel="noopener noreferrer" class="nav-item" title="Codex 重置时间（新标签页或窗口打开）" aria-label="Codex 重置时间，新标签页或窗口打开"><el-icon><TopRight/></el-icon><span v-if="!sidebarCollapsed">Codex 重置时间</span></a></nav><div v-if="!sidebarCollapsed" class="rail-bottom"><span class="signal"/>CODEX<br>CONTROL</div></aside>
<div class="workspace" :class="{'sidebar-collapsed':sidebarCollapsed}"><header class="topbar"><div class="breadcrumbs"><span class="product">INNA<span class="product-divider">/</span></span><span>{{auth.menus.find(menu=>menu.path===route.path)?.label||route.meta.title}}</span><span class="version">VUE 3</span></div><div class="top-actions"><span class="environment"><i/>{{demo?'独立演示':data.error?'数据未同步':data.snapshot?'服务已连接':'正在连接'}}</span><span class="mono clock">{{clock}}</span><el-select v-model="fontSize" aria-label="字体大小" style="width:120px" title="在新字号基准上调整，仅当前浏览器保存"><el-option v-for="size in fontSizes" :key="size" :value="size" :label="`字号 ${size}%`"/></el-select><el-select v-model="theme" aria-label="界面主题" style="width:118px"><el-option label="浅色" value="light"/><el-option label="科幻舰桥" value="scifi"/></el-select><el-tooltip content="全屏显示"><el-button :icon="FullScreen" circle aria-label="全屏显示" @click="fullscreen"/></el-tooltip><span>{{auth.user.name}}</span><el-button :loading="logoutBusy" @click="logout">退出登录</el-button></div></header>
<main @click="handleExternalClick"><el-alert v-if="demo" title="独立演示模式：全部为合成数据，不连接真实服务" type="warning" :closable="false" show-icon class="global-alert"/><el-alert v-if="logoutError" :title="logoutError" type="error" :closable="false"/><el-alert v-if="data.error&&!data.readLocked" :title="data.snapshot?'连接异常，当前保留上次读数':'无法读取服务数据'" :description="data.error" type="error" :closable="false" show-icon class="global-alert"><template #default><p>{{data.error}}</p><el-button size="small" :loading="data.loading" @click="data.refresh">重试读取</el-button></template></el-alert><ExternalWorkspace :tabs="externalTabs" :active="activeExternal" @select="activeExternal=$event" @close="closeExternal"/><div v-show="!activeExternal"><div v-if="data.loading&&!data.snapshot" class="initial-loading" role="status" aria-live="polite">正在读取服务端状态…</div><RouterView v-else-if="routeAllowed" :key="`${auth.user.id}:${auth.user.permissions.join(',')}`"/><el-empty v-else description="当前用户没有此页面的访问权限"/></div></main>
<footer><span><i class="tiny-dot"/>{{demo?'合成演示':data.snapshot?'数据来自服务端，在线状态按实际周期判断':'尚无服务端数据'}}</span><span>INNA CONTROL SYSTEM · {{theme==='light'?'LIGHT':'SCI-FI'}}</span></footer></div><ManageDialog :key="`${auth.user.id}:${auth.user.permissions.join(',')}`"/></template></el-config-provider>
</template>

<style scoped>
.rail{width:190px;transition:width .16s ease}.workspace{margin-left:190px;transition:margin-left .16s ease}.rail nav{overflow-y:auto;gap:6px;padding:8px 10px;min-height:0}.nav-group,.nav-group-links{display:grid;gap:3px}.nav-group-title{margin:8px 0 3px;font-size:12px;font-weight:600;color:var(--muted);letter-spacing:1px}.nav-group-toggle,.sidebar-toggle{border:0;background:transparent;color:inherit;display:flex;align-items:center;gap:8px;min-height:36px;border-radius:7px}.nav-group-toggle{width:100%;padding:0 10px;text-align:left;font:inherit}.nav-group-toggle:hover,.sidebar-toggle:hover{background:var(--line)}.nav-group-toggle .el-icon{transition:transform .16s}.nav-group-toggle .group-expanded{transform:rotate(90deg)}.sidebar-toggle{justify-content:center;color:var(--muted);font-size:12px;flex-shrink:0;width:calc(100% - 20px);margin-bottom:4px}.sidebar-toggle .el-icon{font-size:18px}.nav-item{flex-direction:row;justify-content:flex-start;height:44px;padding:0 14px;gap:10px;font-size:13px}.nav-group .nav-item{padding-left:22px}.rail-bottom{padding-top:16px;flex-shrink:0}.rail.sidebar-collapsed{width:64px}.workspace.sidebar-collapsed{margin-left:64px}.sidebar-collapsed .nav-item,.sidebar-collapsed .nav-group-toggle{justify-content:center;padding:0}.sidebar-collapsed .nav-item{height:44px}.sidebar-collapsed .nav-group-title{margin-top:4px}.sidebar-collapsed .nav-group-toggle{min-height:28px}.sidebar-collapsed nav{padding:5px 8px}.sidebar-collapsed .brand{height:70px}
@media(max-width:760px){.rail{width:100px}.workspace{margin-left:100px}.rail nav{padding:5px 6px}.nav-item,.nav-group .nav-item{flex-direction:column;justify-content:center;height:60px;padding:4px 0;gap:4px;font-size:11px}.nav-group-toggle{padding:0 3px;gap:3px;justify-content:center;font-size:11px;letter-spacing:0}.sidebar-toggle{font-size:11px;gap:4px;width:calc(100% - 10px)}.rail-bottom{display:none}.rail.sidebar-collapsed{width:56px}.workspace.sidebar-collapsed{margin-left:56px}.sidebar-collapsed .nav-item,.sidebar-collapsed .nav-group .nav-item{height:44px;padding:0;flex-direction:row}.sidebar-collapsed nav{padding:5px}.sidebar-collapsed .nav-group-toggle{padding:0}}
@media(prefers-reduced-motion:reduce){.rail,.workspace,.nav-group-toggle .el-icon{transition:none}}
</style>
