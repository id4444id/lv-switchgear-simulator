import type {
    CompartmentDefinition, CompartmentState, EarthingPosition, EarthingDeviceState, ElectricalPhase,
    FivePreventionConfig, FivePreventionState, IsolationPosition, SafetyAction,
} from 'lv-switchgear-sim-core';
import type { SafetyActionOption } from './safetyPanelTypes';

export type SafetyPoint3D = [number, number, number];
export interface Safety3DProps {
    definition: Readonly<FivePreventionConfig> | null;
    safety: Readonly<FivePreventionState> | undefined;
    deviceId: string;
    actions: readonly SafetyActionOption[];
    busy?: boolean;
    readOnly?: boolean;
    onAction: (action: SafetyAction) => void;
    onSelect?: (deviceId: string) => void;
}
export const PHASE_COLORS: Record<ElectricalPhase, string> = { L1: '#eab308', L2: '#22c55e', L3: '#ef4444', N: '#60a5fa' };
export const HANDLE_LABELS = { STOWED: '已收管', INSERTED: '已插入', TURNING: '操作中', UNKNOWN: '未知' };
export function earthingHandlePose(required: boolean, state?: Readonly<EarthingDeviceState>) {
    return { required, status: required ? state?.handle ?? 'UNKNOWN' : null, ownerId: state?.handleOwnerId ?? null };
}
export const ACCESS_LABELS = { OPEN: '打开', CLOSED: '关闭', MOVING: '移动中', UNKNOWN: '未知' };
export const POSITION_LABELS = { OPEN: '分位', CLOSED: '合位', MOVING: '移动中', INTERMEDIATE: '中间位', UNKNOWN: '未知' };
/** Geometry values are teaching illustrations, not calibrated travel or control facts. */
export function mechanismPose(position: IsolationPosition | EarthingPosition | undefined) {
    const actual = position ?? 'UNKNOWN';
    return { position: actual, label: POSITION_LABELS[actual], angle: actual === 'CLOSED' ? 0 : actual === 'OPEN' ? -Math.PI / 2 : -Math.PI / 4, uncertain: actual !== 'OPEN' && actual !== 'CLOSED' };
}
export function compartmentPose(definition: CompartmentDefinition, state?: Readonly<CompartmentState>) {
    const door = state?.door ?? 'UNKNOWN';
    const shutter = definition.shutterRequired ? state?.shutter ?? 'UNKNOWN' : null;
    return { door, doorObservation: state?.doorObservation ?? 'UNKNOWN', doorAngle: door === 'OPEN' ? -Math.PI / 2 : door === 'CLOSED' ? 0 : -Math.PI / 4,
        shutter, shutterLift: shutter === 'OPEN' ? .21 : shutter === 'CLOSED' ? 0 : .1,
        locked: state?.locked ?? 'UNKNOWN', occupants: state?.occupantIds ?? null };
}
export function projectCabinet3D(props: Pick<Safety3DProps, 'definition' | 'safety' | 'deviceId'>) {
    if (!props.safety) return { status: 'UNKNOWN' as const, message: '运行状态未知' };
    if (!props.safety.enabled) return { status: 'DISABLED' as const, message: '本课程未启用五防' };
    if (!props.definition) return { status: 'UNKNOWN' as const, message: '五防定义缺失' };
    const device = props.definition.devices.find(item => item.id === props.deviceId);
    const profile = props.definition.profiles.find(item => item.id === device?.profileId);
    if (!device) return { status: 'NOT_APPLICABLE' as const, message: '当前设备未装配五防' };
    if (!profile) return { status: 'UNKNOWN' as const, message: '设备能力定义缺失' };
    if (props.safety.definitionVersion !== props.definition.version) return { status: 'UNKNOWN' as const, message: '定义与运行状态版本不一致' };
    return { status: 'READY' as const, device, profile, state: props.safety, definition: props.definition };
}
export function projectEarthConnections3D(props: Pick<Safety3DProps, 'definition' | 'safety' | 'deviceId'>) {
    const cabinet = projectCabinet3D(props);
    if (cabinet.status !== 'READY') return [];
    const points = cabinet.definition.earthingPoints.filter(point => cabinet.device.regionIds.includes(point.regionId));
    return cabinet.definition.portableEarths.filter(kit => kit.earthingPointIds.some(id => points.some(point => point.id === id)) ||
        Object.values(cabinet.state.portableEarths[kit.id]?.conductors ?? {}).some(connection => connection.state === 'CONNECTED' && cabinet.device.regionIds.includes(connection.regionId))).map((kit, index) => {
        const state = cabinet.state.portableEarths[kit.id];
        const base: SafetyPoint3D = [-.32 + index * .2, .22, .64];
        const groundIndex = points.findIndex(point => point.id === state?.groundPointId);
        return { id: kit.id, label: kit.label, base, groundConnectionEnd: groundIndex >= 0 ? [-.3 + groundIndex * .2, .12, .6] as SafetyPoint3D : null, groundEnd: state?.groundEnd ?? 'UNKNOWN', groundPointId: state?.groundPointId,
            ownerId: state?.ownerId ?? null, workId: state?.workId ?? null,
            phases: kit.phases.map((phase, n) => {
                const connection = state?.conductors[phase];
                const pointIndex = connection?.state === 'CONNECTED' ? points.findIndex(point => point.id === connection.earthingPointId && point.regionId === connection.regionId) : -1;
                return { phase, state: connection?.state ?? 'UNKNOWN', pointId: connection?.state === 'CONNECTED' ? connection.earthingPointId : null,
                    external: connection?.state === 'CONNECTED' && pointIndex < 0,
                    end: pointIndex < 0 ? null : [-.3 + pointIndex * .2 + n * .04, .7, .53] as SafetyPoint3D };
            }) };
    });
}
