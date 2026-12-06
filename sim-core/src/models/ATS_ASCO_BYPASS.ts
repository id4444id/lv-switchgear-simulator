/**
 * ATS_ASCO_BYPASS - ASCO Automatic Transfer Switch with Bypass Handle
 * Implements Break-Before-Make (BBM) logic
 */

import {
  ATSState,
  ATSSelectedSource,
  ATSMode,
  GlobalState
} from '../types';

/** 原子迁移后的权威电气阶段；教学动画不能提前改变这些触点。 */
export type ATSTransferPhase = 'ISOLATED' | 'SOURCE_SELECTED' | 'SUPPLYING';
export function atsTransferPhase(state: ATSState): ATSTransferPhase {
  const normal = state.contacts.NORMAL_CONTACT === 'CLOSED', emergency = state.contacts.EMERG_CONTACT === 'CLOSED';
  if (normal && emergency) throw new Error(`ATS ${state.id} BBM违规：两个输入触点同时闭合`);
  if (!normal && !emergency) return 'ISOLATED';
  return state.contacts.OUTPUT_ISOLATOR === 'CLOSED' ? 'SUPPLYING' : 'SOURCE_SELECTED';
}

export class ATS_ASCO_BYPASS {
  readonly id: string;

  constructor(id: string) {
    this.id = id;
  }

  /**
   * Check if ATS can set source
   */
  canSetSource(
    state: ATSState,
    requestedSource: ATSSelectedSource,
    globalState?: GlobalState
  ): { canDo: boolean; reason?: string } {
    if (!['NONE', 'NORMAL', 'EMERGENCY'].includes(requestedSource)) return { canDo: false, reason: `ATS ${this.id} 选择源非法` };
    const bbm = this.checkBBMConstraint(state);
    if (!bbm.valid) return { canDo: false, reason: bbm.reason };
    // If requesting same source, no change needed
    if (state.selectedSource === requestedSource) {
      return { canDo: true };
    }

    // Check if target source is available (requires global state)
    if (globalState) {
      if (requestedSource === 'NORMAL') {
        // Check BUS4 has power and 4AA4 is closed
        const breaker4AA4 = globalState.breakers['4AA4'];
        const bus4Energized = globalState.nodes['BUS4']?.energized;

        if (!breaker4AA4 || breaker4AA4.contact !== 'CLOSED' || breaker4AA4.pos !== 'CONNECTED') {
          return {
            canDo: false,
            reason: `ATS ${this.id} 切至常用源失败：4AA4 未合闸或未处于工作位`
          };
        }
        if (!bus4Energized) {
          return {
            canDo: false,
            reason: `ATS ${this.id} 切至常用源失败：BUS4 无电`
          };
        }
      } else if (requestedSource === 'EMERGENCY') {
        // Check generator is ready and 3AA8 is closed
        const breaker3AA8 = globalState.breakers['3AA8'];
        const genReady = globalState.gen?.ready;

        if (!genReady) {
          return {
            canDo: false,
            reason: `ATS ${this.id} 切至应急源失败：发电机未就绪`
          };
        }
        if (!breaker3AA8 || breaker3AA8.contact !== 'CLOSED' || breaker3AA8.pos !== 'CONNECTED') {
          return {
            canDo: false,
            reason: `ATS ${this.id} 切至应急源失败：3AA8 未合闸或未处于工作位`
          };
        }
      }
    }

    return { canDo: true };
  }

  /**
   * Check if ATS output can be closed
   */
  canCloseOutput(
    state: ATSState,
    globalState?: GlobalState
  ): { canDo: boolean; reason?: string } {
    if (state.contacts.OUTPUT_ISOLATOR === 'CLOSED') {
      return { canDo: false, reason: `ATS ${this.id} 输出隔离开关已闭合` };
    }

    const bbm = this.checkBBMConstraint(state);
    if (!bbm.valid) return { canDo: false, reason: bbm.reason };
    const selectedContact = state.selectedSource === 'NORMAL' ? state.contacts.NORMAL_CONTACT : state.selectedSource === 'EMERGENCY' ? state.contacts.EMERG_CONTACT : 'OPEN';
    if (state.selectedSource !== 'NONE' && selectedContact !== 'CLOSED') return { canDo: false, reason: `ATS ${this.id} 选择源与实际输入触点不一致，不能闭合输出` };
    // Must have a source selected
    if (state.selectedSource === 'NONE') {
      return { canDo: false, reason: `ATS ${this.id} 未选择电源` };
    }

    // R1 check: 3AA0 must be isolated before ATS can backfeed BUS3
    if (globalState) {
      const breaker3AA0 = globalState.breakers['3AA0'];
      if (breaker3AA0) {
        if (breaker3AA0.contact !== 'OPEN' || breaker3AA0.pos !== 'DISCONNECTED') {
          return {
            canDo: false,
            reason: `ATS ${this.id} 输出前必须先将 3AA0 分闸并摇出（防止并列/倒送）`
          };
        }
      }
    }

    return { canDo: true };
  }

