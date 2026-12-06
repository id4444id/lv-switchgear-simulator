import type { Action, GlobalState, PositionState, DeviceBehaviorProfile } from '../types';
import { KeyInterlock } from './KeyInterlock';

/** 统一教学机构规格。数值不是实机标定值；引用见 docs/MT32操作指示对应矩阵.md。 */
export const CABINET_SPEC = {
  version: 'teaching-mechanism/1.0', stageDegrees: 180, engageThreshold: 6,
  chargeStrokes: 4, chargeDragPixels: 100, rackPullPixels: 60, rotationDegreesPerPixel: .8,
  bodyDepth: { CONNECTED: 0, TEST: .10, DISCONNECTED: .24 },
  chargeAngle: .85, keyAngle: Math.PI / 2,
};
/** 逻辑行程仅来自有效profile；视觉尺寸/角度不得参与状态机判定。 */
export interface CabinetMechanismSpec {
  chargeStrokes: number; stageDegrees: number; engageThreshold: number; maxPull: number;
}
export function getCabinetMechanismSpec(profile?: Pick<DeviceBehaviorProfile, 'mechanism'>): CabinetMechanismSpec {
  const config = profile?.mechanism;
  const chargeStrokes = config?.chargeStrokes ?? CABINET_SPEC.chargeStrokes;
  const stageDegrees = config?.rackStageDegrees ?? CABINET_SPEC.stageDegrees;
  const engageThreshold = config?.engageThreshold ?? CABINET_SPEC.engageThreshold;
  if (!Number.isInteger(chargeStrokes) || chargeStrokes <= 0) throw new Error('教学机构chargeStrokes必须为正整数');
  if (!Number.isFinite(stageDegrees) || stageDegrees <= 0) throw new Error('教学机构rackStageDegrees必须为正有限数');
  if (!Number.isFinite(engageThreshold) || engageThreshold <= 0) throw new Error('教学机构engageThreshold必须为正有限数');
  const maxPull = engageThreshold * 10 / 6;
  if (!Number.isFinite(maxPull)) throw new Error('教学机构啮合范围超出有限数值');
  return { chargeStrokes, stageDegrees, engageThreshold, maxPull };
}
export type RackingPhase = 'IDLE' | 'INSERTED' | 'PULLING' | 'ENGAGED' | 'RELEASED' | 'ROTATING' | 'POSITION_STOP';
export interface RackingState {
  visualAngle: number; phase: RackingPhase; handleInserted: boolean; pullMm: number;
  releasePressed: boolean; releasePopOut: boolean; rotationDeg: number;
  rotationDirection: 'CW' | 'CCW' | null; currentPosition: PositionState; targetPosition: PositionState | null;
  toolMotion: 'STORED' | 'INSERTING' | 'INSERTED' | 'RETURNING';
}
export interface CabinetState {
  version: 1; door: boolean; pulled: boolean; pullProgress: number; strokes: number;
  keyId: string; keyStage: 'idle' | 'seated' | 'release'; lockPrepared: boolean;
  racking: RackingState; meterPage: number; auxiliaryPower: boolean; battery: 'OK' | 'LOW' | 'ABSENT';
  indicatorTest: boolean;
}
export type CabinetOperation = 'DOOR_OPEN' | 'DOOR_CLOSE' | 'KEY_SELECT' | 'KEY_ALIGN' | 'KEY_RELEASE' |
  'KEY_CANCEL' | 'LOCK_PREPARE' | 'CANCEL' | 'CHARGE_PULL' | 'CHARGE_RETURN' | 'CHARGE_CANCEL' |
  'RACK_INSERT' | 'RACK_READY' | 'RACK_PULL' | 'RACK_RELEASE' | 'RACK_TURN' | 'RACK_CONFIRM' | 'RACK_ABORT' |
  'RACK_REMOVE' | 'RACK_STOWED' | 'METER_NEXT' | 'METER_PREV' | 'METER_POWER' | 'METER_BATTERY' | 'INDICATOR_TEST';
