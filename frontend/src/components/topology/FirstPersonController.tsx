/**
 * 第一人称视角控制器
 * 从鸟瞰视角切换到 FPS 模式，用于柜内操作
 */

import React, { useRef, useEffect, useCallback, useState, Component } from 'react';
import type { ErrorInfo } from 'react';
import { useThree, useFrame } from '@react-three/fiber';
import { PointerLockControls } from '@react-three/drei';
import type { PointerLockControls as PointerLockControlsImpl } from 'three-stdlib';
import * as THREE from 'three';
import { Gamepad2 } from 'lucide-react';

// Error Boundary for PointerLockControls - 处理 drei 的 Gamepad API 兼容性问题
interface ControlsErrorBoundaryState {
    hasError: boolean;
}

class ControlsErrorBoundary extends Component<{ children: React.ReactNode }, ControlsErrorBoundaryState> {
    state: ControlsErrorBoundaryState = { hasError: false };

    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    static getDerivedStateFromError(_error: unknown): ControlsErrorBoundaryState {
        return { hasError: true };
    }

    componentDidCatch(error: Error, errorInfo: ErrorInfo) {
        void errorInfo;
        // 静默处理 Gamepad API 相关错误
        if (error.message?.includes('connected') || error.message?.includes('getGamepads')) {
            console.debug('[ControlsErrorBoundary] Caught Gamepad API error, continuing without gamepad support');
        } else {
            console.warn('[ControlsErrorBoundary] Caught unexpected error:', error.message);
        }
    }

    render() {
        if (this.state.hasError) {
            // 出错时返回 null，场景继续运行但没有 PointerLock 功能
            return null;
        }
        return this.props.children;
    }
}


export interface FirstPersonControllerProps {
    enabled: boolean;
    targetPosition: [number, number, number];
    targetRotationY?: number; // 柜体朝向（弧度），用于计算相机朝向
    onEnter?: () => void;
    onExit?: () => void;
    onTogglePanel?: () => void;
}

// 键盘状态
const keyState = {
    forward: false,
    backward: false,
    left: false,
    right: false,
};

