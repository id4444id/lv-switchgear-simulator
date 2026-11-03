/**
 * 用户交互模拟测试
 * 模拟真实用户操作场景，测试前端交互逻辑和使用效果
 */

import { test, expect } from '@playwright/test';
import { ConfigLoader } from '../../config';
import { ScenarioRunner } from '../../engine/ScenarioRunner';
import { LoadManager } from '../../engine/LoadManager';
import { BreakerAction, SwitchAction, ATSAction, LOTOAction, GlobalState } from '../../types';

// 模拟前端UI状态
interface UIState {
  currentPanel: string;
  selectedDevice: string | null;
  notifications: Notification[];
  operationHistory: OperationRecord[];
  systemAlerts: Alert[];
}

interface Notification {
  type: 'success' | 'warning' | 'error' | 'info';
  message: string;
  timestamp: number;
}

interface OperationRecord {
  time: string;
  operator: string;
  action: string;
  device: string;
  result: 'success' | 'blocked' | 'failed';
  reason?: string;
}

interface Alert {
  level: 'critical' | 'warning' | 'info';
  title: string;
  description: string;
  affectedDevices: string[];
}

// 模拟前端控制器
class UIController {
  private runner: ScenarioRunner;
  private loadManager: LoadManager;
  private uiState: UIState;
  private operatorName: string = '学员A';

  constructor(runner: ScenarioRunner, loadManager: LoadManager) {
    this.runner = runner;
    this.loadManager = loadManager;
    this.uiState = {
      currentPanel: 'overview',
      selectedDevice: null,
      notifications: [],
      operationHistory: [],
      systemAlerts: []
    };
  }

  // 模拟用户点击设备
  selectDevice(deviceId: string): void {
    this.uiState.selectedDevice = deviceId;
    this.addNotification('info', `已选中设备: ${deviceId}`);
  }

  // 模拟用户执行操作
  executeOperation(action: any): { success: boolean; message: string } {
    const result = this.runner.executeAction(action, 'TRAINEE');

    const record: OperationRecord = {
      time: new Date().toLocaleTimeString(),
      operator: this.operatorName,
      action: action.type,
      device: action.breakerId || action.switchId || action.atsId || 'SYSTEM',
      result: result.success ? 'success' : (result.allowed === false ? 'blocked' : 'failed'),
      reason: result.error
    };
    this.uiState.operationHistory.push(record);

    if (result.success) {
      this.addNotification('success', `操作成功: ${action.type}`);

      // 检查带电状态变化
      if (result.energizedDiff && result.energizedDiff.changes.length > 0) {
        for (const change of result.energizedDiff.changes) {
          if (change.to.energized && !change.from.energized) {
            this.addNotification('warning', `⚡ ${change.nodeId} 已带电`);
          } else if (!change.to.energized && change.from.energized) {
            this.addNotification('info', `${change.nodeId} 已失电`);
          }
        }
      }
    } else if (result.allowed === false) {
      this.addNotification('error', `操作被闭锁: ${result.error}`);
      this.addAlert('warning', '操作被安全规则阻止', result.error || '', [action.breakerId || action.atsId]);
    } else {
      this.addNotification('error', `操作失败: ${result.error}`);
    }

    return {
      success: result.success,
      message: result.error || '操作成功'
    };
  }

  // 添加通知
  private addNotification(type: Notification['type'], message: string): void {
    this.uiState.notifications.push({
      type,
      message,
      timestamp: Date.now()
    });
  }

  // 添加告警
  private addAlert(level: Alert['level'], title: string, description: string, devices: string[]): void {
    this.uiState.systemAlerts.push({
      level,
      title,
      description,
      affectedDevices: devices
    });
  }

