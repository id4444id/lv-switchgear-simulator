import type { Action, EnabledSafetyState, FivePreventionConfig, SafetyEvaluationContext, ScenarioFivePrevention } from '../types';
import { safetyRequire } from './safetyErrors';
/** Mechanical breaker aliases share a permit; protection reset remains distinct. */
function canonicalBreakerAction(type: string): string {
    const aliases: Record<string, string> = { OPEN: 'BREAKER_OPEN', CLOSE: 'BREAKER_CLOSE', RACK_IN: 'BREAKER_RACK_IN', RACK_OUT: 'BREAKER_RACK_OUT', RESET_TRIP: 'BREAKER_RESET', CHARGE: 'BREAKER_CHARGE' };
    return aliases[type] ?? type;
}
export class OperationPermitEngine {
    constructor(private readonly definition: FivePreventionConfig, private readonly scope: Extract<ScenarioFivePrevention, {
        enabled: true;
    }>) { }
    targetObject(action:Action):string|undefined {
        if('breakerId'in action)return action.breakerId;if('switchId'in action)return action.switchId;if('atsId'in action)return action.atsId;
        if('isolationDeviceId'in action)return action.isolationDeviceId;if('earthingDeviceId'in action)return action.earthingDeviceId;
        if('compartmentId'in action)return action.compartmentId;if('lockId'in action)return action.lockId;
        if('regionId'in action)return action.regionId;if('pointId'in action)return action.pointId;if('earthingPointId'in action)return action.earthingPointId;
        if('deviceId'in action)return action.deviceId;return undefined;
    }
    target(action: Action): string | undefined {
        if ('deviceId' in action)
            return this.definition.devices.some(item => item.id === action.deviceId) ? action.deviceId : this.definition.devices.find(item => item.mainSwitchId === action.deviceId||item.relatedControlIds?.includes(action.deviceId))?.id;
        if ('breakerId' in action || 'switchId' in action || 'atsId' in action) {
            const id = 'breakerId' in action ? action.breakerId : 'switchId' in action ? action.switchId : action.atsId;
            return this.definition.devices.find(item => item.mainSwitchId === id || item.relatedControlIds?.includes(id))?.id;
        }
        if ('isolationDeviceId' in action)
            return this.definition.isolationDevices.find(item => item.id === action.isolationDeviceId)?.deviceId;
        if ('earthingDeviceId' in action)
            return this.definition.earthingDevices.find(item => item.id === action.earthingDeviceId)?.deviceId;
        if ('compartmentId' in action)
            return this.definition.compartments.find(item => item.id === action.compartmentId)?.deviceId;
        const regionId = 'regionId' in action ? action.regionId : 'pointId' in action ? this.definition.voltageTestPoints.find(item => item.id === action.pointId)?.regionId : 'earthingPointId' in action ? this.definition.earthingPoints.find(item => item.id === action.earthingPointId)?.regionId : undefined;
        if (regionId)
            return this.definition.devices.find(item => item.regionIds.includes(regionId))?.id;
        if ('lockId' in action)
            return this.definition.isolationDevices.find(item => item.id === action.lockId)?.deviceId ?? this.definition.compartments.find(item => item.doorId === action.lockId)?.deviceId;
        return undefined;
    }
    authorize(action: Extract<Action, {
        type: 'AUTHORIZE_OPERATION';
    }>, safety: EnabledSafetyState, context: SafetyEvaluationContext): void {
        const ticket = this.definition.tickets.find(item => item.id === action.ticketId), step = ticket?.steps.find(item => item.id === action.stepId);
        safetyRequire(ticket && step && this.scope.permitMode !== 'FREE' && this.scope.ticketId === ticket.id, 'TICKET_STEP_UNKNOWN', '操作票或步骤不属于当前课程。');
        safetyRequire(step.deviceId === action.deviceId && step.allowedOperators.includes(context.operator), 'TICKET_TARGET_OR_ROLE', '操作票目标设备或操作者角色不匹配。');
        safetyRequire(Object.values(safety.verifications).some(record => record.actorId === context.actorId && record.deviceId === action.deviceId && record.configDigest === context.configDigest && record.invalidatedAt === undefined), 'VERIFY_DEVICE_REQUIRED', '请先显式核对设备身份。');
        safetyRequire(!safety.permits[action.permitId], 'PERMIT_ID_EXISTS', '授权ID已经使用，不能覆盖历史授权。');
        safety.permits[action.permitId] = { id: action.permitId, ticketId: ticket.id, ticketVersion: ticket.version, stepId: step.id, actorId: context.actorId, operator: context.operator, deviceId: action.deviceId, allowedActions: [...step.allowedActions], issuedAt: context.simNow, expiresAt: context.simNow + ticket.validForMs,
            dependencyRevisions: Object.fromEntries(step.regionIds.map(id => [id, safety.regions[id]?.revision ?? -1])), configDigest: context.configDigest, ...(step.targetObjectId ? {targetObjectId:step.targetObjectId}:{}), ...(context.inputEventId ? { inputEventId: context.inputEventId } : {}) };
    }
    check(action: Action, safety: EnabledSafetyState, context: SafetyEvaluationContext): string | undefined {
        if (!this.requiresPermit(action, context))
            return undefined;
        const target = this.target(action);
        if (!target)
            return undefined;
        return Object.values(safety.permits).find(permit => permit.actorId === context.actorId && permit.operator === context.operator && permit.deviceId === target && permit.allowedActions.some(allowed => 'breakerId' in action ? canonicalBreakerAction(allowed) === canonicalBreakerAction(action.type) : allowed === action.type)
            && (!permit.targetObjectId||permit.targetObjectId===this.targetObject(action)) && permit.expiresAt > context.simNow && permit.configDigest === context.configDigest && !permit.consumedByCommandId && !permit.invalidatedReason
            && Object.entries(permit.dependencyRevisions).every(([id, revision]) => safety.regions[id]?.revision === revision))?.id;
    }
    requiresPermit(action: Action, context: SafetyEvaluationContext): boolean {
        // 库存交换/地线拆除属于明确豁免的减险与工具归还；接入/检测仍按区域绑定目标。
        if (this.scope.permitMode === 'FREE' || context.inputKind !== 'CONTROLLABLE_COMMAND' || ['VERIFY_DEVICE', 'AUTHORIZE_OPERATION', 'COMPARTMENT_EXIT', 'PORTABLE_EARTH_PHASE_DISCONNECT', 'PORTABLE_EARTH_GROUND_DISCONNECT', 'KEY_EXCHANGE','EARTHING_HANDLE_REMOVE','EARTHING_ABORT','VOLTAGE_TOOL_CANCEL'].includes(action.type))
            return false;
        if ('lockId' in action && this.definition.keyExchanges.some(exchange => exchange.id === action.lockId))
            return false;
        if (action.type === 'CABINET_CONTROL' && ['DOOR_OPEN', 'DOOR_CLOSE', 'METER_NEXT', 'METER_PREV', 'INDICATOR_TEST'].includes(action.payload.operation))
            return false;
        // 未能解析受控目标时也要求授权；check将失败，不能把未知关联变成放行旁路。
        return true;
    }
}
