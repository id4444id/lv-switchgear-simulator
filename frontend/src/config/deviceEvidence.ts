import type { DeviceBehaviorProfile } from 'lv-switchgear-sim-core';

/** 纯资料投影；已读照片/参考数据不能升级为实例现场事实。 */
export function projectDevicePresentation(profile?: DeviceBehaviorProfile) {
    const parameters = profile?.parameters ?? {};
    const evidence = profile?.evidence ?? {};
    const labels: [string, string][] = [
        ['Manufacturer', '制造商'], ['Family', '系列'], ['Model', '型号'], ['TripUnit', '脱扣单元'],
        ['Ui', 'Ui'], ['Uimp', 'Uimp'], ['In', 'In'], ['Icu', 'Icu'],
        ['Ics', 'Ics'], ['Icw', 'Icw'], ['Category', 'Cat.'], ['Standard', '标准'], ['Frequency', '频率'],
    ];
    const applicableLabels = profile?.kind === 'ACB_DRAWOUT' ? labels : [];
    const fields = applicableLabels.map(([key, label]) => {
        const actualEvidence = evidence[key];
        const confirmed = parameters[key] !== undefined && actualEvidence?.source === 'site'
            && actualEvidence.confirmation === 'confirmed' && actualEvidence.verified === true;
        const referenceKey = `reference${key}`;
        const ev = confirmed ? actualEvidence : evidence[referenceKey];
        const value = String((confirmed ? parameters[key] : parameters[referenceKey]) ?? '待核');
        return { key, label, value, source: ev?.source, documentId: ev?.documentId,
            sourceLabel: confirmed ? '本实例现场记录' : ev?.documentId === 'site-photo' ? '本地照片参考' : ev?.source === 'teaching' ? '教学设定' : '参考资料待核',
            statusLabel: confirmed ? '现场已确认' : value === '待核' ? '待核' : '参考值 · 实例待核',
            conditions: ev?.conditions ? [...ev.conditions] : ['适用条件与实例来源待核'],
            siteConfirmed: confirmed,
            revision: ev?.revision, documentNumber: ev?.documentNumber, page: ev?.page,
        };
    });
    const value = (key: string) => fields.find(field => field.key === key)?.value ?? '待核';
    const modelConfirmed = fields.find(field => field.key === 'Model')?.statusLabel === '现场已确认';
    return {
        family: value('Family'), model: value('Model'), tripUnit: value('TripUnit'),
        brandLabel: profile?.kind !== 'ACB_DRAWOUT' ? profile?.kind === 'ATS_ASCO_BYPASS' ? '教学ATS' : profile?.kind === 'SWITCH_FIXED_ROTARY' ? '教学固定开关' : '设备资料待核' : value('Manufacturer') === '待核' ? '教学断路器' : `${value('Manufacturer')} · 参考外观`,
        source: String(parameters.referenceSource ?? parameters.identitySource ?? '资料来源待核'),
        identityLabel: profile ? `${profile.title}${profile.teaching ? ' · 教学配置' : ''}` : '设备配置待加载',
        nameplateLabel: profile?.kind !== 'ACB_DRAWOUT' ? '教学定义 · 现场型号待核' : modelConfirmed ? '实例铭牌 · 参数逐项标注' : value('Model') === '待核' ? '教学参数 · 型号待核' : '参考铭牌 · 实例待核',
        fields,
        specs: (profile?.kind === 'ACB_DRAWOUT' ? ['Ui', 'Uimp', 'In', 'Icu', 'Ics', 'Icw', 'Category'] : []).map(key => {
            const field = fields.find(item => item.key === key)!;
            return [field.label, field.value] as [string, string];
        }),
        footer: `${value('Standard')} · ${value('Frequency')}`,
    };
}


/** Additive report context, compatible with the existing SavedSession envelope. */
export function deviceEvidenceReport(deviceId: string, profile?: DeviceBehaviorProfile) {
    const view = projectDevicePresentation(profile);
    return {
        deviceId, definitionId: profile?.id ?? null, definitionVersion: profile?.version ?? null,
        kind: profile?.kind ?? null, title: profile?.title ?? '设备定义未加载',
        definitionScope: !profile ? 'unknown' : profile.teaching ? 'teaching' : 'reference-with-field-evidence',
        identityLabel: view.identityLabel, nameplateLabel: view.nameplateLabel,
        parameters: view.fields.map(field => ({
            key: field.key, label: field.label, value: field.value,
            siteConfirmed: field.siteConfirmed, status: field.statusLabel, source: field.sourceLabel,
            documentId: field.documentId ?? null, documentNumber: field.documentNumber ?? null,
            revision: field.revision ?? null, page: field.page ?? null, conditions: [...field.conditions],
        })),
        mechanism: profile?.mechanism ? { scope: 'teaching-parameters-not-site-calibrated', values: { ...profile.mechanism } } : null,
        visualMotion: profile?.visual?.motion ? { scope: 'teaching-visual-scale', values: {
            ...profile.visual.motion, bodyDepth: { ...profile.visual.motion.bodyDepth },
        } } : null,
    };
}