  // 获取设备状态显示
  getDeviceDisplay(deviceId: string): {
    status: string;
    color: string;
    canOperate: boolean;
    availableActions: string[];
  } {
    const state = this.runner.getState();

    // 断路器状态
    if (state.breakers[deviceId]) {
      const breaker = state.breakers[deviceId];
      const isEnergized = this.runner.isNodeEnergized(deviceId.replace(/\d+AA\d+/, match => {
        const busNum = match.charAt(0);
        return `BUS${busNum}`;
      }));

      let status = `${breaker.contact} / ${breaker.pos}`;
      if (breaker.tag_LOTO === 'ON') {
        status += ' [LOTO]';
      }

      const color = breaker.contact === 'CLOSED' && breaker.pos === 'CONNECTED'
        ? (isEnergized ? 'green' : 'yellow')
        : 'gray';

      const availableActions: string[] = [];
      if (breaker.contact === 'CLOSED') {
        availableActions.push('BREAKER_OPEN');
      } else {
        if (breaker.pos === 'CONNECTED' && breaker.charged) {
          availableActions.push('BREAKER_CLOSE');
        }
        if (breaker.pos === 'CONNECTED') {
          availableActions.push('BREAKER_RACK_OUT');
        }
        if (breaker.pos === 'DISCONNECTED' && breaker.tag_LOTO !== 'ON') {
          availableActions.push('BREAKER_RACK_IN');
        }
        if (breaker.pos === 'DISCONNECTED') {
          availableActions.push('LOTO_ATTACH', 'LOTO_REMOVE');
        }
      }

      return {
        status,
        color,
        canOperate: breaker.tag_LOTO !== 'ON',
        availableActions
      };
    }

    // ATS 状态
    if (state.ats[deviceId]) {
      const ats = state.ats[deviceId];
      const status = `${ats.mode} / ${ats.selectedSource} / OUT:${ats.contacts.OUTPUT_ISOLATOR}`;

      return {
        status,
        color: ats.contacts.OUTPUT_ISOLATOR === 'CLOSED' ? 'green' : 'gray',
        canOperate: true,
        availableActions: ['ATS_SET_SOURCE', 'ATS_CLOSE_OUTPUT', 'ATS_OPEN_OUTPUT']
      };
    }

    return {
      status: 'UNKNOWN',
      color: 'gray',
      canOperate: false,
      availableActions: []
    };
  }

  // 获取系统概览
  getSystemOverview(): {
    buses: { id: string; energized: boolean; source: string }[];
    criticalAlerts: number;
    operationCount: number;
    score: number;
  } {
    const state = this.runner.getState();
    const buses = ['BUS1', 'BUS2', 'BUS3', 'BUS4'].map(busId => ({
      id: busId,
      energized: state.nodes[busId]?.energized || false,
      source: state.nodes[busId]?.source || 'NONE'
    }));

    return {
      buses,
      criticalAlerts: this.uiState.systemAlerts.filter(a => a.level === 'critical').length,
      operationCount: this.uiState.operationHistory.length,
      score: this.runner.getScore()
    };
  }

  // 获取操作历史
  getOperationHistory(): OperationRecord[] {
    return [...this.uiState.operationHistory];
  }

  // 获取通知列表
  getNotifications(): Notification[] {
    return [...this.uiState.notifications];
  }

  // 获取告警列表
  getAlerts(): Alert[] {
    return [...this.uiState.systemAlerts];
  }

  // 清除通知
  clearNotifications(): void {
    this.uiState.notifications = [];
  }

  // 获取操作提示（脚本提示）
  getOperationHints(): { step: number; text: string }[] {
    return this.runner.getScriptHints();
  }

  // 检查目标完成状态
  checkProgress(): {
    objectives: { id: string; passed: boolean; message?: string }[];
    isComplete: boolean;
    score: number;
  } {
    const objectives = this.runner.checkObjectives();
    return {
      objectives,
      isComplete: this.runner.isComplete(),
      score: this.runner.getScore()
    };
  }
}

