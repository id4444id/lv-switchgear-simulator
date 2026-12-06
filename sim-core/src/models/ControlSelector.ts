import type { Action, DeviceBehaviorProfile, GlobalState } from '../types';
export function hasTeachingControlSelector(profile?:DeviceBehaviorProfile):boolean{return profile?.teaching===true&&profile.attachments.some(a=>a.id==='controlSelector'&&a.installed===true)===true;}
/** Selector gates only its declared electrical open/close channel, never protection or hand charging. */
export function controlSelectorConstraint(action:Action,state:GlobalState,profile?:DeviceBehaviorProfile):{reasonCode:string;message:string}|undefined{
 if(!['BREAKER_OPEN','OPEN','BREAKER_CLOSE','CLOSE'].includes(action.type)||!('breakerId'in action)||!hasTeachingControlSelector(profile))return undefined;
 const mode=state.breakers[action.breakerId]?.control_mode;if(mode!=='LOCAL'&&mode!=='REMOTE')return {reasonCode:'CONTROL_MODE_UNKNOWN',message:'控制选择器位置未可靠确认。'};
 const source=action.source??'MANUAL';if(source==='PROTECTION')return undefined;
 if((source==='REMOTE'&&mode!=='REMOTE')||(source==='MANUAL'&&mode!=='LOCAL'))return {reasonCode:'CONTROL_SOURCE_MODE_MISMATCH',message:'指令来源不适用于当前已确认的就地/远方位置。'};
 return undefined;
}
export function planControlSelector(action:Extract<Action,{type:'SET_CONTROL_MODE'}>,state:GlobalState,profile?:DeviceBehaviorProfile):{ok:true;state:GlobalState;changed:boolean}|{ok:false;reasonCode:string;message:string}{
 if(!hasTeachingControlSelector(profile)||!state.breakers[action.deviceId])return {ok:false,reasonCode:'CONTROL_SELECTOR_UNSUPPORTED',message:'该实例未声明已安装的虚拟控制选择器。'};
 if(action.mode!=='LOCAL'&&action.mode!=='REMOTE')return {ok:false,reasonCode:'INVALID_CONTROL_MODE',message:'选择器仅支持已声明LOCAL/REMOTE挡位。'};
 const next=structuredClone(state);const changed=next.breakers[action.deviceId].control_mode!==action.mode;next.breakers[action.deviceId].control_mode=action.mode;return {ok:true,state:next,changed};
}
/** Explicit teaching display-supply operation: restores the display channel only, never circuit voltage. */
export function planRestoreDisplaySupply(action:Extract<Action,{type:'RESTORE_DISPLAY_SUPPLY'}>,state:GlobalState,profile?:DeviceBehaviorProfile):{ok:true;state:GlobalState;changed:boolean}|{ok:false;reasonCode:string;message:string}{
 if(profile?.teaching!==true||!profile.attachments.some(a=>a.id==='displaySupplyControl'&&a.installed===true))return {ok:false,reasonCode:'DISPLAY_SUPPLY_CONTROL_UNSUPPORTED',message:'该实例没有已声明的虚拟显示供电操作接口。'};
 const cabinet=state.cabinets?.[action.deviceId];if(!cabinet||typeof cabinet.auxiliaryPower!=='boolean')return {ok:false,reasonCode:'DISPLAY_SUPPLY_STATE_UNKNOWN',message:'教学显示供电状态不可用。'};
 const next=structuredClone(state);next.cabinets![action.deviceId].auxiliaryPower=true;return {ok:true,state:next,changed:!cabinet.auxiliaryPower};
}
