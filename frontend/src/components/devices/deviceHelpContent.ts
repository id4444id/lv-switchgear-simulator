/** 稳定部件 ID 只负责分组；行为与资料由 operationId 查询配置索引。 */
export type EvidenceStatus = 'document' | 'site' | 'teaching' | 'uncovered';
export const EVIDENCE_STATUS_LABELS: Record<EvidenceStatus, string> = {
    document: '本地资料参考', site: '现场待核', teaching: '教学设定', uncovered: '资料未覆盖',
};
export interface DevicePartHelp {
    readonly id: string;
    readonly name: string;
    readonly operationId?: string;
    readonly description: string;
    readonly source: string;
    readonly applicability: string;
    readonly statuses: readonly EvidenceStatus[];
    readonly teachingNote: string;
}
export interface DeviceHelpSection { readonly id: string; readonly title: string; readonly parts: readonly DevicePartHelp[] }
export const MT32_DEVICE_IDS = ['1AA0', '2AA0', '3AA0', '4AA0', '1AA5', '3AA6', '4AA6', '4AA4', '3AA8'] as const;
function part(id: string, name: string, operation: string): DevicePartHelp {
    return { id, name, operationId: `mt32.${operation}`, description: '按当前教学配置和命令核验结果操作。',
        source: '操作资料索引加载后显示来源位置；未加载时不认定已核。', applicability: '已配置相应能力的教学抽出式断路器；实例铭牌与附件待核',
        statuses: ['teaching', 'site'], teachingNote: '照片为参考外观，动作和数值以明确的教学配置为准。' };
}
export const MT32_HELP_SECTIONS: readonly DeviceHelpSection[] = [
    { id: 'body-operation', title: '本体操作', parts: [
        part('main-contact', '主触头（主触头状态窗 / 分合指示）', 'off'),
        part('push-off', '分闸按钮（Push OFF，红色 O）', 'off'),
        part('push-on', '合闸按钮（Push ON，黑色 I）', 'on'),
        part('charge-handle', '储能手柄（手动弹簧储能手柄）', 'charge'),
    ] },
    { id: 'indication-reset', title: '指示与复位', parts: [
        part('spring-indicator', '合闸弹簧指示（Charged / Discharged 窗）', 'charge'),
        part('reset-btn', '机械脱扣复位（Reset）', 'mechanical-reset'),
        part('protection-reset', '保护指示复位', 'protection-reset'),
    ] },
    { id: 'interlock-racking', title: '联锁与抽出机构', parts: [
        part('key-slot', '钥匙锁（锁芯、钥匙、启用 / 拔出位）', 'key'),
        part('racking-handle', '摇柄与位置释放（racking handle / position release）', 'rack-handle'),
        part('position-indicator', '位置触点 CE / CT / CD', 'position'),
        part('primary-secondary', '一次 / 二次回路（primary / secondary）', 'position'),
        part('loto-tag', '锁牌（挂锁 + 锁扣 + “禁止合闸”牌）', 'loto'),
    ] },
    { id: 'measurement-power', title: '测量与电源', parts: [
        part('micrologic-display', 'Micrologic 显示（5.0 E / LCD / 页）', 'meter'),
        part('battery-lamp-test', '电池与灯检（辅助电源 / 电池 / 指示检查）', 'meter'),
    ] },
];
export type DeviceHelpVariant = 'mt32' | 'rotary' | 'ats';
export const NON_MT32_HELP_PARTS: Record<'rotary' | 'ats', DevicePartHelp> = {
    rotary: { id: 'rotary-handle', name: '旋转手柄（固定式开关）', description: '教学固定开关只切换触头分合，没有抽架和弹簧储能。',
        source: '当前教学设备配置', applicability: '教学固定开关及虚拟支路', statuses: ['teaching'], teachingNote: '操作方向与行程尚未逐台现场确认。' },
    ats: { id: 'ats-transfer', name: '电源转换控制（教学ATS）', description: '按教学配置执行选源、输出隔离及联锁。',
        source: '当前教学设备配置', applicability: '教学 ATS', statuses: ['teaching'], teachingNote: '旁路实体机构和具体型号待核；不套用MT32抽架或储能机构。' },
};
export function resolveDeviceHelpVariant(kind: string | undefined): DeviceHelpVariant {
    if (kind === 'SWITCH_FIXED_ROTARY') return 'rotary';
    if (kind === 'ATS_ASCO_BYPASS') return 'ats';
    return 'mt32';
}
export function countMt32HelpParts(): number {
    return MT32_HELP_SECTIONS.reduce((total, section) => total + section.parts.length, 0);
}

export interface OperationEvidenceView {
    operationId: string;
    commands: string[];
    preconditions: string[];
    stateChanges: string[];
    display: { during: string; final: string };
    rejections: string[];
    evidenceRefs: { documentId: string; locator: { anchor: string; page: number | null }; status: string }[];
    photoRegionIds: string[];
    teachingAssumptions: string[];
    siteGaps: string[];
}
export interface OperationEvidenceIndex {
    schemaVersion: number;
    version: string;
    documents: { id: string; path?: string | null; title?: string; availability: string }[];
    operations: OperationEvidenceView[];
    photoRegions: { id: string; region: string; doesNotConfirm: string }[];
}
/** 显示引用实际存在的索引，不把未取得原文的附件当成已读来源。 */
export function operationSource(index: OperationEvidenceIndex, operation: OperationEvidenceView): string {
    return operation.evidenceRefs.map(ref => {
        const doc = index.documents.find(item => item.id === ref.documentId);
        return `${doc?.path ?? doc?.title ?? ref.documentId} · ${ref.locator.anchor}（${ref.status}）`;
    }).join('；');
}
