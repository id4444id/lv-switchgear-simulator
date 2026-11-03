/**
 * ActionRegistry - 动画映射注册表
 * 定义每种 ActionType 对应的动画序列
 */

import * as THREE from 'three';
import type { ActionType } from '../types';
import {
    animateScale,
    animateEmissive,
    animateOpacity,
    animatePosition,
    animateRotation,
    playFailureFlash,
    playFailureShake,
    playSound,
    delay,
    SOUNDS,
} from './animationPrimitives';

// ============ 类型定义 ============

/**
 * 动画 Refs - 由组件提供，用于动画操作
 */
export interface ActionRefs {
    // 断路器相关
    offButton?: THREE.Mesh | null;
    onButton?: THREE.Mesh | null;
    statusIndicator?: THREE.Mesh | null;
    chargeHandle?: THREE.Mesh | null;

    // LOTO 相关
    lotoTag?: THREE.Mesh | null;
    lockMesh?: THREE.Mesh | null;

    // 旋转开关相关
    rotaryHandle?: THREE.Object3D | null;

    // 柜体相关
    cabinet?: THREE.Object3D | null;
    drawer?: THREE.Object3D | null;

    // ATS 相关
    atsSwitch?: THREE.Object3D | null;
    outputIndicator?: THREE.Mesh | null;

    // 通用
    root?: THREE.Object3D | null;
}

/**
 * 动画序列定义
 */
export interface ActionSequence {
    /** 动画开始阶段 - 立即给用户机械反馈 */
    animateStart: (refs: ActionRefs) => Promise<void>;

    /** 提交延迟 (ms) - 在动画进行到此时触发 dispatch */
    commitDelayMs: number;

    /** 动画结束阶段 - 成功则补完动画，失败则播放失败动画 */
    animateEnd: (refs: ActionRefs, success: boolean) => Promise<void>;

    /** 可选: 失败时的特殊动画 */
    animateFail?: (refs: ActionRefs, message?: string) => Promise<void>;
}

// ============ 断路器动画序列 ============

/**
 * 断路器分闸 (OPEN) - 红色按钮
 */
const BREAKER_OPEN: ActionSequence = {
    animateStart: async (refs) => {
        if (refs.offButton) {
            await animateScale(refs.offButton, { to: 0.85, duration: 100, easing: 'easeInOut' });
            playSound(SOUNDS.BUTTON_CLICK, 0.3);
        }
    },

    commitDelayMs: 150,

    animateEnd: async (refs, success) => {
        if (refs.offButton) {
            await animateScale(refs.offButton, { to: 1, duration: 100, easing: 'spring' });
        }
        if (success && refs.statusIndicator) {
            const material = refs.statusIndicator.material as THREE.MeshStandardMaterial;
            if (material) {
                await animateEmissive(material, { to: '#ef4444', toIntensity: 0.7, duration: 200 });
            }
        }
    },

    animateFail: async (refs) => {
        if (refs.offButton) {
            await playFailureFlash(refs.offButton);
            await playFailureShake(refs.offButton);
        }
        playSound(SOUNDS.FAILURE_BUZZ, 0.4);
    },
};

/**
 * 断路器合闸 (CLOSE) - 绿色按钮
 */
const BREAKER_CLOSE: ActionSequence = {
    animateStart: async (refs) => {
        if (refs.onButton) {
            await animateScale(refs.onButton, { to: 0.85, duration: 100, easing: 'easeInOut' });
            playSound(SOUNDS.BUTTON_CLICK, 0.3);
        }
    },

    commitDelayMs: 150,

    animateEnd: async (refs, success) => {
        if (refs.onButton) {
            await animateScale(refs.onButton, { to: 1, duration: 100, easing: 'spring' });
        }
        if (success && refs.statusIndicator) {
            const material = refs.statusIndicator.material as THREE.MeshStandardMaterial;
            if (material) {
                await animateEmissive(material, { to: '#22c55e', toIntensity: 0.7, duration: 200 });
            }
        }
    },

    animateFail: async (refs) => {
        if (refs.onButton) {
            await playFailureFlash(refs.onButton);
            await playFailureShake(refs.onButton);
        }
        playSound(SOUNDS.FAILURE_BUZZ, 0.4);
    },
};

/**
 * 储能 (CHARGE)
 */
