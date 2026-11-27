import type {IpLocation} from './types';
/** 功能：生成IP归属地展示文本并合并同名省市；参数：可缺省归属地；返回值：位置运营商、内网IP或未知提示。 */
export function ipLocationText(location?:IpLocation):string{
 if(location?.status==='private')return '内网 IP';
 if(location?.status!=='resolved')return '归属地未知';
 return [...new Set([location.country,location.region,location.city,location.isp].filter(Boolean))].join(' · ')||'归属地未知';
}
