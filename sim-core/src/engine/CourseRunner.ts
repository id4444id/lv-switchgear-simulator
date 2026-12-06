import type { GlobalState, OperatorType } from '../types';
import type { SessionInput } from '../types/events';
import type { CourseCondition, CourseDefinition, CourseRunnerState, CourseView, SafetyConditionKind } from '../types/CourseStep';
import type { SimulationClock, ClockHandle } from './SimulationClock';

export interface CourseRuntime {
  getState(): GlobalState;
  getCaseFields?(id:string):Record<string,unknown>|undefined;
  getTeachingFields?(id:string):Record<string,unknown>|undefined;
  getDiagnosticFields?(id: string): Record<string, unknown> | undefined;
  getServiceFields?(id: string): Record<string, unknown> | undefined;
  getSafetyFields?(kind: SafetyConditionKind, id: string): Record<string, unknown> | undefined;
  isPaused?(): boolean;
  isCheckValid(id: string): boolean;
  dispatchInput(input: SessionInput, operator: OperatorType): { success?: boolean; accepted?: boolean; status?:string; error?: string; message?: string };
  isComplete(): boolean;
  onChange?(): void;
}
export function courseField(value: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((current, key) => current && typeof current === 'object' ? (current as Record<string, unknown>)[key] : undefined, value);
}
export function conditionSatisfied(condition: CourseCondition, runtime: CourseRuntime): boolean {
  if (condition.target === 'check') return runtime.isCheckValid(condition.id);
  const state = runtime.getState();
  const value = condition.target === 'case' ? runtime.getCaseFields?.(condition.id) : condition.target === 'teaching' ? runtime.getTeachingFields?.(condition.id) : condition.target === 'diagnostic' ? runtime.getDiagnosticFields?.(condition.id)
    : condition.target === 'safety' ? runtime.getSafetyFields?.(condition.kind, condition.id)
    : condition.target === 'service' ? runtime.getServiceFields?.(condition.id)
    : condition.target === 'cabinet' ? state.cabinets?.[condition.id] : condition.target === 'node' ? state.nodes[condition.id]
    : condition.target === 'key' ? state.keys[condition.id]
    : condition.target === 'device' ? state.breakers[condition.id] ?? state.switches[condition.id] ?? state.ats[condition.id]
    : condition.target === 'generator' ? state.gen : state.sources;
  return !!value && Object.entries(condition.expect).every(([path, expected]) => {
    const actual=courseField(value,path);
    if(condition.target==='teaching' && expected && typeof expected==='object' && !Array.isArray(expected)) {
      const range=expected as Record<string,unknown>;return typeof actual==='number' && Number.isFinite(actual) && Object.keys(range).length>0 && Object.entries(range).every(([key,bound])=>typeof bound==='number' && Number.isFinite(bound) && (key==='gte'?actual>=bound:key==='lte'?actual<=bound:false));
    }
    return condition.target==='diagnostic' && path==='validEvidenceCount' && typeof actual==='number' && typeof expected==='number' ? actual>=expected : JSON.stringify(actual)===JSON.stringify(expected);
  });
}
export function validateCourseRunnerState(value: CourseRunnerState, definition: CourseDefinition): void {
  if (!value || value.version !== 1 || value.courseId !== definition.id || !Array.isArray(value.completedStepIds) ||
      new Set(value.completedStepIds).size !== value.completedStepIds.length || value.completedStepIds.some(id => !definition.steps.some(step => step.id === id)) ||
      typeof value.playing !== 'boolean' || typeof value.submitted !== 'boolean' || !Number.isSafeInteger(value.instructionIndex) || value.instructionIndex < 0 ||
      !Number.isFinite(value.delayMs) || value.delayMs < 0 || !Number.isFinite(value.remainingDelayMs) || value.remainingDelayMs < 0) throw new Error('课程快照结构损坏或课程不兼容');
  const step = definition.steps.find(candidate => candidate.id === value.stepId);
  if (value.stepId !== null && (!step || value.instructionIndex > step.instructions.length || value.completedStepIds.includes(value.stepId))) throw new Error('课程快照步骤或指令游标损坏');
  if (value.stopAfterStepId !== undefined && !definition.steps.some(step => step.id === value.stopAfterStepId)) throw new Error('课程快照单步目标损坏');
  if (value.failure !== undefined && typeof value.failure !== 'string') throw new Error('课程快照失败原因损坏');
  if (value.stepId === null && (value.instructionIndex !== 0 || value.submitted)) throw new Error('课程快照空步骤游标损坏');
}

