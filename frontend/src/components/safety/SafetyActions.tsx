import type { SafetyAction } from 'lv-switchgear-sim-core';
import type { SafetyActionOption } from './safetyPanelTypes';
import { SafetyReasonList } from './SafetyReasonList';
import { projectSafetyActionOption, submitSafetyActionOption, safetyActionTargetLabel } from './safetyActionPreview';

export function SafetyActions({ actions, busy, readOnly, onAction, onPreview }: {
    actions: readonly SafetyActionOption[];
    busy?: boolean;
    readOnly?: boolean;
    onAction: (action: SafetyAction) => void;
    onPreview?: (action: SafetyAction) => void;
}) {
    return <ul className="safety-actions" aria-label="五防正式操作">
        {actions.map(option => {
            const preview = projectSafetyActionOption(option, { busy, readOnly });
            const reason = preview.reason;
            return <li key={option.id}>
                <button type="button" data-safety-command={JSON.stringify(option.action)} disabled={!preview.allowed} aria-label={`${option.label} · ${safetyActionTargetLabel(option.action)}：${reason}`}
                    onClick={() => submitSafetyActionOption(option, { busy, readOnly, onAction })}>{option.label}</button>
                {onPreview && <button type="button" data-safety-preview={JSON.stringify(option.action)} aria-label={`选择并预演 ${option.label} · ${safetyActionTargetLabel(option.action)}`}
                    onClick={() => onPreview(option.action)}>选择并预演</button>}
                <span>{safetyActionTargetLabel(option.action)} · {reason}{option.result?.reasonCode && <> · <code>{option.result.reasonCode}</code></>}</span>
                {option.result?.safety && <details><summary>全部检查原因与依据</summary><SafetyReasonList evaluation={option.result.safety} /></details>}
            </li>;
        })}
        {actions.length === 0 && <li>当前没有已装配的操作。</li>}
    </ul>;
}
