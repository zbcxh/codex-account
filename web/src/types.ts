import type {OfficialResetCards} from './reset-cards';
/** 功能：描述额度窗口及展示推算标记；参数：服务端窗口读数；返回值：Unix秒重置时间和比例，quota_estimated仅由前端推算展示使用。 */
export interface QuotaWindow {kind:string;label:string;minutes:number|null;used_percent:number|null;resets_at:number|null;reset_estimated?:boolean;reset_anchor_at?:number|null;quota_estimated?:boolean}
export interface Reporting {default_interval_minutes?:number;actual_known?:boolean;applied_interval_minutes:number;desired_interval_minutes:number;override_interval_minutes:number|null;pending:boolean;apply_error?:string|null;version?:number}
/** 功能：账号关联设备；参数：服务端账号快照；返回值：设备显示信息及该账号最后接收报告的秒时间，旧接口可缺省。 */
export interface Member {machine_id:number;label:string;stale:string;age_sec:number|null;last_reported_at?:number|null}
/** 功能：定义额度实体及管理员暂估标记；参数：快照；返回值：quota_manual_reset可选含Unix秒reset_at及审计request_id，不代表官方成功采集。 */
export interface QuotaEntity {account_status?:'normal'|'restricted'|'unknown'|'expired';quota_manual_reset?:{reset_at:number;request_id:string};account_id:string|null;display_name?:string|null;owner?:string|null;plan_type:string|null;windows:QuotaWindow[];collected_at:number|null;balance:string|null;has_credits:boolean|null;unlimited:boolean|null;hit_limit?:string|null;source?:string|null}
/** 功能：设备读模型；参数：服务端快照；返回值：设备状态与对应最新报告的采集器元数据，旧接口缺省或未知为空。 */
export interface Machine extends QuotaEntity {deleted_at?:number|null;owned?:boolean;account_redacted?:boolean;device_profile?:DeviceProfile;machine_id:number;client_id:string;label:string;hostname:string|null;last_ip?:string|null;ip_location?:IpLocation;last_ok_at:number|null;online_since?:number|null;age_sec:number|null;stale:string;online_window_sec:number;has_report:boolean;account_known:boolean;account_hidden?:boolean;cli_version:string|null;collector_version?:string|null;collector_build?:string|null;collector_sha256?:string|null;reporting:Reporting;skew_sec:number|null}
/** 功能：最近来源IP的归属地；参数：服务端设备快照可选字段；返回值：状态及可空的国家、省、市、运营商，不代表物理位置。 */
export interface IpLocation {status:'resolved'|'private'|'unknown';country?:string|null;region?:string|null;city?:string|null;isp?:string|null}
/** 功能：账号额度投影；参数：授权账号快照；返回值：owner_names可选专属人员名称数组，旧服务缺省时保持未知，不从负责人推断。 */
export interface Account extends QuotaEntity {owner_names?:string[];account_monitor?:Record<string,unknown>;reset_cards?:OfficialResetCards;pool?:'public'|'private';user_ids?:number[];key:string;machines:Member[];active_machine_count:number;in_use:boolean;divergence?:boolean;reset_mismatch?:boolean}
export interface Alias {pool?:'public'|'private';user_ids?:number[];account_status?:'normal'|'restricted'|'unknown'|'expired';account_id:string;display_name:string|null;owner:string|null;note:string|null;hidden?:boolean;used_percent?:number|null;active_machine_count?:number;last_reported_at?:number|null;plan_type?:string|null}
export interface Snapshot {server_now:number;accounts:Account[];machines:Machine[];aliases:Alias[];reporting_config:{default_interval_minutes:number;version:number}}
export type CodeKind='single'|'timed'|'permanent';
/** 功能：描述配对码安全元数据；参数：列表响应；返回值：Unix秒有效期及可选can_reveal，旧记录可缺省且不含秘密。 */
export interface PairCode {id:number;name:string;kind:CodeKind;status:string;starts_at:number;expires_at:number|null;uses:number;last_used_at:number|null;revoked_at:number|null;can_reveal?:boolean}
export type ActionKind='account-status'|'alias'|'label'|'period'|'default-period'|'code'|'revoke'|'bootstrap'|'hide'|'remove-alias';
export interface Action {kind:ActionKind;target?:Record<string,unknown>}
/** 功能：描述服务端验签通过的发布元数据；参数：列表响应；返回值：发布序号、固定平台、可信根及Unix秒有效期；protocol缺省兼容单程序，protocol 2绑定升级器固定文件、摘要、字节数及最低升级器协议。 */
export interface OtaRelease {release_seq:number;version:string;platform:string;key_id:string;expires_at:number;protocol?:1|2;updater_filename?:string;updater_sha256?:string;updater_size?:number;min_updater?:number}
/** 功能：描述当前设备已上报的可信升级能力；参数：列表响应；返回值：绑定设备身份、最高接受序号与本机可信根。 */
/** 功能：描述独立领取周期；参数：服务端配置；返回值：分钟、版本、固定错误码及Unix秒，实际未知为null。 */
export interface OtaPollingConfig {default_interval_minutes:number;version:number;override_interval_minutes:number|null;desired_interval_minutes:number;applied_interval_minutes:number|null;applied_version:number;apply_error:string|null;updated_at:number|null;pending:boolean}
/** 功能：描述设备可信升级能力；参数：列表响应；返回值：身份绑定的能力及可选升级器版本、摘要、Unix秒运行确认；旧客户端缺省保持未知。 */
export interface OtaCapability {machine_id:number;client_id:string;seq:number;key_id:string;independent_poll?:number;bundle_protocol?:2|null;updater_version?:string|null;updater_sha256?:string|null;updater_reported_at?:number|null;polling_config?:OtaPollingConfig}
/** 功能：描述设备升级任务；参数：列表响应；返回值：任务阶段、安全错误码及Unix秒更新时间，recover为0/1恢复意图，不表示真实额度已送达。 */
export interface OtaJob {job_id:string;machine_id:number;client_id:string;seq:number;state:string;error:string|null;updated_at:number;success_reported_at?:number|null;recover?:number}
/** 功能：描述管理员升级列表；参数：管理员列表接口响应；返回值：已验签发布、任务、设备能力及可选领取周期默认策略。 */
/** 功能：定义独立恢复指令；参数：服务端快照；返回值：执行状态及Unix秒成功上报，启动确认不冒充恢复成功。 */
export interface RecoveryCommand {command_id:string;machine_id:number;client_id:string;state:string;error:string|null;created_at:number;updated_at:number;success_reported_at:number|null}
export interface OtaList {collector_faults?:{machine_id:number;client_id:string;reason:string;state:string;observed_at:number;retry_at:number;received_at:number}[];recovery_commands?:RecoveryCommand[];recovery_capabilities?:{machine_id:number;client_id:string;reported_at:number}[];ok:boolean;releases:OtaRelease[];jobs:OtaJob[];capabilities:OtaCapability[];polling_policy?:{default_interval_minutes:number;version:number}}
/** 功能：描述批量创建的逐设备结果；参数：管理员任务接口响应；返回值：成功任务或单设备安全错误码。 */
export interface OtaCreateResponse {ok:boolean;results:{machine_id:number;job?:OtaJob;error?:string}[]}

/** 功能：设备人工资料及人员关联；参数：服务端设备资料；返回值：资产信息和关联用户编号。 */
export interface DeviceProfile {machine_id:number;asset_code:string|null;name:string|null;note:string|null;user_ids:number[]}

