/**
 * useActionValidator - Hook for validating actions against rules before execution
 * Provides memoized validation results for UI state
 */

import { useMemo } from 'react';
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

/**
 * 获取本地阻断原因
 */
function getLocalBlockReason(
    action: string,
    conditions: { isClosed: boolean; isConnected: boolean; isDisconnected: boolean; hasLOTO: boolean; isCharged: boolean }
): string | undefined {
    if (action === 'CLOSE') {
        if (conditions.isClosed) return '断路器已合闸';
        if (!conditions.isConnected) return '必须先摇入到工作位';
        if (conditions.hasLOTO) return '已挂牌禁止合闸';
        if (!conditions.isCharged) return '必须先储能';
    }
    if (action === 'OPEN') {
        if (!conditions.isClosed) return '断路器已分闸';
    }
    if (action === 'RACK_IN') {
        if (conditions.isClosed) return '必须先分闸';
        if (conditions.isConnected) return '已在工作位';
    }
    if (action === 'RACK_OUT') {
        if (conditions.isClosed) return '必须先分闸';
        if (conditions.isDisconnected) return '已在断开位';
    }
    return undefined;
}

/**
 * Validate breaker actions against rules
 * 用于断路器组件的按钮禁用状态判断
 */
export function useBreakerValidator(
    deviceId: string,
    state: BreakerState | undefined
): BreakerActionValidations {
    return useMemo(() => {
        const bridge = getSimBridge();

        // 如果状态不存在，返回全部禁用
        if (!state) {
            const disabledResult: ActionValidation = { allowed: false, message: '设备状态未知' };
            return {
                canClose: disabledResult,
                canOpen: disabledResult,
                canRackIn: disabledResult,
                canRackOut: disabledResult,
                canAttachLOTO: disabledResult,
                canRemoveLOTO: disabledResult,
            };
        }

        // 本地前置条件
        const isClosed = state.contact === 'CLOSED';
        const isConnected = state.pos === 'CONNECTED';
        const isDisconnected = state.pos === 'DISCONNECTED';
        const hasLOTO = state.tag_LOTO === 'ON';
        const isCharged = state.spring_energy !== 'DISCHARGED' && state.charged !== false;

        const conditions = { isClosed, isConnected, isDisconnected, hasLOTO, isCharged };

        // 规则引擎检查
        const checkClose = bridge.checkActionAllowed({ type: 'CLOSE', deviceId });
        const checkRackIn = bridge.checkActionAllowed({ type: 'RACK_IN', deviceId });
        const checkRackOut = bridge.checkActionAllowed({ type: 'RACK_OUT', deviceId });

        // 合闸: 本地条件 + 规则检查
        const localCloseAllowed = !isClosed && isConnected && !hasLOTO && isCharged;
        const canClose: ActionValidation = {
            allowed: localCloseAllowed && checkClose.allowed,
            ruleId: checkClose.ruleId,
            message: !localCloseAllowed
                ? getLocalBlockReason('CLOSE', conditions)
                : checkClose.message
        };

        // 分闸: 仅本地条件 (无规则阻断)
        const canOpen: ActionValidation = {
            allowed: isClosed,
            message: !isClosed ? '断路器已分闸' : undefined
        };

        // 摇入: 本地条件 + 规则检查
        const localRackInAllowed = !isClosed && !isConnected;
        const canRackIn: ActionValidation = {
            allowed: localRackInAllowed && checkRackIn.allowed,
            ruleId: checkRackIn.ruleId,
            message: !localRackInAllowed
                ? getLocalBlockReason('RACK_IN', conditions)
                : checkRackIn.message
        };

        // 摇出: 本地条件 + 规则检查
        const localRackOutAllowed = !isClosed && !isDisconnected;
        const canRackOut: ActionValidation = {
            allowed: localRackOutAllowed && checkRackOut.allowed,
            ruleId: checkRackOut.ruleId,
            message: !localRackOutAllowed
                ? getLocalBlockReason('RACK_OUT', conditions)
                : checkRackOut.message
        };

        // 挂牌: 必须分闸且摇出到 DISCONNECTED
        const canAttachLOTO: ActionValidation = {
            allowed: !isClosed && isDisconnected && !hasLOTO,
            message: hasLOTO ? '已挂牌' : (isClosed ? '必须先分闸' : (!isDisconnected ? '必须摇出到断开位' : undefined))
        };

        // 摘牌: 必须已挂牌
        const canRemoveLOTO: ActionValidation = {
            allowed: hasLOTO,
            message: !hasLOTO ? '未挂牌' : undefined
        };

        return {
            canClose,
            canOpen,
            canRackIn,
            canRackOut,
            canAttachLOTO,
            canRemoveLOTO,
        };
    }, [deviceId, state?.contact, state?.pos, state?.tag_LOTO, state?.spring_energy, state?.charged]);
}

/**
 * Validate ATS actions against rules
 * 用于 ATS 组件的按钮禁用状态判断
 */
export function useATSValidator(
    deviceId: string,
    state: ATSState | undefined
): ATSActionValidations {
    return useMemo(() => {
        const bridge = getSimBridge();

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

        // 断开输出隔离器 (无规则阻断)
        const canOpenOutput: ActionValidation = {
            allowed: isOutputClosed,
            message: !isOutputClosed ? '输出已断开' : undefined
        };

        return {
            canSetNormal,
            canSetEmergency,
            canCloseOutput,
            canOpenOutput,
        };
    }, [deviceId, state?.contacts, state?.selectedSource]);
}

export default { useBreakerValidator, useATSValidator };
