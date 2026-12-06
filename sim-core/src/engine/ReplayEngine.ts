/** 独立、只读的会话重放：仅投喂外部输入，派生效果由同一运行时重新产生。 */
import { adaptConfigProvider, ConfigBundle, ConfigProvider, configDigest, LegacyConfigSource } from '../config/ConfigProvider';
import { validateConfigBundle } from '../config/validate';
import { ScenarioRunner } from './ScenarioRunner';
import { ManualClock } from './SimulationClock';
import type { ServiceEngine } from './ServiceEngine';
import type { FaultEngine } from './FaultEngine';
import type { Action, GlobalState, OperatorType, SessionSnapshot, SessionStateSnapshot } from '../types';
import { SessionEvent, SessionInput, validateEventEnvelope, validateEventStream } from '../types/events';
import { firstSummaryDifference, SessionStableSummary } from './sessionSummary';

export interface ReplayStep { advanceMs?: number; action?: Action; input?: SessionInput; operator?: OperatorType }
export interface ReplayInput {
  scenarioId: string;
  configVersion: string;
  randomSeed?: number;
  /** 兼容既有命令步进；只含旧 steps 无法证明原会话复现成功。 */
  steps?: ReplayStep[];
  events?: SessionEvent[];
  mode?: 'demo' | 'practice' | 'exam';
  initialSnapshot?: SessionStateSnapshot;
  finalSimTimeMs?: number;
  configDigest?: string;
  eventSessionId?: string;
  recordingStatus?: SessionSnapshot['recordingStatus'];
  checkpointPolicy?: SessionSnapshot['checkpointPolicy'];
  recordedCheckpoints?: SessionSnapshot['recordedCheckpoints'];
  recordedSummary?: SessionStableSummary;
}
export interface ReplaySummary {
  ok: boolean;
  failureAtStep?: number;
  failureAtEventId?: string;
  failureReason?: string;
  failureField?: string;
  tasksRemaining?: number;
  stableSummary?: SessionStableSummary;
  events?: SessionEvent[];
  checkpoints?: SessionSnapshot['recordedCheckpoints'];
  rollbackAudit?: SessionSnapshot['rollbackAudit'];
  finalState?: {
    busSources: Record<string, string>;
    breakerContacts: Record<string, string>;
    complete: boolean;
    score: number;
    services: ReturnType<ServiceEngine['exportState']>;
    faults: ReturnType<FaultEngine['exportState']>;
    objectives: ReturnType<ScenarioRunner['checkObjectives']>;
    procedure: Array<{ stepId: string; valid: boolean; evidence?: Omit<import('../types').CheckEvidence, 'timestamp'> }>;
  };
}
export interface ReplayComparison {
  status: 'VERIFIED' | 'MISMATCH' | 'INCOMPLETE';
  verified: boolean;
  reason?: string;
  firstDifference?: { eventId?: string; sequence?: number; field: string };
  replay?: ReplaySummary;
}
export function replayInputFromSnapshot(scenarioId: string, snapshot: SessionSnapshot): ReplayInput {
  return { scenarioId, configVersion: snapshot.configVersion, configDigest: snapshot.sessionDigest,
    mode: snapshot.mode, initialSnapshot: snapshot.recordingSeed, events: snapshot.events,
    eventSessionId: snapshot.eventSessionId, finalSimTimeMs: snapshot.simNow,
    recordingStatus: snapshot.recordingStatus, checkpointPolicy: snapshot.checkpointPolicy, recordedCheckpoints: snapshot.recordedCheckpoints,
    recordedSummary: snapshot.recordedSummary };
}

export class ReplayEngine {
  private readonly provider: ConfigProvider;
  constructor(source: ConfigProvider | LegacyConfigSource) { this.provider = adaptConfigProvider(source); }

