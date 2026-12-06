import { useEffect, useState } from 'react';
import { BookOpen } from 'lucide-react';
import { getSimBridge } from '../../bridge';
import { devicePresentation } from '../../config/devicePresentation';
import {
    EVIDENCE_STATUS_LABELS, MT32_HELP_SECTIONS, NON_MT32_HELP_PARTS,
    countMt32HelpParts, resolveDeviceHelpVariant, operationSource,
} from './deviceHelpContent';
import type { DevicePartHelp, OperationEvidenceIndex, OperationEvidenceView } from './deviceHelpContent';
import './DeviceHelpPanel.css';

function OperationDetails({ operation, index }: { operation: OperationEvidenceView; index: OperationEvidenceIndex }) {
    return <>
        <p className="device-help-description">{operation.stateChanges.join('；')}</p>
        <p className="device-help-meta"><span className="device-help-field-label">前置条件</span>{operation.preconditions.join('；')}</p>
        <p className="device-help-meta"><span className="device-help-field-label">动作与结果</span>{operation.display.during} → {operation.display.final}</p>
        <p className="device-help-meta"><span className="device-help-field-label">拒绝原因</span>{operation.rejections.join('；')}</p>
        <p className="device-help-meta"><span className="device-help-field-label">资料位置</span>{operationSource(index, operation)}</p>
        <p className="device-help-teaching"><span className="device-help-field-label">教学说明</span>{operation.teachingAssumptions.join('；')}</p>
        {operation.siteGaps.length > 0 && <p className="device-help-meta"><span className="device-help-field-label">现场待核</span>{operation.siteGaps.join('；')}</p>}
        <details><summary>照片区域与命令对应</summary>
            <p>{operation.photoRegionIds.map(id => index.photoRegions.find(region => region.id === id))
                .filter(region => region !== undefined).map(region => `${region.region}：${region.doesNotConfirm}`).join('；') || '没有可据以确认本动作的照片区域。'}</p>
            <p>{operation.commands.join(' / ')}</p>
        </details>
    </>;
}
function PartCard({ part, index }: { part: DevicePartHelp; index: OperationEvidenceIndex | null }) {
    const operation = index?.operations.find(item => item.operationId === part.operationId);
    return <article className="device-help-part" data-part-id={part.id} data-operation-id={part.operationId}>
        <div className="device-help-part-head"><span className="device-help-part-name">{part.name}</span>
            {part.statuses.map(status => <span key={status} className={`device-help-tag device-help-tag--${status}`} data-evidence-status={status}>依据 · {EVIDENCE_STATUS_LABELS[status]}</span>)}
        </div>
        {operation && index ? <OperationDetails operation={operation} index={index} /> : <>
            <p className="device-help-description">{part.description}</p>
            <p className="device-help-meta">{part.source}</p>
            <p className="device-help-teaching">{part.teachingNote}</p>
        </>}
        <p className="device-help-meta"><span className="device-help-field-label">适用设备</span>{part.applicability}</p>
    </article>;
}
export function DeviceHelpPanel({ deviceId }: { deviceId: string }) {
    const [index, setIndex] = useState<OperationEvidenceIndex | null>(null);
    const [loadError, setLoadError] = useState(false);
    const profile = getSimBridge().getDeviceProfile(deviceId);
    const presentation = devicePresentation(deviceId);
    useEffect(() => {
        const controller = new AbortController();
        fetch('/data/device-operation-evidence.json', { signal: controller.signal })
            .then(response => { if (!response.ok) throw new Error('资料索引不可用'); return response.json(); })
            .then((data: OperationEvidenceIndex) => {
                if (data.schemaVersion !== 1 || !Array.isArray(data.operations) || !Array.isArray(data.documents) || !Array.isArray(data.photoRegions)) throw new Error('资料索引结构无效');
                if (!controller.signal.aborted) { setIndex(data); setLoadError(false); }
            }).catch(() => { if (!controller.signal.aborted) { setIndex(null); setLoadError(true); } });
        return () => controller.abort();
    }, []);
    if (!profile) return <div className="device-help-panel">当前设备配置未加载，无法确定适用的部件资料。</div>;
    const variant = profile.visual?.helpVariant ?? resolveDeviceHelpVariant(profile.kind);
    const boundIds = new Set(MT32_HELP_SECTIONS.flatMap(section => section.parts.map(part => part.operationId)));
    return <div className="device-help-panel" data-help-variant={variant}>
        <div className="device-help-title"><BookOpen size={14} aria-hidden="true" /><span>部件说明</span>
            <span className="device-help-count">{variant === 'mt32' ? `MT32 ${countMt32HelpParts()} 项 · ${MT32_HELP_SECTIONS.length} 区` : profile.title}</span>
            {profile.teaching && <span className="device-help-profile">{profile.title}（教学配置）</span>}
        </div>
        <p className="device-help-lead">{presentation.identityLabel}。照片和本地二次资料为参考，实例铭牌、附件与接线分别待核；未取得的修订附件不作为已读原文。</p>
        {variant === 'mt32' && profile.mechanism && <p className="device-help-notice">当前教学机构：{profile.mechanism.chargeStrokes} 次完整往复；每档 {profile.mechanism.rackStageDegrees}°；啮合阈值 {profile.mechanism.engageThreshold}（教学单位）。资料索引中的默认值不替代本实例配置。</p>}
        {loadError && variant === 'mt32' && <p role="status">操作资料索引未能加载，逐操作来源暂不可查。</p>}
        {variant === 'mt32' ? <>
            {MT32_HELP_SECTIONS.map(section => <section key={section.id} className="device-help-section" aria-label={section.title}>
                <h4 className="device-help-section-title">{section.title}<span>{section.parts.length} 项</span></h4>
                <div className="device-help-parts">{section.parts.map(part => <PartCard key={part.id} part={part} index={index} />)}</div>
            </section>)}
            {index && <details><summary>位置释放、教学柜门与取消操作依据</summary>
                {index.operations.filter(operation => !boundIds.has(operation.operationId)).map(operation => <article key={operation.operationId} data-operation-id={operation.operationId}>
                    <h4>{operation.operationId}</h4><OperationDetails operation={operation} index={index} />
                </article>)}
            </details>}
        </> : <PartCard part={NON_MT32_HELP_PARTS[variant]} index={null} />}
        <div className="device-help-evidence"><div className="device-help-evidence-title">参数来源与适用条件</div>
            {presentation.fields.map(field => <p key={field.key} className="device-help-evidence-row">{field.label}：{field.value} · {field.sourceLabel} · {field.statusLabel}<br />{field.conditions.join('；')}</p>)}
            {Object.entries(profile.evidence ?? {}).filter(([key]) => !key.startsWith('reference')).map(([key, evidence]) => <p key={key}>
                [{evidence.source === 'site' ? '现场记录' : evidence.source === 'teaching' ? '教学设定' : '资料参考'} · {evidence.confirmation === 'confirmed' && evidence.source === 'site' && evidence.verified ? '已确认' : evidence.confirmation === 'reference' ? '仅参考' : '待核'}] {evidence.quote}
            </p>)}
        </div>
    </div>;
}
export default DeviceHelpPanel;