export function FirstPersonController({
    enabled,
    targetPosition,
    targetRotationY = 0,
    onEnter,
    onExit,
    onTogglePanel,
}: FirstPersonControllerProps) {
    const { camera } = useThree();
    const controlsRef = useRef<PointerLockControlsImpl | null>(null);
    const [isLocked, setIsLocked] = useState(false);
    const [isMouseUnlocked, setIsMouseUnlocked] = useState(false); // 鼠标解锁但仍在第一人称
    const [isTransitioning, setIsTransitioning] = useState(false);
    const transitionProgress = useRef(0);
    const startPosition = useRef(new THREE.Vector3());
    const startRotation = useRef(new THREE.Euler());

    // 目标位置：柜体前方 1.5m，高度 1.6m（人眼高度）
    // 根据柜体朝向计算偏移（而不是固定 z+1.5）
    const forwardX = Math.sin(targetRotationY);
    const forwardZ = Math.cos(targetRotationY);
    const cameraDistance = 1.5; // 相机到柜体的距离

    const fpPosition = new THREE.Vector3(
        targetPosition[0] + forwardX * cameraDistance,
        1.6,
        targetPosition[2] + forwardZ * cameraDistance
    );
    const fpLookAt = new THREE.Vector3(
        targetPosition[0],
        1.2,
        targetPosition[2]
    );

    // 手动 Raycasting：PointerLock 模式下点击使用屏幕中心坐标
    const raycaster = useRef(new THREE.Raycaster());
    const centerPointer = useRef(new THREE.Vector2(0, 0)); // 屏幕中心 (0, 0)
    const { scene, gl } = useThree();

    // 准星命中状态
    const [, setCrosshairHit] = useState(false);

    // 手动 raycast 转发事件（click + pointer events）
    useEffect(() => {
        if (!isLocked && !isMouseUnlocked) return;

        // 辅助：查找命中对象的 R3F handlers
        const findHandler = (eventName: string) => {
            raycaster.current.setFromCamera(centerPointer.current, camera);
            const intersects = raycaster.current.intersectObjects(scene.children, true);
            for (const intersect of intersects) {
                let obj: THREE.Object3D | null = intersect.object;
                while (obj) {
                    const r3fHandlers = (obj as unknown as { __r3f?: { handlers?: Record<string, ((e: unknown) => void) | undefined> } }).__r3f?.handlers;
                    if (r3fHandlers?.[eventName]) {
                        return { handler: r3fHandlers[eventName], intersect, obj };
                    }
                    obj = obj.parent;
                }
            }
            return null;
        };

        // 创建模拟事件
        const createFakeEvent = (event: MouseEvent | PointerEvent, intersect: THREE.Intersection, obj: THREE.Object3D) => ({
            ...event,
            eventObject: obj,
            object: intersect.object,
            distance: intersect.distance,
            point: intersect.point,
            face: intersect.face,
            uv: intersect.uv,
            stopPropagation: () => { },
        });

        const handleClick = (event: MouseEvent) => {
            if (event.button !== 0) return;
            const result = findHandler('onClick');
            if (result) {
                result.handler(createFakeEvent(event, result.intersect, result.obj));
            }
        };

        const handlePointerDown = (event: PointerEvent) => {
            const result = findHandler('onPointerDown');
            if (result) {
                result.handler(createFakeEvent(event, result.intersect, result.obj));
            }
        };

        const handlePointerMove = (event: PointerEvent) => {
            raycaster.current.setFromCamera(centerPointer.current, camera);
            const intersects = raycaster.current.intersectObjects(scene.children, true);
            const hasInteractive = intersects.some(intersect => {
                let obj: THREE.Object3D | null = intersect.object;
                while (obj) {
                    const r3fHandlers = (obj as unknown as { __r3f?: { handlers?: { onClick?: unknown; onPointerDown?: unknown } } }).__r3f?.handlers;
                    if (r3fHandlers?.onClick || r3fHandlers?.onPointerDown) return true;
                    obj = obj.parent;
                }
                return false;
            });
            setCrosshairHit(hasInteractive);

            const result = findHandler('onPointerMove');
            if (result) {
                result.handler(createFakeEvent(event, result.intersect, result.obj));
            }
        };

        const handlePointerUp = (event: PointerEvent) => {
            const result = findHandler('onPointerUp');
            if (result) {
                result.handler(createFakeEvent(event, result.intersect, result.obj));
            }
        };

        const canvas = gl.domElement;
        canvas.addEventListener('click', handleClick);
        canvas.addEventListener('pointerdown', handlePointerDown);
        canvas.addEventListener('pointermove', handlePointerMove);
        canvas.addEventListener('pointerup', handlePointerUp);

        return () => {
            canvas.removeEventListener('click', handleClick);
            canvas.removeEventListener('pointerdown', handlePointerDown);
            canvas.removeEventListener('pointermove', handlePointerMove);
            canvas.removeEventListener('pointerup', handlePointerUp);
        };
    }, [isLocked, isMouseUnlocked, camera, scene, gl]);

    // 进入第一人称模式 - 摄像机飞行动画
    useEffect(() => {
        if (enabled && !isLocked && !isTransitioning) {
            // 记录起始位置
            startPosition.current.copy(camera.position);
            startRotation.current.copy(camera.rotation);
            setIsTransitioning(true);
            transitionProgress.current = 0;
        }
    }, [enabled, camera, isLocked, isTransitioning]);

    // 摄像机过渡动画
    useFrame((_, delta) => {
        if (isTransitioning) {
            transitionProgress.current += delta * 1.5; // 约0.67秒完成
            const t = Math.min(transitionProgress.current, 1);
            const easeT = 1 - Math.pow(1 - t, 3); // easeOutCubic

            // 插值位置
            camera.position.lerpVectors(startPosition.current, fpPosition, easeT);

            // 插值朝向
            const currentQuaternion = new THREE.Quaternion().setFromEuler(camera.rotation);
            const targetQuaternion = new THREE.Quaternion().setFromRotationMatrix(
                new THREE.Matrix4().lookAt(camera.position, fpLookAt, new THREE.Vector3(0, 1, 0))
            );
            currentQuaternion.slerp(targetQuaternion, easeT);
            camera.quaternion.copy(currentQuaternion);

            if (t >= 1) {
                setIsTransitioning(false);
                // 锁定指针
                controlsRef.current?.lock();
            }
        }

        // WASD 移动 (仅在锁定状态)
        if (isLocked) {
            const moveSpeed = 3 * delta;
            const direction = new THREE.Vector3();
            camera.getWorldDirection(direction);
            direction.y = 0;
            direction.normalize();

            const right = new THREE.Vector3().crossVectors(direction, new THREE.Vector3(0, 1, 0));

            if (keyState.forward) camera.position.addScaledVector(direction, moveSpeed);
            if (keyState.backward) camera.position.addScaledVector(direction, -moveSpeed);
            if (keyState.left) camera.position.addScaledVector(right, -moveSpeed);
            if (keyState.right) camera.position.addScaledVector(right, moveSpeed);

            // 限制活动范围（r3f 帧循环内的相机姿态变更，行级豁免）
            // eslint-disable-next-line react-hooks/immutability
            camera.position.y = 1.6; // 固定高度
        }
    });

    // 键盘事件处理
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            switch (e.code) {
                case 'KeyW': keyState.forward = true; break;
                case 'KeyS': keyState.backward = true; break;
                case 'KeyA': keyState.left = true; break;
                case 'KeyD': keyState.right = true; break;
                case 'KeyF': onTogglePanel?.(); break; // F 键切换面板
                case 'Escape':
                    if (e.shiftKey) {
                        // Shift+ESC 真正退出第一人称
                        onExit?.();
                    }
                    // 普通 ESC 由 PointerLockControls 处理解锁
                    break;
            }
        };
        const handleKeyUp = (e: KeyboardEvent) => {
            switch (e.code) {
                case 'KeyW': keyState.forward = false; break;
                case 'KeyS': keyState.backward = false; break;
                case 'KeyA': keyState.left = false; break;
                case 'KeyD': keyState.right = false; break;
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        window.addEventListener('keyup', handleKeyUp);
        return () => {
            window.removeEventListener('keydown', handleKeyDown);
            window.removeEventListener('keyup', handleKeyUp);
        };
    }, [onTogglePanel, onExit]);

    // PointerLock 事件处理
    const handleLock = useCallback(() => {
        setIsLocked(true);
        setIsMouseUnlocked(false);
        onEnter?.();
    }, [onEnter]);

    const handleUnlock = useCallback(() => {
        setIsLocked(false);
        setIsMouseUnlocked(true); // ESC 只解锁鼠标，不退出第一人称
        // onExit 由 Shift+ESC 触发
    }, []);

    // 点击画布重新锁定鼠标
    const handleCanvasClick = useCallback(() => {
        if (isMouseUnlocked && !isLocked) {
            controlsRef.current?.lock();
        }
    }, [isMouseUnlocked, isLocked]);

    // 监听画布点击以重新锁定
    useEffect(() => {
        if (!isMouseUnlocked) return;
        const canvas = gl.domElement;
        const handler = () => handleCanvasClick();
        canvas.addEventListener('click', handler);
        return () => canvas.removeEventListener('click', handler);
    }, [isMouseUnlocked, gl, handleCanvasClick]);

    if (!enabled) return null;

    return (
        <ControlsErrorBoundary>
            <PointerLockControls
                ref={controlsRef}
                onLock={handleLock}
                onUnlock={handleUnlock}
            />
        </ControlsErrorBoundary>
    );
}

