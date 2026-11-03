/**
 * Minimal CLI for lv-switchgear-sim-core
 *
 * Usage:
 *   npm run cli -- runScenario <SCENARIO_ID> [--config <path>] [--fast]
 */
import { ConfigLoader } from './config';
import { ScenarioRunner } from './engine/ScenarioRunner';
import type { Action, ATSAction, BreakerAction, LOTOAction, SwitchAction } from './types';

type CLICommand = 'runScenario' | 'help';

function printHelp(): void {
  // Keep output short and copy-pastable (see ralph-loop COMMANDS section)
  console.log(`Usage:
  npm run cli -- runScenario S1_T1_MAINT_TO_T2
  npm run cli -- runScenario S2_T4_MAINT_TO_T3
  npm run cli -- runScenario S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3

Options:
  --config <path>   Config directory (default: ./config-data)
  --fast            Override scenario timers for quick runs
`);
}

function parseArgs(argv: string[]): { command: CLICommand; scenarioId?: string; configPath: string; fast: boolean } {
  const args = [...argv];
  const command = (args.shift() as CLICommand | undefined) ?? 'help';

  let scenarioId: string | undefined;
  if (command === 'runScenario') {
    scenarioId = args.shift();
  }

  let configPath = './config-data';
  let fast = false;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--config' && args[i + 1]) {
      configPath = args[i + 1];
      i += 1;
      continue;
    }
    if (a === '--fast') {
      fast = true;
    }
  }

  return { command, scenarioId, configPath, fast };
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function mustExec(runner: ScenarioRunner, action: Action, note?: string): void {
  const r = runner.executeAction(action);
  if (!r.success) {
    const label = note ? ` (${note})` : '';
    throw new Error(`Action failed${label}: ${JSON.stringify(action)} error=${r.error || 'UNKNOWN'}`);
  }
}

async function runS1(runner: ScenarioRunner): Promise<void> {
  runner.start();
  // Steps: isolate 1AA0, close tie 1AA5 + 2AA5, verify BUS1 energized
  mustExec(runner, { type: 'BREAKER_OPEN', breakerId: '1AA0' } as BreakerAction, 'open 1AA0');
  mustExec(runner, { type: 'BREAKER_RACK_OUT', breakerId: '1AA0' } as BreakerAction, 'rack out 1AA0 -> TEST');
  mustExec(runner, { type: 'BREAKER_RACK_OUT', breakerId: '1AA0' } as BreakerAction, 'rack out 1AA0 -> DISCONNECTED');
  // Optional: apply LOTO as per script hints
  runner.executeAction({ type: 'LOTO_ATTACH', breakerId: '1AA0' } as LOTOAction);

  mustExec(runner, { type: 'BREAKER_RACK_IN', breakerId: '1AA5' } as BreakerAction, 'rack in 1AA5 -> TEST');
  mustExec(runner, { type: 'BREAKER_RACK_IN', breakerId: '1AA5' } as BreakerAction, 'rack in 1AA5 -> CONNECTED');
  mustExec(runner, { type: 'BREAKER_CHARGE', breakerId: '1AA5' } as BreakerAction, 'charge 1AA5');
  mustExec(runner, { type: 'BREAKER_CLOSE', breakerId: '1AA5' } as BreakerAction, 'close 1AA5');
  mustExec(runner, { type: 'SWITCH_CLOSE', switchId: '2AA5' } as SwitchAction, 'close 2AA5');
}

