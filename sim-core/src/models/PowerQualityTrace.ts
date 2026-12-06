/** Recorded teaching data only. Caller owns simulation time and operating-condition identity. */
export type TeachingQuality = 'VALID' | 'UNKNOWN' | 'FAILED' | 'STALE';
export interface TraceSample { timeMs: number; value: number | null; quality: TeachingQuality }
export interface PowerQualityTraceProfile {
  id: string; sourceId: string; provenance: 'VIRTUAL_TEACHING_SETTING';
  normalRangeV?: [number,number];
  pointId: string; phase: string; unit: 'V'; referenceV: number;
  conditionId: string; startMs: number; endMs: number; maxSamples: number; samples: TraceSample[];
}
export interface TraceReading { timeMs: number; value: number | null; quality: TeachingQuality; reason?: string; sourceId: string; unit: 'V'; referenceV: number }
export class PowerQualityTrace {
  private readonly profile: PowerQualityTraceProfile;
  constructor(profile: PowerQualityTraceProfile) {
    if (!profile.id || !profile.sourceId || profile.provenance !== 'VIRTUAL_TEACHING_SETTING' || !profile.pointId || !profile.phase || !profile.conditionId || profile.unit !== 'V' || !Number.isFinite(profile.referenceV) || profile.referenceV <= 0 || !Number.isFinite(profile.startMs) || profile.startMs < 0 || !Number.isFinite(profile.endMs) || profile.endMs <= profile.startMs || !Number.isInteger(profile.maxSamples) || profile.maxSamples < 1 || profile.samples.length < 1 || profile.samples.length > profile.maxSamples) throw new Error('Invalid teaching trace profile');
    if(profile.normalRangeV!==undefined && (profile.normalRangeV.length!==2 || profile.normalRangeV.some(v=>!Number.isFinite(v)||v<0) || profile.normalRangeV[0]>=profile.normalRangeV[1]))throw new Error('Invalid declared trace normal range');
    let previous = -Infinity;
    for (const sample of profile.samples) {
      if (!Number.isFinite(sample.timeMs) || sample.timeMs <= previous || sample.timeMs < profile.startMs || sample.timeMs >= profile.endMs || !['VALID','UNKNOWN','FAILED','STALE'].includes(sample.quality) || (sample.quality === 'VALID' ? sample.value === null || !Number.isFinite(sample.value) || sample.value < 0 : sample.value !== null)) throw new Error('Invalid trace sample');
      previous = sample.timeMs;
    }
    this.profile = JSON.parse(JSON.stringify(profile));
  }
  /** Left-closed, right-open intervals with zero-order hold; never extrapolates. */
  read(timeMs: number, pointId: string, conditionId: string): TraceReading {
    if (!Number.isFinite(timeMs) || timeMs < 0) throw new Error('Invalid simulation time');
    const p = this.profile;
    const base = { timeMs, sourceId: p.sourceId, unit: p.unit, referenceV: p.referenceV };
    if (pointId !== p.pointId || conditionId !== p.conditionId || timeMs < p.startMs || timeMs >= p.endMs) return { ...base, value: null, quality: 'UNKNOWN', reason: 'Outside declared point, time or operating condition' };
    let low = 0, high = p.samples.length;
    while (low < high) { const middle = (low + high) >>> 1; if (p.samples[middle].timeMs <= timeMs) low = middle + 1; else high = middle; }
    if (!low) return { ...base, value: null, quality: 'UNKNOWN', reason: 'No recorded sample' };
    const sample = p.samples[low - 1];
    return { ...base, value: sample.value, quality: sample.quality };
  }
  exportState(): PowerQualityTraceProfile { return JSON.parse(JSON.stringify(this.profile)); }
  static restore(state: PowerQualityTraceProfile): PowerQualityTrace { return new PowerQualityTrace(state); }
}

export interface VoltageRideThroughProfile { minimumPu: number; holdMs: number; restart: 'MANUAL' | 'AUTOMATIC' }
export interface VoltageRideThroughState { elapsedLowMs: number; dropped: boolean }
/** Pure load response helper; interval voltage must be constant and split at trace boundaries by caller. */
export function advanceVoltageRideThrough(profile: VoltageRideThroughProfile, state: VoltageRideThroughState, voltagePu: number | null, dtMs: number): VoltageRideThroughState {
  if (!Number.isFinite(profile.minimumPu) || profile.minimumPu < 0 || profile.minimumPu > 1 || !Number.isFinite(profile.holdMs) || profile.holdMs < 0 || !['MANUAL','AUTOMATIC'].includes(profile.restart) || !Number.isFinite(dtMs) || dtMs < 0 || !Number.isFinite(state.elapsedLowMs) || state.elapsedLowMs < 0 || typeof state.dropped !== 'boolean' || (voltagePu !== null && (!Number.isFinite(voltagePu) || voltagePu < 0))) throw new Error('Invalid ride-through input');
  if (dtMs === 0 || voltagePu === null) return { ...state };
  if (voltagePu >= profile.minimumPu) return { elapsedLowMs: 0, dropped: profile.restart === 'AUTOMATIC' ? false : state.dropped };
  const elapsedLowMs = state.elapsedLowMs + dtMs;
  return { elapsedLowMs, dropped: state.dropped || elapsedLowMs >= profile.holdMs };
}
