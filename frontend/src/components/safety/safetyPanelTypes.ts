import type {
    FivePreventionConfig, FivePreventionState, SafetyAction, SafetyActionOption,
    SafetyTopologyView, FivePreventionEvaluation,
} from 'lv-switchgear-sim-core';

/** Callers supply actual core projections and scoped actions; this UI creates no safety facts. */
export type { SafetyActionOption } from 'lv-switchgear-sim-core';
export interface FivePreventionPanelProps {
    definition: Readonly<FivePreventionConfig> | null;
    safety: Readonly<FivePreventionState> | undefined;
    topologyView?: Readonly<SafetyTopologyView> | null;
    evaluation?: Readonly<FivePreventionEvaluation> | null;
    deviceId: string | null;
    actions: readonly SafetyActionOption[];
    busy?: boolean;
    readOnly?: boolean;
    onAction: (action: SafetyAction) => void;
    onPreview?: (action: SafetyAction) => void;
}
