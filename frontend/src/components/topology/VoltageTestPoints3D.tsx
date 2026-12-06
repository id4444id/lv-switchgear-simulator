import {SafetyScenePanelTarget} from '../safety/SafetyScenePanelTarget';
import type { Safety3DProps } from '../safety/safety3DView';
import { PHASE_COLORS, projectCabinet3D } from '../safety/safety3DView';
import { SafetyControl3D, SafetyPlate3D } from '../safety/SafetyControl3D';
import {Html} from '@react-three/drei';
import {useContext} from 'react';
import {SafetyDetailVisibility} from '../safety/SafetyDetailVisibility';
import {getSimBridge} from '../../bridge';
import {selectInspectionFocus,useInspectionFocus} from '../../store/inspectionFocus';

export function VoltageTestPoints3D(props: Safety3DProps) {
    const panelTarget=useContext(SafetyScenePanelTarget);
    const focus=useInspectionFocus();
    const selected=useContext(SafetyDetailVisibility);
    const view = projectCabinet3D(props);
    if (view.status !== 'READY') return null;
    const points = view.definition.voltageTestPoints.filter(point => view.device.regionIds.includes(point.regionId));
    const options = props.actions.filter(option => {
        const action = option.action;
        if (action.type === 'VOLTAGE_TOOL_CANCEL') return view.definition.voltageTools.some(tool => tool.id === action.toolId);
        return action.type === 'VOLTAGE_TEST' ? points.some(point => point.id === action.pointId) :
            'regionId' in action && (action.type === 'VOLTAGE_TOOL_PRECHECK' || action.type === 'VOLTAGE_TOOL_POSTCHECK' || action.type === 'VOLTAGE_TOOL_REPLACE') && view.device.regionIds.includes(action.regionId);
    });
    return <group name={`voltage-points-${props.deviceId}`}>
        {points.map((point, index) => <group key={point.id} position={[0, 1.42 + index * .23, .54]}>
            {selected && <Html portal={panelTarget ?? undefined} wrapperClass={panelTarget?'scene-flow-portal':undefined} style={panelTarget?{position:'static'}:undefined} position={[-1.2,0,.08]} center={!panelTarget} zIndexRange={[3,0]}><button className="inspect-point-button" data-inspect-point={point.id} aria-pressed={focus?.pointId===point.id&&focus.epoch===getSimBridge().getSafetyEpoch()} onClick={event=>{event.stopPropagation();props.onSelect?.(props.deviceId);selectInspectionFocus({epoch:getSimBridge().getSafetyEpoch(),deviceId:props.deviceId,regionId:point.regionId,pointId:point.id});}}>查看测点</button></Html>}
            {point.phases.map((phase, n) => {
                const observations = Object.values(view.state.observations).filter(item => item.pointId === point.id && item.phase === phase);
                // Show all observed values rather than arbitrarily treating one as a successful test.
                const label = observations.map(item => item.indication === 'LIVE' ? '带电观察' : item.indication === 'DEAD' ? '未检出电压观察' : '未知观察').join(' / ') || '未知（未观测）';
                return <group key={phase} position={[-.23 + n * .15, 0, 0]}>
                    <mesh><sphereGeometry args={[.025, 10, 8]} /><meshStandardMaterial color={PHASE_COLORS[phase]} emissive={focus?.pointId===point.id&&focus.epoch===getSimBridge().getSafetyEpoch()?'#145f7d':'#000000'} /></mesh>
                    <SafetyPlate3D position={[0, .055, .07]} text={`${phase}\n${label}`} />
                </group>;
            })}
            <SafetyPlate3D position={[.46, 0, .05]} text={`${point.id}\n${point.regionId}`} />
        </group>)}
        {view.definition.voltageTools.filter(tool => view.device.regionIds.some(id => tool.voltageDomainIds.includes(view.definition.regions.find(region => region.id === id)?.voltageDomainId ?? ''))).map((tool, index) => {
            const state = view.state.voltageTools[tool.id];
            const statuses = {UNSELECTED:'未选',SELECTED:'已选',TESTING:'检测中',CANCELLED:'已取消',FAULTED:'故障',COMPLETE:'完成（当前证据有效）'};
            const status = !state ? '状态缺失' : state.retiredAt !== undefined ? `停用 → ${state.replacedByToolId}` : state.presentationStatus ? statuses[state.presentationStatus] : state.condition === 'SERVICEABLE' ? `前检${state.preCheck === 'PASSED' ? '通过' : '未完成'} / 后检${state.postCheck === 'PASSED' ? '通过' : '未完成'}` : '故障，禁止使用';
            return <SafetyPlate3D key={tool.id} position={[0, 2.34 + index * .15, .65]} text={`${tool.id}：${status}`} />;
        })}
        <SafetyPlate3D position={[0, 1.86, .65]} text="教学检测点 · 相色仅标相，不表示带电结论\n指示不替代验电记录" />
        <SafetyControl3D title="验电与工具" options={options} context={props} position={[0, 2.08, .65]} />
    </group>;
}
