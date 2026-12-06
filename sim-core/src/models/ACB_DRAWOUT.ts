/**
 * ACB_DRAWOUT - 抽出式断路器模型（Masterpact MT32 H1 教学配置）
 * I2-03：位置动作表 + 能力参数；拒绝一律携带稳定原因码与约束类别。
 */

import {
  BreakerState,
  BreakerAction,
  ConstraintCategory,
  DeviceCapabilities,
  PositionState
} from '../types';

/** 单一位置具备的操作能力（I2-03a 位置动作表） */
export interface PositionCapabilities {
  manualCharge: boolean;
  manualClose: boolean;
  remote: boolean;
  /** 二次回路接入（控制/信号可用） */
  secondaryEngaged: boolean;
}

/**
 * 位置动作表（教学配置）：
 * - CONNECTED：手动储能/合闸、远方操作、二次接入全部可用；
 * - TEST：手动储能可用，本体合闸仅当配置 closeAtTest；一次回路不接通；
 * - DISCONNECTED：全部不可用。
 */
export const POSITION_ACTION_TABLE: Record<PositionState, PositionCapabilities> = {
  DISCONNECTED: { manualCharge: false, manualClose: false, remote: false, secondaryEngaged: false },
  TEST: { manualCharge: true, manualClose: false, remote: false, secondaryEngaged: true },
  CONNECTED: { manualCharge: true, manualClose: true, remote: true, secondaryEngaged: true }
};

/** 合并配置覆盖（closeAtTest 能力打开 TEST 位本体合闸） */
export function getPositionCapabilities(
  pos: PositionState,
  capabilities?: Partial<DeviceCapabilities>
): PositionCapabilities {
  const base = POSITION_ACTION_TABLE[pos];
  const manualClose = base.manualClose || (pos === 'TEST' && capabilities?.closeAtTest === true);
  return { ...base, manualClose };
}

interface CheckResult {
  canDo: boolean;
  reason?: string;
  reasonCode?: string;
  category?: ConstraintCategory;
}

function reject(reasonCode: string, reason: string, category: ConstraintCategory = 'mechanical'): CheckResult {
  return { canDo: false, reasonCode, reason, category };
}
function allow(): CheckResult {
  return { canDo: true };
}

export class ACB_DRAWOUT {
  readonly id: string;

  constructor(id: string) {
    this.id = id;
  }

  /**
   * Check if breaker can be opened
   * 分闸/脱扣不无条件释能（I2-02a）：OPEN 不改变弹簧状态。
   */
  canOpen(state: BreakerState): CheckResult {
    if (state.contact !== 'OPEN' && state.protection_indication === 'TRIPPED' && state.trip_state !== 'TRIPPED') {
      // 仅指示复位的场景：分闸本身不受影响
      void state;
    }
    return allow();
  }

  /**
   * Check if breaker can be closed（I2-01c/I2-03a：位置动作表 + 就绪条件）
   */
  canClose(state: BreakerState, capabilities?: Partial<DeviceCapabilities>): CheckResult {
    const pos = getPositionCapabilities(state.pos, capabilities);
    if (state.pos === 'DISCONNECTED') {
      return reject('POSITION_DISCONNECTED', `断路器 ${this.id} 处于分离位，无法合闸`);
    }
    if (!pos.manualClose) {
      return reject(
        'CLOSE_AT_TEST_NOT_PERMITTED',
        `断路器 ${this.id} 在试验位不具备本体合闸能力（配置 closeAtTest=false）`
      );
    }
    if (state.trip_state === 'TRIPPED') {
      return reject('TRIPPED_NEEDS_RESET', `断路器 ${this.id} 处于脱扣状态，必须先复位（RESET）后才能合闸`);
    }
    const charged = state.spring_energy === 'CHARGED' || state.charged === true;
    if (!charged) {
      return reject('SPRING_NOT_CHARGED', `断路器 ${this.id} 必须先储能才能合闸`);
    }
    return allow();
  }

  /**
   * Check if breaker can be racked out
   */
  canRackOut(state: BreakerState): CheckResult {
    if (state.contact !== 'OPEN') {
      return reject('RACK_WITH_CONTACT_CLOSED', `断路器 ${this.id} 必须先分闸才能摇出`);
    }
    if (state.pos === 'DISCONNECTED') {
      return reject('ALREADY_AT_POSITION', `断路器 ${this.id} 已处于 DISCONNECTED 位置`);
    }
    return allow();
  }

  /**
   * Check if breaker can be racked in（两段摇进不越级，I2-03b）
   */
  canRackIn(state: BreakerState, _capabilities?: DeviceCapabilities): CheckResult {
    if (state.contact !== 'OPEN') {
      return reject('RACK_WITH_CONTACT_CLOSED', `断路器 ${this.id} 必须先分闸才能摇入`);
    }
    if (state.pos === 'CONNECTED') {
      return reject('ALREADY_AT_POSITION', `断路器 ${this.id} 已处于 CONNECTED 位置`);
    }
    return allow();
  }

  /**
   * Check if breaker can be charged（I2-03a：CONNECTED/TEST 均可手动储能）
   */
  canCharge(state: BreakerState, capabilities?: DeviceCapabilities): CheckResult {
    if (capabilities?.manualCharge === false) {
      return reject('MANUAL_CHARGE_NOT_AVAILABLE', `断路器 ${this.id} 配置不具备手动储能能力`);
    }
    if (state.pos === 'DISCONNECTED') {
      return reject('POSITION_NOT_ALLOWED', `断路器 ${this.id} 必须处于 CONNECTED 或 TEST 位置才能储能`);
    }
    if (state.spring_energy === 'CHARGED' || state.charged === true) {
      return reject('ALREADY_CHARGED', `断路器 ${this.id} 已储能`);
    }
    return allow();
  }

  /**
   * Get valid actions for current state（按位置动作表与能力派生）
   */
  getValidActions(state: BreakerState, capabilities?: DeviceCapabilities): string[] {
    const actions: string[] = [];
    if (state.contact === 'CLOSED' && this.canOpen(state).canDo) actions.push('BREAKER_OPEN');
    if (state.contact === 'OPEN' && this.canClose(state, capabilities).canDo) actions.push('BREAKER_CLOSE');
    if (this.canRackOut(state).canDo) actions.push('BREAKER_RACK_OUT');
    if (this.canRackIn(state).canDo) actions.push('BREAKER_RACK_IN');
    if (this.canCharge(state, capabilities).canDo) actions.push('BREAKER_CHARGE');
    return actions;
  }

  /**
   * Get state description for logging
   */
  getStateDescription(state: BreakerState): string {
    const contactStr = state.contact === 'CLOSED' ? '合闸' : '分闸';
    const posStr = {
      'CONNECTED': '工作位',
      'TEST': '测试位',
      'DISCONNECTED': '分离位'
    }[state.pos];
    const chargedStr = state.spring_energy === 'CHARGED' || state.charged ? '已储能' : '未储能';

    return `${this.id}: ${contactStr}, ${posStr}, ${chargedStr}`;
  }
}

export default ACB_DRAWOUT;
