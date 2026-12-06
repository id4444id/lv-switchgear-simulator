import type { GlobalState, IsolationDeviceDefinition, IsolationDeviceState, SafetyEvaluationContext } from '../types';
import { SafetyActionError } from '../engine/safetyErrors';
/** 真实位置与辅助反馈分离；不从零电流推断能开断负荷。 */
export function planIsolation(definition: IsolationDeviceDefinition, fact: IsolationDeviceState, close: boolean, state: GlobalState, _context: SafetyEvaluationContext): void {
    if (fact.jammed)
        throw new SafetyActionError('ISOLATION_JAMMED', '隔离机构卡阻，不能操作。');
    if (fact.position !== fact.auxiliaryPosition || !['OPEN', 'CLOSED'].includes(fact.position))
        throw new SafetyActionError('ISOLATION_POSITION_UNKNOWN', '隔离本体与辅助位置未可靠一致。');
    if (!definition.canBreakLoad) {
        const main = state.breakers[definition.associatedMainSwitchId] ?? state.switches[definition.associatedMainSwitchId];
        if (!main || main.contact !== 'OPEN')
            throw new SafetyActionError('MAIN_OPEN_REQUIRED', '纯隔离设备操作前必须确认关联主开关分闸；零电流读数不能替代。');
    }
    const target = close ? 'CLOSED' : 'OPEN';
    if (fact.position === target)
        return;
    fact.position = target;
    fact.auxiliaryPosition = target;
    fact.revision++;
}
export class IsolationDevice {
  constructor(readonly definition:IsolationDeviceDefinition){}
  plan(fact:IsolationDeviceState,close:boolean,state:GlobalState,context:SafetyEvaluationContext):void{planIsolation(this.definition,fact,close,state,context);}
}
