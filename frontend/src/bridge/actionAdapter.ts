import type { Action as CoreAction, CabinetOperation, CabinetControlAction } from 'lv-switchgear-sim-core';

/** UI intents are untrusted at runtime (imported courses and external callers included). */
export interface ActionIntent { type: string; deviceId: string; payload?: Record<string, unknown> }
export type AdapterErrorCode = 'UNKNOWN_TYPE' | 'MISSING_DEVICE' | `MISSING_PARAM:${string}`;
export type AdaptedAction = { ok: true; action: CoreAction } | { ok: false; errorCode: AdapterErrorCode; message: string };
const operations = {
    DOOR_OPEN: true, DOOR_CLOSE: true, KEY_SELECT: true, KEY_ALIGN: true, KEY_RELEASE: true,
    KEY_CANCEL: true, LOCK_PREPARE: true, CANCEL: true, CHARGE_PULL: true, CHARGE_RETURN: true,
    CHARGE_CANCEL: true, RACK_INSERT: true, RACK_READY: true, RACK_PULL: true, RACK_RELEASE: true,
    RACK_TURN: true, RACK_CONFIRM: true, RACK_ABORT: true, RACK_REMOVE: true, RACK_STOWED: true,
    METER_NEXT: true, METER_PREV: true, METER_POWER: true, METER_BATTERY: true, INDICATOR_TEST: true,
} satisfies Record<CabinetOperation, true>;
const types = new Set(['CABINET_CONTROL', 'OPEN', 'CLOSE', 'RACK_IN', 'RACK_OUT', 'RESET_TRIP',
    'RESET_PROTECTION', 'CHARGE', 'LOTO_TAG_ON', 'LOTO_TAG_OFF', 'SWITCH_ON', 'SWITCH_OFF',
    'ATS_SET_SOURCE', 'ATS_SET_MODE', 'ATS_CLOSE_OUTPUT', 'ATS_OPEN_OUTPUT', 'KEY_INSERT', 'KEY_REMOVE']);
const nonempty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const isOperation = (value: unknown): value is CabinetOperation =>
    typeof value === 'string' && Object.hasOwn(operations, value);
const fail = (parameter: string): AdaptedAction => ({ ok: false, errorCode: `MISSING_PARAM:${parameter}`, message: `操作缺少必要参数或参数无效: ${parameter}` });

function cabinetAction(deviceId: string, payload: ActionIntent['payload']): AdaptedAction {
    if (!payload || !isOperation(payload.operation)) return fail('operation');
    const operation = payload.operation;
    if (payload.amount !== undefined && (typeof payload.amount !== 'number' || !Number.isFinite(payload.amount))) return fail('amount');
    if (payload.direction !== undefined && payload.direction !== 'CW' && payload.direction !== 'CCW') return fail('direction');
    if (payload.keyId !== undefined && !nonempty(payload.keyId)) return fail('keyId');
    if (operation === 'KEY_SELECT' && !nonempty(payload.keyId)) return fail('keyId');
    if (['CHARGE_PULL', 'RACK_PULL', 'RACK_TURN'].includes(operation)) {
        if (typeof payload.amount !== 'number' || !Number.isFinite(payload.amount)) return fail('amount');
        if (payload.amount < 0 || (operation === 'RACK_TURN' && payload.amount === 0)) return fail('amount');
    }
    if (operation === 'RACK_TURN' && payload.direction !== 'CW' && payload.direction !== 'CCW') return fail('direction');
    if (['METER_POWER', 'INDICATOR_TEST'].includes(operation) && typeof payload.value !== 'boolean') return fail('value');
    if (operation === 'METER_BATTERY' && !['OK', 'LOW', 'ABSENT'].includes(String(payload.value))) return fail('value');
    const converted: CabinetControlAction['payload'] = { operation };
    if (typeof payload.amount === 'number') converted.amount = payload.amount;
    if (payload.direction === 'CW' || payload.direction === 'CCW') converted.direction = payload.direction;
    if (typeof payload.keyId === 'string') converted.keyId = payload.keyId;
    if ('value' in payload) converted.value = payload.value;
    return { ok: true, action: { type: 'CABINET_CONTROL', deviceId, payload: converted } };
}

/** Validate and construct a discriminated core action without casting an unknown payload. */
export function toCoreAction(intent: ActionIntent): AdaptedAction {
    if (!intent || !types.has(intent.type)) return { ok: false, errorCode: 'UNKNOWN_TYPE', message: `未知操作类型: ${intent?.type}` };
    if (!nonempty(intent.deviceId)) return { ok: false, errorCode: 'MISSING_DEVICE', message: `操作缺少目标设备: ${intent.type}` };
    const { type, deviceId, payload } = intent;
    if (payload !== undefined && (!payload || typeof payload !== 'object' || Array.isArray(payload))) return fail('payload');
    switch (type) {
        case 'CABINET_CONTROL': return cabinetAction(deviceId, payload);
        case 'OPEN': case 'CLOSE': case 'RACK_IN': case 'RACK_OUT': case 'RESET_TRIP': case 'RESET_PROTECTION':
            return { ok: true, action: { type, breakerId: deviceId } };
        case 'CHARGE': return { ok: true, action: { type: 'BREAKER_CHARGE', breakerId: deviceId } };
        case 'LOTO_TAG_ON': case 'LOTO_TAG_OFF': {
            for (const key of ['workId', 'role', 'reason']) if (payload?.[key] !== undefined && typeof payload[key] !== 'string') return fail(key);
            return { ok: true, action: { type: type === 'LOTO_TAG_ON' ? 'LOTO_ATTACH' : 'LOTO_REMOVE', breakerId: deviceId,
                payload: { workId: typeof payload?.workId === 'string' ? payload.workId : `WORK_${deviceId}`,
                    role: typeof payload?.role === 'string' ? payload.role : undefined,
                    reason: typeof payload?.reason === 'string' ? payload.reason : undefined } } };
        }
        case 'SWITCH_ON': case 'SWITCH_OFF': return { ok: true, action: { type: type === 'SWITCH_ON' ? 'SWITCH_CLOSE' : 'SWITCH_OPEN', switchId: deviceId } };
        case 'ATS_SET_SOURCE': {
            const source = payload?.source;
            if (source !== 'NORMAL' && source !== 'EMERGENCY') return fail('source');
            return { ok: true, action: { type, atsId: deviceId, requestedSource: source } };
        }
        case 'ATS_SET_MODE': {
            const mode = payload?.mode;
            if (mode !== 'AUTO' && mode !== 'MANUAL') return fail('mode');
            return { ok: true, action: { type, atsId: deviceId, mode } };
        }
        case 'ATS_CLOSE_OUTPUT': case 'ATS_OPEN_OUTPUT': return { ok: true, action: { type, atsId: deviceId } };
        case 'KEY_INSERT': case 'KEY_REMOVE': {
            const keyId = payload?.keyId;
            if (!nonempty(keyId)) return fail('keyId');
            return { ok: true, action: { type, deviceId, keyId } };
        }
        default: return { ok: false, errorCode: 'UNKNOWN_TYPE', message: `未知操作类型: ${type}` };
    }
}

export const validateActionIntent = toCoreAction;
