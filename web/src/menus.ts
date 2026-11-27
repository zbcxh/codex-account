import type {SystemMenu} from './auth';
/** 功能：描述可导航的二级页面；参数：固定菜单元数据；返回值：具有有效路径的页面类型。 */
export type MenuPage=SystemMenu&{path:string};
/** 功能：按一级分组和二级顺序构造当前人员导航；参数：menus为服务端授权后的扁平菜单；返回值：有可见子页的启用分组。 */
export function menuGroups(menus:SystemMenu[]){
 // 一级组本身没有独立权限，只有启用且至少有一个授权页面时才显示。
 return menus.filter(menu=>!menu.path&&!menu.parent_key&&menu.enabled).sort((a,b)=>a.sort_order-b.sort_order).map(group=>({...group,children:menus.filter((menu):menu is MenuPage=>Boolean(menu.path)&&menu.parent_key===group.key&&menu.enabled).sort((a,b)=>a.sort_order-b.sort_order)})).filter(group=>group.children.length>0);
}
/** 功能：获取可用于路由和默认跳转的二级页面；参数：menus为当前人员菜单；返回值：按一级及二级顺序排列的页面。 */
export function menuPages(menus:SystemMenu[]){return menuGroups(menus).flatMap(group=>group.children);}