test.describe('用户交互模拟测试', () => {
  let configLoader: ConfigLoader;

  test.beforeAll(() => {
    configLoader = new ConfigLoader('./config-data');
  });

  test.describe('场景1：新学员首次操作 - T1检修转供', () => {
    test('完整的用户交互流程', async () => {
      const topology = configLoader.loadTopology();
      const rules = configLoader.loadRules();
      const scenario = configLoader.loadScenario('S1_T1_MAINT_TO_T2');
      const loads = configLoader.loadLoads();
      const redundancy = configLoader.loadRedundancy();
      const shedding = configLoader.loadSheddingProfiles();

      const runner = new ScenarioRunner({ topology, rules, scenario });
      const loadManager = new LoadManager(loads, redundancy, shedding);
      const ui = new UIController(runner, loadManager);

      runner.start();

      // 步骤1：学员查看系统概览
      console.log('\n=== 步骤1: 查看系统概览 ===');
      let overview = ui.getSystemOverview();
      console.log('母线状态:', overview.buses);
      expect(overview.buses.find(b => b.id === 'BUS1')?.energized).toBe(true);
      expect(overview.score).toBe(100);

      // 步骤2：学员查看操作提示
      console.log('\n=== 步骤2: 查看操作提示 ===');
      const hints = ui.getOperationHints();
      console.log('操作提示:', hints.slice(0, 3));
      expect(hints.length).toBeGreaterThan(0);

      // 步骤3：学员选中1AA0准备操作
      console.log('\n=== 步骤3: 选中设备1AA0 ===');
      ui.selectDevice('1AA0');
      const device1AA0 = ui.getDeviceDisplay('1AA0');
      console.log('1AA0状态:', device1AA0);
      expect(device1AA0.status).toContain('CLOSED');
      expect(device1AA0.availableActions).toContain('BREAKER_OPEN');

      // 步骤4：学员分闸1AA0
      console.log('\n=== 步骤4: 分闸1AA0 ===');
      let result = ui.executeOperation({ type: 'BREAKER_OPEN', breakerId: '1AA0' } as BreakerAction);
      console.log('操作结果:', result);
      expect(result.success).toBe(true);

      // 检查BUS1失电通知
      const notifications = ui.getNotifications();
      console.log('通知列表:', notifications.slice(-3));
      expect(notifications.some(n => n.message.includes('BUS1') && n.message.includes('失电'))).toBe(true);

      // 步骤5：学员尝试直接合联络（错误操作）
      console.log('\n=== 步骤5: 尝试错误操作 - 未摇出就合联络 ===');
      result = ui.executeOperation({ type: 'BREAKER_RACK_IN', breakerId: '1AA5' } as BreakerAction);
      // 这里1AA5初始状态可能需要先检查

      // 步骤6：正确流程 - 摇出1AA0
      console.log('\n=== 步骤6: 摇出1AA0 ===');
      result = ui.executeOperation({ type: 'BREAKER_RACK_OUT', breakerId: '1AA0' } as BreakerAction);
      expect(result.success).toBe(true);
      result = ui.executeOperation({ type: 'BREAKER_RACK_OUT', breakerId: '1AA0' } as BreakerAction);
      expect(result.success).toBe(true);

      const device1AA0After = ui.getDeviceDisplay('1AA0');
      console.log('1AA0摇出后状态:', device1AA0After);
      expect(device1AA0After.status).toContain('DISCONNECTED');

      // 步骤7：摇入联络断路器1AA5
      console.log('\n=== 步骤7: 摇入1AA5 ===');
      result = ui.executeOperation({ type: 'BREAKER_RACK_IN', breakerId: '1AA5' } as BreakerAction);
      expect(result.success).toBe(true);
      result = ui.executeOperation({ type: 'BREAKER_RACK_IN', breakerId: '1AA5' } as BreakerAction);
      expect(result.success).toBe(true);

      // 步骤8：储能并合闸1AA5
      console.log('\n=== 步骤8: 储能并合闸1AA5 ===');
      result = ui.executeOperation({ type: 'BREAKER_CHARGE', breakerId: '1AA5' } as BreakerAction);
      expect(result.success).toBe(true);
      result = ui.executeOperation({ type: 'BREAKER_CLOSE', breakerId: '1AA5' } as BreakerAction);
      expect(result.success).toBe(true);

      // 步骤9：合2AA5联络开关
      console.log('\n=== 步骤9: 合2AA5 ===');
      result = ui.executeOperation({ type: 'SWITCH_CLOSE', switchId: '2AA5' } as SwitchAction);
      expect(result.success).toBe(true);

      // 步骤10：验证最终状态
      console.log('\n=== 步骤10: 验证最终状态 ===');
      overview = ui.getSystemOverview();
      console.log('最终母线状态:', overview.buses);
      expect(overview.buses.find(b => b.id === 'BUS1')?.energized).toBe(true);
      expect(overview.buses.find(b => b.id === 'BUS1')?.source).toBe('T2');

      // 检查进度
      const progress = ui.checkProgress();
      console.log('目标完成情况:', progress.objectives);
      console.log('最终得分:', progress.score);

      // 查看完整操作历史
      console.log('\n=== 操作历史 ===');
      const history = ui.getOperationHistory();
      history.forEach(h => {
        console.log(`  ${h.time} | ${h.operator} | ${h.action} | ${h.device} | ${h.result}`);
      });
    });
  });

  test.describe('场景2：学员误操作测试 - 安全闭锁验证', () => {
    test('尝试各种违规操作并验证闭锁提示', async () => {
      const topology = configLoader.loadTopology();
      const rules = configLoader.loadRules();
      const scenario = configLoader.loadScenario('S1_T1_MAINT_TO_T2');
      const loads = configLoader.loadLoads();
      const redundancy = configLoader.loadRedundancy();
      const shedding = configLoader.loadSheddingProfiles();

      const runner = new ScenarioRunner({ topology, rules, scenario });
      const loadManager = new LoadManager(loads, redundancy, shedding);
      const ui = new UIController(runner, loadManager);

      runner.start();

      console.log('\n=== 误操作测试1: 尝试并列运行 ===');
      // 不断开1AA0直接尝试合联络
      ui.executeOperation({ type: 'BREAKER_RACK_IN', breakerId: '1AA5' } as BreakerAction);
      ui.executeOperation({ type: 'BREAKER_RACK_IN', breakerId: '1AA5' } as BreakerAction);
      ui.executeOperation({ type: 'BREAKER_CHARGE', breakerId: '1AA5' } as BreakerAction);

      const result = ui.executeOperation({ type: 'BREAKER_CLOSE', breakerId: '1AA5' } as BreakerAction);
      console.log('并列操作结果:', result);
      expect(result.success).toBe(false);
      expect(result.message).toContain('并列');

      // 检查告警
      const alerts = ui.getAlerts();
      console.log('系统告警:', alerts);
      expect(alerts.length).toBeGreaterThan(0);
      expect(alerts.some(a => a.level === 'warning')).toBe(true);

      // 检查扣分
      const overview = ui.getSystemOverview();
      console.log('当前得分:', overview.score);
      expect(overview.score).toBeLessThan(100);
    });

    test('LOTO挂牌保护测试', async () => {
      const topology = configLoader.loadTopology();
      const rules = configLoader.loadRules();
      const scenario = configLoader.loadScenario('S2_T4_MAINT_TO_T3');
      const loads = configLoader.loadLoads();
      const redundancy = configLoader.loadRedundancy();
      const shedding = configLoader.loadSheddingProfiles();

      const runner = new ScenarioRunner({ topology, rules, scenario });
      const loadManager = new LoadManager(loads, redundancy, shedding);
      const ui = new UIController(runner, loadManager);

      runner.start();

      console.log('\n=== LOTO测试: 尝试操作已挂牌设备 ===');

      // 3AA6在S2场景中有LOTO挂牌
      const device3AA6 = ui.getDeviceDisplay('3AA6');
      console.log('3AA6初始状态:', device3AA6);

      // 尝试摇入已挂牌的3AA6
      const result = ui.executeOperation({ type: 'BREAKER_RACK_IN', breakerId: '3AA6' } as BreakerAction);
      console.log('操作已挂牌设备结果:', result);
      expect(result.success).toBe(false);
      expect(result.message).toContain('挂牌');

      // 正确流程：先摘牌
      console.log('\n=== 正确流程: 先摘牌再操作 ===');
      const removeResult = ui.executeOperation({ type: 'LOTO_REMOVE', breakerId: '3AA6' } as LOTOAction);
      expect(removeResult.success).toBe(true);

      const rackInResult = ui.executeOperation({ type: 'BREAKER_RACK_IN', breakerId: '3AA6' } as BreakerAction);
      expect(rackInResult.success).toBe(true);
    });
  });

  test.describe('场景3：应急操作 - ATS反送BUS3', () => {
    test('完整应急操作流程', async () => {
      const topology = configLoader.loadTopology();
      const rules = configLoader.loadRules();
      const scenario = configLoader.loadScenario('S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3');
      const loads = configLoader.loadLoads();
      const redundancy = configLoader.loadRedundancy();
      const shedding = configLoader.loadSheddingProfiles();

      const runner = new ScenarioRunner({ topology, rules, scenario });
      const loadManager = new LoadManager(loads, redundancy, shedding);
      const ui = new UIController(runner, loadManager);

      runner.start();

      console.log('\n=== 应急场景: 两路市电失电 ===');
      let overview = ui.getSystemOverview();
      console.log('初始状态:', overview.buses);

      // 步骤1：隔离3AA0
      console.log('\n=== 步骤1: 隔离3AA0 ===');
      ui.executeOperation({ type: 'BREAKER_OPEN', breakerId: '3AA0' } as BreakerAction);
      ui.executeOperation({ type: 'BREAKER_RACK_OUT', breakerId: '3AA0' } as BreakerAction);
      ui.executeOperation({ type: 'BREAKER_RACK_OUT', breakerId: '3AA0' } as BreakerAction);

      // 步骤2：投入发电机断路器
      console.log('\n=== 步骤2: 投入发电机断路器3AA8 ===');
      ui.executeOperation({ type: 'BREAKER_RACK_IN', breakerId: '3AA8' } as BreakerAction);
      ui.executeOperation({ type: 'BREAKER_RACK_IN', breakerId: '3AA8' } as BreakerAction);
      ui.executeOperation({ type: 'BREAKER_CHARGE', breakerId: '3AA8' } as BreakerAction);
      ui.executeOperation({ type: 'BREAKER_CLOSE', breakerId: '3AA8' } as BreakerAction);

      // 步骤3：启动发电机
      console.log('\n=== 步骤3: 启动发电机 ===');
      ui.executeOperation({
        type: 'SOURCE_CHANGE',
        payload: { gen: { running: true, ready: true } }
      });

      // 步骤4：切换ATS到应急源
      console.log('\n=== 步骤4: 切换ATS到应急源 ===');
      let result = ui.executeOperation({
        type: 'ATS_SET_SOURCE',
        atsId: '3AA7',
        requestedSource: 'EMERGENCY'
      } as ATSAction);
      expect(result.success).toBe(true);

      // 步骤5：合ATS输出
      console.log('\n=== 步骤5: 合ATS输出 ===');
      result = ui.executeOperation({
        type: 'ATS_CLOSE_OUTPUT',
        atsId: '3AA7'
      } as ATSAction);
      expect(result.success).toBe(true);

      // 验证BUS3带电
      overview = ui.getSystemOverview();
      console.log('ATS反送后状态:', overview.buses);
      expect(overview.buses.find(b => b.id === 'BUS3')?.energized).toBe(true);

      // 检查通知中应有带电警告
      const notifications = ui.getNotifications();
      expect(notifications.some(n => n.message.includes('BUS3') && n.message.includes('带电'))).toBe(true);

      console.log('\n=== 操作历史摘要 ===');
      const history = ui.getOperationHistory();
      console.log(`总操作次数: ${history.length}`);
      console.log(`成功操作: ${history.filter(h => h.result === 'success').length}`);
      console.log(`被阻止操作: ${history.filter(h => h.result === 'blocked').length}`);
    });

    test('R3硬闭锁验证 - 阻止ATS反送时合母联', async () => {
      const topology = configLoader.loadTopology();
      const rules = configLoader.loadRules();
      const scenario = configLoader.loadScenario('S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3');
      const loads = configLoader.loadLoads();
      const redundancy = configLoader.loadRedundancy();
      const shedding = configLoader.loadSheddingProfiles();

      const runner = new ScenarioRunner({ topology, rules, scenario });
      const loadManager = new LoadManager(loads, redundancy, shedding);
      const ui = new UIController(runner, loadManager);

      runner.start();

      // 恢复市电
      ui.executeOperation({
        type: 'SOURCE_CHANGE',
        payload: { utilityA_ok: true, utilityB_ok: true }
      });

      // 设置ATS从BUS4反送BUS3
      ui.executeOperation({ type: 'BREAKER_OPEN', breakerId: '3AA0' } as BreakerAction);
      ui.executeOperation({ type: 'BREAKER_RACK_OUT', breakerId: '3AA0' } as BreakerAction);
      ui.executeOperation({ type: 'BREAKER_RACK_OUT', breakerId: '3AA0' } as BreakerAction);

      ui.executeOperation({ type: 'BREAKER_RACK_IN', breakerId: '4AA4' } as BreakerAction);
      ui.executeOperation({ type: 'BREAKER_RACK_IN', breakerId: '4AA4' } as BreakerAction);
      ui.executeOperation({ type: 'BREAKER_CHARGE', breakerId: '4AA4' } as BreakerAction);
      ui.executeOperation({ type: 'BREAKER_CLOSE', breakerId: '4AA4' } as BreakerAction);

      ui.executeOperation({
        type: 'ATS_SET_SOURCE',
        atsId: '3AA7',
        requestedSource: 'NORMAL'
      } as ATSAction);

      ui.executeOperation({
        type: 'ATS_CLOSE_OUTPUT',
        atsId: '3AA7'
      } as ATSAction);

      console.log('\n=== R3测试: ATS反送时尝试合母联 ===');

      // 移除LOTO
      ui.executeOperation({ type: 'LOTO_REMOVE', breakerId: '3AA6' } as LOTOAction);

      // 尝试摇入母联3AA6 - 应被R3阻止
      const result = ui.executeOperation({ type: 'BREAKER_RACK_IN', breakerId: '3AA6' } as BreakerAction);
      console.log('尝试合母联结果:', result);
      expect(result.success).toBe(false);
      expect(result.message?.includes('R3') || result.message?.includes('闭环')).toBe(true);

      const alerts = ui.getAlerts();
      console.log('告警信息:', alerts.filter(a => a.description.includes('R3') || a.description.includes('闭环')));
    });
  });

  test.describe('场景4：负荷管理交互', () => {
    test('查看负荷分级和冗余状态', async () => {
      const topology = configLoader.loadTopology();
      const rules = configLoader.loadRules();
      const scenario = configLoader.loadScenario('S1_T1_MAINT_TO_T2');
      const loads = configLoader.loadLoads();
      const redundancy = configLoader.loadRedundancy();
      const shedding = configLoader.loadSheddingProfiles();

      const runner = new ScenarioRunner({ topology, rules, scenario });
      const loadManager = new LoadManager(loads, redundancy, shedding);

      runner.start();
      const state = runner.getState();

      console.log('\n=== 负荷分级信息 ===');
      const l0Loads = loadManager.getLoadsByTier('L0');
      const l1Loads = loadManager.getLoadsByTier('L1');
      const l2Loads = loadManager.getLoadsByTier('L2');

      console.log(`L0 (关键负荷): ${l0Loads.length} 个回路`);
      console.log(`L1 (重要负荷): ${l1Loads.length} 个回路`);
      console.log(`L2 (普通负荷): ${l2Loads.length} 个回路`);

      // 验证有负荷数据
      expect(l0Loads.length + l1Loads.length + l2Loads.length).toBeGreaterThan(0);

      console.log('\n=== 冗余对状态 ===');
      const redundancyStatus = loadManager.checkAllRedundancy(state);
      redundancyStatus.forEach(status => {
        console.log(`${status.system}: ${status.status}`);
        console.log(`  主路: ${status.main.panelId}/${status.main.circuitId} - ${status.mainEnergized ? '带电' : '失电'}`);
        console.log(`  备路: ${status.backup.panelId}/${status.backup.circuitId} - ${status.backupEnergized ? '带电' : '失电'}`);
      });

      console.log('\n=== 减载建议 ===');
      const suggestions = loadManager.getSheddingSuggestions('GEN_LIMITED_ESSENTIALS');
      console.log(`建议切除 ${suggestions.length} 个回路:`);
      suggestions.slice(0, 5).forEach(s => {
        console.log(`  - ${s.name} (${s.tier})`);
      });
    });
  });

  test.describe('场景5：计分系统验证', () => {
    test('正确操作得满分', async () => {
      const topology = configLoader.loadTopology();
      const rules = configLoader.loadRules();
      const scenario = configLoader.loadScenario('S1_T1_MAINT_TO_T2');

      const runner = new ScenarioRunner({ topology, rules, scenario });
      runner.start();

      // 完美执行所有操作
      runner.executeAction({ type: 'BREAKER_OPEN', breakerId: '1AA0' } as BreakerAction);
      runner.executeAction({ type: 'BREAKER_RACK_OUT', breakerId: '1AA0' } as BreakerAction);
      runner.executeAction({ type: 'BREAKER_RACK_OUT', breakerId: '1AA0' } as BreakerAction);
      runner.executeAction({ type: 'BREAKER_RACK_IN', breakerId: '1AA5' } as BreakerAction);
      runner.executeAction({ type: 'BREAKER_RACK_IN', breakerId: '1AA5' } as BreakerAction);
      runner.executeAction({ type: 'BREAKER_CHARGE', breakerId: '1AA5' } as BreakerAction);
      runner.executeAction({ type: 'BREAKER_CLOSE', breakerId: '1AA5' } as BreakerAction);
      runner.executeAction({ type: 'SWITCH_CLOSE', switchId: '2AA5' } as SwitchAction);

      const score = runner.getScore();
      const violations = runner.getViolations();

      console.log('最终得分:', score);
      console.log('违规次数:', violations.length);

      expect(violations.length).toBe(0);
      expect(score).toBe(100);
    });

    test('违规操作扣分', async () => {
      const topology = configLoader.loadTopology();
      const rules = configLoader.loadRules();
      const scenario = configLoader.loadScenario('S1_T1_MAINT_TO_T2');

      const runner = new ScenarioRunner({ topology, rules, scenario });
      runner.start();

      const initialScore = runner.getScore();

      // 故意触发违规：尝试并列
      runner.executeAction({ type: 'BREAKER_RACK_IN', breakerId: '1AA5' } as BreakerAction);
      runner.executeAction({ type: 'BREAKER_RACK_IN', breakerId: '1AA5' } as BreakerAction);
      runner.executeAction({ type: 'BREAKER_CHARGE', breakerId: '1AA5' } as BreakerAction);
      runner.executeAction({ type: 'BREAKER_CLOSE', breakerId: '1AA5' } as BreakerAction); // 被阻止

      const finalScore = runner.getScore();
      const violations = runner.getViolations();

      console.log('初始分数:', initialScore);
      console.log('最终分数:', finalScore);
      console.log('违规记录:', violations.map(v => ({
        rule: v.ruleId,
        severity: v.severity
      })));

      expect(violations.length).toBeGreaterThan(0);
      expect(finalScore).toBeLessThan(initialScore);
    });
  });

  test.describe('场景6：状态快照和回滚', () => {
    test('用户撤销操作', async () => {
      const topology = configLoader.loadTopology();
      const rules = configLoader.loadRules();
      const scenario = configLoader.loadScenario('S1_T1_MAINT_TO_T2');

      const runner = new ScenarioRunner({ topology, rules, scenario });
      runner.start();

      // 记录初始状态
      const snapshotId = runner.takeSnapshot();
      console.log('创建快照:', snapshotId);

      // 执行一些操作
      runner.executeAction({ type: 'BREAKER_OPEN', breakerId: '1AA0' } as BreakerAction);
      runner.executeAction({ type: 'BREAKER_RACK_OUT', breakerId: '1AA0' } as BreakerAction);

      // 检查BUS1失电
      expect(runner.isNodeEnergized('BUS1')).toBe(false);
      console.log('操作后BUS1状态: 失电');

      // 用户决定撤销
      const rollbackSuccess = runner.rollback(snapshotId);
      console.log('回滚结果:', rollbackSuccess);

      // 验证恢复到初始状态
      expect(runner.isNodeEnergized('BUS1')).toBe(true);
      console.log('回滚后BUS1状态: 带电');
    });
  });
});
