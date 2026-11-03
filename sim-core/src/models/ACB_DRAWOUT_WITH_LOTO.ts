/**
 * ACB_DRAWOUT_WITH_LOTO - Drawout Air Circuit Breaker with Lock Out Tag Out support
 * Extended version of ACB_DRAWOUT with LOTO functionality
 */

import {
  BreakerState,
  LOTOAction
} from '../types';
import { ACB_DRAWOUT } from './ACB_DRAWOUT';

export class ACB_DRAWOUT_WITH_LOTO extends ACB_DRAWOUT {
  constructor(id: string) {
    super(id);
  }

  /**
   * Override canRackIn to check LOTO status
   */
  canRackIn(state: BreakerState): { canDo: boolean; reason?: string } {
    // First check parent class conditions
    const parentResult = super.canRackIn(state);
    if (!parentResult.canDo) {
      return parentResult;
    }

    // Check LOTO tag
    if (state.tag_LOTO === 'ON') {
      return {
        canDo: false,
        reason: `断路器 ${this.id} 已挂牌"禁止合闸"，请先移除挂牌`
      };
    }

    return { canDo: true };
  }

  /**
   * Override canClose to check LOTO status
   */
  canClose(state: BreakerState): { canDo: boolean; reason?: string } {
    // First check parent class conditions
    const parentResult = super.canClose(state);
    if (!parentResult.canDo) {
      return parentResult;
    }

    // Check LOTO tag
    if (state.tag_LOTO === 'ON') {
      return {
        canDo: false,
        reason: `断路器 ${this.id} 已挂牌"禁止合闸"，请先移除挂牌`
      };
    }

    return { canDo: true };
  }

  /**
   * Check if LOTO tag can be attached
   */
  canAttachLOTO(state: BreakerState): { canDo: boolean; reason?: string } {
    if (state.contact !== 'OPEN') {
      return {
        canDo: false,
        reason: `断路器 ${this.id} 必须处于分闸状态才能挂牌`
      };
    }
    if (state.pos !== 'DISCONNECTED') {
      return {
        canDo: false,
        reason: `断路器 ${this.id} 必须处于分离位才能挂牌`
      };
    }
    if (state.tag_LOTO === 'ON') {
      return {
        canDo: false,
        reason: `断路器 ${this.id} 已经挂牌`
      };
    }
    return { canDo: true };
  }

  /**
   * Check if LOTO tag can be removed
   */
  canRemoveLOTO(state: BreakerState): { canDo: boolean; reason?: string } {
    if (state.tag_LOTO !== 'ON') {
      return {
        canDo: false,
        reason: `断路器 ${this.id} 未挂牌`
      };
    }
    return { canDo: true };
  }

  /**
   * Get valid actions for current state (extended with LOTO actions)
   */
  getValidActions(state: BreakerState): string[] {
    const actions = super.getValidActions(state);

    if (this.canAttachLOTO(state).canDo) {
      actions.push('LOTO_ATTACH');
    }
    if (this.canRemoveLOTO(state).canDo) {
      actions.push('LOTO_REMOVE');
    }

    return actions;
  }

  /**
   * Get state description for logging (extended with LOTO status)
   */
  getStateDescription(state: BreakerState): string {
    const baseDesc = super.getStateDescription(state);
    const lotoStr = state.tag_LOTO === 'ON' ? ', 已挂牌' : '';
    return baseDesc + lotoStr;
  }
}

export default ACB_DRAWOUT_WITH_LOTO;