const BREAKER_CHARGE: ActionSequence = {
    animateStart: async (refs) => {
        if (refs.chargeHandle) {
            playSound(SOUNDS.CHARGE_COMPLETE, 0.2);
        }
    },

    commitDelayMs: 2000,

    animateEnd: async (_refs, success) => {
        if (success) {
            playSound(SOUNDS.CHARGE_COMPLETE, 0.5);
        }
    },
};

// ============ LOTO 动画序列 ============

/**
 * 挂牌 (LOTO_TAG_ON)
 */
const LOTO_TAG_ON: ActionSequence = {
    animateStart: async (refs) => {
        if (refs.lotoTag) {
            await animateOpacity(refs.lotoTag, { from: 0, to: 1, duration: 150 });
            await animatePosition(refs.lotoTag, {
                from: [0, 0.5, 0],
                to: [0, 0.35, 0.2],
                duration: 300,
                easing: 'easeOutBack',
            });
            playSound(SOUNDS.LOTO_ATTACH, 0.4);
        }
    },

    commitDelayMs: 300,

    animateEnd: async (refs, success) => {
        if (success && refs.lotoTag) {
            await animateRotation(refs.lotoTag, {
                axis: 'z',
                keyframes: [0, 0.05, -0.03, 0.02, 0],
                duration: 400,
            });
        }
    },

    animateFail: async (refs) => {
        if (refs.lotoTag) {
            await playFailureFlash(refs.lotoTag);
            await animateOpacity(refs.lotoTag, { to: 0, duration: 150 });
        }
        playSound(SOUNDS.FAILURE_BUZZ, 0.4);
    },
};

/**
 * 摘牌 (LOTO_TAG_OFF)
 */
const LOTO_TAG_OFF: ActionSequence = {
    animateStart: async (refs) => {
        if (refs.lotoTag) {
            await animatePosition(refs.lotoTag, {
                to: [0, 0.5, 0.1],
                duration: 200,
                easing: 'easeInOut',
            });
        }
    },

    commitDelayMs: 200,

    animateEnd: async (refs, success) => {
        if (success && refs.lotoTag) {
            await animateOpacity(refs.lotoTag, { to: 0, duration: 150 });
        }
    },
};

// ============ 摇柄动画序列 (外部柜体) ============

/**
 * 摇入 (RACK_IN) - 外部柜体阻尼滑轨
 */
const RACK_IN_EXTERNAL: ActionSequence = {
    animateStart: async (refs) => {
        if (refs.drawer) {
            await animatePosition(refs.drawer, {
                to: [0, 0, 0],
                duration: 800,
                easing: 'easeInOutCubic',
            });
        }
    },

    commitDelayMs: 600,

    animateEnd: async (refs, success) => {
        if (success) {
            playSound(SOUNDS.RACK_CLICK, 0.5);
            if (refs.drawer) {
                await playFailureShake(refs.drawer, { intensity: 0.005, duration: 100 });
            }
        }
    },
};

/**
 * 摇出 (RACK_OUT) - 外部柜体阻尼滑轨
 */
const RACK_OUT_EXTERNAL: ActionSequence = {
    animateStart: async (refs) => {
        if (refs.drawer) {
            await animatePosition(refs.drawer, {
                to: [0, 0, 0.3],
                duration: 800,
                easing: 'easeInOutCubic',
            });
        }
    },

    commitDelayMs: 600,

    animateEnd: async (_refs, success) => {
        if (success) {
            playSound(SOUNDS.RACK_CLICK, 0.5);
        }
    },
};

// ============ 旋转开关动画序列 ============

/**
 * 开关合 (SWITCH_ON) - 旋转手柄 0→90°
 */
const SWITCH_ROTATE_ON: ActionSequence = {
    animateStart: async (refs) => {
        if (refs.rotaryHandle) {
            playSound(SOUNDS.SWITCH_ROTATE, 0.4);
            await animateRotation(refs.rotaryHandle, {
                axis: 'z',
                from: 0,
                to: Math.PI / 2,
                duration: 400,
                easing: 'easeInOutCubic',
            });
        }
    },

    commitDelayMs: 350,

    animateEnd: async () => {
        // 旋转完成，无额外动画
    },
};

/**
 * 开关分 (SWITCH_OFF) - 旋转手柄 90→0°
 */
