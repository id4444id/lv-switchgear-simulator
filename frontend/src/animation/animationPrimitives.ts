/**
 * 动画原语函数
 * 提供可复用的 Three.js 动画工具
 */

import * as THREE from 'three';
import { getSimBridge } from '../bridge';

// ============ 类型定义 ============

export type EasingType = 'linear' | 'easeInOut' | 'easeOutBack' | 'easeInOutCubic' | 'spring';

export interface AnimateOptions {
    duration: number;
    signal?: AbortSignal;
    easing?: EasingType;
    onUpdate?: () => void;
}

// ============ 缓动函数 ============

const easingFunctions: Record<EasingType, (t: number) => number> = {
    linear: (t) => t,
    easeInOut: (t) => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2,
    easeOutBack: (t) => {
        const c1 = 1.70158;
        const c3 = c1 + 1;
        return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
    },
    easeInOutCubic: (t) => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2,
    spring: (t) => {
        const c4 = (2 * Math.PI) / 3;
        return t === 0 ? 0 : t === 1 ? 1 : Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * c4) + 1;
    },
};

// ============ 核心动画引擎 ============

/**
 * 通用补间动画
 */
export function tween(
    from: number,
    to: number,
    options: AnimateOptions,
    updater: (value: number) => void
): Promise<void> {
    return new Promise((resolve) => {
        const bridge = getSimBridge();
        const epoch = bridge.getOperationEpoch();
        const startTime = performance.now();
        const easing = easingFunctions[options.easing || 'easeInOut'];
        const duration = options.duration;

        function animate() {
            // 未提交的按钮/机构演出在会话中断时取消，不能在后台继续运动。
            if (options.signal?.aborted) { resolve(); return; }
            if (bridge.isPaused() || bridge.getOperationEpoch() !== epoch) {
                updater(from);
                resolve();
                return;
            }
            const elapsed = performance.now() - startTime;
            const progress = Math.min(elapsed / duration, 1);
            const easedProgress = easing(progress);
            const value = from + (to - from) * easedProgress;

            updater(value);
            options.onUpdate?.();

            if (progress < 1) {
                requestAnimationFrame(animate);
            } else {
                resolve();
            }
        }

        requestAnimationFrame(animate);
    });
}

/**
 * 延迟函数
 */
export function delay(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise(resolve => {
        if (signal?.aborted) { resolve(); return; }
        const complete = () => { clearTimeout(timer); signal?.removeEventListener('abort', complete); resolve(); };
        const timer = setTimeout(complete, ms);
        signal?.addEventListener('abort', complete, { once: true });
    });
}

// ============ Three.js 特化动画 ============

/**
 * 缩放动画
 */
export async function animateScale(
    mesh: THREE.Object3D | null,
    options: { to: number; from?: number } & AnimateOptions
): Promise<void> {
    if (!mesh) return;
    const from = options.from ?? mesh.scale.x;
    await tween(from, options.to, options, (v) => {
        mesh.scale.set(v, v, v);
    });
}

/**
 * 位置动画（阻尼平滑）
 */
export async function animatePosition(
    object: THREE.Object3D | null,
    options: { from?: [number, number, number]; to: [number, number, number] } & AnimateOptions
): Promise<void> {
    if (!object) return;

    const from = options.from || [object.position.x, object.position.y, object.position.z];
    const to = options.to;

    await tween(0, 1, options, (t) => {
        object.position.x = from[0] + (to[0] - from[0]) * t;
        object.position.y = from[1] + (to[1] - from[1]) * t;
        object.position.z = from[2] + (to[2] - from[2]) * t;
    });
}

/**
 * 发光颜色/强度动画
 */
export async function animateEmissive(
    material: THREE.MeshStandardMaterial | null,
    options: { to: string; fromIntensity?: number; toIntensity?: number } & AnimateOptions
): Promise<void> {
    if (!material) return;

    const targetColor = new THREE.Color(options.to);
    const startColor = material.emissive.clone();
    const fromIntensity = options.fromIntensity ?? material.emissiveIntensity;
    const toIntensity = options.toIntensity ?? material.emissiveIntensity;

    await tween(0, 1, options, (t) => {
        material.emissive.lerpColors(startColor, targetColor, t);
        material.emissiveIntensity = fromIntensity + (toIntensity - fromIntensity) * t;
    });
}

/**
 * 透明度动画
 */
