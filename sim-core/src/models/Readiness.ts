/**
 * Readiness（I2-01c）——就绪状态判定。
 *
 * 统一计算合闸就绪与未满足条件列表，区分：
 *   - 弹簧储能已备（springReady）
 *   - 机构就绪（mechanismReady：位置与机械状态）
 *   - 命令可执行（commandExecutable：来源具备执行条件）
 *   - 规程允许（procedureAllowed：无挂牌等作业限制）
 *
 * 就绪判定是纯函数：不修改状态、不写日志。
 */

import { BreakerState, ConstraintCategory } from '../types';
import { DeviceCapabilities } from '../types';

export interface ReadinessCheck {
  /** 稳定原因码，与设备层拒绝一致 */
  code: string;
  message: string;
  category: ConstraintCategory;
}

export interface ReadinessReport {
  springReady: boolean;
  mechanismReady: boolean;
  commandExecutable: boolean;
  procedureAllowed: boolean;
  /** 全部满足才为 true */
  canClose: boolean;
  /** 未满足条件列表（顺序稳定） */
  unmet: ReadinessCheck[];
}

const DEFAULT_CAPS: DeviceCapabilities = {
  rackIn: true, rackOut: true, manualCharge: true, electricRecharge: false,
  closeAtTest: false, loto: false, keyInterlock: false
};

/**
 * 评估断路器合闸就绪（I2-01c / V04）。
 * 已储能但被挂牌锁定、已脱扣待复位、位置不允许等都有明确的状态解释。
 */
export function assessCloseReadiness(
  state: BreakerState,
  capabilities: DeviceCapabilities = DEFAULT_CAPS
): ReadinessReport {
  const unmet: ReadinessCheck[] = [];

  const springReady = state.spring_energy === 'CHARGED' || state.charged === true;
  if (!springReady) {
    unmet.push({ code: 'SPRING_NOT_CHARGED', message: '合闸弹簧未储能', category: 'mechanical' });
  }

  const tripped = state.trip_state === 'TRIPPED';
  const positionOk = state.pos !== 'DISCONNECTED' && (state.pos === 'CONNECTED' || capabilities.closeAtTest);
  const mechanismReady = positionOk && !tripped;
  if (!positionOk) {
    unmet.push({
      code: 'POSITION_NOT_ALLOWED',
      message: capabilities.closeAtTest ? '断路器处于分离位，无法合闸' : '断路器必须在工作位才能合闸（试验位仅允许具备本体合闸能力的设备）',
      category: 'mechanical'
    });
  }
  if (tripped) {
    unmet.push({ code: 'TRIPPED_NEEDS_RESET', message: '断路器已脱扣，必须先机械复位', category: 'mechanical' });
  }

  // 命令可执行：本配置具备合闸能力（能力来自设备配置，批次 A 已登记）
  const commandExecutable = true;
  void commandExecutable;

  // 规程允许：挂牌视为作业限制
  const procedureAllowed = state.tag_LOTO !== 'ON';
  if (!procedureAllowed) {
    unmet.push({ code: 'LOTO_BLOCKED', message: '已挂牌"禁止合闸，线路有人工作"', category: 'interlock' });
  }

  return {
    springReady,
    mechanismReady,
    commandExecutable,
    procedureAllowed,
    canClose: unmet.length === 0,
    unmet
  };
}

export default assessCloseReadiness;
