export interface CaseEvidence { id: string; text: string; supports: string[]; contradicts: string[] }
export interface CaseVariant { id: string; hypotheses: string[]; evidence: CaseEvidence[]; acceptable: string[]; requiredControls: string[]; missingInformationOptions?: string[]; requiredMissingInformation?: string[] }
export interface CaseMaterials { id: string; title: string; source: string; boundary: string; controlOptions?: string[]; variants: CaseVariant[] }
export interface CaseConclusion { hypotheses: string[]; scope: string; support: string[]; counterEvidence: string[]; controls: string[]; disposition: 'handoff' | 'monitor'; handoff: string; missingInformation?: string[] }
export interface CaseDiagnosticState { caseId: string; variantId: string; readEvidence: string[]; conclusion?: CaseConclusion; passed: boolean; reportAccepted?: boolean; physicalEndpoint?: {targetId:string;endpoint:'SAFE_STOP'|'SAFE_HANDOFF';verified:boolean}; feedback: string[] }