// 退出提示 UI
export function FirstPersonExitHint({ visible }: { visible: boolean }) {
    if (!visible) return null;

    return (
        <div style={{
            position: 'fixed',
            top: '16px',
            left: '50%',
            transform: 'translateX(-50%)',
            background: 'rgba(0, 0, 0, 0.8)',
            color: '#fff',
            padding: '8px 16px',
            borderRadius: '8px',
            fontSize: '14px',
            fontWeight: 500,
            zIndex: 1000,
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
        }}>
            <span style={{
                background: '#475569',
                padding: '2px 8px',
                borderRadius: '4px',
                fontFamily: 'monospace',
            }}>Shift+ESC</span>
            <span>退出第一人称</span>
            <span style={{ color: '#94a3b8', marginLeft: '8px' }}>（ESC仅解锁鼠标，点击画布重新锁定）</span>
        </div>
    );
}

// 控制提示 UI
export function FirstPersonControlsHint({ visible }: { visible: boolean }) {
    if (!visible) return null;

    return (
        <div style={{
            position: 'fixed',
            bottom: '16px',
            left: '16px',
            background: 'rgba(0, 0, 0, 0.8)',
            color: '#fff',
            padding: '12px 16px',
            borderRadius: '8px',
            fontSize: '12px',
            zIndex: 1000,
        }}>
            <div style={{ fontWeight: 600, marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}><Gamepad2 size={16} />操作提示</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '4px 12px' }}>
                <span style={{ color: '#94a3b8' }}>WASD</span>
                <span>移动</span>
                <span style={{ color: '#94a3b8' }}>鼠标</span>
                <span>环顾</span>
                <span style={{ color: '#94a3b8' }}>点击</span>
                <span>操作设备</span>
                <span style={{ color: '#60a5fa' }}>F</span>
                <span>切换操作面板</span>
                <span style={{ color: '#94a3b8' }}>ESC</span>
                <span>解锁鼠标</span>
                <span style={{ color: '#f97316' }}>Shift+ESC</span>
                <span>退出</span>
            </div>
        </div>
    );
}

export default FirstPersonController;

// 第一人称准星 UI
export function FirstPersonCrosshair({ visible }: { visible: boolean }) {
    if (!visible) return null;
    return (
        <div style={{
            position: 'fixed',
            top: '50%',
            left: '50%',
            transform: 'translate(-50%, -50%)',
            zIndex: 1001,
            pointerEvents: 'none',
        }}>
            {/* 水平线 */}
            <div style={{
                width: '24px',
                height: '2px',
                background: 'rgba(255, 255, 255, 0.85)',
                position: 'absolute',
                left: '-12px',
                top: '-1px',
                boxShadow: '0 0 4px rgba(0, 0, 0, 0.5)',
            }} />
            {/* 垂直线 */}
            <div style={{
                width: '2px',
                height: '24px',
                background: 'rgba(255, 255, 255, 0.85)',
                position: 'absolute',
                left: '-1px',
                top: '-12px',
                boxShadow: '0 0 4px rgba(0, 0, 0, 0.5)',
            }} />
            {/* 中心点 */}
            <div style={{
                width: '6px',
                height: '6px',
                borderRadius: '50%',
                background: '#fbbf24',
                position: 'absolute',
                left: '-3px',
                top: '-3px',
                boxShadow: '0 0 8px rgba(251, 191, 36, 0.6)',
            }} />
        </div>
    );
}
