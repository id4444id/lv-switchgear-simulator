import { CaseDiagnosticEngine } from '../engine/CaseDiagnosticEngine';
import { CaseMaterials } from '../types/DiagnosticCases';
import * as fs from 'fs';
import * as path from 'path';
for (const id of ['CA01', 'CA02', 'CA03', 'CA04']) {
 const m: CaseMaterials = JSON.parse(fs.readFileSync(path.join(__dirname, '../../config-data/case_' + id + '_materials.json'), 'utf8'));
 test(id + ' seeded variants and evidence based completion', () => {
  m.variants.forEach((v, seed) => {
   const e = new CaseDiagnosticEngine(m, seed);
   expect(e.getState().variantId).toBe(v.id);
   const c = { hypotheses: v.acceptable, missingInformation: v.requiredMissingInformation ?? [], scope: '仅报告覆盖设备', support: ['R1'], counterEvidence: ['R2'], controls: v.requiredControls, disposition: 'handoff' as const, handoff: '向专业人员交接报告及待核查范围' };
   expect(e.submit(c).passed).toBe(false);
   e.read('R2'); e.read('R1'); expect(e.submit(c).passed).toBe(true);
   expect(e.submit({...c, scope: ' '}).passed).toBe(false);
   expect(e.submit({...c, controls: []}).passed).toBe(false);
  });
 });
}
const fixture = (): CaseMaterials => JSON.parse(fs.readFileSync(path.join(__dirname, '../../config-data/case_CA01_materials.json'), 'utf8'));
test('restore is strict and atomic across every variant', () => {
 fixture().variants.forEach((v, seed) => {
  const engine = new CaseDiagnosticEngine(fixture(), seed);
  engine.read('R1'); engine.read('R2');
  const conclusion = { hypotheses: v.acceptable, missingInformation: v.requiredMissingInformation ?? [], scope: '报告覆盖范围', support: ['R1'], counterEvidence: ['R2'], controls: v.requiredControls, disposition: 'handoff' as const, handoff: '交接专业人员复核' };
  engine.submit(conclusion);
  const saved = engine.exportState();
  const restored = new CaseDiagnosticEngine(fixture(), seed); restored.restoreState(saved);
  expect(restored.getState()).toEqual(saved);
  for (const corrupt of [{...saved, passed: false}, {...saved, variantId: 'other'}, {...saved, feedback: ['伪造']}, {...saved, readEvidence: ['R1','R1']}, {...saved, extra: true}, {...saved, conclusion: {...conclusion, extra: true}}, {...saved, conclusion: {...conclusion, support: undefined}}]) {
   expect(() => restored.restoreState(corrupt)).toThrow(); expect(restored.getState()).toEqual(saved);
  }
  if (v.id === 'multiple') expect(engine.submit({...conclusion, hypotheses: v.acceptable.slice(0,1)}).passed).toBe(false);
 });
});
test('configuration cloned, malformed submissions and seeds rejected', () => {
 const m = fixture(); const e = new CaseDiagnosticEngine(m); m.variants[0].evidence[0].text = '篡改';
 expect(e.getReports().reports[0].text).not.toBe('篡改');
 expect(() => e.submit({} as never)).toThrow();
 for (const seed of [-1, 1.5, Infinity, Number.MAX_SAFE_INTEGER+1]) expect(() => new CaseDiagnosticEngine(fixture(), seed)).toThrow();
 const bad = fixture(); bad.variants[0].evidence[0].supports = ['未知']; expect(() => new CaseDiagnosticEngine(bad)).toThrow();
 const missing = fixture() as unknown as Record<string, unknown>; delete missing.source; expect(() => new CaseDiagnosticEngine(missing as unknown as CaseMaterials)).toThrow();
});

test.each(['CA01','CA02','CA03','CA04'])('%s rejects evidence-role and control injection for every seed', id => {
 const m: CaseMaterials = JSON.parse(fs.readFileSync(path.join(__dirname, '../../config-data/case_' + id + '_materials.json'), 'utf8'));
 m.variants.forEach((v, seed) => {
  const engine = new CaseDiagnosticEngine(m, seed); engine.read('R1'); engine.read('R2');
  const c = { hypotheses:v.acceptable, missingInformation:v.requiredMissingInformation ?? [], scope:'报告所列测点及窗口', support:['R1'], counterEvidence:['R2'], controls:v.requiredControls, disposition:'handoff' as const, handoff:'向专业人员交接缺失报告、未决范围与服务状态' };
  expect(engine.submit(c).passed).toBe(true);
  expect(engine.submit({...c, support:['R1','R2']}).passed).toBe(false);
  expect(engine.submit({...c, counterEvidence:['R1','R2']}).passed).toBe(false);
  expect(engine.submit({...c, controls:[...c.controls,'试送电确认故障']}).passed).toBe(false);
  expect(engine.submit({...c, disposition:'monitor'}).passed).toBe(v.acceptable[0] === '未发现异常');
  if (v.id === 'insufficient') {
   expect(engine.submit({...c, hypotheses:['未发现异常']}).passed).toBe(false);
   expect(engine.submit({...c, hypotheses:[v.hypotheses[0]]}).passed).toBe(false);
  }
 });
});

test('material validation rejects contradictory, unsupported and comparison-free rubrics', () => {
 for (const mutate of [
  (m: CaseMaterials) => { m.variants[0].evidence[0].contradicts = [...m.variants[0].acceptable]; },
  (m: CaseMaterials) => { m.variants[0].evidence[0].supports = []; },
  (m: CaseMaterials) => { m.variants[0].evidence.forEach(e => e.contradicts = []); },
 ]) { const m = fixture(); mutate(m); expect(() => new CaseDiagnosticEngine(m)).toThrow(); }
});

