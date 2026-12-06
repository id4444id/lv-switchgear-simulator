import { TeachingQuality } from './PowerQualityTrace';
export type Triple<T> = [T, T, T];
export interface Phasor { re: number; im: number }
export interface ThreePhaseProfile {
  id: string; sourceId: string; provenance: 'VIRTUAL_TEACHING_SETTING';
  topology: 'IDEAL_SOURCE_RESISTIVE_STAR'; earthing: 'TN-S_TEACHING'; phaseSequence: 'ABC';
  normalPhaseRangeV?: [number,number]; normalLineRangeV?: [number,number]; normalCurrentImbalancePu?:number; compareCurrentImbalance?:boolean;
  conditionIds: string[]; maxPhaseV: number; minResistanceOhm: number;
}
export interface ThreePhaseInput {
  phaseSeriesResistanceOhm?: Triple<number>; measurementQuality?: TeachingQuality; sourceMappingVerified?: boolean;
  conditionId: string; sourcePhaseV: Triple<number>; poleClosed: Triple<boolean>;
  /** null = open load / open neutral respectively. Neutral 0 = ideal solid neutral. */
  loadResistanceOhm: Triple<number | null>; neutralResistanceOhm: number | null;
}
export interface ThreePhaseResult {
  quality: TeachingQuality; reason?: string; sourceId: string;
  neutralV: Phasor | null; phaseV: Triple<number | null>; lineV: Triple<number | null>;
  currentA: Triple<number | null>; neutralCurrentA: number | null;
}
const magnitude = (p: Phasor): number => Math.hypot(p.re, p.im);
const minus = (a: Phasor, b: Phasor): Phasor => ({ re: a.re - b.re, im: a.im - b.im });
/** Analytical ideal-source, purely resistive star load. No HV-to-LV mapping or power-flow ownership. */
export class ThreePhaseTeachingModel {
  private readonly profile: ThreePhaseProfile;
  constructor(profile: ThreePhaseProfile) {
    if (!profile.id || !profile.sourceId || profile.provenance !== 'VIRTUAL_TEACHING_SETTING' || profile.topology !== 'IDEAL_SOURCE_RESISTIVE_STAR' || profile.earthing !== 'TN-S_TEACHING' || profile.phaseSequence !== 'ABC' || !profile.conditionIds.length || profile.conditionIds.some(id => !id) || new Set(profile.conditionIds).size !== profile.conditionIds.length || !Number.isFinite(profile.maxPhaseV) || profile.maxPhaseV <= 0 || !Number.isFinite(profile.minResistanceOhm) || profile.minResistanceOhm <= 0) throw new Error('Invalid three-phase profile');
    if(profile.normalPhaseRangeV!==undefined && (profile.normalPhaseRangeV.length!==2 || profile.normalPhaseRangeV.some(v=>!Number.isFinite(v)||v<0) || profile.normalPhaseRangeV[0]>=profile.normalPhaseRangeV[1] || profile.normalPhaseRangeV[1]>profile.maxPhaseV))throw new Error('Invalid declared voltage range');
    if(profile.normalLineRangeV!==undefined && (profile.normalLineRangeV.length!==2 || profile.normalLineRangeV.some(v=>!Number.isFinite(v)||v<0) || profile.normalLineRangeV[0]>=profile.normalLineRangeV[1]))throw new Error('Invalid declared line voltage range');
    if(profile.normalCurrentImbalancePu!==undefined && (!Number.isFinite(profile.normalCurrentImbalancePu)||profile.normalCurrentImbalancePu<0))throw new Error('Invalid declared imbalance range');
    if(profile.compareCurrentImbalance!==undefined && typeof profile.compareCurrentImbalance!=='boolean')throw new Error('Invalid current comparison applicability');
    if(profile.compareCurrentImbalance===true && profile.normalCurrentImbalancePu===undefined)throw new Error('Missing enabled current comparison limit');
    this.profile = JSON.parse(JSON.stringify(profile));
  }
  solve(input: ThreePhaseInput): ThreePhaseResult {
    const p = this.profile;
    const unknown = (reason: string): ThreePhaseResult => ({ quality: 'UNKNOWN', reason, sourceId: p.sourceId, neutralV: null, phaseV: [null,null,null], lineV: [null,null,null], currentA: [null,null,null], neutralCurrentA: null });
    if (!p.conditionIds.includes(input.conditionId)) return unknown('Undeclared operating condition');
    if (input.sourcePhaseV.length !== 3 || input.poleClosed.length !== 3 || input.loadResistanceOhm.length !== 3 || input.sourcePhaseV.some(v => !Number.isFinite(v) || v < 0 || v > p.maxPhaseV) || input.poleClosed.some(v => typeof v !== 'boolean') || input.loadResistanceOhm.some(r => r !== null && (!Number.isFinite(r) || r < p.minResistanceOhm)) || (input.neutralResistanceOhm !== null && (!Number.isFinite(input.neutralResistanceOhm) || input.neutralResistanceOhm < 0))) return unknown('Outside resistive teaching envelope');
    const series=input.phaseSeriesResistanceOhm ?? [0,0,0];
    if(series.length!==3 || series.some(r=>!Number.isFinite(r)||r<0) || input.loadResistanceOhm.some((r,i)=>r!==null && !Number.isFinite(r+series[i])))return unknown('Outside declared resistive line envelope');
    if(input.measurementQuality!==undefined && !['VALID','UNKNOWN','FAILED','STALE'].includes(input.measurementQuality))return unknown('Invalid sensor quality');
    if(input.sourceMappingVerified!==undefined && typeof input.sourceMappingVerified!=='boolean')return unknown('Invalid source mapping declaration');
    if(input.sourceMappingVerified===false)return unknown('Upstream mapping unverified; no HV-to-LV phase inference');
    if(input.measurementQuality!==undefined && input.measurementQuality!=='VALID')return unknown('Declared measurement quality unavailable');
    const source = input.sourcePhaseV.map((v,i) => ({ re: v * Math.cos(-i * 2 * Math.PI / 3), im: v * Math.sin(-i * 2 * Math.PI / 3) }));
    const conductance = input.loadResistanceOhm.map((r,i) => input.poleClosed[i] && r !== null ? 1 / (r+series[i]) : 0);
    const sumG = conductance.reduce((a,b) => a+b, 0);
    let neutral: Phasor = { re: 0, im: 0 };
    if (input.neutralResistanceOhm !== 0) {
      const totalG = sumG + (input.neutralResistanceOhm === null ? 0 : 1 / input.neutralResistanceOhm);
      if (!Number.isFinite(totalG) || totalG === 0) return unknown('Floating neutral is indeterminate without a connected load');
      neutral = { re: source.reduce((s,v,i) => s+v.re*conductance[i],0)/totalG, im: source.reduce((s,v,i) => s+v.im*conductance[i],0)/totalG };
    }
    const currents = source.map((v,i) => ({ re: (v.re-neutral.re)*conductance[i], im: (v.im-neutral.im)*conductance[i] }));
    const terminal = source.map((v,i) => input.poleClosed[i] ? {re:v.re-currents[i].re*series[i],im:v.im-currents[i].im*series[i]} : input.loadResistanceOhm[i] === null ? null : neutral);
    const neutralCurrent = { re: currents.reduce((s,v) => s+v.re,0), im: currents.reduce((s,v) => s+v.im,0) };
    return { quality: 'VALID', sourceId: p.sourceId, neutralV: neutral,
      phaseV: terminal.map(v => v === null ? null : magnitude(minus(v,neutral))) as Triple<number | null>,
      lineV: [0,1,2].map(i => { const a=terminal[i], b=terminal[(i+1)%3]; return a === null || b === null ? null : magnitude(minus(a,b)); }) as Triple<number | null>,
      currentA: currents.map(magnitude) as Triple<number>, neutralCurrentA: magnitude(neutralCurrent) };
  }
  teachingAssessment(input:ThreePhaseInput){
    const result=this.solve(input),valid=result.quality==='VALID';
    const currents=result.currentA.filter((v):v is number=>typeof v==='number'),mean=currents.length===3?currents.reduce((a,b)=>a+b,0)/3:0;
    const imbalance=valid && mean>0?Math.max(...currents.map(i=>Math.abs(i-mean)))/mean:null;
    const range=this.profile.normalPhaseRangeV,limit=this.profile.normalCurrentImbalancePu;
    return {quality:result.quality,phaseWithinTeachingRange:valid && range?result.phaseV.every(v=>v!==null&&v>=range[0]&&v<=range[1]):null,currentImbalancePu:imbalance,
      imbalanceWithinTeachingRange:this.profile.compareCurrentImbalance!==false&&imbalance!==null&&limit!==undefined?imbalance<=limit:null,profileNormalPhaseRangeV:range??null,profileNormalCurrentImbalancePu:limit??null,
      scope:'声明虚拟电阻模型判断边界，不是保护整定或现场供电标准'};
  }
  exportState(): ThreePhaseProfile { return JSON.parse(JSON.stringify(this.profile)); }
  static restore(state: ThreePhaseProfile): ThreePhaseTeachingModel { return new ThreePhaseTeachingModel(state); }
}