async function runS2(runner: ScenarioRunner): Promise<void> {
  runner.start();
  // Steps: isolate 4AA0, remove LOTO on 3AA6, close tie 3AA6 + 4AA6, verify BUS4 energized
  mustExec(runner, { type: 'BREAKER_OPEN', breakerId: '4AA0' } as BreakerAction, 'open 4AA0');
  mustExec(runner, { type: 'BREAKER_RACK_OUT', breakerId: '4AA0' } as BreakerAction, 'rack out 4AA0 -> TEST');
  mustExec(runner, { type: 'BREAKER_RACK_OUT', breakerId: '4AA0' } as BreakerAction, 'rack out 4AA0 -> DISCONNECTED');

  // 3AA6 starts with tag_LOTO=ON
  mustExec(runner, { type: 'LOTO_REMOVE', breakerId: '3AA6' } as LOTOAction, 'remove LOTO 3AA6');

  mustExec(runner, { type: 'BREAKER_RACK_IN', breakerId: '3AA6' } as BreakerAction, 'rack in 3AA6 -> TEST');
  mustExec(runner, { type: 'BREAKER_RACK_IN', breakerId: '3AA6' } as BreakerAction, 'rack in 3AA6 -> CONNECTED');
  mustExec(runner, { type: 'BREAKER_CHARGE', breakerId: '3AA6' } as BreakerAction, 'charge 3AA6');
  mustExec(runner, { type: 'BREAKER_CLOSE', breakerId: '3AA6' } as BreakerAction, 'close 3AA6');

  mustExec(runner, { type: 'BREAKER_RACK_IN', breakerId: '4AA6' } as BreakerAction, 'rack in 4AA6 -> TEST');
  mustExec(runner, { type: 'BREAKER_RACK_IN', breakerId: '4AA6' } as BreakerAction, 'rack in 4AA6 -> CONNECTED');
  mustExec(runner, { type: 'BREAKER_CHARGE', breakerId: '4AA6' } as BreakerAction, 'charge 4AA6');
  mustExec(runner, { type: 'BREAKER_CLOSE', breakerId: '4AA6' } as BreakerAction, 'close 4AA6');
}

async function runS3(runner: ScenarioRunner, fast: boolean): Promise<{ bus3Energized: boolean; r3Blocked: boolean }> {
  runner.start();

  // Step 1: Isolate 3AA0 (R1 precondition)
  mustExec(runner, { type: 'BREAKER_OPEN', breakerId: '3AA0' } as BreakerAction, 'open 3AA0');
  mustExec(runner, { type: 'BREAKER_RACK_OUT', breakerId: '3AA0' } as BreakerAction, 'rack out 3AA0 -> TEST');
  mustExec(runner, { type: 'BREAKER_RACK_OUT', breakerId: '3AA0' } as BreakerAction, 'rack out 3AA0 -> DISCONNECTED');

  // Step 2: Put generator breaker 3AA8 in service
  mustExec(runner, { type: 'BREAKER_RACK_IN', breakerId: '3AA8' } as BreakerAction, 'rack in 3AA8 -> TEST');
  mustExec(runner, { type: 'BREAKER_RACK_IN', breakerId: '3AA8' } as BreakerAction, 'rack in 3AA8 -> CONNECTED');
  mustExec(runner, { type: 'BREAKER_CHARGE', breakerId: '3AA8' } as BreakerAction, 'charge 3AA8');
  mustExec(runner, { type: 'BREAKER_CLOSE', breakerId: '3AA8' } as BreakerAction, 'close 3AA8');

  // Wait for GEN_READY event (scheduled by scenario parameter)
  const startWait = Date.now();
  const waitTimeoutMs = fast ? 2000 : 15000;
  while (true) {
    const state = runner.getState();
    if (state.gen.running && state.gen.ready) break;
    if (Date.now() - startWait > waitTimeoutMs) break;
    await sleep(20);
  }

  // Step 3: ATS to EMERGENCY and close output to energize BUS3
  mustExec(runner, { type: 'ATS_SET_SOURCE', atsId: '3AA7', requestedSource: 'EMERGENCY' } as ATSAction, 'ATS_SET_SOURCE EMERGENCY');
  mustExec(runner, { type: 'ATS_CLOSE_OUTPUT', atsId: '3AA7' } as ATSAction, 'ATS_CLOSE_OUTPUT');

  const bus3Energized = runner.isNodeEnergized('BUS3');

  // Step 4: Restore grid and switch ATS to NORMAL backfeed (for R3 reproducibility)
  runner.trigger('GRID_RESTORED');
  // Make NORMAL source path available: rack in & close 4AA4, then set ATS to NORMAL
  mustExec(runner, { type: 'BREAKER_RACK_IN', breakerId: '4AA4' } as BreakerAction, 'rack in 4AA4 -> TEST');
  mustExec(runner, { type: 'BREAKER_RACK_IN', breakerId: '4AA4' } as BreakerAction, 'rack in 4AA4 -> CONNECTED');
  mustExec(runner, { type: 'BREAKER_CHARGE', breakerId: '4AA4' } as BreakerAction, 'charge 4AA4');
  mustExec(runner, { type: 'BREAKER_CLOSE', breakerId: '4AA4' } as BreakerAction, 'close 4AA4');
  mustExec(runner, { type: 'ATS_SET_SOURCE', atsId: '3AA7', requestedSource: 'NORMAL' } as ATSAction, 'ATS_SET_SOURCE NORMAL');

  // R3 test: attempt to rack in 3AA6 (first remove LOTO)
  runner.executeAction({ type: 'LOTO_REMOVE', breakerId: '3AA6' } as LOTOAction);
  const r3Attempt = runner.executeAction({ type: 'BREAKER_RACK_IN', breakerId: '3AA6' } as BreakerAction);
  const r3Blocked = r3Attempt.allowed === false;

  return { bus3Energized, r3Blocked };
}

