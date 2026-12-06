/**
 * E-05 重复与快速操作：一次物理操作只执行一次
 *
 *  - 连按两次同一命令，第二次为“无变化”，不重复改变状态、不重复记有效操作
 *  - 快速“分闸→合闸”两次都真实生效，但弹簧只耗能一次、再储能只调度一次
 *  - 再储能完成绝不产生合闸
 */

import { ActionExecutor } from '../engine/ActionExecutor';
import { DeviceModelManager } from '../models/DeviceModelManager';
import { RuleEngine } from '../engine/RuleEngine';
import { PowerFlowSolver } from '../engine/PowerFlowSolver';
import { ConfigLoader } from '../config';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';
import { DeviceProfilesConfig, RulesConfig, TopologyConfig } from '../types';

describe('E-05 重复与快速操作', () => {
  let loader: ConfigLoader;
  let topology: TopologyConfig;
  let rules: RulesConfig;

  const motorProfiles: DeviceProfilesConfig = {
    version: 'test-e05',
    behaviors: [{
      id: 'test-acb-motor', kind: 'ACB_DRAWOUT', version: '1', title: '测试电动再储能断路器', teaching: true,
      capabilities: {
        rackIn: true, rackOut: true, manualCharge: true,
        electricRecharge: true, closeAtTest: true, loto: true, keyInterlock: false
      },
      attachments: [
        { id: 'chargeMotor', installed: true, parameters: {} },
        { id: 'controlPower', installed: true, parameters: { powered: true } }
      ],
      parameters: { electricRechargeMs: 100 }
    }],
    instances: [{ id: '1AA0', profileId: 'test-acb-motor' }],
    legacyTypeMapping: {
      ACB_DRAWOUT: 'test-acb-motor',
      ACB_DRAWOUT_WITH_LOTO: 'test-acb-motor',
      SWITCH_FIXED_ROTARY: 'test-acb-motor',
      ATS_ASCO_BYPASS: 'test-acb-motor'
    }
  };

  beforeAll(() => {
    loader = new ConfigLoader('./config-data');
    topology = loader.loadTopology();
    rules = loader.loadRules();
  });

  function makeRunner(clock: ManualClock): ScenarioRunner {
    return new ScenarioRunner({
      topology, rules, clock, deviceProfiles: motorProfiles,
      scenario: loader.loadScenario('S1_T1_MAINT_TO_T2')
    });
  }

  test('连按两次分闸：第二次为无变化，状态不变', () => {
    const clock = new ManualClock();
    const runner = makeRunner(clock);
    const first = runner.executeAction({ type: 'BREAKER_OPEN', breakerId: '1AA0' });
    expect(first.success).toBe(true);
    const version = (runner.exportSession() as any).stateVersion;

    const second = runner.executeAction({ type: 'BREAKER_OPEN', breakerId: '1AA0' });
    expect(second.success).toBe(true);
    expect(second.noChange).toBe(true);
    expect(runner.getState().breakers['1AA0'].contact).toBe('OPEN');
    // 无变化不推进状态版本
    expect((runner.exportSession() as any).stateVersion).toBe(version);
  });

  test('快速分闸→储能→合闸→再合闸：第二次合闸无变化，弹簧只耗能一次', () => {
    const clock = new ManualClock();
    const runner = makeRunner(clock);
    expect(runner.executeAction({ type: 'BREAKER_OPEN', breakerId: '1AA0' }).success).toBe(true);
    expect(runner.executeAction({ type: 'BREAKER_CHARGE', breakerId: '1AA0' }).success).toBe(true);
    expect(runner.executeAction({ type: 'BREAKER_CLOSE', breakerId: '1AA0' }).success).toBe(true);
    expect(runner.getState().breakers['1AA0'].spring_energy).toBe('DISCHARGED');

    const again = runner.executeAction({ type: 'BREAKER_CLOSE', breakerId: '1AA0' });
    expect(again.success).toBe(true);
    expect(again.noChange).toBe(true);
    expect(runner.getState().breakers['1AA0'].contact).toBe('CLOSED');

    // 只调度了一次再储能：到点后弹簧恢复且不产生第二次合闸
    clock.advance(100);
    expect(runner.getState().breakers['1AA0'].spring_energy).toBe('CHARGED');
    expect(runner.getState().breakers['1AA0'].contact).toBe('CLOSED');
    clock.advance(500);
    expect(runner.getState().breakers['1AA0'].contact).toBe('CLOSED');
  });

  test('未安装附件的专属动作没有可成功的入口（ATS 动作打到断路器上被拒）', () => {
    const clock = new ManualClock();
    const runner = makeRunner(clock);
    const result = runner.executeAction({ type: 'ATS_CLOSE_OUTPUT', atsId: '1AA0' } as any);
    expect(result.success).toBe(false);
    // 设备/动作不匹配时不能改变任何断路器状态
    expect(runner.getState().breakers['1AA0'].contact).toBe('CLOSED');
  });

  test('未实际发生的脱扣不计入脱扣历史（noChange 标记）', () => {
    const clock = new ManualClock();
    const runner = makeRunner(clock);
    expect(runner.executeAction({ type: 'BREAKER_TRIP', breakerId: '1AA0', source: 'PROTECTION' } as any).success).toBe(true);

    // 已分闸时再次脱扣：不改变任何状态，只记一条 noChange
    const again = runner.executeAction({ type: 'BREAKER_TRIP', breakerId: '1AA0', source: 'PROTECTION' } as any);
    expect(again.success).toBe(true);
    expect((again as any).noChange).toBe(true);

    const log = runner.getOperationLog();
    const trips = log.filter(e => e.result === 'ALLOWED' && e.action.type === 'BREAKER_TRIP');
    expect(trips.length).toBe(2);
    expect(trips.filter(e => e.noChange).length).toBe(1);
    // 与界面同一口径：排除 noChange 后只剩一次真实脱扣
    expect(trips.filter(e => !e.noChange).length).toBe(1);
  });
  test('重复commandId的结果、日志、版本与评分一致，跨会话不共享去重', () => {
    const runner = makeRunner(new ManualClock());
    const command = { type: 'BREAKER_OPEN' as const, breakerId: '1AA0', commandId: 'same-id' };
    expect(runner.executeAction(command).status).toBe('COMMITTED');
    const version = runner.exportSession().stateVersion;
    const score = runner.getScore();
    expect(runner.executeAction(command)).toMatchObject({ status: 'DUPLICATE', success: true, allowed: true, noChange: true });
    expect(runner.getOperationLog().slice(-1)[0]).toMatchObject({ result: 'ALLOWED', status: 'DUPLICATE', noChange: true });
    expect(runner.exportSession().stateVersion).toBe(version);
    expect(runner.getScore()).toBe(score);
    const next = makeRunner(new ManualClock());
    expect(next.executeAction(command).status).toBe('COMMITTED');
    runner.stop(); next.stop();
  });

  test('拒绝后同ID可修复前置条件重试，成功后相同ID才去重', () => {
    const runner = makeRunner(new ManualClock());
    const command = { type: 'CABINET_CONTROL' as const, deviceId: '1AA0', commandId: 'retry', payload: { operation: 'CHARGE_PULL' as const, amount: 1 } };
    expect(runner.executeAction(command)).toMatchObject({ status: 'REJECTED', success: false });
    runner.executeAction({ type: 'CABINET_CONTROL', deviceId: '1AA0', payload: { operation: 'DOOR_OPEN' } });
    runner.executeAction({ type: 'BREAKER_OPEN', breakerId: '1AA0' });
    expect(runner.executeAction(command).status).toBe('COMMITTED');
    expect(runner.executeAction(command).status).toBe('DUPLICATE');
    const cancelled = runner.executeAction({ type: 'CABINET_CONTROL', deviceId: '1AA0', payload: { operation: 'CHARGE_CANCEL' } });
    expect(cancelled.status).toBe('CANCELLED');
    expect(runner.getState().cabinets?.['1AA0'].pulled).toBe(false);
    runner.stop();
  });

  test('正式会话24000去重窗口保留256个后续成功ID之前的命令', () => {
    const runner = makeRunner(new ManualClock());
    const command = { type: 'BREAKER_OPEN' as const, breakerId: '1AA0', commandId: 'evicted' };
    runner.executeAction(command);
    for (let i = 0; i < 256; i++) runner.executeAction({ type: 'CABINET_CONTROL', deviceId: '1AA0', commandId: `fifo-${i}`, payload: { operation: 'DOOR_OPEN' } });
    expect(runner.executeAction(command).status).toBe('DUPLICATE');
    runner.stop();
  });

});

test('独立管线显式容量2仍按FIFO淘汰，重入命令重新验证而非永久去重',()=>{
 const loader=new ConfigLoader('./config-data'),bundle=loader.loadBundle('S1_T1_MAINT_TO_T2'),runner=new ScenarioRunner({...bundle,clock:new ManualClock()});
 try{const models=new DeviceModelManager();models.initFromTopology(bundle.topology);const executor=new ActionExecutor({deviceModelManager:models,ruleEngine:new RuleEngine(bundle.rules,{topology:bundle.topology}),powerFlowSolver:new PowerFlowSolver(bundle.topology),dedupeCapacity:2}),state=runner.getState();
 const run=(id:string)=>executor.execute({type:'BREAKER_OPEN',breakerId:'1AA0',commandId:id},state);
 expect(run('first').result.success).toBe(true);expect(run('first').kind).toBe('duplicate-command');expect(run('second').result.success).toBe(true);expect(run('third').result.success).toBe(true);expect(run('first').kind).not.toBe('duplicate-command');
 }finally{runner.stop();}
});
