import type { CompartmentState, SafetyAction, SafetyEvaluationContext } from '../types';
import { safetyRequire } from '../engine/safetyErrors';
export function planCompartment(action: Extract<SafetyAction, {
    compartmentId: string;
}>, fact: CompartmentState, context: SafetyEvaluationContext): void {
    safetyRequire(fact.door === 'OPEN' || fact.door === 'CLOSED', 'COMPARTMENT_DOOR_UNKNOWN', '隔室门位置未知或正在运动。');
    const before = JSON.stringify(fact);
    switch (action.type) {
        case 'COMPARTMENT_UNLOCK':
            safetyRequire(fact.locked !== 'UNKNOWN', 'COMPARTMENT_LOCK_UNKNOWN', '隔室锁状态未知。');
            fact.locked = false;
            break;
        case 'COMPARTMENT_OPEN':
            safetyRequire(fact.locked === false, 'COMPARTMENT_LOCKED', '先解除隔室门锁。');
            fact.door = 'OPEN';
            break;
        case 'COMPARTMENT_ENTER':
            safetyRequire(fact.door === 'OPEN' && fact.locked === false, 'COMPARTMENT_NOT_OPEN', '隔室尚未打开。');
            if (!fact.occupantIds.includes(context.actorId))
                fact.occupantIds.push(context.actorId);
            break;
        case 'COMPARTMENT_EXIT':
            safetyRequire(fact.door === 'OPEN', 'COMPARTMENT_NOT_OPEN', '隔室门未打开。');
            fact.occupantIds = fact.occupantIds.filter(id => id !== context.actorId);
            break;
        case 'COMPARTMENT_CLOSE':
            safetyRequire(!fact.occupantIds.length, 'COMPARTMENT_OCCUPIED', '人员未退出隔室。');
            fact.door = 'CLOSED';
            break;
        case 'COMPARTMENT_LOCK':
            safetyRequire(fact.door === 'CLOSED' && !fact.occupantIds.length, 'COMPARTMENT_NOT_CLOSED', '隔室门未关闭或仍有人员。');
            fact.locked = true;
            break;
    }
    if (before !== JSON.stringify(fact))
        fact.revision++;
}
