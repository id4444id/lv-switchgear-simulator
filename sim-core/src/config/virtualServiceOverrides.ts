import type { Scenario, TopologyConfig } from '../types';
import type { ServiceMapConfig } from '../engine/ServiceEngine';
/** Per-course explicitly virtual service feeder mapping. Never changes the shared service asset map. */
export function serviceMapForDiagnosticScenario(scenario:Scenario,map:ServiceMapConfig|undefined,topology:TopologyConfig):ServiceMapConfig|undefined{
 const overrides=scenario.diagnostics?.virtualServiceOverrides;if(overrides===undefined)return map;
 if(!Array.isArray(overrides)||!map||scenario.diagnostics?.enabled!==true||scenario.diagnostics.virtualTeaching!==true)throw new Error('服务支路覆盖仅允许明确虚拟诊断课与已加载服务表');
 const result=structuredClone(map),seen=new Set<string>();
 for(const item of overrides){
  if(!item||Object.keys(item).some(key=>!['serviceId','switchId'].includes(key))||typeof item.serviceId!=='string'||typeof item.switchId!=='string'||seen.has(item.serviceId))throw new Error('虚拟服务引用非法或重复');
  seen.add(item.serviceId);const branch=result.branches.find(b=>b.id===item.serviceId),device=topology.devices.find(d=>d.id===item.switchId);
  if(!branch||!item.switchId.startsWith('VBR_')||device?.type!=='SWITCH_FIXED_ROTARY'||!topology.edges.some(e=>e.from===branch.busId&&e.control?.kind==='switch_fixed_rotary'&&e.control.id===item.switchId))throw new Error('服务覆盖必须引用既有同母线虚拟支路');
  Object.assign(branch,{switchId:item.switchId,directConnected:false,note:'本课程显式虚拟支路映射；不是现场回路核验。',evidence:{source:'teaching',quote:`仅本课程将${branch.id}绑定${item.switchId}，实际供电由既有母线与支路触头共同决定。`}});
 }
 return result;
}
