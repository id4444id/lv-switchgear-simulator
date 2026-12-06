/**
 * TrainingSession（I4-01）——会话集中持有模式、角色、场景运行器与计时。
 *
 * - sessionId 隔离：旧会话的事件、订阅与延时任务不得影响新会话；
 * - pause()/resume()：暂停时仿真事件（场景事件、再储能）不推进，恢复后剩余时间正确；
 * - setSpeed()：倍速影响"未来"的延时调度；
 * - destroy()：销毁会话并取消全部任务。
 */

import { ScenarioRunner, ScenarioRunnerConfig } from './ScenarioRunner';
import { SessionClock } from './SimulationClock';
import type { CourseRunner } from './CourseRunner';
import { SessionSnapshot, Action, ActionResult, SafetyActionOption, SafetyRuntimeView, FivePreventionConfig, SafetyActionPreview } from '../types';

export type SessionMode = 'demo' | 'practice' | 'exam';
export type SessionRole = 'TRAINEE' | 'INSTRUCTOR';

export interface TrainingSessionConfig extends ScenarioRunnerConfig {
  mode: SessionMode;
  role?: SessionRole;
}

export class TrainingSession {
  readonly sessionId: string;
  readonly mode: SessionMode;
  readonly role: SessionRole;
  readonly clock: SessionClock;
  readonly runner: ScenarioRunner;
  readonly course: CourseRunner | null;
  private destroyed = false;

  constructor(config: TrainingSessionConfig, sessionId?: string) {
    this.sessionId = sessionId ?? `session_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    this.mode = config.mode;
    this.role = config.role ?? 'TRAINEE';
    this.clock = config.clock instanceof SessionClock
      ? config.clock
      : new SessionClock();
    try {
      this.runner = new ScenarioRunner({ ...config, clock: this.clock, mode: this.mode, sessionId: this.sessionId });
      this.course = this.runner.course;
    } catch (error) {
      this.clock.cancelAll();
      throw error;
    }
  }

  /** 候选恢复失败必须销毁，不把部分初始化任务泄漏到现有会话。 */
  static fromSnapshot(config: TrainingSessionConfig, snapshot: SessionSnapshot): TrainingSession {
    const candidate = new TrainingSession(config);
    try {
      candidate.runner.restoreSession(snapshot);
      return candidate;
    } catch (error) {
      candidate.destroy();
      throw error;
    }
  }

  /** 完整撤销与恢复共用 runner 的代次、计时和模式权限边界。 */
  restoreCheckpoint(checkpointId?: string): boolean {
    this.assertAlive();
    const operator = this.role === 'INSTRUCTOR' ? 'SYSTEM' : 'TRAINEE';
    return checkpointId ? this.runner.rollback(checkpointId, operator) : this.runner.rollbackLast(operator);
  }

  getOperationEpoch(): number { this.assertAlive(); return this.runner.getOperationEpoch(); }
  dispatchAction(action: Action): ActionResult { this.assertAlive(); return this.runner.dispatchInput({ kind: 'COMMAND', action }, this.role === 'INSTRUCTOR' ? 'SYSTEM' : 'TRAINEE'); }
  evaluateSafetyAction(action: Action): ActionResult { this.assertAlive(); return this.runner.evaluateSafetyAction(action, this.role === 'INSTRUCTOR' ? 'SYSTEM' : 'TRAINEE'); }
  getSafetyPreview(action:Action):SafetyActionPreview {this.assertAlive();return this.runner.getSafetyPreview(action,this.role==='INSTRUCTOR'?'SYSTEM':'TRAINEE');}
  getSafetyView(): SafetyRuntimeView { this.assertAlive(); return this.runner.getSafetyView(); }
  getSafetyDefinition(): FivePreventionConfig | undefined { this.assertAlive(); return this.runner.getSafetyDefinition(); }
  getSafetyActionOptions(deviceId?: string): SafetyActionOption[] { this.assertAlive(); return this.runner.getSafetyActionOptions(deviceId, this.role === 'INSTRUCTOR' ? 'SYSTEM' : 'TRAINEE'); }

  isDestroyed(): boolean {
    return this.destroyed;
  }

  /** 启动会话（场景 T+0 事件随 start 生效，时钟开始走） */
  start(): void {
    this.assertAlive();
    this.runner.start();
    this.clock.start();
  }

  pause(): void {
    this.assertAlive();
    this.runner.dispatchInput({ kind: 'SESSION_CONTROL', control: 'PAUSE' }, this.role === 'INSTRUCTOR' ? 'SYSTEM' : 'TRAINEE');
  }

  resume(): void {
    this.assertAlive();
    this.runner.dispatchInput({ kind: 'SESSION_CONTROL', control: 'RESUME' }, this.role === 'INSTRUCTOR' ? 'SYSTEM' : 'TRAINEE');
  }

  setSpeed(speed: number): void {
    this.assertAlive();
    this.runner.dispatchInput({ kind: 'SESSION_CONTROL', control: 'SET_SPEED', speed }, this.role === 'INSTRUCTOR' ? 'SYSTEM' : 'TRAINEE');
  }

  /** 销毁会话：停止场景与全部延时任务；此后任何调用抛错（旧会话隔离） */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.runner.stop();
    this.course?.destroy();
    this.clock.cancelAll();
  }

  private assertAlive(): void {
    if (this.destroyed) {
      throw new Error(`会话 ${this.sessionId} 已销毁，禁止操作`);
    }
  }
}

export default TrainingSession;
