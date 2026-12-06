/** Only observable HMI facts enter this projection; no fault, cause, scenario seed or score input. */
export interface ObservableSupplyNode { energized?:boolean; source?:string|null }
export interface ObservableGenerator {running?:boolean;ready?:boolean;phase?:string}
export interface ObservableService {branchId:string;busId:string;label?:string;status?:string;fedBy?:string;powerAvailable?:boolean;running?:boolean}
export type ObservableSupply='SUPPLIED'|'NOT_SUPPLIED'|'UNKNOWN';
export interface SupplyObservation {id:string;label:string;nodeId:string;targetId:string|null;supply:ObservableSupply;source:string|null;services:Array<{id:string;label:string;status:string;fedBy:string}>;generator?:{running:'运行'|'停止'|'未知';ready:'就绪'|'未就绪'|'未知';phase:string}}
const regions=[{id:'T1',label:'1# 变压器区',nodeId:'BUS1',targetId:'1AA0'},{id:'T2',label:'2# 变压器区',nodeId:'BUS2',targetId:'2AA0'},{id:'T3',label:'3# 变压器区',nodeId:'BUS3',targetId:'3AA0'},{id:'T4',label:'4# 变压器区',nodeId:'BUS4',targetId:'4AA0'},{id:'GEN',label:'发电机源端',nodeId:'GEN_BUS',targetId:null}];
const knownStatuses=new Set(['SUPPLIED','PENDING_RECOVERY','AVAILABLE','INTERRUPTED']);
export function projectSupplyObservations(input:{nodes:Readonly<Record<string,ObservableSupplyNode|undefined>>;gen?:Readonly<ObservableGenerator>;services?:readonly ObservableService[]}):SupplyObservation[]{return regions.map(region=>{const node=input.nodes[region.nodeId],supply:ObservableSupply=node?.energized===true?'SUPPLIED':node?.energized===false?'NOT_SUPPLIED':'UNKNOWN';return {...region,supply,source:supply==='SUPPLIED'&&typeof node?.source==='string'&&node.source&&node.source!=='NONE'&&node.source!=='UNKNOWN'?node.source:null,
 services:(input.services??[]).filter(s=>s.busId===region.nodeId).map(s=>({id:s.branchId,label:s.label??s.branchId,status:s.status&&knownStatuses.has(s.status)?s.status:'UNKNOWN',fedBy:s.fedBy==='primary'?'主路径':s.fedBy==='backup'?'备用路径':'路径未核'})),
 ...(region.id==='GEN'?{generator:{running:input.gen?.running===true?'运行':input.gen?.running===false?'停止':'未知',ready:input.gen?.ready===true?'就绪':input.gen?.ready===false?'未就绪':'未知',phase:input.gen?.phase??'阶段未知'}}:{})};});}
export function supplyObservationSelected(observation:SupplyObservation,selectedDeviceId:string|null){return observation.id!=='GEN'&&!!selectedDeviceId&&selectedDeviceId.startsWith(observation.id.slice(1)+'AA');}
