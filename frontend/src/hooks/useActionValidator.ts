/**
 * useActionValidator - Hook for validating actions against rules before execution
 * Provides memoized validation results for UI state
 */

import { useEffect, useReducer } from 'react';
import { getSimBridge } from '../bridge';
import type { BreakerState, ATSState } from '../types';

interface ActionValidation {
    allowed: boolean;
    ruleId?: string;
    message?: string;
}

interface BreakerActionValidations {
    canClose: ActionValidation;
    canOpen: ActionValidation;
    canRackIn: ActionValidation;
    canRackOut: ActionValidation;
    canAttachLOTO: ActionValidation;
    canRemoveLOTO: ActionValidation;
}

interface ATSActionValidations {
    canSetNormal: ActionValidation;
    canSetEmergency: ActionValidation;
    canCloseOutput: ActionValidation;
    canOpenOutput: ActionValidation;
}

/** 核心状态、跨设备联锁与暂停变化均触发重新预检。 */
function useCoreValidation() {
    const [, refresh] = useReducer((value: number) => value + 1, 0);
    const bridge = getSimBridge();
    useEffect(() => bridge.subscribe(() => refresh()), [bridge]);
    return bridge;
}

/**
 * Validate breaker actions against rules
 * 用于断路器组件的按钮禁用状态判断
 */
export function useBreakerValidator(
    deviceId: string,
    state: BreakerState | undefined
): BreakerActionValidations {
    const bridge = useCoreValidation();
    const disabled = { allowed: false, message: '设备状态未知' };
    if (!state) return { canClose: disabled, canOpen: disabled, canRackIn: disabled,
        canRackOut: disabled, canAttachLOTO: disabled, canRemoveLOTO: disabled };
    // 本地仅排除无变化操作；位置能力、附件、挂牌归属和规程由核心决定。
    const check = (type: string, noChange: boolean, message: string): ActionValidation => {
        const result = bridge.checkActionAllowed({ type, deviceId });
        return noChange && result.allowed ? { allowed: false, message } : result;
    };
    return {
        canClose: check('CLOSE', state.contact === 'CLOSED', '断路器已合闸'),
        canOpen: check('OPEN', state.contact === 'OPEN', '断路器已分闸'),
        canRackIn: check('RACK_IN', state.pos === 'CONNECTED', '已在工作位'),
        canRackOut: check('RACK_OUT', state.pos === 'DISCONNECTED', '已在断开位'),
        canAttachLOTO: check('LOTO_TAG_ON', state.tag_LOTO === 'ON', '已挂牌'),
        canRemoveLOTO: check('LOTO_TAG_OFF', state.tag_LOTO !== 'ON', '未挂牌'),
    };
}

/**
 * Validate ATS actions against rules
 * 用于 ATS 组件的按钮禁用状态判断
 */
export function useATSValidator(
    deviceId: string,
    state: ATSState | undefined
): ATSActionValidations {
    const bridge = useCoreValidation();
    {

        // 如果状态不存在，返回全部禁用
        if (!state) {
            const disabledResult: ActionValidation = { allowed: false, message: '设备状态未知' };
            return {
                canSetNormal: disabledResult,
                canSetEmergency: disabledResult,
                canCloseOutput: disabledResult,
                canOpenOutput: disabledResult,
            };
        }

        const isOutputClosed = state.contacts.OUTPUT_ISOLATOR === 'CLOSED';
        const isNormal = state.selectedSource === 'NORMAL';
        const isEmergency = state.selectedSource === 'EMERGENCY';

        // 规则引擎检查
        const checkSetNormal = bridge.checkActionAllowed({
            type: 'ATS_SET_SOURCE',
            deviceId,
            payload: { source: 'NORMAL' }
        });
        const checkSetEmergency = bridge.checkActionAllowed({
            type: 'ATS_SET_SOURCE',
            deviceId,
            payload: { source: 'EMERGENCY' }
        });
        const checkCloseOutput = bridge.checkActionAllowed({
            type: 'ATS_CLOSE_OUTPUT',
            deviceId
        });

        // 切换到常用源
        const canSetNormal: ActionValidation = {
            allowed: !isNormal && checkSetNormal.allowed,
            ruleId: checkSetNormal.ruleId,
            message: isNormal ? '已选择常用源' : checkSetNormal.message
        };

        // 切换到应急源
        const canSetEmergency: ActionValidation = {
            allowed: !isEmergency && checkSetEmergency.allowed,
            ruleId: checkSetEmergency.ruleId,
            message: isEmergency ? '已选择应急源' : checkSetEmergency.message
        };

        // 闭合输出隔离器
        const canCloseOutput: ActionValidation = {
            allowed: !isOutputClosed && checkCloseOutput.allowed,
            ruleId: checkCloseOutput.ruleId,
            message: isOutputClosed ? '输出已闭合' : checkCloseOutput.message
        };

        const checkOpenOutput = bridge.checkActionAllowed({ type: 'ATS_OPEN_OUTPUT', deviceId });

        // 断开输出隔离器也遵循核心权限与会话暂停
        const canOpenOutput: ActionValidation = {
            allowed: isOutputClosed && checkOpenOutput.allowed,
            message: !isOutputClosed ? '输出已断开' : checkOpenOutput.message
        };

        return {
            canSetNormal,
            canSetEmergency,
            canCloseOutput,
            canOpenOutput,
        };
    }
}

export default { useBreakerValidator, useATSValidator };