  replay(input: ReplayInput): ReplaySummary {
    let bundle: ConfigBundle;
    try {
      bundle = this.provider.loadBundle(input.scenarioId);
      const errors = validateConfigBundle({ ...bundle, scenarios: [bundle.scenario] });
      if (errors.length) throw new Error(errors.join('; '));
    } catch (error) { return { ok: false, failureReason: `配置缺失或损坏: ${message(error)}`, tasksRemaining: 0 }; }
    const clock = new ManualClock(input.initialSnapshot?.simNow ?? 0);
    let runner: ScenarioRunner | undefined;
    let returned: ReplaySummary | undefined;
    const finish = (result: ReplaySummary) => { returned = result; return result; };
    try {
      const digest = configDigest(bundle);
      runner = new ScenarioRunner({ ...bundle, ...input.checkpointPolicy, clock, mode: input.mode ?? input.initialSnapshot?.mode ?? 'practice', sessionId: input.eventSessionId ?? input.events?.[0]?.sessionId });
      if (runner.getScenarioInfo().configVersion !== input.configVersion) return finish({ ok: false, failureReason: `配置版本不匹配: 输入 ${input.configVersion}，当前 ${runner.getScenarioInfo().configVersion}` });
      if (input.configDigest !== undefined && input.configDigest !== digest) return finish({ ok: false, failureReason: '配置摘要不匹配', failureField: 'configDigest' });
      if (input.events !== undefined) {
        // 定位首个坏记录；严格保持原顺序，不排序、不静默去重。
        try { validateEventStream(input.events, { configDigest: digest, sessionId: input.eventSessionId }); }
        catch (error) {
          let index = 0;
          for (; index < input.events.length; index++) { try { validateEventStream(input.events.slice(0, index + 1), { configDigest: digest, sessionId: input.eventSessionId }); } catch { break; } }
          return finish({ ok: false, failureAtStep: index, failureAtEventId: input.events[index]?.eventId, failureReason: message(error) });
        }
        if (!input.initialSnapshot) return finish({ ok: false, failureReason: '事件记录缺少初态，无法完整重放', failureField: 'initialSnapshot' });
        runner.restoreSession({ ...input.initialSnapshot, events: [], eventSequence: 0,
          eventSessionId: input.eventSessionId ?? input.events[0]?.sessionId ?? 'replay-empty',
          recordingSeed: input.initialSnapshot, recordingStatus: 'COMPLETE', sessionDigest: digest }, { recordBoundary: false });
        for (let i = 0; i < input.events.length; i++) {
          const event = input.events[i];
          if (event.origin === 'DERIVED') continue;
          try {
            const delta = event.simTimeMs - runner.getSimTime();
            if (delta < 0 || !Number.isFinite(delta)) throw new Error('事件仿真时间倒退');
            if (delta > 0) clock.advance(delta);
            runner.dispatchInput(event.event, event.operator);
          } catch (error) { return finish({ ok: false, failureAtStep: i, failureAtEventId: event.eventId, failureReason: `事件执行异常: ${message(error)}` }); }
        }
        if (input.finalSimTimeMs !== undefined) {
          const remaining = input.finalSimTimeMs - runner.getSimTime();
          if (!Number.isFinite(remaining) || remaining < 0) return finish({ ok: false, failureReason: '非法最终仿真时间', failureField: 'finalSimTimeMs' });
          if (remaining > 0) clock.advance(remaining);
        }
        const generated = runner.getSessionEvents();
        for (let i = 0; i < Math.max(generated.length, input.events.length); i++) {
          const expected = input.events[i], actual = generated[i];
          const difference = firstSummaryDifference(expected ? { ...expected, branchEpoch: expected.branchEpoch ?? 0 } : expected,
            actual ? { ...actual, branchEpoch: actual.branchEpoch ?? 0 } : actual, `events[${i}]`);
          if (difference) return finish({ ok: false, failureAtStep: i, failureAtEventId: expected?.eventId ?? actual?.eventId, failureField: difference, failureReason: '重放事件或结果与记录不一致', events: generated });
        }
      } else {
        // 旧接口只保证命令计算兼容；没有原会话摘要时不宣称完成原始对账。
        runner.start();
        const steps = input.steps ?? [];
        for (let i = 0; i < steps.length; i++) {
          try {
            const step = steps[i];
            if (step.advanceMs !== undefined) {
              if (!Number.isFinite(step.advanceMs) || step.advanceMs < 0) throw new Error('时间推进必须为有限非负数');
              clock.advance(step.advanceMs);
            }
            if (step.action) runner.executeAction(step.action, step.operator);
            if (step.input) runner.dispatchInput(step.input, step.operator);
          } catch (error) { return finish({ ok: false, failureAtStep: i, failureReason: `事件断序或执行异常: ${message(error)}` }); }
        }
      }
      return finish(this.summary(runner));
    } catch (error) { return finish({ ok: false, failureReason: `重放初始化失败: ${message(error)}` }); }
    finally { runner?.stop(); if (returned) returned.tasksRemaining = clock.pendingCount(); }
  }

