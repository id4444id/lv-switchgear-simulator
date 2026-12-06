import type { DeviceBehaviorProfile, GlobalState } from '../types';
import { DiagnosticPermissionQuery, queryDiagnosticPermission } from './DiagnosticPermissionEngine';
export type ExternalIndicatorRepairQuery=DiagnosticPermissionQuery&{profile?:DeviceBehaviorProfile};
export type ExternalIndicatorRepairPlan={ok:true;candidate:GlobalState;permitId:string}|{ok:false;reason:string};
/** Only a declared external virtual indicator is replaceable without entering the unproven compartment.
 * A repaired indication follows the actual mechanism; it never moves that mechanism or cures a jam.
 */
export function planExternalIndicatorRepair(query:ExternalIndicatorRepairQuery):ExternalIndicatorRepairPlan{
 const {state,profile,definition,targetId}=query,safety=state.safety;
 const accessory=profile?.attachments.find(a=>a.id==='externalPositionIndicator'&&a.installed===true),isoId=accessory?.parameters?.isolationDeviceId;
 if(profile?.teaching!==true||accessory?.parameters?.externalAccessible!==true||typeof isoId!=='string'||!definition||!safety?.enabled)return {ok:false,reason:'EXTERNAL_INDICATOR_UNSUPPORTED'};
 const owner=definition.devices.find(d=>d.mainSwitchId===targetId);
 if(!owner||!owner.isolationDeviceIds.includes(isoId)||!Object.prototype.hasOwnProperty.call(safety.isolationDevices,isoId))return {ok:false,reason:'INDICATOR_TARGET_OUT_OF_SCOPE'};
 const permission=queryDiagnosticPermission(query);
 if(permission.role!=='LEARNER'||!permission.safeStop||!permission.permit||!permission.permitId)return {ok:false,reason:'SAFE_STOP_AND_INDICATOR_PERMIT_REQUIRED'};
 const failures=Object.values(safety.faults).filter(f=>f.active&&f.kind==='POSITION_MISMATCH'&&f.targetId===isoId);
 if(!failures.length)return {ok:false,reason:'NO_MATCHING_INDICATOR_FAULT'};
 const candidate=structuredClone(state);if(!candidate.safety?.enabled)return {ok:false,reason:'SAFETY_STATE_REQUIRED'};
 for(const fault of failures){candidate.safety.faults[fault.id].active=false;candidate.safety.faults[fault.id].revision++;}
 const actual=candidate.safety.isolationDevices[isoId];actual.auxiliaryPosition=actual.position;actual.revision++;
 for(const id of owner.regionIds){if(Object.prototype.hasOwnProperty.call(candidate.safety.regions,id))candidate.safety.regions[id].revision++;for(const record of Object.values(candidate.safety.voltageTests))if(record.regionId===id&&record.status==='VALID')record.status='STALE';}
 return {ok:true,candidate,permitId:permission.permitId};
}
