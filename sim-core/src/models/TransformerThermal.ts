import { TeachingQuality } from './PowerQualityTrace';
export interface ThermalProfile {
  id: string; sourceId: string; provenance: 'VIRTUAL_TEACHING_SETTING';
  ratedRiseC: number; timeConstantSeconds: number; fanCoolingFactor: number;
  maxLoadPu: number; ambientRangeC: [number, number];
  alarmC: number; fanOnC: number; protectionC: number;
}
export interface ThermalState { profileId: string; elapsedSeconds: number; trueTemperatureC: number }
export interface ThermalInput { ambientC: number; loadPu: number; energized: boolean; fanRunning: boolean; ventilationFactor: number }
export interface ThermalSensor { quality: TeachingQuality; biasC: number }
export function validateThermalProfile(p: ThermalProfile): void {
  if (!p.id || !p.sourceId || p.provenance !== 'VIRTUAL_TEACHING_SETTING' || ![p.ratedRiseC,p.timeConstantSeconds,p.fanCoolingFactor,p.maxLoadPu,p.alarmC,p.fanOnC,p.protectionC,...p.ambientRangeC].every(Number.isFinite) || p.ratedRiseC <= 0 || p.timeConstantSeconds <= 0 || p.fanCoolingFactor < 1 || p.maxLoadPu <= 0 || p.ambientRangeC.length !== 2 || p.ambientRangeC[0] >= p.ambientRangeC[1] || p.fanOnC >= p.alarmC || p.alarmC >= p.protectionC) throw new Error('Invalid virtual thermal profile');
}
/** Single lumped temperature, loss proportional to load squared. No manufacturer rating inference. */
export class TransformerThermal {
  private readonly profile: ThermalProfile;
  private state: ThermalState;
  constructor(profile: ThermalProfile, initialTemperatureC: number) {
    validateThermalProfile(profile);
    if (!Number.isFinite(initialTemperatureC)) throw new Error('Invalid initial temperature');
    this.profile = JSON.parse(JSON.stringify(profile));
    this.state = { profileId: profile.id, elapsedSeconds: 0, trueTemperatureC: initialTemperatureC };
  }
  advance(dtSeconds: number, input: ThermalInput): ThermalState {
    const p = this.profile;
    if (!Number.isFinite(dtSeconds) || dtSeconds < 0 || !Number.isFinite(input.ambientC) || input.ambientC < p.ambientRangeC[0] || input.ambientC > p.ambientRangeC[1] || !Number.isFinite(input.loadPu) || input.loadPu < 0 || input.loadPu > p.maxLoadPu || !Number.isFinite(input.ventilationFactor) || input.ventilationFactor <= 0 || input.ventilationFactor > 1 || typeof input.energized !== 'boolean' || typeof input.fanRunning !== 'boolean') throw new Error('Outside thermal teaching envelope');
    if (dtSeconds === 0) return this.exportState();
    const cooling = input.ventilationFactor * (input.fanRunning ? p.fanCoolingFactor : 1);
    const target = input.ambientC + (input.energized ? p.ratedRiseC * input.loadPu ** 2 / cooling : 0);
    const decay = Math.exp(-dtSeconds * cooling / p.timeConstantSeconds);
    const temperature = target + (this.state.trueTemperatureC - target) * decay;
    const elapsed = this.state.elapsedSeconds + dtSeconds;
    if (!Number.isFinite(temperature) || !Number.isFinite(elapsed)) throw new Error('Thermal state overflow');
    this.state = { ...this.state, elapsedSeconds: elapsed, trueTemperatureC: temperature };
    return this.exportState();
  }
  observe(sensor: ThermalSensor): { valueC: number | null; quality: TeachingQuality; sourceId: string } {
    if (!Number.isFinite(sensor.biasC) || !['VALID','UNKNOWN','FAILED','STALE'].includes(sensor.quality)) throw new Error('Invalid sensor');
    return { valueC: sensor.quality === 'VALID' ? this.state.trueTemperatureC + sensor.biasC : null, quality: sensor.quality, sourceId: this.profile.sourceId };
  }
  teachingThresholds(): { alarm: boolean; fanDemand: boolean; protectionDemand: boolean } {
    return { alarm: this.state.trueTemperatureC >= this.profile.alarmC, fanDemand: this.state.trueTemperatureC >= this.profile.fanOnC, protectionDemand: this.state.trueTemperatureC >= this.profile.protectionC };
  }
  exportState(): ThermalState { return { ...this.state }; }
  static restore(profile: ThermalProfile, state: ThermalState): TransformerThermal {
    if (state.profileId !== profile.id || !Number.isFinite(state.elapsedSeconds) || state.elapsedSeconds < 0) throw new Error('Invalid thermal snapshot');
    const model = new TransformerThermal(profile, state.trueTemperatureC); model.state = { ...state }; return model;
  }
}