  /**
   * Check if ATS output can be opened
   */
  canOpenOutput(state: ATSState): { canDo: boolean; reason?: string } {
    if (state.contacts.OUTPUT_ISOLATOR === 'OPEN') {
      return { canDo: false, reason: `ATS ${this.id} 输出隔离开关已断开` };
    }
    return { canDo: true };
  }

  /**
   * Check if mode can be changed
   */
  canSetMode(state: ATSState, newMode: ATSMode): { canDo: boolean; reason?: string } {
    if (!['AUTO', 'MANUAL'].includes(newMode)) return { canDo: false, reason: `ATS ${this.id} 模式非法` };
    if (state.mode === newMode) return { canDo: true };
    return { canDo: true };
  }

  /**
   * Check BBM constraint (for internal use)
   * Both NORMAL_CONTACT and EMERG_CONTACT cannot be CLOSED simultaneously
   */
  checkBBMConstraint(state: ATSState): { valid: boolean; reason?: string } {
    if (state.contacts.NORMAL_CONTACT === 'CLOSED' &&
        state.contacts.EMERG_CONTACT === 'CLOSED') {
      return {
        valid: false,
        reason: `ATS ${this.id} BBM违规：常用与应急触点不允许同时闭合`
      };
    }
    return { valid: true };
  }

  /**
   * Get valid actions for current state
   */
  getValidActions(state: ATSState, globalState?: GlobalState): string[] {
    const actions: string[] = [];

    if (this.canSetSource(state, 'NORMAL', globalState).canDo && state.selectedSource !== 'NORMAL') {
      actions.push('ATS_SET_SOURCE:NORMAL');
    }
    if (this.canSetSource(state, 'EMERGENCY', globalState).canDo && state.selectedSource !== 'EMERGENCY') {
      actions.push('ATS_SET_SOURCE:EMERGENCY');
    }
    if (this.canCloseOutput(state, globalState).canDo) {
      actions.push('ATS_CLOSE_OUTPUT');
    }
    if (this.canOpenOutput(state).canDo) {
      actions.push('ATS_OPEN_OUTPUT');
    }
    if (state.mode !== 'AUTO' && this.canSetMode(state, 'AUTO').canDo) {
      actions.push('ATS_SET_MODE:AUTO');
    }
    if (state.mode !== 'MANUAL' && this.canSetMode(state, 'MANUAL').canDo) {
      actions.push('ATS_SET_MODE:MANUAL');
    }

    return actions;
  }

  /**
   * Get state description for logging
   */
  getStateDescription(state: ATSState): string {
    const modeStr = state.mode;
    const sourceStr = state.selectedSource;
    const bypassStr = state.bypassHandle;

    const normalStr = state.contacts.NORMAL_CONTACT === 'CLOSED' ? 'ON' : 'OFF';
    const emergStr = state.contacts.EMERG_CONTACT === 'CLOSED' ? 'ON' : 'OFF';
    const outputStr = state.contacts.OUTPUT_ISOLATOR === 'CLOSED' ? 'ON' : 'OFF';

    return `${this.id}: 模式=${modeStr}, 电源=${sourceStr}, 旁路=${bypassStr}, ` +
           `常用触点=${normalStr}, 应急触点=${emergStr}, 输出隔离=${outputStr}`;
  }

  /**
   * Get current active source type for power flow
   */
  getActiveSource(state: ATSState): 'NORMAL' | 'EMERGENCY' | 'NONE' {
    if (state.selectedSource === 'NORMAL' && state.contacts.NORMAL_CONTACT === 'CLOSED') {
      return 'NORMAL';
    }
    if (state.selectedSource === 'EMERGENCY' && state.contacts.EMERG_CONTACT === 'CLOSED') {
      return 'EMERGENCY';
    }
    return 'NONE';
  }

  /**
   * Check if ATS is providing output (for backfeed detection)
   */
  isProvidingOutput(state: ATSState): boolean {
    return state.contacts.OUTPUT_ISOLATOR === 'CLOSED' &&
           (state.contacts.NORMAL_CONTACT === 'CLOSED' ||
            state.contacts.EMERG_CONTACT === 'CLOSED');
  }
}

export default ATS_ASCO_BYPASS;
