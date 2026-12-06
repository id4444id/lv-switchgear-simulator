import {
  EVENT_PROTOCOL_VERSION, EventEnvelope, SessionInput, SessionEvent,
  validateEventEnvelope, validateEventStream, replayInputs, legacyReplayCapability
} from '../types/events';

const envelope = (event: SessionInput): EventEnvelope<SessionInput> => ({
  protocolVersion: EVENT_PROTOCOL_VERSION, sessionId: 'session-1', eventId: 'event-1', sequence: 1,
  simTimeMs: 0, configVersion: 'test/1', configDigest: 'a'.repeat(64), operator: 'TRAINEE', origin: 'EXTERNAL', event,
});

describe('versioned session event protocol (runtime integration remains separate)', () => {
  test.each<SessionInput>([
    { kind: 'COMMAND', action: { type: 'OPEN', breakerId: '1AA0' } },
    { kind: 'SUBMIT_CHECK', checkId: 'check-isolation' },
    { kind: 'FAULT_INJECT', deviceId: '1AA0', faultKind: 'chargeMotor' },
    { kind: 'FAULT_CHECK', deviceId: '1AA0', checkId: 'check-control-power' },
    { kind: 'FAULT_CLEAR', deviceId: '1AA0' },
    { kind: 'NOTIFY', notificationId: 'grid-restored' },
    { kind: 'START_GENERATOR' },
    { kind: 'START_GENERATOR', delayMs: 123 },
    { kind: 'SESSION_CONTROL', control: 'START' },
    { kind: 'SESSION_CONTROL', control: 'PAUSE' },
    { kind: 'SESSION_CONTROL', control: 'RESUME' },
    { kind: 'SESSION_CONTROL', control: 'STOP' },
    { kind: 'SESSION_CONTROL', control: 'SET_SPEED', speed: 2 },
    { kind: 'ADVANCE_TIME', durationMs: 200 },
  ])('round-trips input %p with explicit provenance', input => {
    const before = envelope(input);
    const after: unknown = JSON.parse(JSON.stringify(before));
    expect(() => validateEventEnvelope(after, { operator: 'TRAINEE', mode: 'practice' })).not.toThrow();
    expect(after).toEqual(before);
  });

  test.each([
    { protocolVersion: 2 }, { sequence: 0 }, { sequence: 1.5 }, { simTimeMs: -1 },
    { simTimeMs: Infinity }, { operator: 'INSTRUCTOR' }, { configDigest: 'unhashed-version' },
    { event: { kind: 'COMMAND', action: { type: 'OPEN' } } },
    { event: { kind: 'COMMAND', action: { type: 'FAULT_INJECT', breakerId: '1AA0' } } },
    { event: { kind: 'COMMAND', action: { type: 'CABINET_CONTROL', deviceId: '1AA0', payload: { operation: 'UNKNOWN' } } } },
    { event: { kind: 'COMMAND', action: { type: 'KEY_INSERT', deviceId: '1AA0', keyId: 42 } } },
    { event: { kind: 'SESSION_CONTROL', control: 'SET_SPEED', speed: 0 } },
    { event: { kind: 'START_GENERATOR', delayMs: -1 } },
    { event: { kind: 'PROTECTION_SIGNAL', deviceId: '1AA0' } },
    { event: { kind: 'FAULT_INJECT', deviceId: '1AA0', faultKind: 'invented' } },
    { event: { kind: 'COMMAND', action: { type: 'ATS_INTERNAL_COMMIT', atsId: 'ATS' } } },
    { event: { kind: 'COMMAND', action: { type: 'BREAKER_TRIP', breakerId: '1AA0', source: 'PROTECTION' } } },
  ])('rejects malformed or forged envelope %p', patch => {
    expect(() => validateEventEnvelope({ ...envelope({ kind: 'START_GENERATOR' }), ...patch })).toThrow('非法会话事件');
  });

  test('SYSTEM保护信号保留命令去重关联，跨realm JSON对象可导入', () => {
    const signal = { ...envelope({ kind: 'PROTECTION_SIGNAL', deviceId: '1AA0', commandId: 'trip-1' }), commandId: 'trip-1', operator: 'SYSTEM' as const };
    expect(() => validateEventEnvelope(structuredClone(signal))).not.toThrow();
    expect(() => validateEventEnvelope({ ...signal, operator: 'TRAINEE' })).toThrow('保护');
    expect(() => validateEventEnvelope({ ...signal, commandId: 'different' })).toThrow('关联');
  });

  test('envelope operator cannot replace authenticated caller or exam policy', () => {
    const input = envelope({ kind: 'FAULT_INJECT', deviceId: '1AA0', faultKind: 'protection' });
    expect(() => validateEventEnvelope({ ...input, operator: 'SYSTEM' }, { operator: 'TRAINEE', mode: 'exam' })).toThrow('身份');
    expect(() => validateEventEnvelope(input, { operator: 'TRAINEE', mode: 'exam' })).toThrow('权限');
    const renamed = envelope({ kind: 'COMMAND', action: { type: 'SOURCE_CHANGE', payload: { utilityA_ok: false } } });
    expect(() => validateEventEnvelope(renamed, { operator: 'TRAINEE', mode: 'exam' })).toThrow('权限');
  });

  test.each<SessionEvent['event']>([
    { kind: 'GENERATOR_READY' }, { kind: 'RECHARGE_COMPLETED', deviceId: '1AA0' },
    { kind: 'SERVICE_RECOVERED', serviceId: 'service-1' }, { kind: 'SCENARIO_EVENT', scenarioEventId: 'grid-event' },
  ])('derived event %p has causal linkage and is excluded from replay inputs', derived => {
    const first = envelope({ kind: 'START_GENERATOR' });
    const next = { ...first, eventId: 'event-2', sequence: 2, simTimeMs: 10, origin: 'DERIVED', operator: 'SYSTEM', causeId: first.eventId, event: derived };
    const stream: unknown = JSON.parse(JSON.stringify([first, next]));
    validateEventStream(stream);
    expect(replayInputs(stream)).toEqual([first]);
    expect(() => validateEventStream([first, { ...next, operator: 'TRAINEE' }])).toThrow();
    expect(() => validateEventStream([first, { ...next, causeId: 'missing' }])).toThrow('因果');
  });

  test('strict import rejects duplicate ids, order/time regression, mixed sessions and configs', () => {
    const first = envelope({ kind: 'SUBMIT_CHECK', checkId: 'isolation' });
    const next = { ...first, eventId: 'event-2', sequence: 2, simTimeMs: 10 };
    for (const patch of [{ eventId: first.eventId }, { sequence: 1 }, { sessionId: 'other' }, { configDigest: 'b'.repeat(64) }, { configVersion: 'other' }]) {
      expect(() => validateEventStream([first, { ...next, ...patch }])).toThrow();
    }
    expect(() => validateEventStream([{ ...first, simTimeMs: 20 }, next])).toThrow('乱序');
    expect(() => validateEventEnvelope(first, { configDigest: 'b'.repeat(64) })).toThrow('不兼容');
  });

  test('matching command correlation and JSON data are required; old logs remain explicitly lossy', () => {
    const first = envelope({ kind: 'COMMAND', action: { type: 'OPEN', breakerId: '1AA0', commandId: 'cmd-1' } });
    expect(() => validateEventEnvelope({ ...first, commandId: 'cmd-1', result: { status: 'DUPLICATE', reasonCode: 'DUPLICATE_COMMAND' } })).not.toThrow();
    expect(() => validateEventEnvelope({ ...first, commandId: 'cmd-2' })).toThrow('关联');
    expect(() => validateEventEnvelope({ ...first, metadata: () => 1 })).toThrow('JSON');
    expect(legacyReplayCapability()).toEqual({ replayable: false, reasonCode: 'LEGACY_LOG_INCOMPLETE' });
    expect(() => validateEventEnvelope({ timestamp: 123, action: { type: 'OPEN' }, result: 'ALLOWED' })).toThrow();
  });
});

test('branchEpoch只允许在成功回滚后切换，分支内时间倒退仍拒绝', () => {
  const first = { ...envelope({ kind: 'TAKE_CHECKPOINT' }), branchEpoch: 0, simTimeMs: 100 };
  const rollback = { ...first, eventId: 'rollback', sequence: 2, simTimeMs: 200, event: { kind: 'ROLLBACK_SESSION' as const, checkpointId: 'checkpoint_1' }, result: { status: 'COMMITTED' as const } };
  const after = { ...first, eventId: 'after', sequence: 3, branchEpoch: 1, simTimeMs: 100 };
  expect(() => validateEventStream([first, rollback, after])).not.toThrow();
  expect(() => validateEventStream([first, { ...rollback, result: { status: 'REJECTED' } }, after])).toThrow('epoch');
  expect(() => validateEventStream([first, { ...rollback, event: { kind: 'TAKE_CHECKPOINT' } }, after])).toThrow('epoch');
  expect(() => validateEventStream([first, rollback, { ...after, branchEpoch: 0 }])).toThrow('乱序');
  expect(() => validateEventEnvelope(envelope({ kind: 'RESTORE_BOUNDARY', paused: true, speed: 1 }))).toThrow('操作者');
});
