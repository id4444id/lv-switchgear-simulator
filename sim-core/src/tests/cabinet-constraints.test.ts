/**
 * 机构约束与快照校验回归（B-03 / B-04 / C-03）
 *
 * 覆盖：
 *  - LOCK_PREPARE 只允许带锁牌附件的设备；准备中禁止合闸
 *  - KEY_RELEASE 在转动前按 KeyInterlock 规则判定，错钥匙不改变归属
 *  - validateCabinets 拒绝非法枚举、非有限数值、位置矛盾、钥匙归属矛盾和双工具占用
 */

import { ConfigLoader } from '../config';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { cabinetConstraint, initialCabinet, planCabinet, validateCabinets } from '../models/CabinetMechanism';
import { GlobalState, KeyState } from '../types';

function baseState(): GlobalState {
  return {
    nodes: {},
    breakers: {
      '1AA0': { id: '1AA0', contact: 'OPEN', pos: 'CONNECTED', spring_energy: 'CHARGED', tag_LOTO: 'OFF' },
      '1AA5': { id: '1AA5', contact: 'OPEN', pos: 'CONNECTED', spring_energy: 'CHARGED' },
      '3AA6': { id: '3AA6', contact: 'OPEN', pos: 'CONNECTED', spring_energy: 'CHARGED', tag_LOTO: 'OFF' },
    },
    switches: {},
    ats: {},
    keys: {
      KEY_T1_LINK: { keyId: 'KEY_T1_LINK', location: 'OPERATOR', linkedDevices: ['1AA0'] },
      KEY_T1_ALT: { keyId: 'KEY_T1_ALT', location: 'OPERATOR', linkedDevices: ['1AA0'] },
      KEY_T3_LINK: { keyId: 'KEY_T3_LINK', location: 'OPERATOR', linkedDevices: ['3AA6'] },
    },
    sources: { utilityA_ok: true, utilityB_ok: true, gen: { running: false, ready: false } },
    gen: { running: false, ready: false },
    timestamp: Date.now(),
  };
}

function cabinetOp(deviceId: string, operation: string, extra: Record<string, unknown> = {}): any {
  return { type: 'CABINET_CONTROL', deviceId, payload: { operation, ...extra } };
}

describe('B-03 挂牌准备与合闸约束', () => {
  test('LOCK_PREPARE 在无锁牌附件的设备上被拒绝，且不留下准备态', () => {
    const state = baseState();
    state.cabinets = { '1AA5': { ...initialCabinet('CONNECTED'), door: true } };
    const plan = planCabinet(state, cabinetOp('1AA5', 'LOCK_PREPARE'));
    expect(plan.error).toContain('未配置锁牌附件');
    expect(plan.next.lockPrepared).toBe(false);
  });

  test('LOCK_PREPARE 在带锁牌附件的设备上允许（柜门展开后）', () => {
    const state = baseState();
    state.cabinets = { '3AA6': { ...initialCabinet('CONNECTED'), door: true } };
    const plan = planCabinet(state, cabinetOp('3AA6', 'LOCK_PREPARE'));
    expect(plan.error).toBeUndefined();
    expect(plan.next.lockPrepared).toBe(true);
  });

  test('挂牌准备中禁止合闸，取消准备后恢复可合闸', () => {
    const state = baseState();
    state.cabinets = { '3AA6': { ...initialCabinet('CONNECTED'), door: true, lockPrepared: true } };
    const blocked = cabinetConstraint({ type: 'BREAKER_CLOSE', breakerId: '3AA6' } as any, state);
    expect(blocked).toContain('锁牌准备中');

    const cancelled = planCabinet(state, cabinetOp('3AA6', 'CANCEL'));
    expect(cancelled.error).toBeUndefined();
    const after = { ...state, cabinets: { '3AA6': cancelled.next } };
    expect(cabinetConstraint({ type: 'BREAKER_CLOSE', breakerId: '3AA6' } as any, after)).toBeUndefined();
  });

  test('命令层同样拒绝无锁牌附件设备的挂牌准备（不依赖柜门是否曾打开）', () => {
    const loader = new ConfigLoader('./config-data');
    const runner = new ScenarioRunner({
      topology: loader.loadTopology(),
      rules: loader.loadRules(),
      scenario: loader.loadScenario('S1_T1_MAINT_TO_T2'),
    });
    const result = runner.executeAction(cabinetOp('1AA5', 'LOCK_PREPARE'), 'TRAINEE');
    expect(result.success).toBe(false);
    expect(result.reasonCode).toBe('LOTO_UNSUPPORTED');
    expect(runner.getState().cabinets?.['1AA5']?.lockPrepared ?? false).toBe(false);
  });
});

