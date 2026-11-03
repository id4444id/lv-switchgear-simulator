/**
 * Demo Script for S3 Scenario: ATS Backfeed BUS3
 * 两路市电全失 → 油机启动 → ATS反送BUS3 → 市电恢复回切
 */

import { Simulation } from './index';
import { Action, BreakerAction, ATSAction } from './types';

console.log('='.repeat(60));
console.log('S3 场景演示: 两路市电全失 → 油机启动 → ATS反送BUS3');
console.log('='.repeat(60));

// Initialize simulation
const sim = new Simulation({ configPath: './config-data' });

// Create scenario runner
const runner = sim.createScenarioRunner('S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3');

// Print initial state
console.log('\n[初始状态]');
const scenarioInfo = runner.getScenarioInfo();
console.log(`场景: ${scenarioInfo.name}`);
console.log(`ID: ${scenarioInfo.id}`);

// Print script hints
console.log('\n[操作步骤提示]');
for (const hint of runner.getScriptHints()) {
  console.log(`  步骤 ${hint.step}: ${hint.text}`);
}

// Start scenario
console.log('\n[启动场景]');
runner.start();

// Check initial power state
let state = runner.getState();
console.log('\n[初始带电状态]');
console.log(`  BUS1: ${state.nodes['BUS1']?.energized ? '带电' : '失电'} (源: ${state.nodes['BUS1']?.source})`);
console.log(`  BUS2: ${state.nodes['BUS2']?.energized ? '带电' : '失电'} (源: ${state.nodes['BUS2']?.source})`);
console.log(`  BUS3: ${state.nodes['BUS3']?.energized ? '带电' : '失电'} (源: ${state.nodes['BUS3']?.source})`);
console.log(`  BUS4: ${state.nodes['BUS4']?.energized ? '带电' : '失电'} (源: ${state.nodes['BUS4']?.source})`);

// Market power is already lost by T+0 event, all buses should be de-energized
console.log('\n市电已失，所有母线失电...');

// Step 1: 分闸并摇出 3AA0 (为ATS反送创造条件)
console.log('\n' + '='.repeat(40));
console.log('[步骤1] 分闸并摇出 3AA0');
console.log('='.repeat(40));

let result = runner.executeAction({
  type: 'BREAKER_OPEN',
  breakerId: '3AA0'
} as BreakerAction);
console.log(`分闸 3AA0: ${result.success ? '成功' : '失败 - ' + result.error}`);

// Rack out twice (CONNECTED -> TEST -> DISCONNECTED)
result = runner.executeAction({
  type: 'BREAKER_RACK_OUT',
  breakerId: '3AA0'
} as BreakerAction);
console.log(`摇出 3AA0 (到TEST位): ${result.success ? '成功' : '失败 - ' + result.error}`);

result = runner.executeAction({
  type: 'BREAKER_RACK_OUT',
  breakerId: '3AA0'
} as BreakerAction);
console.log(`摇出 3AA0 (到DISCONNECTED): ${result.success ? '成功' : '失败 - ' + result.error}`);

state = runner.getState();
console.log(`  3AA0 当前状态: contact=${state.breakers['3AA0']?.contact}, pos=${state.breakers['3AA0']?.pos}`);

// Step 2: 摇入并合上 3AA8 (发电机应急源进ATS)
console.log('\n' + '='.repeat(40));
console.log('[步骤2] 摇入并合上 3AA8 (发电机→ATS应急输入)');
console.log('='.repeat(40));

// Rack in 3AA8 twice
result = runner.executeAction({
  type: 'BREAKER_RACK_IN',
  breakerId: '3AA8'
} as BreakerAction);
console.log(`摇入 3AA8 (到TEST位): ${result.success ? '成功' : '失败 - ' + result.error}`);

result = runner.executeAction({
  type: 'BREAKER_RACK_IN',
  breakerId: '3AA8'
} as BreakerAction);
console.log(`摇入 3AA8 (到CONNECTED): ${result.success ? '成功' : '失败 - ' + result.error}`);

// Charge and close
result = runner.executeAction({
  type: 'BREAKER_CHARGE',
  breakerId: '3AA8'
} as BreakerAction);
console.log(`储能 3AA8: ${result.success ? '成功' : '失败 - ' + result.error}`);

result = runner.executeAction({
  type: 'BREAKER_CLOSE',
  breakerId: '3AA8'
} as BreakerAction);
console.log(`合闸 3AA8: ${result.success ? '成功' : '失败 - ' + result.error}`);

