/** 教学发电机流程；不代表实机控制器，所有延时与失败分支均显式配置。 */
import type { ActionResult, GeneratorState } from '../types';
import type { ClockHandle, SimulationClock } from './SimulationClock';
export type GeneratorPhase = 'STOPPED' | 'STARTING' | 'RUNNING_NOT_READY' | 'READY' | 'FAILED';
export interface TeachingGeneratorPolicy {
  startDelayMs?: number;
  readyDelayMs?: number;
  failStartAttempts?: number;
  failReadyAttempts?: number;
  failureReason?: string;
  note?: string;
}
export interface GeneratorProcessState extends GeneratorState { phase: GeneratorPhase; failureReason?: string }
export interface GeneratorRuntimeSnapshot {
  attempt: number;
  phase: GeneratorPhase;
  pending?: { kind: 'RUN' | 'READY'; remainingMs: number; readyDelayMs?: number };
}
export interface GeneratorProcessContext {
  clock: SimulationClock;
  getState(): GeneratorState;
  commit(state: GeneratorProcessState, origin: 'REQUEST' | 'TIMER' | 'STOP'): void;
}
const phases: GeneratorPhase[] = ['STOPPED', 'STARTING', 'RUNNING_NOT_READY', 'READY', 'FAILED'];
export function generatorPhaseState(phase: GeneratorPhase, failureReason?: string): GeneratorProcessState {
  return { phase, running: phase === 'RUNNING_NOT_READY' || phase === 'READY', ready: phase === 'READY', ...(phase === 'FAILED' && failureReason ? { failureReason } : {}) };
}
/** 旧布尔字段只在输入边界转换；显式 phase 一旦提供就是权威事实。 */
export function normalizeGeneratorState(input: Partial<GeneratorProcessState>, current?: GeneratorState): GeneratorProcessState {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('发电机状态必须为对象');
  for (const field of ['running', 'ready'] as const) if (input[field] !== undefined && typeof input[field] !== 'boolean') throw new Error(`发电机 ${field} 必须为布尔值`);
  if (input.failureReason !== undefined && typeof input.failureReason !== 'string') throw new Error('发电机失败说明必须为文本');
  if (input.phase !== undefined) {
    if (!phases.includes(input.phase)) throw new Error(`发电机阶段非法: ${input.phase}`);
    return generatorPhaseState(input.phase, input.failureReason);
  }
  const running = input.running ?? current?.running ?? false, ready = input.ready ?? current?.ready ?? false;
  if (ready && !running) throw new Error('发电机就绪必须已运行');
  const phase = ready ? 'READY' : running ? 'RUNNING_NOT_READY' : 'STOPPED';
  return generatorPhaseState(phase);
}
export class GeneratorProcess {
  private attempt = 0;
  private task?: { kind: 'RUN' | 'READY'; at: number; handle: ClockHandle; readyDelayMs: number };
  private generation = 0;
  constructor(private readonly context: GeneratorProcessContext, private readonly policy: TeachingGeneratorPolicy = {}) {
    if (policy.failureReason !== undefined && typeof policy.failureReason !== 'string') throw new Error('generatorPolicy.failureReason 必须为文本');
    for (const key of ['startDelayMs', 'readyDelayMs', 'failStartAttempts', 'failReadyAttempts'] as const) {
      const value = policy[key];
      if (value !== undefined && (!Number.isFinite(value) || value < 0 || (key.endsWith('Attempts') && !Number.isSafeInteger(value)))) throw new Error(`generatorPolicy.${key} 非法`);
    }
  }
  private state(): GeneratorProcessState {
    const state = this.context.getState() as Partial<GeneratorProcessState>;
    return normalizeGeneratorState(state);
  }
  start(readyDelayMs = this.policy.readyDelayMs ?? 10000): ActionResult {
    if (!Number.isFinite(readyDelayMs) || readyDelayMs < 0) return { success: false, allowed: false, status: 'REJECTED', reasonCode: 'INVALID_DELAY', error: '发电机启动延时必须为有限非负值' };
    this.synchronize();
    const phase = this.state().phase;
    if (phase === 'RUNNING_NOT_READY' && !this.task) {
      this.attempt = Math.max(1, this.attempt);
      if (readyDelayMs > 0) this.schedule('READY', readyDelayMs, readyDelayMs); else this.ready('REQUEST');
      return { success: true, allowed: true, status: 'COMMITTED' };
    }
    if (['STARTING', 'RUNNING_NOT_READY', 'READY'].includes(phase)) return { success: true, allowed: true, status: 'NO_CHANGE', noChange: true };
    this.dispose(); this.attempt += 1;
    this.context.commit(generatorPhaseState('STARTING'), 'REQUEST');
    const startDelay = this.policy.startDelayMs ?? 0;
    if (startDelay > 0) this.schedule('RUN', startDelay, readyDelayMs); else this.run(readyDelayMs, 'REQUEST');
    return { success: true, allowed: true, status: 'COMMITTED' };
  }
  private run(readyDelayMs: number, origin: 'REQUEST' | 'TIMER'): void {
    if (this.attempt <= (this.policy.failStartAttempts ?? 0)) { this.fail('教学启动失败', origin); return; }
    this.context.commit(generatorPhaseState('RUNNING_NOT_READY'), origin);
    if (readyDelayMs > 0) this.schedule('READY', readyDelayMs, readyDelayMs); else this.ready(origin);
  }
  private ready(origin: 'REQUEST' | 'TIMER'): void {
    if (this.attempt <= (this.policy.failReadyAttempts ?? 0)) { this.fail('教学电压建立失败', origin); return; }
    this.context.commit(generatorPhaseState('READY'), origin);
  }
  private fail(fallback: string, origin: 'REQUEST' | 'TIMER'): void { this.context.commit(generatorPhaseState('FAILED', this.policy.failureReason ?? fallback), origin); }
  private schedule(kind: 'RUN' | 'READY', delayMs: number, readyDelayMs: number): void {
    const generation = this.generation;
    const handle = this.context.clock.schedule(delayMs, () => {
      if (generation !== this.generation) return;
      this.task = undefined;
      const phase = this.state().phase;
      if (kind === 'RUN' && phase === 'STARTING') this.run(readyDelayMs, 'TIMER');
      if (kind === 'READY' && phase === 'RUNNING_NOT_READY') this.ready('TIMER');
    });
    this.task = { kind, at: this.context.clock.now() + delayMs, handle, readyDelayMs };
  }
  stop(): ActionResult {
    const noChange = this.state().phase === 'STOPPED' && !this.task;
    this.dispose();
    this.context.commit(generatorPhaseState('STOPPED'), 'STOP');
    return { success: true, allowed: true, status: noChange ? 'NO_CHANGE' : 'COMMITTED', ...(noChange ? { noChange: true } : {}) };
  }
  /** 外部保护/停机已改变事实时，不能保留与新阶段冲突的旧任务。 */
  synchronize(): void {
    if (!this.task) return;
    const expected = this.task.kind === 'RUN' ? 'STARTING' : 'RUNNING_NOT_READY';
    if (this.state().phase !== expected) this.dispose();
  }
  hasPending(): boolean { return !!this.task; }