export async function animateOpacity(
    mesh: THREE.Mesh | null,
    options: { to: number; from?: number } & AnimateOptions
): Promise<void> {
    if (!mesh || !(mesh.material instanceof THREE.Material)) return;

    const material = mesh.material as THREE.MeshStandardMaterial;
    const from = options.from ?? material.opacity;

    material.transparent = true;
    await tween(from, options.to, options, (v) => {
        material.opacity = v;
    });
}

/**
 * 旋转动画（单轴）
 */
export async function animateRotation(
    object: THREE.Object3D | null,
    options: {
        axis?: 'x' | 'y' | 'z';
        to?: number;
        from?: number;
        keyframes?: number[];
    } & AnimateOptions
): Promise<void> {
    if (!object) return;

    const axis = options.axis || 'z';

    if (options.keyframes) {
        // 关键帧动画
        const keyframes = options.keyframes;
        const segmentDuration = options.duration / (keyframes.length - 1);

        for (let i = 0; i < keyframes.length - 1; i++) {
            await tween(keyframes[i], keyframes[i + 1], { duration: segmentDuration, easing: options.easing, signal: options.signal }, (v) => {
                object.rotation[axis] = v;
            });
        }
    } else {
        // 普通补间
        const from = options.from ?? object.rotation[axis];
        const to = options.to ?? 0;

        await tween(from, to, options, (v) => {
            object.rotation[axis] = v;
        });
    }
}

// ============ 失败动画 ============

/**
 * 失败闪烁动画（红色闪烁）
 */
export async function playFailureFlash(
    mesh: THREE.Mesh | null,
    options?: { color?: string; times?: number; duration?: number }
): Promise<void> {
    if (!mesh || !(mesh.material instanceof THREE.MeshStandardMaterial)) return;

    const material = mesh.material;
    const originalEmissive = material.emissive.clone();
    const originalIntensity = material.emissiveIntensity;
    const flashColor = new THREE.Color(options?.color || '#ef4444');
    const times = options?.times ?? 3;
    const duration = options?.duration ?? 100;

    for (let i = 0; i < times; i++) {
        material.emissive.copy(flashColor);
        material.emissiveIntensity = 1;
        await delay(duration);
        material.emissive.copy(originalEmissive);
        material.emissiveIntensity = originalIntensity;
        await delay(duration);
    }
}

/**
 * 失败抖动动画
 */
export async function playFailureShake(
    object: THREE.Object3D | null,
    options?: { intensity?: number; duration?: number; signal?: AbortSignal }
): Promise<void> {
    if (!object) return;

    const intensity = options?.intensity ?? 0.02;
    const duration = options?.duration ?? 300;
    const originalX = object.position.x;

    const keyframes = [0, intensity, -intensity, intensity * 0.5, -intensity * 0.5, 0];
    const segmentDuration = duration / keyframes.length;

    for (let i = 0; i < keyframes.length - 1; i++) {
        await tween(keyframes[i], keyframes[i + 1], { duration: segmentDuration, easing: 'linear', signal: options?.signal }, (v) => {
            object.position.x = originalX + v;
        });
    }

    if (!options?.signal?.aborted) object.position.x = originalX;
}

// ============ 音效播放 (委托给 SoundManager) ============

import { playSound as smPlaySound, preloadAllSounds, getSoundForAction } from '../utils/SoundManager';

/**
 * 预加载音效 (调用 SoundManager)
 */
export async function preloadSounds(): Promise<void> {
    await preloadAllSounds();
}

/**
 * 播放音效 (调用 SoundManager)
 */
export function playSound(name: string, volume: number = 0.5): void {
    smPlaySound(name, volume);
}

/**
 * 根据动作类型播放音效
 */
export function playSoundForAction(actionType: string, phase: 'start' | 'success' | 'fail'): void {
    const sound = getSoundForAction(actionType, phase);
    if (sound) {
        smPlaySound(sound, phase === 'fail' ? 0.6 : 0.4);
    }
}

// 预定义音效名称 (保持向后兼容)
export const SOUNDS = {
    BUTTON_CLICK: 'button_click',
    RACK_CLICK: 'rack_click',
    LOTO_ATTACH: 'loto_attach',
    FAILURE_BUZZ: 'failure_buzz',
    CHARGE_COMPLETE: 'charge_complete',
    SWITCH_ROTATE: 'switch_rotate',
    BREAKER_CLOSE: 'breaker_close',
    BREAKER_OPEN: 'breaker_open',
} as const;

export default {
    tween,
    delay,
    animateScale,
    animatePosition,
    animateEmissive,
    animateOpacity,
    animateRotation,
    playFailureFlash,
    playFailureShake,
    playSound,
    preloadSounds,
    playSoundForAction,
    SOUNDS,
};
