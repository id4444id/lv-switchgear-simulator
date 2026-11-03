/**
 * SimulationClock（I2-05b）——可注入时间、可取消任务的最小计时接口。
 *
 * - RealClock：生产路径，封装 setTimeout；
 * - ManualClock：测试路径，手动推进时间，到期任务按 (时刻, 调度序) 稳定排序执行。
 *
 * 场景事件、电动再储能等一切延时行为都必须走此接口，
 * 不引入第二套自由运行计时器（暂停/重置语义在批次 D 由会话层依赖本接口实现）。
 */

export interface ClockHandle {
  cancel(): void;
}

export interface SimulationClock {
  now(): number;
  /** 延迟 delayMs 后执行 task；返回可取消句柄 */
  schedule(delayMs: number, task: () => void): ClockHandle;
}

export class RealClock implements SimulationClock {
  private timers = new Set<ReturnType<typeof setTimeout>>();

  now(): number {
    return Date.now();
  }

  schedule(delayMs: number, task: () => void): ClockHandle {
    const t = setTimeout(() => {
      this.timers.delete(t);
      task();
    }, delayMs);
    this.timers.add(t);
    return {
      cancel: () => {
        clearTimeout(t);
        this.timers.delete(t);
      }
    };
  }

  /** 取消全部未触发任务（场景停止/会话销毁时调用） */
  cancelAll(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }
}

interface ScheduledTask {
  at: number;
  seq: number;
  fn: () => void;
  cancelled: boolean;
  handle: ClockHandle;
}

export class ManualClock implements SimulationClock {
  private current: number;
  private seq = 0;
  private tasks: ScheduledTask[] = [];

  constructor(startAt: number = 0) {
    this.current = startAt;
  }

  now(): number {
    return this.current;
  }

  schedule(delayMs: number, task: () => void): ClockHandle {
    const t: ScheduledTask = {
      at: this.current + delayMs,
      seq: ++this.seq,
      fn: task,
      cancelled: false,
      handle: { cancel: () => { t.cancelled = true; } }
    };
    this.tasks.push(t);
    return t.handle;
  }

  /** 推进仿真时间，执行全部到期任务（按到期时刻与调度顺序稳定排序） */
  advance(ms: number): void {
    const target = this.current + ms;
    for (;;) {
      const due = this.tasks
        .filter(t => !t.cancelled && t.at <= target)
        .sort((a, b) => a.at - b.at || a.seq - b.seq)[0];
      if (!due) break;
      this.current = Math.max(this.current, due.at);
      due.cancelled = true; // 防止任务内再次 advance 造成重入
      due.fn();
    }
    this.current = target;
    this.tasks = this.tasks.filter(t => !t.cancelled && t.at > target);
  }

  /** 待执行任务数（测试断言用） */
  pendingCount(): number {
    return this.tasks.filter(t => !t.cancelled).length;
  }
}