export interface CabinetControlAction {
  type: 'CABINET_CONTROL'; deviceId: string; commandId?: string; source?: import('../types').ActionSource;
  payload: { operation: CabinetOperation; amount?: number; direction?: 'CW' | 'CCW'; keyId?: string; value?: unknown };
}
export const initialRacking = (pos: PositionState): RackingState => ({ visualAngle: 0, phase: 'IDLE', handleInserted: false,
  pullMm: 0, releasePressed: false, releasePopOut: true, rotationDeg: 0, rotationDirection: null,
  currentPosition: pos, targetPosition: null, toolMotion: 'STORED' });
export function initialCabinet(pos: PositionState = 'CONNECTED'): CabinetState {
  return { version: 1, door: false, pulled: false, pullProgress: 0, strokes: 0, keyId: '', keyStage: 'idle',
    lockPrepared: false, racking: initialRacking(pos), meterPage: 0, auxiliaryPower: false, battery: 'OK', indicatorTest: false };
}
export function cabinetFor(state: GlobalState, id: string): CabinetState {
  return state.cabinets?.[id] ?? initialCabinet(state.breakers[id]?.pos);
}
export function cabinetConstraint(action: Action, state: GlobalState): string | undefined {
  const id = 'breakerId' in action ? action.breakerId : 'deviceId' in action ? action.deviceId : '';
  // 只有抽出式断路器（有抽屉位置）才有柜内机构约束；ATS / 固定旋转开关没有
  if (!state.breakers[id]) return;
  if (action.type === 'CABINET_CONTROL' || (action.source === 'PROTECTION' && action.type === 'BREAKER_TRIP')) return;
  // 机构状态在会话初始化时已建立（B-01）；这里再取一次兜底，避免旧快照缺项时“无约束放行”
  const g = cabinetFor(state, id);
  const type = action.type;
  // 柜门不在此处判定：PUSH ON/OFF 按钮在柜门关闭时也可操作；摇柄、钥匙、储能手柄和
  // 挂牌都走 CABINET_CONTROL，由 planCabinet 强制“先展开教学柜门”，三维柜内界面另做禁用。
  const occupied = g.racking.toolMotion !== 'STORED';
  if (occupied && !['BREAKER_OPEN', 'OPEN', 'RESET_TRIP', 'BREAKER_RESET', 'RESET_PROTECTION'].includes(type)) return '摇柄在孔内或取还途中，请先完成收管';
  if (g.pulled && !['BREAKER_OPEN', 'OPEN'].includes(type)) return '储能手柄未回程，请先完成或取消当前行程';
  if (g.keyStage !== 'idle' && ['CLOSE', 'BREAKER_CLOSE'].includes(type)) return '钥匙尚未回到启用位，禁止合闸';
  // 挂牌准备是一次未完成的锁牌动作：准备中合闸会把操作员置于“正在上锁却已带电”的矛盾状态
  if (g.lockPrepared && ['CLOSE', 'BREAKER_CLOSE'].includes(type)) return '锁牌准备中，请先完成挂牌或取消准备';
  // 钥匙仪式只在“正在进行中”时约束直接命令：
  // 已对位（seated）必须先转到拔出位才能拔；已到拔出位（release）必须先转回启用位才能插。
  // 未进入柜内钥匙仪式时，KEY_INSERT/KEY_REMOVE 仍按 KeyInterlock（钥匙位置 + 分合闸）判定。
  if (type === 'KEY_REMOVE' && g.keyStage === 'seated') return '请先将钥匙转到拔出位';
  if (type === 'KEY_INSERT' && g.keyStage === 'release') return '请先将钥匙转回启用位';
}
const positions: PositionState[] = ['DISCONNECTED', 'TEST', 'CONNECTED'];
export function planCabinet(state: GlobalState, action: CabinetControlAction, spec = getCabinetMechanismSpec()): { next: CabinetState; inner?: Action; error?: string } {
  const { deviceId: id, payload } = action;
  const b = state.breakers[id], next = JSON.parse(JSON.stringify(cabinetFor(state, id))) as CabinetState;
  const fail = (error: string) => ({ next, error });
  if (!b) return fail('该设备不支持抽出式机构');
  if (!payload || typeof payload.operation !== 'string') return fail('缺少机构动作');
  const r = next.racking, op = payload.operation;
  const occupied = r.toolMotion !== 'STORED';
  const key = state.keys[payload.keyId ?? next.keyId] ?? Object.values(state.keys).find(k => k.linkedDevices.includes(id));
  if (op === 'DOOR_OPEN') { next.door = true; return { next }; }
  if (op === 'DOOR_CLOSE') {
    if (occupied || next.pulled || next.keyStage !== 'idle' || next.lockPrepared) return fail('请先收管工具并取消未完成手势');
    next.door = false; next.indicatorTest = false; return { next };
  }
  if (op === 'CANCEL') {
    next.pulled = false; next.pullProgress = 0; next.strokes = 0; next.keyStage = 'idle'; next.lockPrepared = false;
    return { next };
  }
  if (op === 'CHARGE_CANCEL') { next.pulled = false; next.pullProgress = 0; return { next }; }
  if (op === 'INDICATOR_TEST' && payload.value === false) { next.indicatorTest = false; return { next }; }
  if (!next.door) return fail('请先展开教学柜门');
  if (op.startsWith('RACK_')) {
    if (op === 'RACK_STOWED') {
      if (r.toolMotion !== 'RETURNING') return fail('摇柄未在收管途中');
      r.toolMotion = 'STORED'; return { next };
    }
    if (b.contact !== 'OPEN' || b.tag_LOTO === 'ON' || next.pulled || next.keyStage !== 'idle' || next.lockPrepared) return fail('摇架须分闸、解除挂牌并完成当前手势');
    if (op === 'RACK_INSERT') {
      if (occupied) return fail('摇柄已被占用');
      for (const [other, c] of Object.entries(state.cabinets ?? {})) if (other !== id && c.racking.toolMotion !== 'STORED') return fail(`公共教学摇柄仍在 ${other}，请先收管`);
      next.racking = { ...initialRacking(b.pos), phase: 'INSERTED', handleInserted: true, toolMotion: 'INSERTING' }; return { next };
    }
    if (op === 'RACK_READY') {
      if (r.toolMotion !== 'INSERTING') return fail('摇柄未在插入途中');
      r.toolMotion = 'INSERTED'; return { next };
    }
    if (r.toolMotion !== 'INSERTED') return fail('请先等待摇柄插入到位');
    if (op === 'RACK_REMOVE') { next.racking = { ...initialRacking(b.pos), toolMotion: 'RETURNING' }; return { next }; }
    if (op === 'RACK_ABORT') {
      const signed = r.rotationDirection === 'CCW' ? -r.rotationDeg : r.rotationDeg;
      next.racking = { ...initialRacking(b.pos), visualAngle: r.visualAngle - signed, handleInserted: true, toolMotion: 'INSERTED', phase: 'INSERTED' }; return { next };
    }
    if (op === 'RACK_PULL') {
      if (!['INSERTED', 'PULLING', 'ENGAGED'].includes(r.phase)) return fail('当前阶段不能啮合');
      if (!Number.isFinite(payload.amount) || payload.amount! < 0 || payload.amount! > spec.maxPull) return fail('啮合行程必须在教学范围内');
      r.pullMm = payload.amount!; r.phase = r.pullMm >= spec.engageThreshold ? 'ENGAGED' : r.pullMm === 0 ? 'INSERTED' : 'PULLING'; return { next };
    }
    if (op === 'RACK_RELEASE') {
      if (r.phase !== 'ENGAGED') return fail('未啮合，不能按位置释放');
      r.phase = 'RELEASED'; r.releasePressed = true; r.releasePopOut = false; return { next };
    }
    if (op === 'RACK_CONFIRM') {
      if (r.phase !== 'POSITION_STOP') return fail('尚未到档，不能核对');
      next.racking = { ...initialRacking(b.pos), visualAngle: r.visualAngle, phase: 'INSERTED', handleInserted: true, toolMotion: 'INSERTED' }; return { next };
    }
    if (op === 'RACK_TURN') {
      if (!['RELEASED', 'ROTATING'].includes(r.phase)) return fail('请先啮合并按下位置释放');
      if (!['CW','CCW'].includes(payload.direction ?? '') || !Number.isFinite(payload.amount) || payload.amount! <= 0 || payload.amount! > spec.stageDegrees) return fail('转动输入超出教学范围');
      const old = r.rotationDirection === 'CCW' ? -r.rotationDeg : r.rotationDeg;
      const progress = old + (payload.direction === 'CW' ? 1 : -1) * payload.amount!;
      const to = positions[positions.indexOf(b.pos) + (progress > 0 ? 1 : -1)];
      if (!to) return fail('已到机构端点，不能继续越界');
      const bounded = Math.max(-spec.stageDegrees, Math.min(spec.stageDegrees, progress));
      r.visualAngle += bounded - old; r.rotationDeg = Math.abs(bounded); r.rotationDirection = bounded < 0 ? 'CCW' : 'CW'; r.phase = 'ROTATING';
      if (Math.abs(bounded) < spec.stageDegrees) return { next };
      r.phase = 'POSITION_STOP'; r.rotationDeg = 0; r.rotationDirection = null; r.releasePressed = false; r.releasePopOut = true; r.currentPosition = to;
      return { next, inner: { type: bounded > 0 ? 'RACK_IN' : 'RACK_OUT', breakerId: id } };
    }
    return fail('未知摇架动作');
  }
  if (occupied && !['METER_NEXT','METER_PREV','INDICATOR_TEST'].includes(op)) return fail('摇柄尚未收管');
  switch (op) {
    case 'KEY_SELECT':
      if (next.keyStage !== 'idle' || !payload.keyId || !state.keys[payload.keyId]?.linkedDevices.includes(id)) return fail('钥匙与锁芯不匹配');
      next.keyId = payload.keyId; return { next };
    case 'KEY_ALIGN': {
      if (!key || !key.linkedDevices.includes(id) || key.location !== 'OPERATOR') return fail('钥匙不在随身位置或与锁芯不匹配');
      // 错钥匙不改变归属：锁芯已对位另一把钥匙时必须先取消
      if (next.keyId && next.keyId !== key.keyId) return fail(`本机锁芯已对位 ${next.keyId}，请先取消再对位 ${key.keyId}`);
      if (next.keyStage !== 'idle') return fail('钥匙已在启用位或拔出位，请先取消当前对位');
      next.keyId = key.keyId; next.keyStage = 'seated'; return { next };
    }
    case 'KEY_RELEASE': {
      // 竖直转动前先按 KeyInterlock 的真实释放条件判定，避免“先转成功、再拒拔”
      if (next.keyStage !== 'idle') return fail('钥匙当前不在启用位，不能转至拔出位');
      if (!key) return fail('本机未选定钥匙');
      if (next.keyId && key.keyId !== next.keyId) return fail(`钥匙 ${key.keyId} 与本机锁芯 ${next.keyId} 不匹配，归属不变`);
      if (key.location !== id) return fail(`钥匙不在 ${id} 锁芯内，请先插入并就位`);
      if (b.contact !== 'OPEN') return fail('请先分闸');
      const release = new KeyInterlock(key.keyId, key.linkedDevices).canRemoveKey(key, id, state);
      if (!release.canDo) return fail(release.reason ?? '钥匙释放条件不满足');
      next.keyId = key.keyId; next.keyStage = 'release'; return { next };
    }
    case 'KEY_CANCEL': next.keyStage = 'idle'; return { next };
    case 'LOCK_PREPARE':
      if (b.contact !== 'OPEN') return fail('请先分闸');
      // 只有带锁牌附件的设备才有挂牌准备位（tag_LOTO 字段由该设备类型初始化）
      if (b.tag_LOTO === undefined) return fail(`${id} 未配置锁牌附件，不能进入挂牌准备`);
      next.lockPrepared = true; return { next };
    case 'CHARGE_PULL': {
      if (b.spring_energy === 'CHARGED') return fail('弹簧已储能');
      if (!Number.isFinite(payload.amount) || payload.amount! < 0 || payload.amount! > 1) return fail('储能手势须在0至1之间');
      next.pulled = true; next.pullProgress = Math.max(next.pullProgress, payload.amount!); return { next };
    }
    case 'CHARGE_RETURN': {
      const completed = next.pulled && next.pullProgress >= 1;
      next.pulled = false; next.pullProgress = 0;
      if (!completed) return { next };
      next.strokes += 1;
      if (next.strokes < spec.chargeStrokes) return { next };
      next.strokes = 0; return { next, inner: { type: 'BREAKER_CHARGE', breakerId: id } };
    }
    case 'METER_NEXT':
      // 与界面同一口径（H-02）：教学模型里显示供电只来自辅助 24V；无电时翻页不得“假成功”
      if (!next.auxiliaryPower) return fail('无显示供电，仪表不能翻页（请先接通教学辅助电源）');
      next.meterPage = (next.meterPage + 1) % 11; return { next };
    case 'METER_PREV':
      if (!next.auxiliaryPower) return fail('无显示供电，仪表不能翻页（请先接通教学辅助电源）');
      next.meterPage = (next.meterPage + 10) % 11; return { next };
    case 'METER_POWER': next.auxiliaryPower = payload.value === true; return { next };
    case 'METER_BATTERY':
      if (!['OK','LOW','ABSENT'].includes(String(payload.value))) return fail('电池状态无效');
      next.battery = payload.value as CabinetState['battery']; return { next };
    case 'INDICATOR_TEST':
      // 灯检需要显示供电或电池：两者都没有时按下也不应产生“灯亮”的记录
      if (!next.auxiliaryPower && next.battery === 'ABSENT') return fail('无显示供电且未安装电池，指示灯无法点亮，不能灯检');
      next.indicatorTest = payload.value === true; return { next };
    default: return fail('未知机构动作');
  }
}