  private summary(runner: ScenarioRunner): ReplaySummary {
    const state: GlobalState = runner.getState();
    return { ok: true, stableSummary: runner.getSessionSummary(), events: runner.getSessionEvents(), checkpoints: runner.exportSession().recordedCheckpoints, rollbackAudit: runner.getRollbackAudit(),
      finalState: {
        busSources: Object.fromEntries(Object.entries(state.nodes).filter(([, node]) => node.source !== 'NONE').map(([id, node]) => [id, node.source])),
        breakerContacts: Object.fromEntries(Object.entries(state.breakers).map(([id, breaker]) => [id, breaker.contact])),
        complete: runner.isComplete(), score: runner.getScore(), services: runner.services?.exportState() ?? [], faults: runner.faults?.exportState() ?? [], objectives: runner.checkObjectives(),
        procedure: runner.procedure?.getSteps().map(step => {
          const evidence = runner.procedure!.getEvidence(step.id);
          const { timestamp: _timestamp, ...stableEvidence } = evidence ?? {};
          return { stepId: step.id, valid: runner.procedure!.isEvidenceValid(step.id), evidence: evidence ? stableEvidence as Omit<import('../types').CheckEvidence, 'timestamp'> : undefined };
        }) ?? []
      }
    };
  }

  compareWithRecordedSession(input: ReplayInput): ReplayComparison {
    if (input.recordingStatus !== 'COMPLETE' || !input.events || !input.initialSnapshot || !input.recordedSummary) return { status: 'INCOMPLETE', verified: false, reason: '当前记录缺少全部可重放输入、初态或原始摘要（旧日志或撤销分支仅供查看）' };
    const replay = this.replay(input);
    if (!replay.ok) return { status: 'MISMATCH', verified: false, reason: replay.failureReason, firstDifference: { eventId: replay.failureAtEventId, sequence: replay.failureAtStep !== undefined ? input.events[replay.failureAtStep]?.sequence : undefined, field: replay.failureField ?? 'events' }, replay };
    for (const checkpoint of input.recordedCheckpoints ?? []) {
      const actual = replay.checkpoints?.find(c => c.afterSequence === checkpoint.afterSequence);
      const difference = firstSummaryDifference(checkpoint.summary, actual?.summary);
      if (difference) return { status: 'MISMATCH', verified: false, reason: '原会话关键点与重放不一致', firstDifference: { sequence: checkpoint.afterSequence, eventId: input.events.find(e => e.sequence === checkpoint.afterSequence)?.eventId, field: difference }, replay };
    }
    const difference = firstSummaryDifference(input.recordedSummary, replay.stableSummary);
    if (difference) return { status: 'MISMATCH', verified: false, reason: '原会话最终摘要与重放不一致', firstDifference: { sequence: input.events[input.events.length - 1]?.sequence, eventId: input.events[input.events.length - 1]?.eventId, field: difference }, replay };
    return { status: 'VERIFIED', verified: true, replay };
  }

  /** 两次重放一致性仅验证运行时稳定性，不代替与原会话对账。 */
  verifyDeterminism(input: ReplayInput): { deterministic: boolean; first?: ReplaySummary; second?: ReplaySummary } {
    const first = this.replay(input), second = this.replay(input);
    return { deterministic: first.ok && second.ok && !firstSummaryDifference(first.stableSummary, second.stableSummary), first, second };
  }
}
function message(error: unknown): string { return error instanceof Error ? error.message : String(error); }
export default ReplayEngine;
