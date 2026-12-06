import {sha256} from '../config/ConfigProvider';
const families:Record<string,{title:string;level:number;prerequisites:string[];symptom:string}>={
 DX01:{title:'失电范围与故障边界',level:1,prerequisites:['S1','WF1'],symptom:'部分设备或区域供电出现异常，请先确定影响范围。'},
 DX02:{title:'复电后的服务状态核对',level:1,prerequisites:['DX01'],symptom:'供电与设备服务状态需要分别核对。'},
 DX03:{title:'断路器操作未达预期',level:2,prerequisites:['WF1'],symptom:'断路器操作未出现预期变化，请核对实际前提和证据。'},
 DX04:{title:'控制与储能状态核对',level:2,prerequisites:['DX03'],symptom:'储能或操作响应需要进一步检查。'},
 DX05:{title:'保护动作后的状态判断',level:2,prerequisites:['DX03'],symptom:'设备存在动作记录，请区分当前状态和历史事件。'},
 DX06:{title:'备用电源与负荷供电核对',level:2,prerequisites:['DX01','DX02'],symptom:'备用供电未达到预期，请沿供电路径检查。'},
 DX07:{title:'位置与反馈状态核对',level:2,prerequisites:['WF1'],symptom:'机构和指示状态需要独立核对。'},
 DX08:{title:'指示与检测工具状态核对',level:2,prerequisites:['WF2'],symptom:'检测结果的可信度需要核验。'},
 DX09:{title:'电压事件后的设备状态',level:3,prerequisites:['DX02'],symptom:'设备状态异常，需要比较电压记录、事件时间和实际响应。'},
 DX10:{title:'多测点电压状态比较',level:3,prerequisites:['DX01'],symptom:'请比较相同时段的供电和测量条件。'},
 DX11:{title:'三相状态与测量可信度',level:3,prerequisites:['DX10'],symptom:'请比较各相证据及测量适用范围。'},
 DX12:{title:'相线与中性点状态鉴别',level:3,prerequisites:['DX11'],symptom:'各测点表现需要结合接线及负荷条件判断。'},
 DX13:{title:'温度趋势与运行条件',level:3,prerequisites:['DX01','DX08'],symptom:'温度读数需要与运行、环境和测量质量交叉核对。'},
 DX14:{title:'局部温度与负荷条件',level:3,prerequisites:['DX08','DX13'],symptom:'请比较测点范围、负荷与时间趋势。'},
 CA01:{title:'接地与绝缘资料研判',level:3,prerequisites:['WF3'],symptom:'请阅读适用资料并确定有证据支持的安全处置范围。'},
 CA02:{title:'保护与试验资料研判',level:3,prerequisites:['DX05','DX13'],symptom:'请关联报告时间、支持证据和未决事项。'},
 CA03:{title:'电能质量与补偿资料研判',level:3,prerequisites:['DX10'],symptom:'请区分已有报告支持的结论和需要补充的测量。'},
 CA04:{title:'事件与巡检资料研判',level:3,prerequisites:['DX01'],symptom:'请比较事件记录、巡检范围和服务状态。'},
};
export interface PublicDiagnosticCatalogInput {id:string;modeOptions?:{demo?:boolean;practice?:boolean;exam?:boolean};sourceIds?:string[]}
/** Deliberately accepts no root cause, private title, description, solution or grading object. */
export function diagnosticPublicMetadata(input:PublicDiagnosticCatalogInput){
 const family=input.id.match(/^(DX\d{2}|CA\d{2})(?:_|$)/)?.[1];if(!family || !families[family])return undefined;
 const spec=families[family],publicId='course-'+sha256(input.id).slice(0,12);
 return {publicId,family,name:spec.title,difficulty:spec.level,description:spec.symptom,prerequisites:[...spec.prerequisites],sourceIds:[...(input.sourceIds??['teaching-topology'])],
  modes:(['demo','practice','exam'] as const).filter(mode=>input.modeOptions?.[mode]===true),url:'/training/'+publicId};
}