/** No DOM and no wall-clock timers: every dispatch and wait belongs to the training session. */
export class CourseRunner {
  private state: CourseRunnerState;
  private timer?: ClockHandle;
  private dueAt = 0;
  private refreshing = false;
  private disposed = false;
  /** 演示模式下的最小展示窗口：条件已满足的步骤/指令也要先作为当前项出现，不能被一次 observe 静默跳过。 */
  private presentedKey = '';
  private presentedAt = 0;
  constructor(private readonly definition: CourseDefinition, private readonly mode: 'demo' | 'practice' | 'exam',
    private readonly clock: SimulationClock, private readonly runtime: CourseRuntime) {
    this.state = { version: 1, courseId: definition.id, stepId: definition.steps[0]?.id ?? null,
      instructionIndex: 0, submitted: false, completedStepIds: [], playing: false, delayMs: 500, remainingDelayMs: 0 };
  }
  start(automatic = false): void {
    this.assertAlive(); this.observe();
    if (automatic) this.play();
  }
  play(): void {
    this.assertAlive();
    if (this.mode !== 'demo') throw new Error('当前模式不允许自动代替学员操作');
    this.state.stopAfterStepId = undefined; this.state.failure = undefined; this.state.playing = true; this.schedule(this.state.remainingDelayMs || this.state.delayMs);
    this.runtime.onChange?.();
  }
  pause(): void {
    if (this.disposed) return;
    this.state.remainingDelayMs = this.timer ? Math.max(0, this.dueAt - this.clock.now()) : this.state.remainingDelayMs;
    this.timer?.cancel(); this.timer = undefined; this.state.playing = false; this.runtime.onChange?.();
  }
  setDelay(delayMs: number): void {
    if (!Number.isFinite(delayMs) || delayMs < 0) throw new Error('课程动作间隔必须是有限非负数');
    this.state.delayMs = delayMs;
  }
  /** An explicit next-step request never skips required actions or independent checks. */
  advance(): CourseView {
    this.assertAlive(); this.observe();
    if (this.mode === 'demo' && this.state.stepId) {
      this.state.stopAfterStepId = this.state.stepId; this.state.failure = undefined; this.state.playing = true;
      this.schedule(this.state.delayMs); this.runtime.onChange?.();
    }
    return this.getView();
  }
  /** Only the authoritative runner calls this after accepting an actual learner input. */
  acknowledgeCommittedInput(input:SessionInput):void {
    if(this.mode==='demo' || this.disposed)return;
    const instruction=this.currentStep()?.instructions[this.state.instructionIndex];
    if(!instruction?.input || instruction.until.length)return;
    const canonical=(value:unknown):unknown=>{
      if(Array.isArray(value))return value.map(canonical);
      if(!value||typeof value!=='object')return value;
      return Object.fromEntries(Object.entries(value).filter(([key])=>!['commandId','timestamp'].includes(key)).map(([key,child])=>[key,key==='type'?({OPEN:'BREAKER_OPEN',CLOSE:'BREAKER_CLOSE',CHARGE:'BREAKER_CHARGE',RESET_TRIP:'BREAKER_RESET'} as Record<string,unknown>)[String(child)]??child:canonical(child)]));
    };
    const matches=(expected:unknown,actual:unknown):boolean=>expected&&typeof expected==='object'?!!actual&&typeof actual==='object'&&Object.entries(expected).every(([key,value])=>matches(value,Reflect.get(actual as object,key))):expected===actual;
    if(matches(canonical(instruction.input),canonical(input)))this.state.submitted=true;
  }
  observe(): void {
    if (this.disposed || this.refreshing) return;
    this.refreshing = true;
    try {
      this.present();
      for (let guard = 0; guard <= this.definition.steps.length; guard++) {
        const step = this.currentStep();
        if (!step || step.requiresStepIds.some(id => !this.state.completedStepIds.includes(id))) break;
        if (step.equivalentCompletion?.some(conditions => conditions.length > 0 && conditions.every(c => conditionSatisfied(c, this.runtime)))) {
          if (!this.demoPresented()) return;
          this.state.instructionIndex = step.instructions.length;
          this.present();
        }
        while (this.state.instructionIndex < step.instructions.length) {
          const instruction = step.instructions[this.state.instructionIndex];
          if (!instruction.until.length ? !this.state.submitted : !instruction.until.every(condition => conditionSatisfied(condition, this.runtime))) break;
          if (!this.demoPresented()) return;
          this.state.instructionIndex++; this.state.submitted = false;
          this.present();
        }
        if (this.state.instructionIndex < step.instructions.length) break;
        const stopAfterStep = this.state.stopAfterStepId === step.id;
        this.state.completedStepIds.push(step.id);
        this.state.stepId = this.definition.steps.find(candidate => !this.state.completedStepIds.includes(candidate.id) && candidate.requiresStepIds.every(id => this.state.completedStepIds.includes(id)))?.id ?? null;
        this.state.instructionIndex = 0; this.state.submitted = false;
        this.present();
        if (stopAfterStep) { this.state.playing = false; this.state.stopAfterStepId = undefined; this.timer?.cancel(); this.timer = undefined; break; }
      }
      if (!this.state.stepId) { this.state.playing = false; this.timer?.cancel(); this.timer = undefined; }
    } finally { this.refreshing = false; }
  }
  getView(): CourseView {
    const step = this.currentStep();
    const instruction = step?.instructions[this.state.instructionIndex];
    const policy = { automatic: this.mode === 'demo', hints: this.mode !== 'exam', undo: this.mode !== 'exam', teachingInjection: this.mode !== 'exam' };
    return { stepId: step?.id ?? null, stepIndex: step ? this.definition.steps.findIndex(item => item.id === step.id) : Math.max(0, this.definition.steps.length - 1),
      totalSteps: this.definition.steps.length, completedStepIds: [...this.state.completedStepIds],
      executableStepIds: this.definition.steps.filter(item => !this.state.completedStepIds.includes(item.id) && item.requiresStepIds.every(id => this.state.completedStepIds.includes(id))).map(item => item.id),
      complete: this.state.completedStepIds.length === this.definition.steps.length && this.runtime.isComplete(), playing: this.state.playing,
      waitingReason: step ? this.state.submitted ? '等待设备或供电条件满足' : '等待当前动作或独立检查完成' : undefined,
      failure: this.state.failure, hint: policy.hints ? step?.hint : undefined,
      deviceId: policy.hints ? step?.deviceId : undefined, actionHint: policy.hints ? step?.actionHint : undefined,
      instructionId: policy.hints ? instruction?.id : undefined,
      instructionKind: policy.hints ? instruction?.input?.kind : undefined,
      awaitingCondition: policy.hints && instruction ? this.state.submitted || !instruction.input : undefined, policy };
  }
  exportState(): CourseRunnerState {
    const state = { ...this.state, remainingDelayMs: this.timer ? Math.max(0, this.dueAt - this.clock.now()) : this.state.remainingDelayMs };
    return JSON.parse(JSON.stringify(state));
  }
  reset(): void {
    this.timer?.cancel(); this.timer = undefined;
    this.state = { version: 1, courseId: this.definition.id, stepId: this.definition.steps[0]?.id ?? null,
      instructionIndex: 0, submitted: false, completedStepIds: [], playing: false, delayMs: 500, remainingDelayMs: 0 };
  }
  restoreState(value: CourseRunnerState): void {
    validateCourseRunnerState(value, this.definition);
    this.timer?.cancel(); this.timer = undefined; this.state = structuredClone(value);
    if (this.state.playing) this.schedule(this.state.remainingDelayMs);
  }
  destroy(): void { this.timer?.cancel(); this.timer = undefined; this.disposed = true; }
  private currentStep() { return this.definition.steps.find(step => step.id === this.state.stepId); }
  /** 记录当前步骤/指令第一次成为“当前项”的仿真时刻。 */
  private present(): void {
    const step = this.currentStep();
    const key = step ? `${step.id}:${this.state.instructionIndex}` : '';
    if (key !== this.presentedKey) { this.presentedKey = key; this.presentedAt = this.clock.now(); }
  }
  /** 演示最小展示窗口跟随课程速度：快速 250ms，正常/慢速覆盖 UI 的 0.7s 旁白保持。 */
  private demoExposeMs(): number {
    return this.state.delayMs >= 1600 ? 800 : this.state.delayMs >= 800 ? 600 : Math.max(150, this.state.delayMs);
  }
  /** 演示模式下，条件已满足的当前项至少展示一个窗口后才允许被完成。 */
  private demoPresented(): boolean {
    if (this.mode !== 'demo') return true;
    return this.clock.now() - this.presentedAt >= this.demoExposeMs();
  }
  private schedule(delay: number): void {
    this.timer?.cancel(); this.dueAt = this.clock.now() + delay; this.state.remainingDelayMs = delay;
    this.timer = this.clock.schedule(delay, () => { this.timer = undefined; this.tick(); });
  }
  private tick(): void {
    if (this.disposed || !this.state.playing) return;
    if (this.runtime.isPaused?.()) { this.schedule(100); return; }
    this.observe(); const step = this.currentStep();
    if (!step || !this.state.playing) { this.runtime.onChange?.(); return; }
    const instruction = step.instructions[this.state.instructionIndex];
    if (instruction.input && !this.state.submitted) {
      this.refreshing = true;
      try {
        const input: SessionInput = instruction.input.kind === 'COMMAND'
          ? { ...instruction.input, action: { ...instruction.input.action, commandId: `course:${this.definition.id}:${instruction.id}` } }
          : instruction.input;
        const result = this.runtime.dispatchInput(input, 'SCRIPT');
        if ((result.success === false || result.accepted === false) && result.status!=='COMMITTED') {
          this.state.failure = result.error ?? result.message ?? '课程动作被拒绝'; this.state.submitted = false; this.state.playing = false;
        } else {
          this.state.submitted = true;
          if (!instruction.until.length) { this.state.instructionIndex++; this.state.submitted = false; }
        }
      } catch (error) { this.state.failure = error instanceof Error ? error.message : String(error); this.state.submitted = false; this.state.playing = false; }
      finally { this.refreshing = false; }
    }
    this.observe(); this.runtime.onChange?.();
    if (this.state.playing) this.schedule(this.state.submitted ? 100 : this.state.delayMs);
  }
  private assertAlive(): void { if (this.disposed) throw new Error('课程执行器已销毁'); }
}
