import {ref,watch} from 'vue';
export const fontSizes=[100,110,120,130,140,150] as const;
/** 功能：规范化字号选择，拒绝任意CSS；参数：偏好原值；返回值：100至150的合法档位，默认100。 */
export function fontPercent(raw:unknown):number{const value=typeof raw==='string'&&raw.trim()?Number(raw):typeof raw==='number'?raw:NaN;return fontSizes.some(size=>size===value)?value:100;}
/** 功能：在新的字号基准上应用选择比例；参数：字号百分比；返回值：相对原始CSS的倍率，100%时原12px变15px。 */
export function fontScale(raw:unknown):number{return 1.25*fontPercent(raw)/100;}
/** 功能：读取新字号基准下的浏览器偏好；参数：无；返回值：合法百分比，旧基准偏好不叠加迁入。 */
function initial():number{try{return fontPercent(localStorage.getItem('cq.vue.fontPercent.base15'));}catch{return 100;}}
export const fontSize=ref(initial());
/** 功能：应用全局字体基准及选择比例，只保存非敏感外观偏好；参数：无；返回值：无，不访问服务端。 */
export function initFontSize(){watch(fontSize,value=>{const safe=fontPercent(value);document.documentElement.style.setProperty('--app-font-scale',String(fontScale(safe)));try{localStorage.setItem('cq.vue.fontPercent.base15',String(safe));}catch{}},{immediate:true});}