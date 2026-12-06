/**
 * SimulationClock（I2-05b）——可注入时间、可取消任务的最小计时接口。
 *
 * - RealClock：生产路径，封装 setTimeout；
 * - ManualClock：测试路径，手动推进时间，到期任务按 (时刻, 调度序) 稳定排序执行；
 * - SessionClock：会话路径（I4-01b），支持暂停/恢复/倍速，仿真时间只在运行时前进，
 *   墙钟仅用于换算，暂停期间墙钟推进不驱动任何仿真事件（V18）。
 *
 * 场景事件、电动再储能等一切延时行为都必须走此接口，
 * 不引入第二套自由运行计时器。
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
    if(!Number.isFinite(ms)||ms<0)throw new Error('INVALID_CLOCK_ADVANCE');
    const target = this.current + ms;
    for (;;) {
      const due = this.tasks
        .filter(t => !t.cancelled && t.at <= Math.max(target,this.current))
        .sort((a, b) => a.at - b.at || a.seq - b.seq)[0];
      if (!due) break;
      this.current = Math.max(this.current, due.at);
      due.cancelled = true; // 防止任务内再次 advance 造成重入
      due.fn();
    }
    this.current = Math.max(this.current,target);
    this.tasks = this.tasks.filter(t => !t.cancelled);
  }

  /** 待执行任务数（测试断言用） */
  pendingCount(): number {
    return this.tasks.filter(t => !t.cancelled).length;
  }
}

/**
 * SessionClock（I4-01b）：暂停/恢复/倍速。
 * - 仿真时间 simNow 仅在运行（未暂停）期间按倍速随墙钟推进；
 * - 暂停时墙钟继续走，但仿真事件不偷跑；恢复后剩余延时按剩余仿真时间继续；
 * - 墙钟只用于换算显示时间，不参与任何仿真判定。
 */
export class SessionClock implements SimulationClock {
  private simNow: number;
  private wallLast: number | null = null;
  private speed: number;
  private paused: boolean;
  private seq = 0;
  private tasks: ScheduledTask[] = [];
  private pumpTimer: ReturnType<typeof setInterval> | null = null;
  private readonly pumpIntervalMs: number;
  private ticking = false;

  constructor(startAt: number = 0, options?: { speed?: number; pumpIntervalMs?: number }) {
    this.simNow = startAt;
    this.speed = options?.speed ?? 1;
    this.pumpIntervalMs = options?.pumpIntervalMs ?? 25;
    this.paused = true; // 构造后处于暂停态，需 start()/resume() 启动
  }

  now(): number {
    this.tick();
    return this.simNow;
  }

  schedule(delayMs: number, task: () => void): ClockHandle {
    const t: ScheduledTask = {
      at: this.now() + delayMs,
      seq: ++this.seq,
      fn: task,
      cancelled: false,
      handle: { cancel: () => { t.cancelled = true; } }
    };
    this.tasks.push(t);
    return t.handle;
  }

  /** 启动仿真时间推进（未暂停） */
  start(): void {
    this.resume();
  }

  pause(): void {
    this.tick();
    this.paused = true;
    if (this.pumpTimer) {
      clearInterval(this.pumpTimer);
      this.pumpTimer = null;
    }
    this.wallLast = null;
  }

  resume(): void {
    if (!this.paused && this.pumpTimer) return;
    this.paused = false;
    this.wallLast = Date.now();
    if (!this.pumpTimer) {
      this.pumpTimer = setInterval(() => this.tick(), this.pumpIntervalMs);
    }
  }

  setSpeed(speed: number): void {
    this.tick();
    this.speed = Math.max(0.1, speed);
  }

  getSpeed(): number {
    return this.speed;
  }

  isPaused(): boolean {
    return this.paused;
  }

  /** 待执行任务数 */
  pendingCount(): number {
    this.tick();
    return this.tasks.filter(t => !t.cancelled).length;
  }

  cancelAll(): void {
    for (const t of this.tasks) t.cancelled = true;
    this.tasks = [];
    if (this.pumpTimer) {
      clearInterval(this.pumpTimer);
      this.pumpTimer = null;
    }
    this.paused = true;
  }

  /** Explicit recorded teaching wait; same clock and task queue, no second timer. */
  advance(ms:number):void {
    if(!Number.isFinite(ms)||ms<0)throw new Error('INVALID_CLOCK_ADVANCE');
    this.tick();const target=this.simNow+ms,wasTicking=this.ticking;this.ticking=true;
    try {
      for(;;){const due=this.tasks.filter(task=>!task.cancelled&&task.at<=Math.max(target,this.simNow)).sort((a,b)=>a.at-b.at||a.seq-b.seq)[0];if(!due)break;this.simNow=Math.max(this.simNow,due.at);due.cancelled=true;due.fn();}
      this.simNow=Math.max(this.simNow,target);
    } finally {this.ticking=wasTicking;this.tasks=this.tasks.filter(task=>!task.cancelled);this.wallLast=this.paused?null:Date.now();}
  }

  /** 按墙钟换算并推进仿真时间，执行到期任务（稳定排序） */
  private tick(): void {
    if (this.paused || this.wallLast === null || this.ticking) return;
    const wall = Date.now();
    const target = this.simNow + Math.max(0, wall - this.wallLast) * this.speed;
    this.wallLast = wall;
    this.ticking = true;
    try {
      // 与 ManualClock 相同：回调观察计划截止时刻，不能观察泵轮询的迟到时刻。
      // 回调产生的同一时间窗内新任务也按截止时刻/序号执行；now() 不重入推进。
      for (;;) {
        const due = this.tasks.filter(task => !task.cancelled && task.at <= target)
          .sort((a, b) => a.at - b.at || a.seq - b.seq)[0];
        if (!due) break;
        this.simNow = Math.max(this.simNow, due.at);
        due.cancelled = true;
        due.fn();
        if (this.paused) return;
      }
      this.simNow = Math.max(this.simNow,target);
    } finally {
      this.ticking = false;
      this.tasks = this.tasks.filter(task => !task.cancelled);
    }
  }
}