/** 快照损坏：统一抛出带设备与原因的异常，供上层在替换会话前拦截。 */
function corrupt(id: string, why: string): never {
  throw new Error(`机构快照损坏: ${id}（${why}）`);
}

/**
 * 保存逻辑阶段和已完成次数；重建时把工具对位到其逻辑停点，不恢复旧的异步回调。
 *
 * 校验在替换当前会话之前执行（ScenarioRunner.restoreSnapshot），因此这里必须宁可严格：
 * 非法枚举、非有限数值、缺字段、位置矛盾、钥匙归属矛盾和公共摇柄双重占用都要拒绝，
 * 而不是让坏快照进入运行中的会话。
 */
export function validateCabinets(state: GlobalState, specForDevice?: (id: string) => CabinetMechanismSpec): void {
  const occupied: string[] = [];
  const seatedKeys = new Map<string, string>();
  for (const [id, g] of Object.entries(state.cabinets ?? {})) {
    const spec = specForDevice?.(id) ?? getCabinetMechanismSpec();
    const breaker = state.breakers[id];
    if (!breaker) corrupt(id, '设备不存在');
    if (!g || typeof g !== 'object') corrupt(id, '机构对象缺失');
    if (g.version !== 1) corrupt(id, '版本不支持');
    for (const field of ['door', 'pulled', 'lockPrepared', 'auxiliaryPower', 'indicatorTest'] as const) {
      if (typeof g[field] !== 'boolean') corrupt(id, `${field} 必须为布尔值`);
    }
    if (!['idle', 'seated', 'release'].includes(g.keyStage)) corrupt(id, '钥匙阶段非法');
    if (typeof g.keyId !== 'string') corrupt(id, '钥匙标识必须为字符串');
    if (!Number.isInteger(g.strokes) || g.strokes < 0 || g.strokes >= spec.chargeStrokes) corrupt(id, '储能次数越界');
    if (!Number.isFinite(g.pullProgress) || g.pullProgress < 0 || g.pullProgress > 1) corrupt(id, '储能行程越界');
    if (g.pullProgress > 0 && !g.pulled) corrupt(id, '储能行程与手柄状态矛盾');
    if (!Number.isInteger(g.meterPage) || g.meterPage < 0 || g.meterPage > 10) corrupt(id, '仪表页越界');
    if (!['OK', 'LOW', 'ABSENT'].includes(g.battery)) corrupt(id, '电池状态非法');

    // 钥匙归属：已对位/已到拔出位时必须指向真实存在且适用于本柜的钥匙
    if (g.keyStage !== 'idle') {
      const key = state.keys[g.keyId];
      if (!g.keyId || !key) corrupt(id, '钥匙引用不存在');
      if (!key.linkedDevices.includes(id)) corrupt(id, '钥匙不适用于本柜');
      const previous = seatedKeys.get(g.keyId);
      if (previous) corrupt(id, `钥匙同时占用 ${previous} 与本柜`);
      seatedKeys.set(g.keyId, id);
      if (g.keyStage === 'seated' && key.location !== 'OPERATOR') corrupt(id, '对位中的钥匙不在随身位置');
      if (g.keyStage === 'release' && key.location !== id) corrupt(id, '拔出位钥匙不在本柜锁芯');
    }

    const r = g.racking;
    if (!r || typeof r !== 'object') corrupt(id, '摇架状态缺失');
    for (const field of ['handleInserted', 'releasePressed', 'releasePopOut'] as const) {
      if (typeof r[field] !== 'boolean') corrupt(id, `摇架 ${field} 必须为布尔值`);
    }
    if (!['STORED', 'INSERTING', 'INSERTED', 'RETURNING'].includes(r.toolMotion)) corrupt(id, '摇柄阶段非法');
    if (!['IDLE', 'INSERTED', 'PULLING', 'ENGAGED', 'RELEASED', 'ROTATING', 'POSITION_STOP'].includes(r.phase)) corrupt(id, '摇架阶段非法');
    if (!Number.isFinite(r.visualAngle)) corrupt(id, '可视转角非有限数值');
    if (!Number.isFinite(r.rotationDeg) || r.rotationDeg < 0 || r.rotationDeg >= spec.stageDegrees) corrupt(id, '转动量越界');
    if (![null, 'CW', 'CCW'].includes(r.rotationDirection)) corrupt(id, '转动方向非法');
    if (!Number.isFinite(r.pullMm) || r.pullMm < 0 || r.pullMm > spec.maxPull) corrupt(id, '啮合行程越界');
    if (r.phase === 'ENGAGED' && r.pullMm < spec.engageThreshold) corrupt(id, '已啮合但行程不足');
    if (r.phase === 'INSERTED' && r.pullMm !== 0) corrupt(id, '未啮合却存在啮合行程');
    if (!positions.includes(r.currentPosition)) corrupt(id, '当前位置非法');
    if (r.currentPosition !== breaker.pos) corrupt(id, '摇架位置与断路器位置不一致');
    if (r.targetPosition !== null && !positions.includes(r.targetPosition)) corrupt(id, '目标位置非法');
    if (r.toolMotion === 'STORED' && (r.phase !== 'IDLE' || r.handleInserted)) corrupt(id, '已收管却仍有摇柄在手');
    if (r.toolMotion !== 'STORED') occupied.push(id);
  }
  if (occupied.length > 1) throw new Error('机构快照损坏：公共摇柄存在多个占用者');
}
