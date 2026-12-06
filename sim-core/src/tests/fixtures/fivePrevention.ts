import { readFileSync } from 'fs';
import { ConfigLoader } from '../../config/ConfigLoader';
import { StateStore } from '../../state/StateStore';
import type { EnabledSafetyState, FivePreventionConfig, SafetyEvaluationContext, ScenarioFivePrevention } from '../../types/FivePrevention';

/** 纯判定夹具读取正式定义；后续纵向用例必须走正式动作，不能把这些装配当用户步骤。 */
export function safetyFixture() {
  const loader = new ConfigLoader('./config-data'), topology = loader.loadTopology();
  const definition = JSON.parse(readFileSync('./config-data/five-prevention.json', 'utf8')) as FivePreventionConfig;
  // 聚焦基础判定的夹具明确采用各柜独立支路；官方课程专项始终加载完整耦合包。
  const owner = (terminalId: string) => definition.devices.find(device => device.regionIds.includes(definition.terminals.find(terminal => terminal.id === terminalId)?.regionId ?? ''))?.id;
  definition.couplingEdges = definition.couplingEdges.filter(edge => owner(edge.fromTerminalId) === owner(edge.toTerminalId));
  const store = new StateStore(); store.initFromTopology(topology); store.applyScenarioState(loader.loadScenario('S1_T1_MAINT_TO_T2').initState); store.initCabinets();
  const state = store.getState();
  const safety: EnabledSafetyState = {
    enabled: true, definitionVersion: definition.version, configDigest: 'a'.repeat(64),
    regions: Object.fromEntries(definition.regions.map(region => [region.id, { revision: 0 }])),
    isolationDevices: Object.fromEntries(definition.isolationDevices.map(device => [device.id, { id: device.id, position: 'OPEN', auxiliaryPosition: 'OPEN', jammed: false, revision: 0 }])),
    earthingDevices: Object.fromEntries(definition.earthingDevices.map(device => [device.id, { id: device.id, position: 'OPEN', auxiliaryPosition: 'OPEN', revision: 0, jammed:false, ...(device.handleRequired?{handle:'STOWED',handleOwnerId:null}:{}) }])),
    portableEarths: Object.fromEntries(definition.portableEarths.map(tool => [tool.id, { id: tool.id, groundEnd: 'DISCONNECTED', conductors: Object.fromEntries(tool.phases.map(phase => [phase, { state: 'DISCONNECTED' }])), ownerId: null, workId: null, revision: 0 }])),
    compartments: Object.fromEntries(definition.compartments.map(compartment => [compartment.id, { id: compartment.id, door: 'CLOSED', locked: true, occupantIds: [], ...(compartment.shutterRequired ? { shutter: 'CLOSED' as const } : {}), revision: 0 }])),
    keys: Object.fromEntries(definition.keys.map(key => [key.id, { id: key.id, location: key.initialLocation, position: 'RELEASED', lost: false, revision: 0 }])),
    voltageTools: Object.fromEntries(definition.voltageTools.map(tool => [tool.id, { id: tool.id, condition: 'SERVICEABLE', ownerId: null, regionId: null, preCheck: 'NOT_DONE', postCheck: 'NOT_DONE', revision: 0 }])),
    observations: {}, voltageTests: {}, verifications: {}, permits: {}, faults: {}, incidents: [], pendingTasks: []
  };
  state.safety = safety;
  const { isolationDevices, earthingDevices, portableEarths, compartments, keys, voltageTools } = safety;
  const scope: ScenarioFivePrevention = { enabled: true, deviceIds: definition.devices.map(device => device.id), regionIds: definition.regions.map(region => region.id), permitMode: 'FREE', initialState: { isolationDevices, earthingDevices, portableEarths, compartments, keys, voltageTools } };
  const context: SafetyEvaluationContext = { simNow: 100, operator: 'TRAINEE', actorId: 'trainee-a', mode: 'practice', configDigest: safety.configDigest, inputKind: 'CONTROLLABLE_COMMAND' };
  return { definition, topology, state, safety, scope, context };
}
