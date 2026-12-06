import type { EarthingDeviceState, EarthingDeviceDefinition, SafetyEvaluationContext } from '../types';
import { safetyRequire } from '../engine/safetyErrors';
/** 本体位置是导通依据；动画与辅助接点不能替代位置。 */
export function planEarthing(fact: EarthingDeviceState, close: boolean, definition?: EarthingDeviceDefinition, context?: SafetyEvaluationContext): void {
    safetyRequire(['OPEN', 'CLOSED'].includes(fact.position) && fact.position === fact.auxiliaryPosition, 'EARTHING_POSITION_UNKNOWN', '地刀位置未知或本体与反馈不一致。');
    safetyRequire(!fact.jammed && (!definition?.handleRequired || fact.jammed === false),fact.jammed?'EARTHING_JAMMED':'EARTHING_MECHANISM_UNKNOWN','地刀机构卡阻或机构健康事实未知。');
    if(definition?.handleRequired) safetyRequire(fact.handle==='INSERTED'&&fact.handleOwnerId===context?.actorId,'EARTHING_HANDLE_REQUIRED','先由当前操作者插入地刀操作柄；准备动作不改变地刀位置。');
    const target = close ? 'CLOSED' : 'OPEN';
    if (fact.position === target) return;
    fact.position = target; fact.auxiliaryPosition = target; fact.revision++;
}
export function planEarthingHandle(fact:EarthingDeviceState, operation:'INSERT'|'REMOVE'|'ABORT',context:SafetyEvaluationContext):void {
    safetyRequire(fact.handleOwnerId===null||fact.handleOwnerId===context.actorId||context.operator==='SYSTEM','EARTHING_HANDLE_IN_USE','操作柄被其他操作者占用。');
    if(operation==='INSERT') {
        safetyRequire(fact.jammed===false,fact.jammed?'EARTHING_JAMMED':'EARTHING_MECHANISM_UNKNOWN','地刀机构卡阻或健康事实未确认。');
        safetyRequire(fact.handle==='STOWED'&&fact.handleOwnerId===null,'EARTHING_HANDLE_NOT_STOWED','操作柄未确认收管或已被插入。');
        safetyRequire(['OPEN','CLOSED'].includes(fact.position)&&fact.position===fact.auxiliaryPosition,'EARTHING_POSITION_UNKNOWN','机构未可靠到位，不能开始正常操作。');
        fact.handle='INSERTED';fact.handleOwnerId=context.actorId;
    } else if(operation==='REMOVE') {
        safetyRequire(fact.handle==='INSERTED'&&fact.position!=='MOVING'&&!fact.motion,'EARTHING_HANDLE_NOT_REMOVABLE','机构运动中或操作柄位置未知，不能收回。');
        fact.handle='STOWED';fact.handleOwnerId=null;
    } else {
        safetyRequire(fact.position==='MOVING'&&fact.handle==='TURNING','EARTHING_NOT_MOVING','没有可中断的地刀运动。');
        fact.position='UNKNOWN';fact.auxiliaryPosition='UNKNOWN';delete fact.motion;fact.handle='INSERTED';
    }
    fact.revision++;
}
export class EarthingDevice {
    constructor(readonly definition:EarthingDeviceDefinition){}
    plan(fact:EarthingDeviceState,close:boolean,context:SafetyEvaluationContext):void{planEarthing(fact,close,this.definition,context);}
}
