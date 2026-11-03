/**
 * Demo Script for S2 Scenario: T4 Maintenance to T3 Transfer
 * T4检修/退出 → T3通过母联转供BUS4 → 恢复
 */

import { Simulation } from './index';
import { BreakerAction, LOTOAction } from './types';

console.log('='.repeat(60));
console.log('S2 场景演示: T4检修 → T3转供BUS4');
console.log('='.repeat(60));

// Initialize simulation
const sim = new Simulation({ configPath: './config-data' });

// Create scenario runner
const runner = sim.createScenarioRunner('S2_T4_MAINT_TO_T3');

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
console.log(`  BUS3: ${state.nodes['BUS3']?.energized ? '带电' : '失电'} (源: ${state.nodes['BUS3']?.source})`);
console.log(`  BUS4: ${state.nodes['BUS4']?.energized ? '带电' : '失电'} (源: ${state.nodes['BUS4']?.source})`);
console.log(`  3AA0 状态: contact=${state.breakers['3AA0']?.contact}, pos=${state.breakers['3AA0']?.pos}`);
console.log(`  4AA0 状态: contact=${state.breakers['4AA0']?.contact}, pos=${state.breakers['4AA0']?.pos}`);
console.log(`  3AA6 状态: contact=${state.breakers['3AA6']?.contact}, pos=${state.breakers['3AA6']?.pos}, LOTO=${state.breakers['3AA6']?.tag_LOTO}`);

// Step 1: 分闸 4AA0
console.log('\n' + '='.repeat(40));
console.log('[步骤1] 分闸 4AA0');
console.log('='.repeat(40));

let result = runner.executeAction({
  type: 'BREAKER_OPEN',
  breakerId: '4AA0'
} as BreakerAction);
console.log(`分闸 4AA0: ${result.success ? '成功' : '失败 - ' + result.error}`);

state = runner.getState();
console.log(`  BUS4 当前状态: ${state.nodes['BUS4']?.energized ? '带电' : '失电'}`);

// Step 2: 摇出 4AA0
console.log('\n' + '='.repeat(40));
console.log('[步骤2] 摇出 4AA0');
console.log('='.repeat(40));

result = runner.executeAction({
  type: 'BREAKER_RACK_OUT',
  breakerId: '4AA0'
} as BreakerAction);
console.log(`摇出 4AA0 (到TEST位): ${result.success ? '成功' : '失败 - ' + result.error}`);

result = runner.executeAction({
  type: 'BREAKER_RACK_OUT',
  breakerId: '4AA0'
} as BreakerAction);
console.log(`摇出 4AA0 (到DISCONNECTED): ${result.success ? '成功' : '失败 - ' + result.error}`);

state = runner.getState();
console.log(`  4AA0 当前状态: contact=${state.breakers['4AA0']?.contact}, pos=${state.breakers['4AA0']?.pos}`);

// Test R4 block - try to rack in 3AA6 without removing LOTO
console.log('\n' + '='.repeat(40));
console.log('[R4闭锁测试] 尝试摇入 3AA6 (应被阻止，有挂牌)');
console.log('='.repeat(40));

result = runner.executeAction({
  type: 'BREAKER_RACK_IN',
  breakerId: '3AA6'
} as BreakerAction);
console.log(`尝试摇入 3AA6: ${result.success ? '成功' : '被阻止 - ' + result.error}`);

if (!result.allowed) {
  console.log('  ✓ R4安全闭锁生效！必须先移除挂牌');
}

// Step 3: 移除 3AA6 挂牌
console.log('\n' + '='.repeat(40));
console.log('[步骤3] 移除 3AA6 挂牌');
console.log('='.repeat(40));

result = runner.executeAction({
  type: 'LOTO_REMOVE',
  breakerId: '3AA6'
} as LOTOAction);
console.log(`移除挂牌: ${result.success ? '成功' : '失败 - ' + result.error}`);

state = runner.getState();
console.log(`  3AA6 当前状态: LOTO=${state.breakers['3AA6']?.tag_LOTO}`);

// Step 4: 摇入并合上 3AA6
console.log('\n' + '='.repeat(40));
console.log('[步骤4] 摇入并合上 3AA6 (母联3#侧)');
console.log('='.repeat(40));

result = runner.executeAction({
  type: 'BREAKER_RACK_IN',
  breakerId: '3AA6'
} as BreakerAction);
console.log(`摇入 3AA6 (到TEST位): ${result.success ? '成功' : '失败 - ' + result.error}`);

result = runner.executeAction({
  type: 'BREAKER_RACK_IN',
  breakerId: '3AA6'
} as BreakerAction);
console.log(`摇入 3AA6 (到CONNECTED): ${result.success ? '成功' : '失败 - ' + result.error}`);

result = runner.executeAction({
  type: 'BREAKER_CHARGE',
  breakerId: '3AA6'
} as BreakerAction);
console.log(`储能 3AA6: ${result.success ? '成功' : '失败 - ' + result.error}`);

result = runner.executeAction({
  type: 'BREAKER_CLOSE',
  breakerId: '3AA6'
} as BreakerAction);
console.log(`合闸 3AA6: ${result.success ? '成功' : '失败 - ' + result.error}`);

// Step 5: 摇入并合上 4AA6
console.log('\n' + '='.repeat(40));
console.log('[步骤5] 摇入并合上 4AA6 (母联4#侧)');
console.log('='.repeat(40));

result = runner.executeAction({
  type: 'BREAKER_RACK_IN',
  breakerId: '4AA6'
} as BreakerAction);
console.log(`摇入 4AA6 (到TEST位): ${result.success ? '成功' : '失败 - ' + result.error}`);

result = runner.executeAction({
  type: 'BREAKER_RACK_IN',
  breakerId: '4AA6'
} as BreakerAction);
console.log(`摇入 4AA6 (到CONNECTED): ${result.success ? '成功' : '失败 - ' + result.error}`);

result = runner.executeAction({
  type: 'BREAKER_CHARGE',
  breakerId: '4AA6'
} as BreakerAction);
console.log(`储能 4AA6: ${result.success ? '成功' : '失败 - ' + result.error}`);

result = runner.executeAction({
  type: 'BREAKER_CLOSE',
  breakerId: '4AA6'
} as BreakerAction);
console.log(`合闸 4AA6: ${result.success ? '成功' : '失败 - ' + result.error}`);

// Check power state after transfer
state = runner.getState();
console.log('\n[转供后带电状态]');
console.log(`  BUS3: ${state.nodes['BUS3']?.energized ? '带电' : '失电'} (源: ${state.nodes['BUS3']?.source})`);
console.log(`  BUS4: ${state.nodes['BUS4']?.energized ? '带电' : '失电'} (源: ${state.nodes['BUS4']?.source})`);
console.log(`  LINK_34: ${state.nodes['LINK_34']?.energized ? '带电' : '失电'} (源: ${state.nodes['LINK_34']?.source})`);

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
    : entry.action.type;
  console.log(`  [${entry.result}] ${actionStr}${entry.denyReason ? ' - ' + entry.denyReason : ''}`);
}

console.log('\n' + '='.repeat(60));
console.log('S2 场景演示完成');
console.log('='.repeat(60));
