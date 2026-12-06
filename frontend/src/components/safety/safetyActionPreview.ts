import type { SafetyAction, SafetyActionOption } from 'lv-switchgear-sim-core';

export interface SafetyActionContext { busy?: boolean; readOnly?: boolean; onAction: (action: SafetyAction) => void }
/** available/result come from the single core preview, including legal N/A risk-reducing actions. */
export function projectSafetyActionOption(option: Readonly<SafetyActionOption>, context: Pick<SafetyActionContext, 'busy' | 'readOnly'>) {
    const result = option.result;
    const allowed = !context.busy && !context.readOnly && option.available === true && result?.success === true && result.allowed === true;
    return { allowed, reason: context.readOnly ? '只读视图' : context.busy ? '操作处理中' : !result ? '尚无正式预检' :
        allowed ? '预检允许；提交时再次校验' : result.error || result.safety?.primary?.message ||
            (result.safety?.conclusion === 'UNKNOWN' ? '条件未知' : result.safety?.conclusion === 'NOT_APPLICABLE' ? '当前操作不适用' : '预检未允许') };
}
export function submitSafetyActionOption(option: Readonly<SafetyActionOption>, context: SafetyActionContext) {
    if (!projectSafetyActionOption(option, context).allowed) return false;
    context.onAction(option.action); return true;
}

/** Target text comes from the formal command; identical labels across points remain distinguishable. */
export function safetyActionTargetLabel(action: SafetyAction): string {
    const parts: string[] = [];
    for (const [key, label] of [['targetId', '对象'], ['faultId', '故障'], ['deviceId', '柜'], ['isolationDeviceId', '隔离'], ['earthingDeviceId', '地刀'], ['compartmentId', '隔室'], ['regionId', '区域'], ['pointId', '检测点'], ['earthingPointId', '接地点'], ['toolId', '工具'], ['replacementToolId', '替换工具'], ['kitId', '地线'], ['phase', '相'], ['keyId', '钥匙'], ['lockId', '锁位'], ['exchangeId', '交换'], ['stepId', '票步骤']]) {
        const value = Reflect.get(action, key);
        if (typeof value === 'string') parts.push(`${label}：${value}`);
    }
    return parts.join(' · ');
}
