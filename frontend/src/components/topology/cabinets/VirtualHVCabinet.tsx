import { SafetyScenePanelTarget } from '../../safety/SafetyScenePanelTarget';
import { useContext, useState } from 'react';
import { Html } from '@react-three/drei';
import { SafetyDetailVisibility } from '../../safety/SafetyDetailVisibility';
import type { Safety3DProps, SafetyPoint3D } from '../../safety/safety3DView';
import { ACCESS_LABELS, compartmentPose, mechanismPose, projectCabinet3D } from '../../safety/safety3DView';
import { SafetyControl3D, SafetyPlate3D } from '../../safety/SafetyControl3D';
import { EarthingAssembly3D } from '../EarthingAssembly3D';
import { VoltageTestPoints3D } from '../VoltageTestPoints3D';

export interface VirtualHVCabinetProps extends Safety3DProps { position?: SafetyPoint3D; selected?: boolean }
export function VirtualHVCabinet(props: VirtualHVCabinetProps) {
    const target = useContext(SafetyScenePanelTarget);
    const [hovered, setHovered] = useState(false);
    const view = projectCabinet3D(props);
    if (view.status !== 'READY') return <group position={props.position}><SafetyPlate3D alwaysVisible position={[0, 1.2, 0]} text={`五防：${view.message}\n不显示安全通过`} /></group>;
    const truck = view.profile.kind === 'VIRTUAL_TRUCK', ring = view.profile.kind === 'VIRTUAL_RING';
    const requiredKeys = new Set([...view.definition.isolationDevices.filter(item => view.device.isolationDeviceIds.includes(item.id)).flatMap(item => item.requiredKeyIds ?? []), ...view.definition.compartments.filter(item => view.device.compartmentIds.includes(item.id)).flatMap(item => item.requiredKeyIds ?? [])]);
    const otherActions = props.actions.filter(option => {
        const action = option.action;
        return 'isolationDeviceId' in action ? view.device.isolationDeviceIds.includes(action.isolationDeviceId) :
            'compartmentId' in action ? view.device.compartmentIds.includes(action.compartmentId) : action.type === 'VERIFY_DEVICE' && action.deviceId === view.device.id;
    });
    return <SafetyDetailVisibility.Provider value={props.selected === true}><group name={`virtual-hv-${view.device.id}`} position={props.position}>
        <mesh onPointerOver={event => {event.stopPropagation();setHovered(true);}} onPointerOut={() => setHovered(false)} position={[0, 1.15, -.04]} onClick={event => { event.stopPropagation(); props.onSelect?.(view.device.id); }}>
            <boxGeometry args={[1, 2.3, .82]} /><meshStandardMaterial color={props.selected ? '#365e7d' : ring ? '#50646d' : truck ? '#56607a' : '#677068'} />
        </mesh>
        {props.selected ? <Html portal={target ?? undefined} wrapperClass={target ? 'scene-flow-portal' : undefined} style={target ? {position:'static'} : undefined} position={[0, 2.65, .6]} center={!target} zIndexRange={[8, 3]}><div className="safety-cabinet-heading" data-selected={props.selected === true}>
            <button type="button" aria-pressed={props.selected === true} aria-label={`选择${view.device.label}`} onClick={event => { event.stopPropagation(); props.onSelect?.(view.device.id); }}>{view.device.label}</button>
            {props.selected && <><small className="safety-cabinet-boundary">虚拟教学 · 残余储能未覆盖</small><p className="scene-label-sm safety-plate-detail">{view.device.label}<br />{view.profile.label} · 虚拟教学 / 现场未核<br />尺寸/角度为教学示意</p></>}
        </div></Html> : hovered && <Html position={[0, 2.65, .6]} center zIndexRange={[8, 3]}><div className="scene-label">{view.device.id}</div></Html>}
        {view.device.isolationDeviceIds.map((id, index) => {
            const pose = mechanismPose(view.state.isolationDevices[id]?.position);
            return <group key={id} position={[-.25 + index * .28, 1.75, .45]}>
                {truck ? <mesh position={[0, 0, pose.position === 'OPEN' ? .24 : pose.position === 'CLOSED' ? 0 : .12]}><boxGeometry args={[.32, .25, .22]} /><meshStandardMaterial color={pose.uncertain ? '#c084fc' : '#8a9ca9'} /></mesh> :
                    <group rotation={[0, 0, pose.angle]}><mesh><boxGeometry args={[ring ? .09 : .04, .26, .045]} /><meshStandardMaterial color={pose.uncertain ? '#c084fc' : '#c7aa75'} /></mesh></group>}
                <SafetyPlate3D position={[0, -.2, .3]} text={`${truck ? '手车接触' : ring ? '环网隔离' : '固定隔离'}：${pose.label}`} />
            </group>;
        })}
        {view.device.compartmentIds.map((id, index) => {
            const definition = view.definition.compartments.find(item => item.id === id);
            if (!definition) return <SafetyPlate3D key={id} position={[0, 1.08 - index * .55, .7]} text={`${id}：隔室定义缺失（未知）`} />;
            const pose = compartmentPose(definition, view.state.compartments[id]);
            return <group key={id} position={[0, 1.15 - index * .55, .46]}>
                {pose.shutter !== null && <mesh position={[0, pose.shutterLift, -.04]}><boxGeometry args={[.72, .3, .025]} /><meshStandardMaterial color={pose.shutter === 'UNKNOWN' || pose.shutter === 'MOVING' ? '#a078ba' : '#778697'} /></mesh>}
                <group position={[-.43, 0, .03]} rotation={[0, pose.doorAngle, 0]}>
                    <mesh position={[.43, 0, 0]}><boxGeometry args={[.86, .44, .035]} /><meshStandardMaterial color={pose.door === 'UNKNOWN' || pose.door === 'MOVING' ? '#80688c' : '#87949d'} transparent opacity={.76} /></mesh>
                    <mesh position={[.78, 0, pose.locked === true ? .015 : pose.locked === false ? .055 : .035]}><boxGeometry args={[.055, .08, .035]} /><meshStandardMaterial color={pose.locked === 'UNKNOWN' ? '#c084fc' : '#c4b36e'} /></mesh>
                </group>
                <SafetyPlate3D position={[.02, -.1, .32]} text={`${definition.label} · 门${ACCESS_LABELS[pose.door]} / 观察${ACCESS_LABELS[pose.doorObservation]}\n锁${pose.locked === 'UNKNOWN' ? '未知' : pose.locked ? '定' : '释放'} / 人员${pose.occupants?.join('、') || (pose.occupants ? '无记录' : '未知')}\n活门${pose.shutter ? ACCESS_LABELS[pose.shutter] : '不适用（未配置）'}`} />
            </group>;
        })}
        <SafetyPlate3D position={[0, .58, .83]} text="门挡位：开 / 关 / 移动 / 未知（静态）\n活门独立读取，门开不等于许可进入" />
        {[...requiredKeys].map((id, index) => {
            const key = view.state.keys[id];
            const angle = key?.position === 'LOCKED' ? 0 : key?.position === 'RELEASED' ? Math.PI / 2 : Math.PI / 4;
            return <group key={id} position={[.64, 1.2 - index * .3, .55]}>
                <group rotation={[0, 0, angle]}><mesh><boxGeometry args={[.13, .025, .025]} /><meshStandardMaterial color={!key || key.position === 'UNKNOWN' || key.lost ? '#c084fc' : '#d8bd71'} /></mesh></group>
                <SafetyPlate3D position={[.12, -.08, .1]} text={`钥匙示意 ${id}\n静态档位：锁定 / 释放 / 未知\n${key?.position ?? 'UNKNOWN'} / ${key?.location ?? '位置未知'}${key?.lost ? ' / 已遗失' : ''}`} />
            </group>;
        })}
        <EarthingAssembly3D {...props} />
        <VoltageTestPoints3D {...props} />
        <SafetyControl3D title="核对、隔离与隔室" options={otherActions} context={props} position={[0, -.45, .7]} />
    </group></SafetyDetailVisibility.Provider>;
}
