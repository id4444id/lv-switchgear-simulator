import type { EnabledSafetyState, FivePreventionConfig, SafetyAction, SafetyEvaluationContext } from '../types';
import { safetyRequire } from './safetyErrors';
/** 故障修改本体/反馈各自适用的事实；恢复传感器不等于重做验电。 */
export function planSafetyFault(action: Extract<SafetyAction, {
    faultId: string;
}>, safety: EnabledSafetyState, definition: FivePreventionConfig, context: SafetyEvaluationContext): void {
    safetyRequire(context.operator === 'SYSTEM', 'SAFETY_FAULT_AUTHORITY', '教学安全故障仅允许可信教员入口注入或清除。');
    if (action.type === 'SAFETY_FAULT_INJECT') {
        const target = action.targetId;
        const supported = action.faultKind === 'POSITION_MISMATCH' ? !!(safety.isolationDevices[target] || safety.earthingDevices[target])
            : action.faultKind === 'VOLTAGE_TOOL_FAILURE' ? !!safety.voltageTools[target]
                : action.faultKind === 'INDICATOR_FAILURE' ? definition.voltageTestPoints.some(item => item.id === target) || definition.doors.some(item => item.id === target && !!safety.compartments[item.compartmentId])
                    : !!safety.isolationDevices[target] || !!safety.earthingDevices[target] || definition.doors.some(item => item.id === target && !!safety.compartments[item.compartmentId]);
        safetyRequire(supported, 'UNSUPPORTED_SAFETY_FAULT', '目标没有该种教学故障能力。');
        const prior = safety.faults[action.faultId];
        safetyRequire(!prior?.active && (!prior || prior.targetId === target && prior.kind === action.faultKind), 'SAFETY_FAULT_ID_CONFLICT', '故障ID已被其他目标或活动故障占用。');
        safety.faults[action.faultId] = { id: action.faultId, targetId: target, kind: action.faultKind, active: true, revision: (prior?.revision ?? 0) + 1 };
    }
    else {
        const fault = safety.faults[action.faultId];
        safetyRequire(fault, 'UNKNOWN_SAFETY_FAULT', '该安全故障不存在。');
        fault.active = false;
        fault.revision++;
    }
    const changed = safety.faults[action.faultId], target = changed.targetId, active = Object.values(safety.faults).some(fault => fault.active && fault.targetId === target && fault.kind === changed.kind);
    if (changed.kind === 'POSITION_MISMATCH') {
        const fact = safety.isolationDevices[target] ?? safety.earthingDevices[target];
        fact.auxiliaryPosition = active ? fact.position === 'OPEN' ? 'CLOSED' : 'UNKNOWN' : fact.position;
        fact.revision++;
    }
    else if (changed.kind === 'LOCK_JAM') {
        const isolation=safety.isolationDevices[target],earth=safety.earthingDevices[target];
        if(isolation){isolation.jammed=active;isolation.revision++;}
        if(earth){earth.jammed=active;if(active&&earth.position==='MOVING'){earth.position='UNKNOWN';earth.auxiliaryPosition='UNKNOWN';delete earth.motion;earth.handle='INSERTED';safety.pendingTasks=safety.pendingTasks.filter(task=>task.targetId!==target);}earth.revision++;}
    }
    else if (changed.kind === 'VOLTAGE_TOOL_FAILURE') {
        const tool = safety.voltageTools[target];
        tool.conditionRevision = (tool.conditionRevision ?? tool.revision) + 1;
        tool.condition = active || tool.retiredAt !== undefined ? 'FAULTED' : 'SERVICEABLE';
        tool.preCheck = active || tool.retiredAt !== undefined ? 'FAILED' : 'NOT_DONE';
        tool.postCheck = active || tool.retiredAt !== undefined ? 'FAILED' : 'NOT_DONE';
        tool.ownerId = null;
        tool.regionId = null;
        tool.revision++;
        safety.pendingTasks = safety.pendingTasks.filter(task => task.targetId !== target);
        for (const record of Object.values(safety.voltageTests))
            if (record.toolId === target)
                record.status = record.cancelledAt !== undefined ? 'FAILED' : active ? 'FAILED' : 'STALE';
    }
    else {
        const door = definition.doors.find(item => item.id === target);
        if (door) {
            const fact = safety.compartments[door.compartmentId];
            fact.doorObservation = active ? 'UNKNOWN' : fact.door;
            fact.revision++;
        }
        for (const observation of Object.values(safety.observations))
            if (observation.pointId === target && active)
                observation.indication = 'UNKNOWN';
        const point = definition.voltageTestPoints.find(item => item.id === target);
        if (point) {
            // A failed point invalidates the whole inspection, including a precheck
            // completed before the first sample. Repair never reinstates that session.
            for (const tool of Object.values(safety.voltageTools)) {
                if (tool.regionId !== point.regionId) continue;
                tool.preCheck = 'NOT_DONE';
                tool.postCheck = 'NOT_DONE';
                tool.ownerId = null;
                tool.regionId = null;
                tool.revision++;
                safety.pendingTasks = safety.pendingTasks.filter(task => task.targetId !== tool.id);
            }
            for (const record of Object.values(safety.voltageTests))
                if (record.regionId === point.regionId)
                    record.status = record.cancelledAt !== undefined ? 'FAILED' : 'STALE';
        }
    }
}
