/**
 * Demo Mode Camera Controller
 * 演示模式相机控制器 - 初始自动定位到设备，之后完全由用户控制
 */

import { useRef, useEffect, useState } from 'react';
import { useThree, useFrame } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import * as THREE from 'three';

interface DemoCameraControllerProps {
    targetPosition: [number, number, number] | null;
    demoMode: boolean;
    zoomIn?: boolean;
}

// 线性插值
const lerp = (start: number, end: number, alpha: number) => start + (end - start) * alpha;

export function DemoCameraController({ targetPosition, demoMode, zoomIn = false }: DemoCameraControllerProps) {
    const { camera } = useThree();
    const controlsRef = useRef<OrbitControlsImpl | null>(null);

    // 用户是否已交互过 - 一旦交互就永久禁用自动追踪
    const [hasUserInteracted, setHasUserInteracted] = useState(false);

    // 目标位置
    const targetRef = useRef(new THREE.Vector3(0, 1, 0));
    const cameraTargetRef = useRef(new THREE.Vector3(0, 25, 32));

    // 默认视角参数
    const defaultCameraPos = new THREE.Vector3(0, 25, 32);
    const defaultTarget = new THREE.Vector3(0, 1, 0);

    // 缩放视角参数 (近距离)
    const zoomDistance = 8;
    const zoomHeight = 4;

    // 更新目标位置 - 只在用户未交互时生效
    useEffect(() => {
        if (hasUserInteracted) return; // 用户已交互，不再自动定位

        if (demoMode && targetPosition) {
            // 设置新的观察目标
            targetRef.current.set(targetPosition[0], 1, targetPosition[2]);

            if (zoomIn) {
                // 缩放到设备附近
                const angle = Math.PI / 4; // 45度观察角
                cameraTargetRef.current.set(
                    targetPosition[0] + Math.sin(angle) * zoomDistance,
                    zoomHeight,
                    targetPosition[2] + Math.cos(angle) * zoomDistance
                );
            } else {
                // 中距离观察
                cameraTargetRef.current.set(
                    targetPosition[0] + 5,
                    12,
                    targetPosition[2] + 10
                );
            }
        } else {
            // 恢复默认视角
            targetRef.current.copy(defaultTarget);
            cameraTargetRef.current.copy(defaultCameraPos);
        }
    }, [targetPosition, demoMode, zoomIn, hasUserInteracted]);

    // 平滑动画 - 只在用户未交互时执行自动追踪
    useFrame(() => {
        if (demoMode && controlsRef.current && !hasUserInteracted) {
            const controls = controlsRef.current;
            const alpha = 0.03; // 动画速度 (0-1, 越小越慢)

            // 平滑移动相机位置（r3f 帧循环内相机姿态变更，块级豁免）
            /* eslint-disable react-hooks/immutability */
            camera.position.x = lerp(camera.position.x, cameraTargetRef.current.x, alpha);
            camera.position.y = lerp(camera.position.y, cameraTargetRef.current.y, alpha);
            camera.position.z = lerp(camera.position.z, cameraTargetRef.current.z, alpha);

            // 平滑移动观察目标（r3f 帧循环内的对象变更，块级豁免）
            /* eslint-disable react-hooks/immutability */
            controls.target.x = lerp(controls.target.x, targetRef.current.x, alpha);
            controls.target.y = lerp(controls.target.y, targetRef.current.y, alpha);
            controls.target.z = lerp(controls.target.z, targetRef.current.z, alpha);
            /* eslint-enable react-hooks/immutability */

            controls.update();
        }
    });

    // 用户开始拖拽 - 永久禁用自动追踪
    const handleStart = () => {
        setHasUserInteracted(true);
    };

    return (
        <OrbitControls
            ref={controlsRef}
            enablePan={true}
            enableZoom={true}
            enableRotate={true}
            rotateSpeed={0.8}
            minDistance={12}
            maxDistance={55}
            minPolarAngle={Math.PI / 2.5}
            maxPolarAngle={Math.PI / 2.5}
            onStart={handleStart}
        />
    );
}

export default DemoCameraController;
