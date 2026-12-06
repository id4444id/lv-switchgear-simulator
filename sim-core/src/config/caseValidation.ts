import { CaseMaterials, CaseConclusion } from '../types/DiagnosticCases';
export function objectKeys(value: unknown, keys: string[], optional: string[] = []): asserts value is Record<string, unknown> {
 if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('应为对象');
 const actual = Object.keys(value);
 if (actual.some(k => !keys.includes(k) && !optional.includes(k)) || keys.some(k => !actual.includes(k))) throw new Error('字段缺失或未知字段');
}
export function strings(value: unknown, nonempty = false): asserts value is string[] {
 if (!Array.isArray(value) || value.some(x => typeof x !== 'string' || !x.trim()) || new Set(value).size !== value.length || (nonempty && !value.length)) throw new Error('无效字符串列表');
}
function text(value: unknown): void { if (typeof value !== 'string' || !value.trim()) throw new Error('缺少文本'); }
export function validateCaseConclusion(value: unknown): asserts value is CaseConclusion {
 objectKeys(value, ['hypotheses','scope','support','counterEvidence','controls','disposition','handoff'], ['missingInformation']);
 if ('missingInformation' in value) strings(value.missingInformation);
 for (const k of ['hypotheses','support','counterEvidence','controls']) strings(value[k]);
 if (typeof value.scope !== 'string' || typeof value.handoff !== 'string' || !['handoff','monitor'].includes(value.disposition as string)) throw new Error('无效结论字段');
}
export function validateCaseMaterials(input: unknown): asserts input is CaseMaterials {
 objectKeys(input, ['id','title','source','boundary','variants'], ['controlOptions']);
 if ('controlOptions' in input) strings(input.controlOptions, true);
 for (const k of ['id','title','source','boundary']) text(input[k]);
 if (!Array.isArray(input.variants) || !input.variants.length) throw new Error('变体缺失');
 const variantIds = new Set<string>();
 for (const v of input.variants) {
  objectKeys(v, ['id','hypotheses','evidence','acceptable','requiredControls'], ['missingInformationOptions','requiredMissingInformation']); text(v.id);
  if ('missingInformationOptions' in v) strings(v.missingInformationOptions);
  if ('requiredMissingInformation' in v) { strings(v.requiredMissingInformation); if (v.requiredMissingInformation.some(x => !(v.missingInformationOptions as string[] | undefined)?.includes(x))) throw new Error('待补资料引用未知选项'); }
  if (variantIds.has(v.id as string)) throw new Error('重复变体'); variantIds.add(v.id as string);
  strings(v.hypotheses, true); strings(v.acceptable, true); strings(v.requiredControls, true);
  if (input.controlOptions && v.requiredControls.some(x => !(input.controlOptions as string[]).includes(x))) throw new Error('风险控制引用未知选项');
  if (v.acceptable.some(h => !(v.hypotheses as string[]).includes(h))) throw new Error('无效结论假设');
  if (!Array.isArray(v.evidence) || !v.evidence.length) throw new Error('证据缺失');
  const ids = new Set<string>();
  for (const e of v.evidence) {
   objectKeys(e, ['id','text','supports','contradicts']); text(e.id); text(e.text);
   if (ids.has(e.id as string)) throw new Error('重复证据'); ids.add(e.id as string);
   strings(e.supports); strings(e.contradicts);
   if ([...e.supports,...e.contradicts].some(h => !(v.hypotheses as string[]).includes(h))) throw new Error('证据引用未知假设');
   if (e.supports.some(h => (e.contradicts as string[]).includes(h))) throw new Error('同一证据不能同时支持和反对同一假设');
   if (e.contradicts.some(h => (v.acceptable as string[]).includes(h))) throw new Error('可接受结论与反证冲突');
  }
  if (v.acceptable.some(h => !(v.evidence as Array<{ supports: string[] }>).some(e => e.supports.includes(h)))) throw new Error('可接受结论缺少支持材料');
  if (!(v.evidence as Array<{ contradicts: string[] }>).some(e => e.contradicts.length > 0)) throw new Error('缺少比较反证');
 }
}
