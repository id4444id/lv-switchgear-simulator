import type { ObservationSample, ObservationQuality } from './Diagnostics';
import type { LoadResponseState } from '../models/VoltageLoadResponse';
import type { VoltageRideThroughProfile, PowerQualityTraceProfile } from '../models/PowerQualityTrace';
import type { ThermalProfile, ThermalInput, ThermalSensor, ThermalState } from '../models/TransformerThermal';
import type { ThreePhaseProfile, ThreePhaseInput } from '../models/ThreePhaseTeachingModel';
import type { ConnectionThermalProfile, ConnectionThermalInput, ConnectionThermalState } from '../models/ConnectionThermal';
export interface TeachingVirtualSetting { id: string; label: string; input?: Record<string, unknown>; sensor?: Record<string, unknown> }
export interface TeachingBinding { localDeviceFault?: {active:boolean;component:'restart-controller'}; deviceFaultPointId?:string; responsePointId?: string; settingGroupId?: string; parameterPoints?: {pointId:string;field:string;unit:string|null;nullLabel?:string}[]; virtualSettings?: TeachingVirtualSetting[]; id: string; targetId: string; pointId: string; nodeId: string; /** Isolation constraint only; loadPu/current remain declared virtual settings. */ energizationDeviceId?: string; provenance: 'VIRTUAL_TEACHING_SETTING' }
export type TeachingModelSpec = TeachingBinding & (
  { kind: 'TRACE'; profile: PowerQualityTraceProfile; conditionKeys: string[]; loadResponse?: VoltageRideThroughProfile } |
  { kind: 'TRANSFORMER_THERMAL'; profile: ThermalProfile; initialTemperatureC: number; input: Omit<ThermalInput, 'energized'>; sensor: ThermalSensor } |
  { kind: 'THREE_PHASE'; profile: ThreePhaseProfile; input: ThreePhaseInput; output: 'phaseV' | 'lineV' | 'currentA' | 'neutralCurrentA'; phase?: 0 | 1 | 2 } |
  { kind: 'CONNECTION_THERMAL'; profile: ConnectionThermalProfile; initialTemperatureC: number; input: ConnectionThermalInput; sensor: { quality: ObservationQuality; biasC: number; measurementConditionsValid: boolean } }
);
export interface TeachingMeasurementConfig { version: 1; scenes: { sceneId: string; models: TeachingModelSpec[] }[] }
export interface TeachingMeasurementAdapter { getState(): unknown; /** Milliseconds, owned by SimulationClock. */ getSimTime(): number }
export interface TeachingObservationSample extends ObservationSample { simTime: number }
export interface TeachingMeasurementSnapshot { version: 1; sceneId: string; simTime: number; models: Record<string, ThermalState | ConnectionThermalState>; fingerprints: Record<string, string>; histories: Record<string, TeachingObservationSample[]>; loadResponses?: Record<string, LoadResponseState>; selectedSettings?: Record<string, string>; observationTimes?: Record<string, number[]> }
