import type { CourseDefinition, CourseView, SessionInput } from 'lv-switchgear-sim-core';
export function currentInstruction(course: CourseView | null, definition?: CourseDefinition) {
    if (!course?.policy.hints) return undefined;
    return definition?.steps.find(step => step.id === course.stepId)?.instructions.find(item => item.id === course.instructionId);
}
export function instructionDevice(input?: SessionInput, fallback?: string): string | undefined {
    if (input?.kind !== 'COMMAND') return fallback;
    const action = input.action;
    return 'breakerId' in action ? action.breakerId : 'deviceId' in action ? action.deviceId : 'switchId' in action ? action.switchId : 'atsId' in action ? action.atsId : fallback;
}
export function instructionHighlight(input?: SessionInput): string | undefined {
    if (input?.kind !== 'COMMAND') return undefined;
    const type = input.action.type;
    return ({ BREAKER_OPEN:'OPEN', BREAKER_CLOSE:'CLOSE', BREAKER_CHARGE:'CHARGE', BREAKER_RACK_IN:'RACK_IN', BREAKER_RACK_OUT:'RACK_OUT', LOTO_ATTACH:'LOTO_TAG_ON', LOTO_REMOVE:'LOTO_TAG_OFF', SWITCH_CLOSE:'SWITCH_ON', SWITCH_OPEN:'SWITCH_OFF' } as Record<string,string>)[type] ?? type;
}
