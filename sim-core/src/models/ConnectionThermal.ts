import { TeachingQuality } from './PowerQualityTrace';
export interface ConnectionThermalProfile {
  id: string; sourceId: string; provenance: 'VIRTUAL_TEACHING_SETTING';
  normalMaximumTemperatureC?:number;
  thermalResistanceCPerW: number; timeConstantSeconds: number; maxCurrentA: number; maxContactResistanceOhm: number;
}
export interface ConnectionThermalState { profileId: string; elapsedSeconds: number; trueTemperatureC: number }
export interface ConnectionThermalInput { ambientC: number; bulkRiseC: number; currentA: number; contactResistanceOhm: number }
/** Lumped local I²R rise above an independently supplied bulk-temperature reference. */
export class ConnectionThermal {
  private readonly profile: ConnectionThermalProfile;
  private state: ConnectionThermalState;
  constructor(profile: ConnectionThermalProfile, initialTemperatureC: number) {
    if (!profile.id || !profile.sourceId || profile.provenance !== 'VIRTUAL_TEACHING_SETTING' || ![profile.thermalResistanceCPerW, profile.timeConstantSeconds, profile.maxCurrentA, profile.maxContactResistanceOhm].every(v => Number.isFinite(v) && v > 0) || !Number.isFinite(initialTemperatureC)) throw new Error('Invalid local thermal profile');
    if(profile.normalMaximumTemperatureC!==undefined && (!Number.isFinite(profile.normalMaximumTemperatureC)||profile.normalMaximumTemperatureC<=0))throw new Error('Invalid declared local temperature range');
    this.profile = JSON.parse(JSON.stringify(profile)); this.state = { profileId: profile.id, elapsedSeconds: 0, trueTemperatureC: initialTemperatureC };
  }
  advance(dtSeconds: number, input: ConnectionThermalInput): ConnectionThermalState {
    const p = this.profile;
    if (!Number.isFinite(dtSeconds) || dtSeconds < 0 || !Number.isFinite(input.ambientC) || !Number.isFinite(input.bulkRiseC) || input.bulkRiseC < 0 || !Number.isFinite(input.currentA) || input.currentA < 0 || input.currentA > p.maxCurrentA || !Number.isFinite(input.contactResistanceOhm) || input.contactResistanceOhm < 0 || input.contactResistanceOhm > p.maxContactResistanceOhm) throw new Error('Outside local thermal teaching envelope');
    if (dtSeconds === 0) return this.exportState();
    const target = input.ambientC + input.bulkRiseC + input.currentA ** 2 * input.contactResistanceOhm * p.thermalResistanceCPerW;
    const temperature = target + (this.state.trueTemperatureC - target) * Math.exp(-dtSeconds / p.timeConstantSeconds);
    const elapsed = this.state.elapsedSeconds + dtSeconds;
    if (!Number.isFinite(temperature) || !Number.isFinite(elapsed)) throw new Error('Local thermal state overflow');
    this.state = { ...this.state, trueTemperatureC: temperature, elapsedSeconds: elapsed }; return this.exportState();
  }
  observe(quality: TeachingQuality, biasC = 0, measurementConditionsValid = true): { valueC: number | null; quality: TeachingQuality; sourceId: string; interpretation: string } {
    if (!Number.isFinite(biasC) || !['VALID','UNKNOWN','FAILED','STALE'].includes(quality)) throw new Error('Invalid local thermal sensor');
    const effectiveQuality = measurementConditionsValid ? quality : 'UNKNOWN';
    return { valueC: effectiveQuality === 'VALID' ? this.state.trueTemperatureC + biasC : null, quality: effectiveQuality, sourceId: this.profile.sourceId, interpretation: 'Temperature evidence only; compare load, adjacent points and trend. No mechanical root cause inferred.' };
  }
  exportState(): ConnectionThermalState { return { ...this.state }; }
  static restore(profile: ConnectionThermalProfile, state: ConnectionThermalState): ConnectionThermal {
    if (state.profileId !== profile.id || !Number.isFinite(state.elapsedSeconds) || state.elapsedSeconds < 0) throw new Error('Invalid local thermal snapshot');
    const model = new ConnectionThermal(profile, state.trueTemperatureC); model.state = { ...state }; return model;
  }
}
