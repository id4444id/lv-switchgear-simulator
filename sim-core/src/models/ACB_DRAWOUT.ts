/**
 * ACB_DRAWOUT - Drawout Air Circuit Breaker Model
 * Masterpact MT32 H1 type
 */

import {
  BreakerState,
  BreakerAction,
  ActionResult,
  GlobalState
} from '../types';

export class ACB_DRAWOUT {
  readonly id: string;

  constructor(id: string) {
    this.id = id;
  }

  /**
   * Check if breaker can be opened
   */
  canOpen(state: BreakerState): { canDo: boolean; reason?: string } {
    // Always can open
    return { canDo: true };
  }

  /**
   * Check if breaker can be closed
   */
  canClose(state: BreakerState): { canDo: boolean; reason?: string } {
    if (state.pos !== 'CONNECTED') {
      return { canDo: false, reason: `断路器 ${this.id} 必须处于 CONNECTED 位置才能合闸` };
    }
    if (state.trip_state === 'TRIPPED') {
      return { canDo: false, reason: `断路器 ${this.id} 处于脱扣状态，必须先复位（RESET）后才能合闸` };
    }
    if (!state.charged) {
      return { canDo: false, reason: `断路器 ${this.id} 必须先储能才能合闸` };
    }
    return { canDo: true };
  }

  /**
   * Check if breaker can be racked out
   */
  canRackOut(state: BreakerState): { canDo: boolean; reason?: string } {
    if (state.contact !== 'OPEN') {
      return { canDo: false, reason: `断路器 ${this.id} 必须先分闸才能摇出` };
    }
    if (state.pos === 'DISCONNECTED') {
      return { canDo: false, reason: `断路器 ${this.id} 已处于 DISCONNECTED 位置` };
    }
    return { canDo: true };
  }

  /**
   * Check if breaker can be racked in
   */
  canRackIn(state: BreakerState): { canDo: boolean; reason?: string } {
    // 物理约束: 必须分闸才能摇入
    if (state.contact !== 'OPEN') {
      return { canDo: false, reason: `断路器 ${this.id} 必须先分闸才能摇入` };
    }
    if (state.pos === 'CONNECTED') {
      return { canDo: false, reason: `断路器 ${this.id} 已处于 CONNECTED 位置` };
    }
    return { canDo: true };
  }

  /**
   * Check if breaker can be charged
   */
  canCharge(state: BreakerState): { canDo: boolean; reason?: string } {
    if (state.pos !== 'CONNECTED') {
      return { canDo: false, reason: `断路器 ${this.id} 必须处于 CONNECTED 位置才能储能` };
    }
    if (state.charged) {
      return { canDo: false, reason: `断路器 ${this.id} 已经储能` };
    }
    return { canDo: true };
  }

  /**
   * Get valid actions for current state
   */
  getValidActions(state: BreakerState): string[] {
    const actions: string[] = [];

    if (this.canOpen(state).canDo && state.contact === 'CLOSED') {
      actions.push('BREAKER_OPEN');
    }
    if (this.canClose(state).canDo && state.contact === 'OPEN') {
      actions.push('BREAKER_CLOSE');
    }
    if (this.canRackOut(state).canDo) {
      actions.push('BREAKER_RACK_OUT');
    }
    if (this.canRackIn(state).canDo) {
      actions.push('BREAKER_RACK_IN');
    }
    if (this.canCharge(state).canDo) {
      actions.push('BREAKER_CHARGE');
    }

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
    const chargedStr = state.charged ? '已储能' : '未储能';

    return `${this.id}: ${contactStr}, ${posStr}, ${chargedStr}`;
  }
}

export default ACB_DRAWOUT;
