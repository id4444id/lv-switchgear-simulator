/**
 * Demo Script for S1 Scenario: T1 Maintenance to T2 Transfer
 * T1检修/退出 → T2转供BUS1 → 恢复
 */

import { Simulation } from './index';
import { BreakerAction, SwitchAction } from './types';

console.log('='.repeat(60));
console.log('S1 场景演示: T1检修 → T2转供BUS1');
console.log('='.repeat(60));

// Initialize simulation
const sim = new Simulation({ configPath: './config-data' });

// Create scenario runner
const runner = sim.createScenarioRunner('S1_T1_MAINT_TO_T2');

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
console.log(`  1AA0 状态: contact=${state.breakers['1AA0']?.contact}, pos=${state.breakers['1AA0']?.pos}`);
console.log(`  2AA0 状态: contact=${state.breakers['2AA0']?.contact}, pos=${state.breakers['2AA0']?.pos}`);

// Step 1: 分闸 1AA0
console.log('\n' + '='.repeat(40));
console.log('[步骤1] 分闸 1AA0');
console.log('='.repeat(40));

let result = runner.executeAction({
  type: 'BREAKER_OPEN',
  breakerId: '1AA0'
} as BreakerAction);
console.log(`分闸 1AA0: ${result.success ? '成功' : '失败 - ' + result.error}`);

state = runner.getState();
console.log(`  BUS1 当前状态: ${state.nodes['BUS1']?.energized ? '带电' : '失电'}`);

// Step 2: 摇出 1AA0
console.log('\n' + '='.repeat(40));
console.log('[步骤2] 摇出 1AA0');
console.log('='.repeat(40));

result = runner.executeAction({
  type: 'BREAKER_RACK_OUT',
  breakerId: '1AA0'
} as BreakerAction);
console.log(`摇出 1AA0 (到TEST位): ${result.success ? '成功' : '失败 - ' + result.error}`);

result = runner.executeAction({
  type: 'BREAKER_RACK_OUT',
  breakerId: '1AA0'
} as BreakerAction);
console.log(`摇出 1AA0 (到DISCONNECTED): ${result.success ? '成功' : '失败 - ' + result.error}`);

state = runner.getState();
console.log(`  1AA0 当前状态: contact=${state.breakers['1AA0']?.contact}, pos=${state.breakers['1AA0']?.pos}`);

// Step 3: 摇入并合上 1AA5
console.log('\n' + '='.repeat(40));
console.log('[步骤3] 摇入并合上 1AA5 (联络1#侧)');
console.log('='.repeat(40));

result = runner.executeAction({
  type: 'BREAKER_RACK_IN',
  breakerId: '1AA5'
} as BreakerAction);
console.log(`摇入 1AA5 (到TEST位): ${result.success ? '成功' : '失败 - ' + result.error}`);

result = runner.executeAction({
  type: 'BREAKER_RACK_IN',
  breakerId: '1AA5'
} as BreakerAction);
console.log(`摇入 1AA5 (到CONNECTED): ${result.success ? '成功' : '失败 - ' + result.error}`);

result = runner.executeAction({
  type: 'BREAKER_CHARGE',
  breakerId: '1AA5'
} as BreakerAction);
console.log(`储能 1AA5: ${result.success ? '成功' : '失败 - ' + result.error}`);

result = runner.executeAction({
  type: 'BREAKER_CLOSE',
  breakerId: '1AA5'
} as BreakerAction);
console.log(`合闸 1AA5: ${result.success ? '成功' : '失败 - ' + result.error}`);

// Step 4: 合上 2AA5 (旋转手柄)
console.log('\n' + '='.repeat(40));
console.log('[步骤4] 合上 2AA5 (联络2#侧旋转手柄)');
console.log('='.repeat(40));

result = runner.executeAction({
  type: 'SWITCH_CLOSE',
  switchId: '2AA5'
} as SwitchAction);
console.log(`合上 2AA5: ${result.success ? '成功' : '失败 - ' + result.error}`);

// Check power state after transfer
state = runner.getState();
console.log('\n[转供后带电状态]');
console.log(`  BUS1: ${state.nodes['BUS1']?.energized ? '带电' : '失电'} (源: ${state.nodes['BUS1']?.source})`);
console.log(`  BUS2: ${state.nodes['BUS2']?.energized ? '带电' : '失电'} (源: ${state.nodes['BUS2']?.source})`);
console.log(`  LINK_12: ${state.nodes['LINK_12']?.energized ? '带电' : '失电'} (源: ${state.nodes['LINK_12']?.source})`);

// Test G1 block - try to close 1AA0 (should be blocked)
console.log('\n' + '='.repeat(40));
console.log('[G1闭锁测试] 尝试合上 1AA0 (应被阻止，防止并列)');
console.log('='.repeat(40));

// First rack in 1AA0
result = runner.executeAction({
  type: 'BREAKER_RACK_IN',
  breakerId: '1AA0'
} as BreakerAction);
console.log(`摇入 1AA0 (到TEST位): ${result.success ? '成功' : '失败 - ' + result.error}`);

result = runner.executeAction({
  type: 'BREAKER_RACK_IN',
  breakerId: '1AA0'
} as BreakerAction);
console.log(`摇入 1AA0 (到CONNECTED): ${result.success ? '成功' : '失败 - ' + result.error}`);

result = runner.executeAction({
  type: 'BREAKER_CHARGE',
  breakerId: '1AA0'
} as BreakerAction);
console.log(`储能 1AA0: ${result.success ? '成功' : '失败 - ' + result.error}`);

// Note: This should work because 1AA5/2AA5 are closed but 1AA0 is already open
// G1 only blocks closing tie when BOTH 1AA0 and 2AA0 are closed
// To test G1, we would need to have both 1AA0 and 2AA0 closed first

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
    : 'switchId' in entry.action
      ? `${entry.action.type}(${(entry.action as any).switchId})`
      : entry.action.type;
  console.log(`  [${entry.result}] ${actionStr}${entry.denyReason ? ' - ' + entry.denyReason : ''}`);
}

console.log('\n' + '='.repeat(60));
console.log('S1 场景演示完成');
console.log('='.repeat(60));
