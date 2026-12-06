import type * as THREE from 'three';
import type { ActionType } from '../types';
import { animateScale, playFailureShake, playSound, SOUNDS } from './animationPrimitives';

export interface ActionRefs {
    offButton?: THREE.Mesh | null; onButton?: THREE.Mesh | null; statusIndicator?: THREE.Mesh | null;
    chargeHandle?: THREE.Mesh | null; lotoTag?: THREE.Mesh | null; lockMesh?: THREE.Mesh | null;
    rotaryHandle?: THREE.Object3D | null; cabinet?: THREE.Object3D | null; drawer?: THREE.Object3D | null;
    atsSwitch?: THREE.Object3D | null; outputIndicator?: THREE.Mesh | null; root?: THREE.Object3D | null;
    signal?: AbortSignal;
}
export interface ActionSequence {
    /** 所有延时都是显式教学节奏，不是厂家实机时间。 */
    commitPoint: string;
    commitDelayMs: number;
    animateStart: (refs: ActionRefs) => Promise<void>;
    animateEnd: (refs: ActionRefs, success: boolean) => Promise<void>;
    animateFail?: (refs: ActionRefs, message?: string) => Promise<void>;
}
function buttonSequence(button: 'offButton' | 'onButton' | 'outputIndicator', commitPoint: string): ActionSequence {
    return { commitPoint, commitDelayMs: 150,
        animateStart: async refs => {
            await animateScale(refs[button] ?? null, { to: .85, duration: 100, signal: refs.signal });
            if (!refs.signal?.aborted) playSound(SOUNDS.BUTTON_CLICK, .3);
        },
        animateEnd: async refs => { await animateScale(refs[button] ?? null, { to: 1, duration: 100, signal: refs.signal }); },
        animateFail: async refs => { await playFailureShake(refs[button] ?? null, { duration: 160, signal: refs.signal }); },
    };
}
function confirmedSequence(commitDelayMs: number, commitPoint: string, sound: string): ActionSequence {
    return { commitDelayMs, commitPoint,
        // 行进、钥匙归属、挂牌和状态窗只追随内核确认，提交前不演出最终事实。
        animateStart: async refs => { if (!refs.signal?.aborted) playSound(SOUNDS.BUTTON_CLICK, .2); },
        animateEnd: async (refs, success) => { if (success && !refs.signal?.aborted) playSound(sound, .4); },
        animateFail: playGenericFailure,
    };
}
export const ActionRegistry = new Map<ActionType, ActionSequence>([
    ['OPEN', buttonSequence('offButton', '按钮按压后提交分闸，窗口读取内核')],
    ['CLOSE', buttonSequence('onButton', '按钮按压后重新核验并提交合闸')],
    ['CHARGE', confirmedSequence(2000, '快捷储能教学延时后提交；完整手柄行程由机构命令计数', SOUNDS.CHARGE_COMPLETE)],
    ['RACK_IN', confirmedSequence(600, '逐档摇入命令获内核确认后本体跟随位置', SOUNDS.RACK_CLICK)],
    ['RACK_OUT', confirmedSequence(600, '逐档摇出命令获内核确认后本体跟随位置', SOUNDS.RACK_CLICK)],
    ['KEY_INSERT', confirmedSequence(0, '钥匙就位命令确认时改变归属，随后实体跟随', SOUNDS.SWITCH_ROTATE)],
    ['KEY_REMOVE', confirmedSequence(0, '拔匙命令确认时改变归属，随后实体跟随', SOUNDS.SWITCH_ROTATE)],
    ['LOTO_TAG_ON', confirmedSequence(300, '提交挂牌并核验作业归属后显示已上锁', SOUNDS.LOTO_ATTACH)],
    ['LOTO_TAG_OFF', confirmedSequence(200, '内核允许同作业解除后锁牌返回收管区', SOUNDS.LOTO_ATTACH)],
    ['SWITCH_ON', confirmedSequence(350, '内核确认闭合后手柄转至ON', SOUNDS.SWITCH_ROTATE)],
    ['SWITCH_OFF', confirmedSequence(350, '内核确认断开后手柄转至OFF', SOUNDS.SWITCH_ROTATE)],
    ['ATS_SET_SOURCE', confirmedSequence(200, '提交选源请求，先断后合时序由内核执行', SOUNDS.SWITCH_ROTATE)],
    ['ATS_CLOSE_OUTPUT', buttonSequence('outputIndicator', '按压后提交输出隔离器闭合')],
    ['ATS_OPEN_OUTPUT', buttonSequence('outputIndicator', '按压后提交输出隔离器分闸')],
    ['RESET_TRIP', confirmedSequence(0, '机械复位确认，不清故障或保护指示', SOUNDS.BUTTON_CLICK)],
    ['RESET_PROTECTION', confirmedSequence(0, '仅保护指示复位确认，不清故障或历史', SOUNDS.BUTTON_CLICK)],
]);
export function getActionSequence(actionType: ActionType) { return ActionRegistry.get(actionType); }
export async function playGenericFailure(refs: ActionRefs): Promise<void> {
    if (!refs.signal?.aborted) {
        await playFailureShake(refs.root ?? null, { intensity: .01, duration: 160, signal: refs.signal });
        if (!refs.signal?.aborted) playSound(SOUNDS.FAILURE_BUZZ, .4);
    }
}
/** 只回收未提交动作的视觉；已提交设备事实绝不由动画回退。 */
export function captureActionPose(refs: ActionRefs): () => void {
    const objects = [...new Set(Object.values(refs).filter((value): value is THREE.Object3D => !!value && 'position' in value && 'rotation' in value && 'scale' in value))];
    const poses = objects.map(object => ({ object, position: object.position.clone(), rotation: object.rotation.clone(), scale: object.scale.clone() }));
    return () => { for (const pose of poses) { pose.object.position.copy(pose.position); pose.object.rotation.copy(pose.rotation); pose.object.scale.copy(pose.scale); } };
}
export default { ActionRegistry, getActionSequence, playGenericFailure };
