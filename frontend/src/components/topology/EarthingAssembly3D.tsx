import { Line } from '@react-three/drei';
import type { Safety3DProps } from '../safety/safety3DView';
import { earthingHandlePose, HANDLE_LABELS, mechanismPose, PHASE_COLORS, projectCabinet3D, projectEarthConnections3D } from '../safety/safety3DView';
import { SafetyControl3D, SafetyPlate3D } from '../safety/SafetyControl3D';

export function EarthingAssembly3D(props: Safety3DProps) {
    const view = projectCabinet3D(props);
    if (view.status !== 'READY') return null;
    const options = props.actions.filter(option => {
        const action = option.action;
        if ('earthingDeviceId' in action) return view.device.earthingDeviceIds.includes(action.earthingDeviceId);
        if ('kitId' in action) return projectEarthConnections3D(props).some(kit => kit.id === action.kitId);
        return false;
    });
    return <group name={`earthing-${props.deviceId}`}>
        {view.device.earthingDeviceIds.map((id, index) => {
            const state = view.state.earthingDevices[id], pose = mechanismPose(state?.position);
            const handle = earthingHandlePose(view.definition.earthingDevices.find(item => item.id === id)?.handleRequired === true, state);
            return <group key={id} position={[-.25 + index * .28, .95, .52]}>
                <mesh><cylinderGeometry args={[.035, .035, .08, 10]} /><meshStandardMaterial color="#d6c38a" /></mesh>
                <group rotation={[0, 0, pose.angle]}><mesh position={[0, .1, 0]}><boxGeometry args={[.035, .2, .025]} /><meshStandardMaterial color={pose.uncertain ? '#c084fc' : '#c8cdd3'} /></mesh></group>
                {handle.required && <mesh position={handle.status === 'STOWED' ? [.14, -.17, 0] : [0, 0, .12]} rotation={[0, 0, handle.status === 'TURNING' ? Math.PI / 4 : 0]}><boxGeometry args={[.18, .025, .025]} /><meshStandardMaterial color={handle.status === 'UNKNOWN' ? '#c084fc' : '#c4b079'} /></mesh>}
                <SafetyPlate3D position={[0, -.12, .05]} text={`${id}\n地刀：${pose.label}\n接点：${mechanismPose(state?.auxiliaryPosition).label}\n操作柄：${handle.status ? HANDLE_LABELS[handle.status] : '教学定义不要求'} / ${handle.ownerId ?? '归属未提供'}`} />
            </group>;
        })}
        {projectEarthConnections3D(props).map(kit => <group key={kit.id}>
            <mesh position={kit.base}><boxGeometry args={[.12, .08, .1]} /><meshStandardMaterial color={kit.groundEnd === 'UNKNOWN' ? '#c084fc' : '#577d57'} /></mesh>
            {kit.groundEnd === 'CONNECTED' && kit.groundConnectionEnd && <Line points={[kit.base, kit.groundConnectionEnd]} color="#a3e635" lineWidth={3} />}
            {kit.phases.map((phase, index) => <group key={phase.phase}>
                {phase.state === 'CONNECTED' && phase.end && <><Line points={[kit.base, [kit.base[0] + .03 * index, .42, .75], phase.end]} color={PHASE_COLORS[phase.phase]} lineWidth={3} />
                    <mesh position={phase.end}><boxGeometry args={[.045, .07, .035]} /><meshStandardMaterial color={PHASE_COLORS[phase.phase]} /></mesh></>}
                <SafetyPlate3D position={[kit.base[0] + index * .18, .42 + index * .045, .82]} text={`${phase.phase}：${phase.state === 'CONNECTED' ? phase.external ? `连接其他区域 ${phase.pointId}` : `已接 ${phase.pointId}` : phase.state === 'DISCONNECTED' ? '未接' : '未知'}`} />
            </group>)}
            <SafetyPlate3D position={[kit.base[0], .08, .82]} text={`${kit.label} · ${kit.groundPointId ?? '接地点未知'} · 接地端${kit.groundEnd === 'CONNECTED' ? '已接' : kit.groundEnd === 'DISCONNECTED' ? '未接' : '未知'}\n${kit.workId ?? '作业未指定'} / ${kit.ownerId ?? '持有人未指定'}`} />
        </group>)}
        <SafetyPlate3D position={[0, 1.17, .6]} text="地刀挡位：分 / 合 / 移动 / 未知（静态标牌）" />
        <SafetyControl3D title="接地机构与地线" options={options} context={props} position={[0, -.18, .6]} />
    </group>;
}