// Simulate generator ready (in real scenario this comes from GEN_READY event)
console.log('\n[模拟油机启动就绪]');
result = runner.executeAction({
  type: 'SOURCE_CHANGE',
  payload: { gen: { running: true, ready: true } }
});
console.log(`发电机启动: ${result.success ? '成功' : '失败'}`);

// Step 3: ATS切至EMERGENCY
console.log('\n' + '='.repeat(40));
console.log('[步骤3] ATS(3AA7) 切至应急源');
console.log('='.repeat(40));

result = runner.executeAction({
  type: 'ATS_SET_SOURCE',
  atsId: '3AA7',
  requestedSource: 'EMERGENCY'
} as ATSAction);
console.log(`ATS切至EMERGENCY: ${result.success ? '成功' : '失败 - ' + result.error}`);

state = runner.getState();
console.log(`  ATS状态: source=${state.ats['3AA7']?.selectedSource}, EMERG_CONTACT=${state.ats['3AA7']?.contacts.EMERG_CONTACT}`);

// Step 4: 闭合ATS输出，反送BUS3
console.log('\n' + '='.repeat(40));
console.log('[步骤4] 闭合ATS输出隔离开关，反送BUS3');
console.log('='.repeat(40));

result = runner.executeAction({
  type: 'ATS_CLOSE_OUTPUT',
  atsId: '3AA7'
} as ATSAction);
console.log(`闭合ATS输出: ${result.success ? '成功' : '失败 - ' + result.error}`);

// Check BUS3 power state
state = runner.getState();
console.log(`\n[反送后带电状态]`);
console.log(`  BUS3: ${state.nodes['BUS3']?.energized ? '带电' : '失电'} (源: ${state.nodes['BUS3']?.source})`);
console.log(`  ATS输出: ${state.ats['3AA7']?.contacts.OUTPUT_ISOLATOR}`);

// Test R3 hard block - try to close tie breaker (should be blocked)
console.log('\n' + '='.repeat(40));
console.log('[R3闭锁测试] 尝试合上母联（应被阻止）');
console.log('='.repeat(40));

// First need to rack in 3AA6 - but it has LOTO, need to remove first
console.log('\n3AA6 初始有挂牌，先移除挂牌...');
result = runner.executeAction({
  type: 'LOTO_REMOVE',
  breakerId: '3AA6'
});
console.log(`移除挂牌: ${result.success ? '成功' : '失败 - ' + result.error}`);

// Now try to rack in - this should be blocked by R3 because ATS is backfeeding
result = runner.executeAction({
  type: 'BREAKER_RACK_IN',
  breakerId: '3AA6'
} as BreakerAction);
console.log(`尝试摇入 3AA6: ${result.success ? '成功' : '被阻止 - ' + result.error}`);

if (!result.allowed) {
  console.log('  ✓ R3硬闭锁生效！防止ATS反送时形成闭环');
}

// Check violations
const violations = runner.getViolations();
if (violations.length > 0) {
  console.log('\n[规则违规记录]');
  for (const v of violations) {
    console.log(`  ${v.ruleId}: ${v.message}`);
  }
}

// Check objectives
console.log('\n' + '='.repeat(40));
console.log('[目标检查]');
console.log('='.repeat(40));

const objectives = runner.checkObjectives();
for (const obj of objectives) {
  console.log(`  ${obj.id}: ${obj.passed ? '✓ 通过' : '✗ 未通过'} - ${obj.message}`);
}

// Final score
console.log('\n' + '='.repeat(40));
console.log('[最终得分]');
console.log('='.repeat(40));
console.log(`  得分: ${runner.getScore()}/100`);

// Print operation log
console.log('\n' + '='.repeat(40));
console.log('[操作日志]');
console.log('='.repeat(40));

const log = runner.getOperationLog();
for (const entry of log) {
  const actionStr = 'breakerId' in entry.action
    ? `${entry.action.type}(${(entry.action as any).breakerId})`
    : 'atsId' in entry.action
      ? `${entry.action.type}(${(entry.action as any).atsId})`
      : entry.action.type;
  console.log(`  [${entry.result}] ${actionStr}${entry.denyReason ? ' - ' + entry.denyReason : ''}`);
}

console.log('\n' + '='.repeat(60));
console.log('S3 场景演示完成');
console.log('='.repeat(60));