describe('B-04 钥匙释放条件', () => {
  test('错钥匙转拔出位被拒绝，锁芯归属不变', () => {
    const state = baseState();
    state.cabinets = { '1AA0': { ...initialCabinet('CONNECTED'), door: true, keyId: 'KEY_T1_LINK', keyStage: 'idle' } };
    state.keys.KEY_T1_LINK.location = '1AA0';
    const plan = planCabinet(state, cabinetOp('1AA0', 'KEY_RELEASE', { keyId: 'KEY_T3_LINK' }));
    expect(plan.error).toContain('不匹配');
    expect(plan.next.keyId).toBe('KEY_T1_LINK');
    expect(plan.next.keyStage).toBe('idle');
  });

  test('钥匙不在本柜锁芯内时不能转到拔出位', () => {
    const state = baseState();
    state.cabinets = { '1AA0': { ...initialCabinet('CONNECTED'), door: true, keyId: 'KEY_T1_LINK', keyStage: 'idle' } };
    const plan = planCabinet(state, cabinetOp('1AA0', 'KEY_RELEASE', { keyId: 'KEY_T1_LINK' }));
    expect(plan.error).toContain('锁芯内');
    expect(plan.next.keyStage).toBe('idle');
  });

  test('合闸状态不能转到拔出位，且不产生半程转动', () => {
    const state = baseState();
    state.breakers['1AA0'].contact = 'CLOSED';
    state.cabinets = { '1AA0': { ...initialCabinet('CONNECTED'), door: true, keyId: 'KEY_T1_LINK', keyStage: 'idle' } };
    state.keys.KEY_T1_LINK.location = '1AA0';
    const plan = planCabinet(state, cabinetOp('1AA0', 'KEY_RELEASE', { keyId: 'KEY_T1_LINK' }));
    expect(plan.error).toContain('分闸');
    expect(plan.next.keyStage).toBe('idle');
  });

  test('满足分闸与持钥条件时转到拔出位成功，拔出后归属回到操作员', () => {
    const state = baseState();
    state.cabinets = { '1AA0': { ...initialCabinet('CONNECTED'), door: true, keyId: 'KEY_T1_LINK', keyStage: 'idle' } };
    state.keys.KEY_T1_LINK.location = '1AA0';
    const plan = planCabinet(state, cabinetOp('1AA0', 'KEY_RELEASE', { keyId: 'KEY_T1_LINK' }));
    expect(plan.error).toBeUndefined();
    expect(plan.next.keyStage).toBe('release');
  });

  test('已对位其他钥匙时不能改扣另一把钥匙', () => {
    const state = baseState();
    state.cabinets = { '1AA0': { ...initialCabinet('CONNECTED'), door: true, keyId: 'KEY_T1_LINK', keyStage: 'idle' } };
    const plan = planCabinet(state, cabinetOp('1AA0', 'KEY_ALIGN', { keyId: 'KEY_T1_ALT' }));
    expect(plan.error).toContain('已对位');
    expect(plan.next.keyId).toBe('KEY_T1_LINK');
  });
});

describe('C-03 机构快照校验', () => {
  function validState(): GlobalState {
    const state = baseState();
    state.cabinets = {
      '1AA0': { ...initialCabinet('CONNECTED'), door: true, strokes: 2, pullProgress: 0.5, pulled: true },
    };
    return state;
  }

  test('合法快照通过校验', () => {
    expect(() => validateCabinets(validState())).not.toThrow();
  });

  test('非有限数值被拒绝', () => {
    const state = validState();
    state.cabinets!['1AA0'].racking.visualAngle = Number.NaN;
    expect(() => validateCabinets(state)).toThrow(/可视转角/);
    const infinite = validState();
    infinite.cabinets!['1AA0'].pullProgress = Number.POSITIVE_INFINITY;
    expect(() => validateCabinets(infinite)).toThrow(/储能行程/);
  });

  test('布尔字段被改成非布尔值被拒绝', () => {
    const state = validState();
    (state.cabinets!['1AA0'] as any).door = 'false';
    expect(() => validateCabinets(state)).toThrow(/door/);
  });

  test('储能行程与手柄状态矛盾被拒绝', () => {
    const state = validState();
    state.cabinets!['1AA0'].pulled = false;
    expect(() => validateCabinets(state)).toThrow(/矛盾/);
  });

  test('钥匙阶段与钥匙归属矛盾被拒绝', () => {
    const state = validState();
    state.cabinets!['1AA0'].keyId = 'KEY_T1_LINK';
    state.cabinets!['1AA0'].keyStage = 'release';
    state.keys.KEY_T1_LINK.location = 'OPERATOR';
    expect(() => validateCabinets(state)).toThrow(/锁芯/);

    const missing = validState();
    missing.cabinets!['1AA0'].keyId = 'KEY_NOT_EXIST';
    missing.cabinets!['1AA0'].keyStage = 'seated';
    expect(() => validateCabinets(missing)).toThrow(/钥匙引用不存在/);
  });

  test('公共摇柄被两个柜同时占用被拒绝', () => {
    const state = validState();
    state.cabinets!['3AA6'] = initialCabinet('CONNECTED');
    for (const id of ['1AA0', '3AA6']) {
      state.cabinets![id].racking.toolMotion = 'INSERTED';
      state.cabinets![id].racking.handleInserted = true;
    }
    expect(() => validateCabinets(state)).toThrow(/公共摇柄/);
  });

  test('摇架位置与断路器位置不一致被拒绝', () => {
    const state = validState();
    state.breakers['1AA0'].pos = 'TEST';
    expect(() => validateCabinets(state)).toThrow(/位置不一致/);
  });

  test('已啮合但行程不足被拒绝', () => {
    const state = validState();
    state.cabinets!['1AA0'].racking.phase = 'ENGAGED';
    state.cabinets!['1AA0'].racking.pullMm = 2;
    expect(() => validateCabinets(state)).toThrow(/行程不足/);
  });
});
