/**
 * DeviceHelpPanel（I3-04）——按部件查询的操作说明。
 * 展示当前设备行为配置的教学身份与字段级依据摘要；
 * 说明绑定稳定部件 ID，配置更换不会展示另一型号的说明。
 */

import { useEffect, useState } from 'react';
import { BookOpen } from 'lucide-react';

interface FieldEvidenceView {
    source: 'document' | 'site' | 'teaching';
    quote?: string;
    page?: number;
    verified: boolean;
}

interface DeviceProfileView {
    id: string;
    title: string;
    teaching: boolean;
    evidence?: Record<string, FieldEvidenceView>;
}

interface DeviceInstanceView {
    id: string;
    profileId: string;
    evidence?: Record<string, FieldEvidenceView>;
}

interface DeviceHelpPanelProps {
    deviceId: string;
}

/** 稳定部件 ID → 说明（与面板实际控件一一对应） */
const PART_DOCS: Record<string, { name: string; description: string }> = {
    'push-off': { name: '红色分闸按钮 (Push OFF)', description: '按下使断路器分闸。分闸不消耗合闸弹簧储能，分闸后可直接再合闸（无需重新储能）。' },
    'push-on': { name: '绿色合闸按钮 (Push ON)', description: '按下使断路器合闸。仅在工作位（或具备试验位合闸能力的配置）且弹簧已储能、未脱扣、无挂牌时可执行。' },
    'charge-handle': { name: '储能手柄', description: '手动为合闸弹簧储能。工作位与试验位均可储能；分离位不可。' },
    'position-indicator': { name: '位置指示 (CE/CT/CD)', description: 'CE=工作位（一次接通）、CT=试验位（一次断开，二次可测试）、CD=分离位（一次二次均断开）。' },
    'reset-btn': { name: '机械复位 (Reset)', description: '脱扣后的机械复位，仅在分闸状态可执行。复位不清除保护指示，也不等于故障清除，更不会自动合闸。' },
    'key-slot': { name: '钥匙联锁插槽', description: '部分设备合闸需要联锁钥匙就位；钥匙拔出需设备先行分闸。' },
};

const SOURCE_LABEL: Record<FieldEvidenceView['source'], string> = {
    document: '资料依据',
    site: '现场依据',
    teaching: '教学设定',
};

export function DeviceHelpPanel({ deviceId }: DeviceHelpPanelProps) {
    const [profile, setProfile] = useState<DeviceProfileView | null>(null);
    const [instance, setInstance] = useState<DeviceInstanceView | null>(null);

    useEffect(() => {
        let cancelled = false;
        fetch('/data/device-profiles.json')
            .then(r => (r.ok ? r.json() : null))
            .then((data: { behaviors: DeviceProfileView[]; instances: DeviceInstanceView[] } | null) => {
                if (cancelled || !data) return;
                setProfile(data.behaviors.find(b => b.id === data.instances.find(i => i.id === deviceId)?.profileId) ?? null);
                setInstance(data.instances.find(i => i.id === deviceId) ?? null);
            })
            .catch(() => { /* 配置缺失时保留部件说明 */ });
        return () => { cancelled = true; };
    }, [deviceId]);

    const evidenceEntries: Array<[string, FieldEvidenceView]> = [
        ...Object.entries(profile?.evidence ?? {}),
        ...Object.entries(instance?.evidence ?? {}),
    ];

    return (
        <div className="device-help-panel" style={{ marginTop: 10, fontSize: 12, color: '#cbd5e1' }}>
            <div style={{ fontWeight: 600, marginBottom: 4, display: 'flex', alignItems: 'center', gap: 6 }}>
                <BookOpen size={14} />部件说明
                {profile?.teaching && (
                    <span style={{ fontSize: 10, background: '#334155', borderRadius: 4, padding: '1px 6px' }}>
                        {profile.title}（教学配置）
                    </span>
                )}
            </div>
            <div style={{ display: 'grid', gap: 4 }}>
                {Object.entries(PART_DOCS).map(([partId, doc]) => (
                    <div key={partId} data-part-id={partId}>
                        <span style={{ color: '#94a3b8' }}>{doc.name}：</span>{doc.description}
                    </div>
                ))}
            </div>
            {evidenceEntries.length > 0 && (
                <div style={{ marginTop: 8, borderTop: '1px solid #334155', paddingTop: 6 }}>
                    <div style={{ color: '#94a3b8', marginBottom: 4 }}>本设备配置依据</div>
                    {evidenceEntries.map(([field, ev]) => (
                        <div key={field} style={{ marginBottom: 3 }}>
                            <span style={{ color: '#64748b' }}>[{SOURCE_LABEL[ev.source]}{ev.page ? ` 第${ev.page}页` : ''}{ev.verified ? '·已核验' : '·待核验'}]</span>{' '}
                            {ev.quote}
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}

export default DeviceHelpPanel;
