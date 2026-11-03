/**
 * SWITCH_FIXED_ROTARY - Fixed Rotary Handle Switch Model
 * No drawer/position mechanism, only contact state
 */

import { FixedRotaryState } from '../types';

export class SWITCH_FIXED_ROTARY {
  readonly id: string;

  constructor(id: string) {
    this.id = id;
  }

  /**
   * Check if switch can be opened
   */
  canOpen(state: FixedRotaryState): { canDo: boolean; reason?: string } {
    if (state.contact === 'OPEN') {
      return { canDo: false, reason: `开关 ${this.id} 已处于分闸状态` };
    }
    return { canDo: true };
  }

  /**
   * Check if switch can be closed
   */
  canClose(state: FixedRotaryState): { canDo: boolean; reason?: string } {
    if (state.contact === 'CLOSED') {
      return { canDo: false, reason: `开关 ${this.id} 已处于合闸状态` };
    }
    return { canDo: true };
  }

  /**
   * Get valid actions for current state
   */
  getValidActions(state: FixedRotaryState): string[] {
    const actions: string[] = [];

    if (this.canOpen(state).canDo) {
      actions.push('SWITCH_OPEN');
    }
    if (this.canClose(state).canDo) {
      actions.push('SWITCH_CLOSE');
    }

    return actions;
  }

  /**
   * Get state description for logging
   */
  getStateDescription(state: FixedRotaryState): string {
    const contactStr = state.contact === 'CLOSED' ? '合闸' : '分闸';
    return `${this.id}: ${contactStr} (固定式旋转开关)`;
  }
}

export default SWITCH_FIXED_ROTARY;
