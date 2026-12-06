import type { FivePreventionPanelProps } from './safetyPanelTypes';
import { SafetyReasonList } from './SafetyReasonList';
import { SafetyToolList } from './SafetyToolList';
import { earthingHandlePose, HANDLE_LABELS } from './safety3DView';
import { SafetyActions } from './SafetyActions';
import './safety.css';
import {useInspectionFocus} from '../../store/inspectionFocus';

const POSITION = { OPEN: '分位', CLOSED: '合位', INTERMEDIATE: '中间位', MOVING: '移动中', UNKNOWN: '未知' };
const VOLTAGE = { LIVE: '带电', DEAD: '模型无电', UNKNOWN: '未知' };
export function FivePreventionPanel(props: FivePreventionPanelProps) {
    const focus=useInspectionFocus();
    const { definition, safety, deviceId, topologyView, evaluation } = props;
    if (!safety) return <section className="safety-panel" aria-label="五防联锁"><h2>五防联锁</h2><p role="status">五防运行状态未知，不能判定安全。</p></section>;
    if (!safety.enabled) return <section className="safety-panel" aria-label="五防联锁"><h2>五防联锁</h2><p role="status">本课程未启用五防；未覆盖验电、接地与隔室安全，不表示五防通过。</p></section>;
    if (!definition) return <section className="safety-panel" aria-label="五防联锁"><h2>五防联锁</h2><p role="status">五防定义缺失，不能装配操作。</p></section>;
    const device = definition.devices.find(item => item.id === deviceId);
    if (!device) return <section className="safety-panel" aria-label="五防联锁"><h2>五防联锁</h2><p role="status">当前设备未装配五防能力，不适用；不能推断其他区域安全。</p></section>;
    const profile = definition.profiles.find(item => item.id === device.profileId);
    return <section className="safety-panel" aria-label="五防联锁" data-safety-device={device.id}>
        <h2>{device.label} · 五防联锁</h2>
        {focus?.deviceId===deviceId && <p role="status" data-focused-safety-point={focus.pointId}>当前查看测点：{focus.pointId} · 区域 {focus.regionId}。选择仅定位，不生成验电记录；仍需工具前检、逐点逐相和后检。</p>}
        <p className="safety-boundary">虚拟教学设备 · 现场未核。残余储能/电缆电容放电物理模型未覆盖，不能据此判定现场无电。</p>
        <p>{profile?.label ?? '设备能力定义缺失（未知）'}；当前模型不代表MT32高压地刀或隔室硬件。</p>
        <p>关联示意图主开关：{device.mainSwitchId}（可在配电室设备入口操作；不表示同一实物）</p>
        <h3>区域供电事实</h3>
        <ul>{device.regionIds.map(id => {
            const region = topologyView?.regions[id];
            return <li key={id}>{definition.regions.find(item => item.id === id)?.label ?? id}：{region ? VOLTAGE[region.voltage] : '未知（缺投影）'}
                {region && <><div>可达源：{region.reachableSources.map(source => `${source.sourceId}（${source.certainty === 'POSSIBLE' ? '可能' : '确认'}）`).join('、') || '无模型可达源'}</div>
                    <div>接地未知项：{region.unknownGroundingIds?.join('、') || (region.unknownGroundingIds ? '未列出' : '字段缺失（未知）')}</div>
                    <div>接地关联：{region.groundedBy.join('、') || '无确认模型记录'}；{region.dangerousOverlap ? '危险：带电与接地/访问条件重叠' : '仍需核对验电与许可'}</div>
                    {region.uncertainBoundaries.length > 0 && <div>未知边界：{region.uncertainBoundaries.join('、')}</div>}</>}
            </li>;
        })}</ul>
        <h3>机构挡位（静态标注）</h3>
        <p>隔离位置：分位 / 合位 / 中间位 / 移动中 / 未知；接地位置：分位 / 合位 / 移动中 / 未知。</p>
        <ul>{device.isolationDeviceIds.map(id => <li key={id}>{id} 当前隔离：{POSITION[safety.isolationDevices[id]?.position ?? 'UNKNOWN']}；辅助观察：{POSITION[safety.isolationDevices[id]?.auxiliaryPosition ?? 'UNKNOWN']}</li>)}</ul>
        <ul>{device.earthingDeviceIds.map(id => {
            const state = safety.earthingDevices[id];
            const handle = earthingHandlePose(definition.earthingDevices.find(item => item.id === id)?.handleRequired === true, state);
            return <li key={id}>{id} 当前接地：{POSITION[state?.position ?? 'UNKNOWN']}；辅助观察：{POSITION[state?.auxiliaryPosition ?? 'UNKNOWN']}；操作柄：{handle.status ? HANDLE_LABELS[handle.status] : '教学定义不要求'}；归属：{handle.ownerId ?? '未提供'}</li>;
        })}</ul>
        <ul>{device.compartmentIds.map(id => {
            const compartment = safety.compartments[id];
            return <li key={id}>{definition.compartments.find(item => item.id === id)?.label ?? id}：门{compartment ? ({ OPEN: '打开', CLOSED: '关闭', MOVING: '移动中', UNKNOWN: '未知' })[compartment.door] : '未知'}；门观察：{compartment?.doorObservation ?? 'UNKNOWN'}；人员：{compartment?.occupantIds.join('、') || (compartment ? '无记录' : '未知')}</li>;
        })}</ul>
        <SafetyReasonList evaluation={evaluation} />
        <SafetyToolList definition={definition} safety={safety} />
        <SafetyActions actions={props.actions} busy={props.busy} readOnly={props.readOnly || !profile} onAction={props.onAction} onPreview={props.onPreview} />
    </section>;
}
