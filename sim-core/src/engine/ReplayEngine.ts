/**
 * ReplayEngine（I6-03）——确定性重放。
 *
 * 重放输入 = 初始状态 + 配置版本 + 外部命令序列（含时间推进与外部故障）。
 * 在独立重放会话中重建状态并对照最终摘要：
 * - 不触发实时计时（ManualClock 手动推进）、不写持久化、不提交新成绩；
 * - 派生事件（内核内部产生）不重复作为外部命令投喂；
 * - 配置缺失、事件断序或结果不一致时明确失败位置。
 */

import { ConfigLoader } from '../config';
import { ScenarioRunner } from './ScenarioRunner';
import { ManualClock } from './SimulationClock';
import { Action, GlobalState, TopologyConfig, RulesConfig } from '../types';

/** 重放输入中的一步 */
export interface ReplayStep {
  /** 仿真时钟推进毫秒（0 = 不推进） */
  advanceMs?: number;
  /** 外部命令（学员/教员/系统入口产生的外部输入） */
  action?: Action;
}

export interface ReplayInput {
  scenarioId: string;
  configVersion: string;
  /** 重放种子（当前内核无随机行为，预留） */
  randomSeed?: number;
  steps: ReplayStep[];
}

export interface ReplaySummary {
  ok: boolean;
  failureAtStep?: number;
  failureReason?: string;
  finalState?: {
    busSources: Record<string, string>;
    breakerContacts: Record<string, string>;
    complete: boolean;
    score: number;
  };
}

export class ReplayEngine {
  constructor(private readonly configLoader: ConfigLoader) {}

  /**
   * 执行重放：从场景定义重建初始状态，按步推进，输出最终摘要。
   * 纯计算路径：使用 ManualClock，不触任何持久化或评分提交副作用。
   */
  replay(input: ReplayInput): ReplaySummary {
    let topology: TopologyConfig;
    let rules: RulesConfig;
    let scenario;
    try {
      topology = this.configLoader.loadTopology();
      rules = this.configLoader.loadRules();
      scenario = this.configLoader.loadScenario(input.scenarioId);
    } catch (e: any) {
      return { ok: false, failureReason: `配置缺失或损坏: ${e.message}` };
    }

    const clock = new ManualClock(0);
    const runner = new ScenarioRunner({ topology, rules, scenario, clock });

    for (let i = 0; i < input.steps.length; i++) {
      const step = input.steps[i];
      try {
        if (step.advanceMs && step.advanceMs > 0) {
          clock.advance(step.advanceMs);
        }
        if (step.action) {
          const result = runner.executeAction(step.action);
          // 命令被拒绝不算重放失败（记录位置即可）；断序表现为异常
          void result;
        }
      } catch (e: any) {
        return { ok: false, failureAtStep: i, failureReason: `事件断序或执行异常: ${e.message}` };
      }
    }

    const state: GlobalState = runner.getState();
    return {
      ok: true,
      finalState: {
        busSources: Object.fromEntries(
          Object.entries(state.nodes).filter(([, n]) => n.source !== 'NONE').map(([id, n]) => [id, n.source])
        ),
        breakerContacts: Object.fromEntries(
          Object.entries(state.breakers).map(([id, b]) => [id, b.contact])
        ),
        complete: runner.isComplete(),
        score: runner.getScore()
      }
    };
  }

  /**
   * 对照重放：同一输入重放两次，比较最终摘要是否一致（V25）。
   */
  verifyDeterminism(input: ReplayInput): { deterministic: boolean; first?: ReplaySummary; second?: ReplaySummary } {
    const first = this.replay(input);
    const second = this.replay(input);
    const deterministic =
      first.ok && second.ok &&
      JSON.stringify(first.finalState) === JSON.stringify(second.finalState);
    return { deterministic, first, second };
  }
}

export default ReplayEngine;
