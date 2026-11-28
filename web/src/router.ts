import {menuPages} from './menus';
import {useAuth} from './auth';
import {createRouter,createWebHashHistory} from 'vue-router';import type {RouteRecordRaw} from 'vue-router';
export const routes:RouteRecordRaw[]=[{path:'/',name:'overview',component:()=>import('./views/Overview.vue'),meta:{title:'可视化大屏',label:'运行态势'}},{path:'/accounts',component:()=>import('./views/Accounts.vue'),meta:{title:'账号额度'}},{path:'/devices',component:()=>import('./views/Devices.vue'),meta:{title:'设备监控'}},{path:'/mapping',component:()=>import('./views/Mapping.vue'),meta:{title:'账号映射'}},{path:'/ota',component:()=>import('./views/Ota.vue'),meta:{title:'升级采集器'}},{path:'/access',component:()=>import('./views/Access.vue'),meta:{title:'接入管理'}},{path:'/menus',component:()=>import('./views/Menus.vue'),meta:{title:'菜单配置'}},{path:'/users',component:()=>import('./views/Users.vue'),meta:{title:'用户管理'}},{path:'/settings',component:()=>import('./views/Settings.vue'),meta:{title:'系统配置'}},{path:'/notifications',component:()=>import('./views/Notifications.vue'),meta:{title:'消息推送配置'}},{path:'/mcp-access',redirect:'/notifications'},{path:'/reporting',redirect:'/settings'},{path:'/migration',redirect:'/settings'},{path:'/history-cleanup',redirect:'/settings'},{path:'/:pathMatch(.*)*',component:()=>import('./views/NotFound.vue'),meta:{title:'页面不存在'}}];
export const router=createRouter({history:createWebHashHistory(),routes,scrollBehavior:()=>({top:0})});
router.afterEach(to=>{document.title=String(to.meta.title)+' · Codex 额度控制台';});

/** 功能：按当前会话菜单阻止直接访问未授权功能区；参数：to为目标路由；返回值：允许访问或跳转首个可访问菜单。 */
router.beforeEach(to=>{const auth=useAuth();if(!auth.ready||!auth.user)return true;const allowed=menuPages(auth.menus);if(allowed.some(menu=>menu.path===to.path))return true;return allowed[0]?.path||true;});