const SWITCH_ROTATE_OFF: ActionSequence = {
    animateStart: async (refs) => {
        if (refs.rotaryHandle) {
            playSound(SOUNDS.SWITCH_ROTATE, 0.4);
            await animateRotation(refs.rotaryHandle, {
                axis: 'z',
                from: Math.PI / 2,
                to: 0,
                duration: 400,
                easing: 'easeInOutCubic',
            });
        }
    },

    commitDelayMs: 350,

    animateEnd: async () => {
        // 旋转完成，无额外动画
    },
};

// ============ ATS 动画序列 ============

/**
 * ATS 设置电源 - break-before-make
 */
const ATS_SET_SOURCE: ActionSequence = {
    animateStart: async (refs) => {
        if (refs.atsSwitch) {
            await delay(100);
            playSound(SOUNDS.SWITCH_ROTATE, 0.3);
        }
    },

    commitDelayMs: 200,

    animateEnd: async (refs, success) => {
        if (success && refs.atsSwitch) {
            await delay(100);
            playSound(SOUNDS.SWITCH_ROTATE, 0.4);
        }
    },
};

/**
 * ATS 闭合输出
 */
const ATS_CLOSE_OUTPUT: ActionSequence = {
    animateStart: async (refs) => {
        if (refs.outputIndicator) {
            await animateScale(refs.outputIndicator, { to: 0.9, duration: 100 });
            playSound(SOUNDS.BUTTON_CLICK, 0.3);
        }
    },

    commitDelayMs: 150,

    animateEnd: async (refs, success) => {
        if (refs.outputIndicator) {
            await animateScale(refs.outputIndicator, { to: 1, duration: 100, easing: 'spring' });
        }
        if (success && refs.outputIndicator) {
            const material = refs.outputIndicator.material as THREE.MeshStandardMaterial;
            if (material) {
                await animateEmissive(material, { to: '#22c55e', toIntensity: 0.6, duration: 200 });
            }
        }
    },
};

/**
 * ATS 断开输出
 */
const ATS_OPEN_OUTPUT: ActionSequence = {
    animateStart: async (refs) => {
        if (refs.outputIndicator) {
            await animateScale(refs.outputIndicator, { to: 0.9, duration: 100 });
            playSound(SOUNDS.BUTTON_CLICK, 0.3);
        }
    },

    commitDelayMs: 150,

    animateEnd: async (refs, success) => {
        if (refs.outputIndicator) {
            await animateScale(refs.outputIndicator, { to: 1, duration: 100, easing: 'spring' });
        }
        if (success && refs.outputIndicator) {
            const material = refs.outputIndicator.material as THREE.MeshStandardMaterial;
            if (material) {
                await animateEmissive(material, { to: '#64748b', toIntensity: 0.3, duration: 200 });
            }
        }
    },
};

// ============ 注册表 ============

/**
 * 动画注册表 - ActionType -> ActionSequence 映射
 */
export const ActionRegistry = new Map<ActionType, ActionSequence>([
    ['OPEN', BREAKER_OPEN],
    ['CLOSE', BREAKER_CLOSE],
    ['CHARGE', BREAKER_CHARGE],
    ['LOTO_TAG_ON', LOTO_TAG_ON],
    ['LOTO_TAG_OFF', LOTO_TAG_OFF],
    ['RACK_IN', RACK_IN_EXTERNAL],
    ['RACK_OUT', RACK_OUT_EXTERNAL],
    ['SWITCH_ON', SWITCH_ROTATE_ON],
    ['SWITCH_OFF', SWITCH_ROTATE_OFF],
    ['ATS_SET_SOURCE', ATS_SET_SOURCE],
    ['ATS_CLOSE_OUTPUT', ATS_CLOSE_OUTPUT],
    ['ATS_OPEN_OUTPUT', ATS_OPEN_OUTPUT],
]);

/**
 * 获取动画序列
 */
export function getActionSequence(actionType: ActionType): ActionSequence | undefined {
    return ActionRegistry.get(actionType);
}

/**
 * 通用失败动画
 */
export async function playGenericFailure(refs: ActionRefs): Promise<void> {
    if (refs.root) {
        await playFailureShake(refs.root, { intensity: 0.01, duration: 200 });
    }
    playSound(SOUNDS.FAILURE_BUZZ, 0.4);
}

export default {
    ActionRegistry,
    getActionSequence,
    playGenericFailure,
};