async function runScenario(scenarioId: string, configPath: string, fast: boolean): Promise<number> {
  const loader = new ConfigLoader(configPath);
  const topology = loader.loadTopology();
  const rules = loader.loadRules();
  const scenario = loader.loadScenario(scenarioId);

  // Optional fast override for timer params (keeps scenario JSON canonical)
  if (fast) {
    if (scenario.parameters.gen_start_delay_ms) scenario.parameters.gen_start_delay_ms = 50;
    if (scenario.parameters.ats_transfer_ms) scenario.parameters.ats_transfer_ms = 50;
    if (scenario.parameters.utility_restore_stable_ms) scenario.parameters.utility_restore_stable_ms = 50;
  }

  console.log(`[CLI] scenario=${scenario.id} config=${configPath} fast=${fast}`);
  console.log(`[CLI] parameters=${JSON.stringify(scenario.parameters)}`);

  const runner = new ScenarioRunner({ topology, rules, scenario });

  try {
    if (scenarioId === 'S1_T1_MAINT_TO_T2') {
      await runS1(runner);
      const ok = runner.isNodeEnergized('BUS1');
      console.log(`[CLI] BUS1 energized=${ok}`);
      return ok ? 0 : 1;
    }
    if (scenarioId === 'S2_T4_MAINT_TO_T3') {
      await runS2(runner);
      const ok = runner.isNodeEnergized('BUS4');
      console.log(`[CLI] BUS4 energized=${ok}`);
      return ok ? 0 : 1;
    }
    if (scenarioId === 'S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3') {
      const { bus3Energized, r3Blocked } = await runS3(runner, fast);
      console.log(`[CLI] BUS3 energized=${bus3Energized}`);
      console.log(`[CLI] R3 blocked=${r3Blocked}`);
      return bus3Energized && r3Blocked ? 0 : 1;
    }

    console.error(`[CLI] Unknown scenario: ${scenarioId}`);
    return 2;
  } finally {
    runner.stop();
  }
}

async function main(): Promise<void> {
  const { command, scenarioId, configPath, fast } = parseArgs(process.argv.slice(2));

  if (command === 'help' || command === '--help' as any) {
    printHelp();
    process.exit(0);
  }

  if (command !== 'runScenario' || !scenarioId) {
    printHelp();
    process.exit(2);
  }

  const code = await runScenario(scenarioId, configPath, fast);
  process.exit(code);
}

main().catch((e) => {
  console.error(`[CLI] fatal: ${e?.message || e}`);
  process.exit(1);
});

