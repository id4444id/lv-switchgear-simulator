import { isEditingTarget, movementInputAllowed, createMovementKeys, clearMovementKeys } from '../../hooks/navigationInput';
import { getSimBridge } from '../../bridge';
/**
 * 第一人称视角控制器
 * 从鸟瞰视角切换到 FPS 模式，用于柜内操作
 */

import { CABINET_FOCUS, type CabinetFocus } from '../../config/cabinetMotion';
import { useRef, useEffect, useCallback, useState } from 'react';
import { useThree, useFrame } from '@react-three/fiber';
import { PointerLockControls as PointerLockControlsImpl } from 'three-stdlib';
import * as THREE from 'three';
import { Gamepad2 } from 'lucide-react';

export interface FirstPersonControllerProps {
    enabled: boolean;
    focusPart?: CabinetFocus;
    /** 示范镜头按子动作取景时覆盖 focusPart 的默认点位；仍是教学镜头，不改设备状态。 */
    focusOverride?: { point: [number, number, number]; distance: number; side?: number } | null;
    targetPosition: [number, number, number];
    targetRotationY?: number; // 柜体朝向（弧度），用于计算相机朝向
    onEnter?: () => void;
    onExit?: () => void;
    onTogglePanel?: () => void;
}

export function FirstPersonController({
    enabled,
    focusPart = 'whole',
    focusOverride = null,
    targetPosition,
    targetRotationY = 0,
    onEnter,
    onExit,
    onTogglePanel,
}: FirstPersonControllerProps) {
    const { camera } = useThree();
    const keyState = useRef(createMovementKeys()).current;
    const controlsRef = useRef<PointerLockControlsImpl | null>(null);
    const [isLocked, setIsLocked] = useState(false);
    const [isTransitioning, setIsTransitioning] = useState(false);
    const transitionProgress = useRef(0);
    const startPosition = useRef(new THREE.Vector3());
    const startRotation = useRef(new THREE.Euler());

    const focus = focusOverride ?? CABINET_FOCUS[focusPart];
    const forwardX = Math.sin(targetRotationY), forwardZ = Math.cos(targetRotationY);
    const target = new THREE.Vector3(
        targetPosition[0] + focus.point[0] * Math.cos(targetRotationY) + focus.point[2] * forwardX,
        focus.point[1],
        targetPosition[2] - focus.point[0] * forwardX + focus.point[2] * forwardZ,
    );
    const fpPosition = target.clone().add(new THREE.Vector3(forwardX * focus.distance + Math.cos(targetRotationY) * (focus.side ?? 0), focusPart === 'whole' ? .35 : 0, forwardZ * focus.distance - forwardX * (focus.side ?? 0)));
    const fpLookAt = target;

    const { gl } = useThree();
    const entered = useRef('');
    const poseKey = `${focusPart}:${focus.point.join(',')}:${focus.distance}:${focus.side ?? 0}:${targetPosition.join(',')}:${targetRotationY}`;

    // 进入第一人称模式 - 摄像机飞行动画
    useEffect(() => {
        if (!enabled) { entered.current = ''; clearMovementKeys(keyState); controlsRef.current?.unlock(); return; }
        if (entered.current !== poseKey) {
            entered.current = poseKey;
            controlsRef.current?.unlock();
            // 记录起始位置
            startPosition.current.copy(camera.position);
            startRotation.current.copy(camera.rotation);
            setIsTransitioning(true);
            transitionProgress.current = 0;
        }
    }, [enabled, camera, poseKey, keyState]);

    // 摄像机过渡动画
    useFrame((_, delta) => {
        const paused = getSimBridge().isPaused();
        const editing = isEditingTarget(document.activeElement);
        if (!movementInputAllowed({ enabled, paused, locked: isLocked, editing })) clearMovementKeys(keyState);
        if (!enabled || paused) return;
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
                // 默认保持鼠标可用，环顾由显式按钮启用

            }
        }

        // WASD 移动 (仅在锁定状态)
        if (movementInputAllowed({ enabled, paused, locked: isLocked, editing })) {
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
            if (e.code === 'Escape' && enabled && !e.repeat) {
                getSimBridge().interruptPendingActions(); clearMovementKeys(keyState);
                if(document.pointerLockElement===gl.domElement)document.exitPointerLock();
                if (e.shiftKey) onExit?.();
                return; // Native Esc may still close a select or release pointer lock.
            }
            if (!enabled || getSimBridge().isPaused() || isEditingTarget(e.target)) { clearMovementKeys(keyState); return; }
            if (e.ctrlKey || e.metaKey || e.altKey) return;
            if (e.repeat && (e.code === 'KeyF' || e.code === 'Escape')) return;
            if (!isLocked && ['KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(e.code)) return;
            switch (e.code) {
                case 'KeyW': keyState.forward = true; break;
                case 'KeyS': keyState.backward = true; break;
                case 'KeyA': keyState.left = true; break;
                case 'KeyD': keyState.right = true; break;
                case 'KeyF': onTogglePanel?.(); break; // F 键切换面板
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

        const clearKeys = () => { clearMovementKeys(keyState); };
        const leave = () => { clearKeys(); controlsRef.current?.unlock(); };
        const focus = (event: FocusEvent) => { if (isEditingTarget(event.target)) clearKeys(); };
        const visibility = () => { if (document.hidden) leave(); };
        window.addEventListener('focusin', focus);
        document.addEventListener('visibilitychange', visibility);
        window.addEventListener('blur', leave);
        window.addEventListener('keydown', handleKeyDown);
        window.addEventListener('keyup', handleKeyUp);
        return () => {
            clearKeys(); window.removeEventListener('blur', leave);
            window.removeEventListener('focusin', focus); document.removeEventListener('visibilitychange', visibility);
            window.removeEventListener('keydown', handleKeyDown);
            window.removeEventListener('keyup', handleKeyUp);
        };
    }, [onTogglePanel, onExit, enabled, isLocked, keyState, gl]);

    // PointerLock 事件处理
    const handleLock = useCallback(() => {
        if (!enabled || getSimBridge().isPaused()) { controlsRef.current?.unlock(); return; }
        clearMovementKeys(keyState);
        setIsLocked(true);

        onEnter?.();
    }, [onEnter, enabled, keyState]);

    const handleUnlock = useCallback(() => {
        clearMovementKeys(keyState);
        setIsLocked(false);

        // onExit 由 Shift+ESC 触发
    }, [keyState]);

    useEffect(() => {
        const controls = new PointerLockControlsImpl(camera, gl.domElement);
        controlsRef.current = controls;
        controls.addEventListener('lock', handleLock);
        controls.addEventListener('unlock', handleUnlock);
        return () => {
            controls.removeEventListener('lock', handleLock);
            controls.removeEventListener('unlock', handleUnlock);
            controls.unlock(); controls.dispose(); controlsRef.current = null;
            clearMovementKeys(keyState);
        };
    }, [camera, gl, handleLock, handleUnlock, keyState]);
    return null;
}

// 退出提示 UI
export function FirstPersonExitHint({ visible }: { visible: boolean }) {
    if (!visible) return null;

    return (
        <div style={{
            position: 'absolute',
            top: '12px',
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
            <span style={{ color: '#94a3b8', marginLeft: '8px' }}>（ESC仅解锁鼠标，点击环顾按钮锁定）</span>
        </div>
    );
}

// 控制提示 UI
export function FirstPersonControlsHint({ visible }: { visible: boolean }) {
    if (!visible) return null;

    return (
        <div style={{
            position: 'absolute',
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
            position: 'absolute',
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