  exportState(): GeneratorRuntimeSnapshot {
    return { attempt: this.attempt, phase: this.state().phase, ...(this.task ? { pending: { kind: this.task.kind, remainingMs: Math.max(0, this.task.at - this.context.clock.now()), ...(this.task.kind === 'RUN' ? { readyDelayMs: this.task.readyDelayMs } : {}) } } : {}) };
  }
  restoreState(snapshot: GeneratorRuntimeSnapshot): void {
    if (!snapshot || !Number.isSafeInteger(snapshot.attempt) || snapshot.attempt < 0 || !phases.includes(snapshot.phase)) throw new Error('发电机流程快照损坏');
    if (snapshot.phase !== this.state().phase) throw new Error('发电机流程阶段与设备事实不一致');
    if (snapshot.pending && (!['RUN', 'READY'].includes(snapshot.pending.kind) || !Number.isFinite(snapshot.pending.remainingMs) || snapshot.pending.remainingMs < 0 || (snapshot.pending.kind === 'RUN' ? snapshot.phase !== 'STARTING' : snapshot.phase !== 'RUNNING_NOT_READY'))) throw new Error('发电机待执行任务损坏');
    if (snapshot.pending?.readyDelayMs !== undefined && (!Number.isFinite(snapshot.pending.readyDelayMs) || snapshot.pending.readyDelayMs < 0)) throw new Error('发电机后续就绪延时损坏');
    this.dispose(); this.attempt = snapshot.attempt;
    if (snapshot.pending) this.schedule(snapshot.pending.kind, snapshot.pending.remainingMs, snapshot.pending.readyDelayMs ?? this.policy.readyDelayMs ?? 10000);
  }
  dispose(): void { this.generation += 1; this.task?.handle.cancel(); this.task = undefined; }
}
export default GeneratorProcess;