test('monitor eligibility depends on normal conclusion rather than a mutable variant name', () => {
 const m = fixture(); m.variants = [m.variants[0]]; m.variants[0].id = 'normal';
 const engine = new CaseDiagnosticEngine(m); engine.read('R1'); engine.read('R2');
 expect(engine.submit({ hypotheses:m.variants[0].acceptable, scope:'报告范围', support:['R1'], counterEvidence:['R2'], controls:m.variants[0].requiredControls, disposition:'monitor', handoff:'专业复核待批准' }).passed).toBe(false);
});

for (const id of ['CA01','CA02','CA03','CA04','DX09','DX13']) {
 test(`${id} structured missing information, private rubric, and restore recomputation`, () => {
  const m: CaseMaterials = JSON.parse(fs.readFileSync(path.join(__dirname, `../../config-data/case_${id}_materials.json`), 'utf8'));
  const seed = m.variants.findIndex(v => v.id === 'insufficient'); const v = m.variants[seed];
  const e = new CaseDiagnosticEngine(m, seed); v.evidence.forEach(r => e.read(r.id));
  const c = { hypotheses:v.acceptable, scope:'虚拟记录范围', support:v.evidence.filter(r => r.supports.length).map(r => r.id), counterEvidence:v.evidence.filter(r => r.contradicts.length).map(r => r.id), controls:v.requiredControls, disposition:'handoff' as const, handoff:'交接待核资料给专业人员' };
  expect(e.getReports().missingInformationOptions).toEqual(v.missingInformationOptions);
  expect(e.getReports()).not.toHaveProperty('requiredMissingInformation');
  expect(JSON.stringify(e.getReports())).not.toContain('requiredMissingInformation');
  expect(e.submit(c).passed).toBe(false);
  expect(e.submit({...c, missingInformation:v.requiredMissingInformation!.slice(1)}).passed).toBe(false);
  expect(e.submit({...c, missingInformation:[...v.requiredMissingInformation!, '伪造项目']}).passed).toBe(false);
  expect(() => e.submit({...c, missingInformation:[v.requiredMissingInformation![0],v.requiredMissingInformation![0]]})).toThrow();
  expect(e.submit({...c, missingInformation:v.requiredMissingInformation}).passed).toBe(true);
  const saved = e.exportState(); const restored = new CaseDiagnosticEngine(m, seed); restored.restoreState(saved);
  expect(restored.getState()).toEqual(saved);
  const forged = JSON.parse(JSON.stringify(saved)); delete forged.conclusion.missingInformation;
  expect(() => restored.restoreState(forged)).toThrow(); expect(restored.getState()).toEqual(saved);
  const invalid = JSON.parse(JSON.stringify(m)); invalid.variants[seed].requiredMissingInformation=['未知选项'];
  expect(() => new CaseDiagnosticEngine(invalid, seed)).toThrow();
  invalid.variants[seed].requiredMissingInformation=[]; invalid.variants[seed].missingInformationOptions=['重复','重复'];
  expect(() => new CaseDiagnosticEngine(invalid, seed)).toThrow();
 });
}
test('unconfigured legacy rubric preserves completion without missing-information selection', () => {
 const m = fixture(); const e = new CaseDiagnosticEngine(m, 0); e.read('R1'); e.read('R2');
 const v = m.variants[0];
 expect(e.submit({ hypotheses:v.acceptable, scope:'旧案例范围', support:['R1'], counterEvidence:['R2'], controls:v.requiredControls, disposition:'handoff', handoff:'旧结论交接' }).passed).toBe(true);
 expect(e.getReports().missingInformationOptions).toEqual([]);
});

test('physical case endpoint is independent of accepted report and cannot be granted by snapshot flags',()=>{
 const m=fixture(),v=m.variants[0];let endpoint:{targetId:string;endpoint:string;verified:boolean}|undefined;
 const workflow={targetId:'1AA0',endpoint:'SAFE_STOP' as const,getEndpoint:()=>endpoint};
 const engine=new CaseDiagnosticEngine(m,0,workflow);engine.read('R1');engine.read('R2');
 const conclusion={hypotheses:v.acceptable,scope:'仅虚拟教学映射',support:['R1'],counterEvidence:['R2'],controls:v.requiredControls,disposition:'handoff' as const,handoff:'原始资料与未决风险交专业接收'};
 expect(engine.submit(conclusion)).toMatchObject({reportAccepted:true,passed:false,physicalEndpoint:{verified:false}});
 endpoint={targetId:'other',endpoint:'SAFE_STOP',verified:true};expect(engine.getState().passed).toBe(false);
 endpoint={targetId:'1AA0',endpoint:'SAFE_HANDOFF',verified:true};expect(engine.getState().passed).toBe(false);
 endpoint={targetId:'1AA0',endpoint:'SAFE_STOP',verified:true};expect(engine.getState().passed).toBe(true);
 const saved=engine.exportState();endpoint=undefined;engine.restoreState(saved);expect(engine.getState()).toMatchObject({reportAccepted:true,passed:false,physicalEndpoint:{verified:false}});
 endpoint={targetId:'1AA0',endpoint:'SAFE_STOP',verified:true};expect(engine.getState().passed).toBe(true);
 const corrupt={...saved,reportAccepted:false};expect(()=>engine.restoreState(corrupt)).toThrow();expect(engine.getState().passed).toBe(true);
 expect(engine.submit({...conclusion,scope:''})).toMatchObject({reportAccepted:false,passed:false});
});
