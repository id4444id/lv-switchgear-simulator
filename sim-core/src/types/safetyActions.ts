import type { Action, SafetyAction } from './index';
export const SAFETY_ACTION_TYPES = ['SAFETY_FAULT_INJECT', 'SAFETY_FAULT_CLEAR', 'ISOLATION_OPEN', 'ISOLATION_CLOSE', 'EARTHING_OPEN', 'EARTHING_CLOSE', 'EARTHING_HANDLE_INSERT', 'EARTHING_HANDLE_REMOVE', 'EARTHING_ABORT', 'PORTABLE_EARTH_GROUND_CONNECT', 'PORTABLE_EARTH_GROUND_DISCONNECT', 'PORTABLE_EARTH_PHASE_CONNECT', 'PORTABLE_EARTH_PHASE_DISCONNECT', 'VOLTAGE_TOOL_PRECHECK', 'VOLTAGE_TOOL_POSTCHECK', 'VOLTAGE_TEST', 'VOLTAGE_TOOL_CANCEL', 'VOLTAGE_TOOL_REPLACE', 'VERIFY_DEVICE', 'AUTHORIZE_OPERATION', 'COMPARTMENT_UNLOCK', 'COMPARTMENT_OPEN', 'COMPARTMENT_CLOSE', 'COMPARTMENT_LOCK', 'COMPARTMENT_ENTER', 'COMPARTMENT_EXIT', 'SAFETY_KEY_INSERT', 'SAFETY_KEY_REMOVE', 'SAFETY_KEY_TURN', 'KEY_EXCHANGE'] as const;
export function isSafetyAction(action: Action): action is SafetyAction { return (SAFETY_ACTION_TYPES as readonly string[]).includes(action.type); }
/** 命令结构校验不信任JSON中的actorId；操作者始终由运行边界给定。 */
export function validateSafetyActionShape(value: unknown): void {
    const action = value as Record<string, unknown>;
    if (!action || typeof action !== 'object' || Array.isArray(action) || !(SAFETY_ACTION_TYPES as readonly unknown[]).includes(action.type))
        throw new Error('未知五防动作');
    if ('actorId' in action || 'operator' in action)
        throw new Error('五防动作不能自带操作者权限');
    const text = (key: string) => { if (typeof action[key] !== 'string' || !(action[key] as string).trim())
        throw new Error(`五防动作缺少${key}`); };
    const type = String(action.type);
    if (type.startsWith('SAFETY_FAULT_')) {
        text('faultId');
        if (type === 'SAFETY_FAULT_INJECT') {
            text('targetId');
            if (!['POSITION_MISMATCH', 'INDICATOR_FAILURE', 'VOLTAGE_TOOL_FAILURE', 'LOCK_JAM'].includes(String(action.faultKind)))
                throw new Error('未知安全故障种类');
        }
    }
    else if (type.startsWith('ISOLATION_'))
        text('isolationDeviceId');
    else if (type.startsWith('EARTHING_'))
        text('earthingDeviceId');
    else if (type.startsWith('PORTABLE_EARTH_')) {
        text('kitId');
        if (type.endsWith('_CONNECT')) {
            text('earthingPointId');
            text('workId');
        }
        if (type.includes('_PHASE_') && !['L1', 'L2', 'L3', 'N'].includes(String(action.phase)))
            throw new Error('五防动作相别无效');
    }
    else if (type.startsWith('VOLTAGE_')) {
        text('toolId');
        if(type === 'VOLTAGE_TOOL_REPLACE') text('replacementToolId');
        if (type === 'VOLTAGE_TEST') {
            text('pointId');
            if (!['L1', 'L2', 'L3', 'N'].includes(String(action.phase)))
                throw new Error('五防动作相别无效');
        }
        else if (type !== 'VOLTAGE_TOOL_CANCEL')
            text('regionId');
    }
    else if (type.startsWith('COMPARTMENT_'))
        text('compartmentId');
    else if (type === 'VERIFY_DEVICE')
        text('deviceId');
    else if (type === 'AUTHORIZE_OPERATION')
        for (const key of ['permitId', 'ticketId', 'stepId', 'deviceId'])
            text(key);
    else if (type.startsWith('SAFETY_KEY_')) {
        text('keyId');
        text('lockId');
        if (type === 'SAFETY_KEY_TURN' && !['LOCKED', 'RELEASED'].includes(String(action.target)))
            throw new Error('钥匙目标挡位无效');
    }
    else
        text('exchangeId');
}
