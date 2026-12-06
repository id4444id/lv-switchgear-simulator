const names:Record<string,string>={
  energized:'供电状态',source:'当前供电来源',conflict:'源并列状态','active-path':'实际供电路径',running:'发电机运行',ready:'发电机就绪',phase:'发电机流程阶段',mode:'控制方式',
  'selected-source':'ATS选择电源','bypass-handle':'ATS旁路挡位','transfer-phase':'ATS转换阶段','normal-contact':'ATS正常源触点','emergency-contact':'ATS备用源触点','output-isolator':'ATS输出隔离',
  loto:'挂牌状态','actual-position':'机构实际位置','position-feedback':'位置反馈','position-agreement':'位置与反馈一致性','protection-indication':'历史保护指示','key-slot':'钥匙槽状态','key-location':'钥匙当前位置',
  'utility-a':'市电A状态','utility-b':'市电B状态','generator-running':'发电机运行状态','generator-ready':'发电机就绪状态','generator-phase':'发电机流程阶段','branch-contact':'教学支路触点',
  'ats-mode':'ATS模式','ats-output':'ATS输出触点','ats-source':'ATS所选电源','main-contact':'主开关触点','display-power':'表计辅助电源','control-mode':'就地远方挡位',
};
export function diagnosticPointLabel(id:string,checkItem:string,label?:string):string {
  if(label)return label;
  const key=checkItem.replace(/^scope-/,'');
  const region=/^region-([1-4])$/.exec(key);
  return region?`${region[1]}号区域供电`:names[key]??id;
}
const states:Record<string,string>={UTILITY_A:'市电A',UTILITY_B:'市电B',GEN:'发电机',NONE:'无',NORMAL:'正常',EMERGENCY:'备用源',AUTO:'自动',MANUAL:'手动',LOCAL:'就地',REMOTE:'远方',EMPTY:'空槽',
  STARTING:'启动中',RUNNING_NOT_READY:'运行中，尚未就绪',READY:'已就绪',STOPPED:'未运行',FAILED:'流程失败',UNKNOWN:'未知',OPEN:'分位',CLOSED:'合位',INTERMEDIATE:'中间位',MOVING:'移动中',ON:'已投入',OFF:'未投入',
  SERVICEABLE:'工具可用（不代表验电合格）',FAULTED:'工具故障',DEAD_VERIFIED:'规定区域正式验电已合格',LIVE:'检测发现带电',AVAILABLE:'可用',UNAVAILABLE:'不可用',PENDING_RECOVERY:'待恢复',INTERRUPTED:'已中断',SUPPLIED:'供电可用',
  CONNECTED:'连接位置',TEST:'试验位置',DISCONNECTED:'断开位置',CHARGED:'已储能',DISCHARGED:'未储能',TRIPPED:'已脱扣，待机械复位',NOT_TRIPPED:'机械脱扣已复位',PERSISTENT_CONDITION:'持续保护条件'};
/** Values are instrument readings, not error codes. Unknown enums remain visible as reported. */
export function diagnosticReading(value:string|number|boolean|null,checkItem:string):string {
  if(value===null)return '无数据';
  if(typeof value==='boolean')return /energized|region-[1-4]/.test(checkItem)?value?'带电':'未带电':value?'是':'否';
  if(typeof value==='number')return Number.isInteger(value)?String(value):value.toFixed(2);
  if(states[value])return states[value];
  if(value.startsWith('[')){try{const path:unknown=JSON.parse(value);if(Array.isArray(path)&&path.every(item=>typeof item==='string'))return path.map(item=>states[item]??item).join(' → ');}catch{/* Preserve the original observed value. */}}
  return value;
}
