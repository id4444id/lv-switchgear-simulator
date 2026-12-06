import { CABINET_SPEC } from 'lv-switchgear-sim-core';
/** 教学镜头与运动参数；单张照片不能校准真实行程、速度、转角。 */
export type CabinetFocus = 'whole' | 'key' | 'rack' | 'spring' | 'body' | 'reset' | 'lock' | 'meter' | 'contacts' | 'ready' | 'trip';
export const CABINET_FOCUS: Record<CabinetFocus, { point: [number, number, number]; distance: number; side?: number }> = {
    reset: { point: [-.45, 1.53, .3], distance: .65, side: .35 },
    lock: { point: [.15, 1.1, .37], distance: .95, side: .25 },
    meter: { point: [-.385, 1.12, .3], distance: .92 },
    body: { point: [0, 1.03, .22], distance: 2.15, side: 1.05 },
    whole: { point: [0, 1.05, 0], distance: 3.2 },
    key: { point: [-.215, 1.435, .34], distance: .78 },
    rack: { point: [-.03, .26, .39], distance: 1.12 },
    spring: { point: [-.055, 1.59, .29], distance: .8, side: .30 },
    contacts: { point: [.15, .60, .36], distance: .62, side: .05 },
    ready: { point: [.17, 1.23, .33], distance: .58, side: .05 },
    trip: { point: [-.37, 1.58, .33], distance: .62, side: .08 },
};
export const KEY_MOTION = {
    slot: [-.215, 1.435, .33] as [number, number, number],
    approach: [-.215, 1.435, .65] as [number, number, number],
    seated: [-.215, 1.435, .43] as [number, number, number],
    tray: [-.68, .62, .42] as [number, number, number],
    speed: .65,
    enabledAngle: 0,
    releaseAngle: CABINET_SPEC.keyAngle, // 模型竖向为0；横向拔出为教学90°，不是现场标定
};

/** 相对机架的教学可视化深度，不表示实机毫米行程。 */
export const BODY_DEPTH = CABINET_SPEC.bodyDepth;
export const RACK_TOOL_MOTION = {
    inserted: [.18, -.02, .11] as [number, number, number],
    approach: [.18, -.02, .38] as [number, number, number],
    tray: [-.43, -.25, .16] as [number, number, number],
    speed: .55,
};
export const SPRING_HANDLE_ANGLE = CABINET_SPEC.chargeAngle;

/** 按有效设备视觉配置解析；返回副本，绝不将视觉值回写逻辑行程。 */
export function resolveCabinetMotion(profile?: Pick<import('lv-switchgear-sim-core').DeviceBehaviorProfile, 'visual'>) {
    const configured = profile?.visual?.motion;
    return {
        keyTurnRadians: configured?.keyTurnRadians ?? CABINET_SPEC.keyAngle,
        chargeAngleRadians: configured?.chargeAngleRadians ?? CABINET_SPEC.chargeAngle,
        chargeDragPixels: configured?.chargeDragPixels ?? CABINET_SPEC.chargeDragPixels,
        rackPullPixels: configured?.rackPullPixels ?? CABINET_SPEC.rackPullPixels,
        rotationDegreesPerPixel: configured?.rotationDegreesPerPixel ?? CABINET_SPEC.rotationDegreesPerPixel,
        bodyDepth: { ...BODY_DEPTH, ...configured?.bodyDepth },
    };
}
