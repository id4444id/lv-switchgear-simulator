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
  private destroyed = false;

  constructor(config: TrainingSessionConfig, sessionId?: string) {
    this.sessionId = sessionId ?? `session_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    this.mode = config.mode;
    this.role = config.role ?? 'TRAINEE';
    this.clock = config.clock instanceof SessionClock
      ? config.clock
      : new SessionClock();
    this.runner = new ScenarioRunner({ ...config, clock: this.clock, mode: this.mode });
  }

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
    this.clock.pause();
  }

  resume(): void {
    this.assertAlive();
    this.clock.resume();
  }

  setSpeed(speed: number): void {
    this.assertAlive();
    this.clock.setSpeed(speed);
  }

  /** 销毁会话：停止场景与全部延时任务；此后任何调用抛错（旧会话隔离） */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.runner.stop();
    this.clock.cancelAll();
  }

  private assertAlive(): void {
    if (this.destroyed) {
      throw new Error(`会话 ${this.sessionId} 已销毁，禁止操作`);
    }
  }
}

export default TrainingSession;
