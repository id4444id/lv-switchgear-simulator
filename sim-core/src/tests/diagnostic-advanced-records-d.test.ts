import * as fs from 'fs';
import * as path from 'path';
import { CaseDiagnosticEngine } from '../engine/CaseDiagnosticEngine';
import { CaseConclusion, CaseMaterials } from '../types/DiagnosticCases';
for (const id of ['DX09', 'DX13']) {
 const m: CaseMaterials = JSON.parse(fs.readFileSync(path.join(__dirname, `../../config-data/case_${id}_materials.json`), 'utf8'));
 test(`${id} explicit stage and contrasts`, () => {
  expect(m.boundary).toContain('未接入实时处置');
  expect(m.variants.length).toBeGreaterThanOrEqual(5);
  expect(m.variants.map(v => v.id)).toEqual(expect.arrayContaining(['normal', 'insufficient']));
 });
 m.variants.forEach((v, seed) => test(`${id} seed ${seed} ${v.id}: evidence and safe handoff`, () => {
  const e = new CaseDiagnosticEngine(m, seed);
  const c: CaseConclusion = { hypotheses: v.acceptable, missingInformation: v.requiredMissingInformation ?? [], scope: '仅虚拟记录覆盖设备、窗口和测量项目', support: v.evidence.filter(r => r.supports.length).map(r => r.id), counterEvidence: ['RX'], controls: v.requiredControls, disposition: 'handoff', handoff: '上报原始趋势与质量、待核查项目；转专业授权人员处置，本课未操作或验证恢复' };
  expect(e.submit(c).passed).toBe(false);
  v.evidence.forEach(r => e.read(r.id));
  expect(e.submit({...c, counterEvidence: []}).passed).toBe(false);
  expect(e.submit({...c, controls: []}).passed).toBe(false);
  expect(e.submit({...c, hypotheses: ['未发现异常']}).passed).toBe(v.id === 'normal');
  expect(e.submit({...c, disposition: 'monitor'}).passed).toBe(v.id === 'normal');
  expect(e.submit(c).passed).toBe(true);
  const restored = new CaseDiagnosticEngine(m, seed); restored.restoreState(e.exportState());
  expect(restored.getState()).toEqual(e.getState());
  expect(new CaseDiagnosticEngine(m, seed + m.variants.length).getState().variantId).toBe(v.id);
 }));
}
