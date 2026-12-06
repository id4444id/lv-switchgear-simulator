/**
 * LV Switchgear Simulation Core - Main Entry Point
 */

// Export types
export * from './types';

// Export config
export { ConfigLoader } from './config';

// Export state management
export { StateStore, reduce } from './state';

// Export engine components
export { RuleEngine, PowerFlowSolver, ScenarioRunner, LoadManager } from './engine';

// Export models
export { ACB_DRAWOUT, ACB_DRAWOUT_WITH_LOTO, SWITCH_FIXED_ROTARY, ATS_ASCO_BYPASS, DeviceModelManager } from './models';

// Export browser-compatible simulation class
export { BrowserSimulation } from './browser';

// Main simulation class for convenience
import { ConfigLoader } from './config';
import { StateStore } from './state';
import { RuleEngine, PowerFlowSolver, ScenarioRunner, LoadManager } from './engine';
import {
  TopologyConfig,
  RulesConfig,
  LoadsConfig,
  RedundancyConfig,
  LoadSheddingConfig,
  Scenario,
  GlobalState,
  Action,
  ActionResult
} from './types';

export interface SimulationConfig {
  configPath?: string;
}

export class Simulation {
  private configLoader: ConfigLoader;
  private topology: TopologyConfig;
  private rules: RulesConfig;
  private loads: LoadsConfig;
  private redundancy: RedundancyConfig;
  private shedding: LoadSheddingConfig;

  private stateStore: StateStore;
  private ruleEngine: RuleEngine;
  private powerFlowSolver: PowerFlowSolver;
  private loadManager: LoadManager;

  constructor(config: SimulationConfig = {}) {
    const configPath = config.configPath || './config-data';
    this.configLoader = new ConfigLoader(configPath);

    // Load all configurations
    this.topology = this.configLoader.loadTopology();
    this.rules = this.configLoader.loadRules();
    this.loads = this.configLoader.loadLoads();
    this.redundancy = this.configLoader.loadRedundancy();
    this.shedding = this.configLoader.loadSheddingProfiles();

    // Initialize components
    this.stateStore = new StateStore();
    this.stateStore.initFromTopology(this.topology);

    this.ruleEngine = new RuleEngine(this.rules, { topology: this.topology });
    this.powerFlowSolver = new PowerFlowSolver(this.topology);
    this.loadManager = new LoadManager(this.loads, this.redundancy, this.shedding);

    // Calculate initial power flow
    this.recalculatePowerFlow();
  }

  /**
   * Recalculate power flow
   */
  private recalculatePowerFlow(): void {
    const state = this.stateStore.getState();
    const result = this.powerFlowSolver.solve(state);
    const newState = this.powerFlowSolver.updateStateWithPowerFlow(state, result);
    this.stateStore.setState(newState);
  }

  /**
   * Get current state
   */
  getState(): GlobalState {
    return this.stateStore.getState();
  }

  /**
   * Load and create a scenario runner
   */
  createScenarioRunner(scenarioId: string): ScenarioRunner {
    const scenario = this.configLoader.loadScenario(scenarioId);
    return new ScenarioRunner({
      topology: this.topology,
      rules: this.rules,
      scenario
    });
  }

  /**
   * Get load manager
   */
  getLoadManager(): LoadManager {
    return this.loadManager;
  }

  /**
   * Get rule engine
   */
  getRuleEngine(): RuleEngine {
    return this.ruleEngine;
  }

  /**
   * Get power flow solver
   */
  getPowerFlowSolver(): PowerFlowSolver {
    return this.powerFlowSolver;
  }

  /**
   * Get available scenarios
   */
  getAvailableScenarios(): string[] {
    return [
      'S1_T1_MAINT_TO_T2',
      'S2_T4_MAINT_TO_T3',
      'S3_ATS_BACKFEED_BUS3'
    ];
  }

  /**
   * Get topology configuration
   */
  getTopology(): TopologyConfig {
    return this.topology;
  }

  /**
   * Get rules configuration
   */
  getRules(): RulesConfig {
    return this.rules;
  }

  /**
   * Get loads configuration
   */
  getLoads(): LoadsConfig {
    return this.loads;
  }

  /**
   * Get redundancy map
   */
  getRedundancyMap(): RedundancyConfig {
    return this.redundancy;
  }

  /**
   * Get shedding profiles
   */
  getSheddingProfiles(): LoadSheddingConfig {
    return this.shedding;
  }

  /**
   * Print system status
   */
  printStatus(): void {
    const state = this.getState();

    console.log('\n========== System Status ==========');
    console.log('\nNodes:');
    for (const [id, node] of Object.entries(state.nodes)) {
      console.log(`  ${id}: energized=${node.energized}, source=${node.source}${node.conflict ? ' [CONFLICT]' : ''}`);
    }

    console.log('\nBreakers:');
    for (const [id, breaker] of Object.entries(state.breakers)) {
      const loto = breaker.tag_LOTO ? `, LOTO=${breaker.tag_LOTO}` : '';
      console.log(`  ${id}: contact=${breaker.contact}, pos=${breaker.pos}${loto}`);
    }

    console.log('\nSwitches:');
    for (const [id, sw] of Object.entries(state.switches)) {
      console.log(`  ${id}: contact=${sw.contact}`);
    }

    console.log('\nATS:');
    for (const [id, ats] of Object.entries(state.ats)) {
      console.log(`  ${id}: mode=${ats.mode}, source=${ats.selectedSource}`);
      console.log(`    contacts: N=${ats.contacts.NORMAL_CONTACT}, E=${ats.contacts.EMERG_CONTACT}, OUT=${ats.contacts.OUTPUT_ISOLATOR}`);
    }

    console.log('\nSources:');
    console.log(`  UtilityA: ${state.sources.utilityA_ok ? 'OK' : 'LOST'}`);
    console.log(`  UtilityB: ${state.sources.utilityB_ok ? 'OK' : 'LOST'}`);
    console.log(`  Generator: running=${state.gen.running}, ready=${state.gen.ready}`);

    console.log('\n=====================================\n');
  }
}

export default Simulation;

export { diagnosticsForScenario } from './config/ConfigProvider';
export type { DiagnosticConfig, DiagnosticCatalogConfig, DiagnosticEvidenceConfig, MeasurementPointsConfig } from './config/ConfigProvider';
export { validateDiagnosticConfig } from './config/diagnosticValidation';

export { profilesForScenario } from './config/ConfigProvider';

export {requireTeachingMeasurements,requireCaseMaterials} from './config/ConfigProvider';

export {learnerDiagnosticJournal} from './engine/LearnerDiagnosticReport';

export {serviceMapForDiagnosticScenario} from './config/virtualServiceOverrides';

export {planExternalIndicatorRepair} from './engine/ExternalIndicatorRepair';

export * from './public/SupplyObservationProjection';
