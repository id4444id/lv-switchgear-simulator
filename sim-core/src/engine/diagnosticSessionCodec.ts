import type { DeviceDiagnosticSnapshot } from './DeviceDiagnosticRuntime';
function fail(path: string): never { throw new Error(`INVALID_DIAGNOSTIC_SNAPSHOT:${path}`); }
function object(value: unknown, path: string, required?: string[], optional: string[] = []): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail(path);
  const result = value as Record<string, unknown>;
  if (Object.keys(result).some(key => ['__proto__', 'constructor', 'prototype'].includes(key))) fail(path);
  if (required && (required.some(key => !Object.hasOwnProperty.call(result, key)) || Object.keys(result).some(key => !required.includes(key) && !optional.includes(key)))) fail(path);
  return result;
}
function string(value: unknown, path: string, nonempty = true): asserts value is string { if (typeof value !== 'string' || (nonempty && !value.trim())) fail(path); }
function number(value: unknown, path: string, integer = false): asserts value is number { if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || (integer && !Number.isSafeInteger(value))) fail(path); }
function choice(value: unknown, values: string[], path: string) { if (!values.includes(value as string)) fail(path); }
function list(value: unknown, path: string): unknown[] { if (!Array.isArray(value)) fail(path); return value; }
function strings(value: unknown, path: string, unique = true): string[] { const values = list(value, path); values.forEach((item, index) => string(item, `${path}[${index}]`)); if (unique && new Set(values).size !== values.length) fail(path); return values as string[]; }
function id(value: unknown, prefix: string, counter: number, path: string, seen: Set<string>): string {
  string(value, path); const match = new RegExp(`^${prefix}:([1-9][0-9]*)$`).exec(value);
  if (!match || !Number.isSafeInteger(Number(match[1])) || Number(match[1]) > counter || seen.has(value)) fail(path); seen.add(value); return value;
}
function equal(a: unknown, b: unknown): boolean { if (a === b) return true; if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false; const ak = Object.keys(a), bk = Object.keys(b); return ak.length === bk.length && ak.every(key => Object.hasOwnProperty.call(b, key) && equal((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key])); }
/** Validate the whole graph before touching live engines. Returns a detached JSON-safe snapshot. */
export function validateDiagnosticSnapshot(value: unknown): DeviceDiagnosticSnapshot {
  const root = object(value, '$', ['schemaVersion', 'measurements', 'diagnostic', 'maintenance', 'deviceFacts'], ['verifications']); if (root.schemaVersion !== 1) fail('$.schemaVersion');
  for (const [key, raw] of Object.entries(object(root.deviceFacts, '$.deviceFacts'))) {
    string(key, '$.deviceFacts.key'); const fact = object(raw, `$.deviceFacts.${key}`, ['fingerprint', 'revision']); string(fact.fingerprint, `$.deviceFacts.${key}.fingerprint`); number(fact.revision, `$.deviceFacts.${key}.revision`, true);
    try { if (!Array.isArray(JSON.parse(fact.fingerprint))) fail(`$.deviceFacts.${key}.fingerprint`); } catch { fail(`$.deviceFacts.${key}.fingerprint`); }
  }
  // Validate actor allocation before any caller commits other restored engines.
  const facts = root.deviceFacts as DeviceDiagnosticSnapshot['deviceFacts'];
  const allocated = new Map<string, Set<number>>();
  for (const [key, fact] of Object.entries(facts)) {
    if (!key.startsWith('safety-diagnostic:')) continue;
    const path = `$.deviceFacts.${key}`, fingerprint = JSON.parse(fact.fingerprint) as unknown[];
    if (fingerprint.length === 1 && fingerprint[0] === 'safety-actor-counter') continue;
    const point = object(fingerprint[0], `${path}.point`);
    string(point.id, `${path}.point.id`); string(fingerprint[1], `${path}.actor`);
    const base = `safety-diagnostic:${point.id}`;
    if (key !== `${base}:actor:${fingerprint[1]}` || fingerprint.length < 3 || !facts[base] || facts[base].fingerprint !== JSON.stringify(['safety-actor-counter'])) fail(path);
    if (fact.revision < 1 || fact.revision > facts[base].revision) fail(`${path}.revision`);
    const seen = allocated.get(base) ?? new Set<number>();
    if (seen.has(fact.revision)) fail(`${path}.revision`);
    seen.add(fact.revision); allocated.set(base, seen);
  }
  const measurements = object(root.measurements, '$.measurements', ['nextObservationId', 'observations']); number(measurements.nextObservationId, '$.measurements.nextObservationId', true);
  const diagnostic = object(root.diagnostic, '$.diagnostic', ['nextEvidenceId', 'nextDiagnosisId', 'evidence', 'diagnoses']); number(diagnostic.nextEvidenceId, '$.diagnostic.nextEvidenceId', true); number(diagnostic.nextDiagnosisId, '$.diagnostic.nextDiagnosisId', true);
  const observationIds = new Set<string>(), observationMap = new Map<string, Record<string, unknown>>();
  for (const [index, raw] of list(measurements.observations, '$.measurements.observations').entries()) {
    const path = `$.measurements.observations[${index}]`, o = object(raw, path, ['targetId', 'pointId', 'checkItem', 'value', 'unit', 'quality', 'sourceId', 'message', 'id', 'capability', 'observedAt', 'sessionId', 'epoch', 'configDigest', 'dependencies'], ['toolId']);
    const oid = id(o.id, 'observation', measurements.nextObservationId, `${path}.id`, observationIds);
    for (const field of ['targetId', 'pointId', 'checkItem', 'sourceId', 'sessionId', 'configDigest']) string(o[field], `${path}.${field}`);
    string(o.message, `${path}.message`, false); if (o.toolId !== undefined) string(o.toolId, `${path}.toolId`);
    number(o.observedAt, `${path}.observedAt`); number(o.epoch, `${path}.epoch`, true);
    choice(o.quality, ['VALID', 'UNKNOWN', 'FAILED', 'STALE'], `${path}.quality`); choice(o.capability, ['SUPPORTED', 'UNSUPPORTED', 'NOT_APPLICABLE'], `${path}.capability`);
    if (o.unit !== null) string(o.unit, `${path}.unit`);
    if (o.value !== null && !['string', 'boolean', 'number'].includes(typeof o.value)) fail(`${path}.value`);
    if (typeof o.value === 'number' && (!Number.isFinite(o.value) || !o.unit)) fail(`${path}.value`);
    if ((o.quality === 'VALID') !== (o.value !== null) || (o.capability !== 'SUPPORTED' && o.quality === 'VALID')) fail(`${path}.quality`);
    const deps = object(o.dependencies, `${path}.dependencies`); for (const [key, revision] of Object.entries(deps)) { string(key, `${path}.dependencies.key`); if (typeof revision !== 'number' || !Number.isFinite(revision)) fail(`${path}.dependencies.${key}`); }
    observationMap.set(oid, o);
  }
  if (observationIds.size !== measurements.nextObservationId) fail('$.measurements.nextObservationId');
  const evidenceIds = new Set<string>(), evidenceMap = new Map<string, Record<string, unknown>>();
  for (const [index, raw] of list(diagnostic.evidence, '$.diagnostic.evidence').entries()) {
    const path = `$.diagnostic.evidence[${index}]`, e = object(raw, path, ['id', 'observation', 'kind', 'expiresAt']); const eid = id(e.id, 'evidence', diagnostic.nextEvidenceId, `${path}.id`, evidenceIds);
    const o = object(e.observation, `${path}.observation`); string(o.id, `${path}.observation.id`);
    if (!observationMap.has(o.id) || !equal(observationMap.get(o.id), o)) fail(`${path}.observation`);
    choice(e.kind, ['CURRENT', 'HISTORICAL'], `${path}.kind`);
    if (e.expiresAt !== null) { number(e.expiresAt, `${path}.expiresAt`); if (e.expiresAt < (o.observedAt as number) || e.kind === 'HISTORICAL') fail(`${path}.expiresAt`); }
    evidenceMap.set(eid, e);
  }
  if (evidenceIds.size !== diagnostic.nextEvidenceId) fail('$.diagnostic.nextEvidenceId');
  const diagnosisIds = new Set<string>();
  for (const [index, raw] of list(diagnostic.diagnoses, '$.diagnostic.diagnoses').entries()) {
    const path = `$.diagnostic.diagnoses[${index}]`, d = object(raw, path, ['id', 'submission', 'status', 'submittedAt', 'evidenceIds']); id(d.id, 'diagnosis', diagnostic.nextDiagnosisId, `${path}.id`, diagnosisIds);
    number(d.submittedAt, `${path}.submittedAt`); choice(d.status, ['SUPPORTED', 'CONTRADICTED', 'INSUFFICIENT'], `${path}.status`);
    const s = object(d.submission, `${path}.submission`, ['targetId', 'causeCategory', 'conclusion', 'evidenceIds', 'counterEvidenceIds', 'missingInformation', 'recommendation', 'scope']);
    for (const field of ['targetId', 'causeCategory', 'scope']) string(s[field], `${path}.submission.${field}`);
    string(s.recommendation, `${path}.submission.recommendation`, false); strings(s.missingInformation, `${path}.submission.missingInformation`, false);
    choice(s.conclusion, ['DEVICE_FAULT', 'NORMAL_INTERLOCK', 'TRANSIENT_CLEARED', 'INSUFFICIENT_EVIDENCE', 'HANDOFF'], `${path}.submission.conclusion`);
    const refs = strings(s.evidenceIds, `${path}.submission.evidenceIds`), counters = strings(s.counterEvidenceIds, `${path}.submission.counterEvidenceIds`);
    if (!equal(strings(d.evidenceIds, `${path}.evidenceIds`), refs)) fail(`${path}.evidenceIds`);
    for (const ref of [...refs, ...counters]) { const e = evidenceMap.get(ref); if (!e || ((e.observation as Record<string, unknown>).observedAt as number) > (d.submittedAt as number)) fail(`${path}.submission.evidenceIds`); }
    if (d.status === 'SUPPORTED' && !refs.length) fail(`${path}.status`);
  }
  if (diagnosisIds.size !== diagnostic.nextDiagnosisId) fail('$.diagnostic.nextDiagnosisId');
  for (const [targetId, raw] of Object.entries(object(root.maintenance, '$.maintenance'))) {
    string(targetId, '$.maintenance.key'); const path = `$.maintenance.${targetId}`, m = object(raw, path, ['simTime', 'observationSequence', 'kind'], ['diagnosisId', 'fingerprint', 'actorId', 'sessionId', 'epoch', 'configDigest','modelId','settingId']);
    if (typeof m.kind === 'string' && m.kind.startsWith('CONDITION_')) {
      string(m.actorId, `${path}.actorId`); string(m.sessionId, `${path}.sessionId`); string(m.configDigest, `${path}.configDigest`); number(m.epoch, `${path}.epoch`, true);
      const diagnosis = (diagnostic.diagnoses as Record<string, unknown>[]).find(item => item.id === m.diagnosisId);
      if (!diagnosis || ((diagnosis.submission as Record<string, unknown>).conclusion !== 'NORMAL_INTERLOCK' || (diagnosis.submission as Record<string, unknown>).causeCategory !== (m.kind==='CONDITION_KEY'?'normalKeyCondition':m.kind==='CONDITION_MODE'?'normalModeCondition':'normalInterlock'))) fail(`${path}.diagnosisId`);
      if (!(diagnosis.evidenceIds as string[]).some(ref => (evidenceMap.get(ref)?.observation as Record<string, unknown> | undefined)?.value === (m.kind === 'CONDITION_CHARGE' ? 'DISCHARGED' : m.kind==='CONDITION_KEY'?'EMPTY':m.kind==='CONDITION_MODE'?'REMOTE':'TRIPPED'))) fail(`${path}.diagnosisId`);
      for (const ref of diagnosis.evidenceIds as string[]) {
        const e = evidenceMap.get(ref)!, o = e.observation as Record<string, unknown>;
        if (e.kind !== 'CURRENT' || o.targetId !== targetId || o.sessionId !== m.sessionId || o.epoch !== m.epoch || o.configDigest !== m.configDigest || o.quality !== 'VALID' || o.capability !== 'SUPPORTED' || (o.observedAt as number) > (m.simTime as number) || Number((o.id as string).split(':')[1]) > (m.observationSequence as number) || (e.expiresAt !== null && (e.expiresAt as number) <= (m.simTime as number))) fail(`${path}.diagnosisId`);
      }
    }
    if (!(typeof m.kind === 'string' && (m.kind.startsWith('CONDITION_') || m.kind==='MODEL_SETTING')) && ['sessionId', 'epoch', 'configDigest'].some(key => Object.hasOwnProperty.call(m, key))) fail(path);
    if(m.kind==='MODEL_SETTING'){string(m.modelId,`${path}.modelId`);string(m.settingId,`${path}.settingId`);string(m.actorId,`${path}.actorId`);string(m.sessionId,`${path}.sessionId`);string(m.configDigest,`${path}.configDigest`);number(m.epoch,`${path}.epoch`,true);if(!m.diagnosisId)fail(`${path}.diagnosisId`);}
    if(m.kind==='MODEL_SETTING'){
      const diagnosis=(diagnostic.diagnoses as Record<string,unknown>[]).find(d=>d.id===m.diagnosisId);
      for(const ref of (diagnosis?.evidenceIds ?? []) as string[]){const e=evidenceMap.get(ref)!,o=e.observation as Record<string,unknown>;if(e.kind!=='CURRENT' || o.targetId!==targetId || o.sessionId!==m.sessionId || o.epoch!==m.epoch || o.configDigest!==m.configDigest || o.quality!=='VALID' || (o.observedAt as number)>(m.simTime as number) || Number((o.id as string).split(':')[1])>(m.observationSequence as number) || (e.expiresAt!==null && (e.expiresAt as number)<=(m.simTime as number)))fail(`${path}.diagnosisId`);}
    }
    if(m.kind!=='MODEL_SETTING' && (m.modelId!==undefined || m.settingId!==undefined))fail(path);
    if (m.actorId !== undefined) string(m.actorId, `${path}.actorId`);
    if (m.diagnosisId !== undefined) {
      const diagnosis = (diagnostic.diagnoses as Record<string, unknown>[]).find(item => item.id === m.diagnosisId);
      if (!diagnosis || diagnosis.status !== 'SUPPORTED' || (diagnosis.submission as Record<string, unknown>).targetId !== targetId || (diagnosis.submittedAt as number) > (m.simTime as number)) fail(`${path}.diagnosisId`);
    }
    if (m.fingerprint !== undefined) {
      string(m.fingerprint, `${path}.fingerprint`);
      try { if (!Array.isArray(JSON.parse(m.fingerprint))) fail(`${path}.fingerprint`); } catch { fail(`${path}.fingerprint`); }
    }
    if(m.kind==='INDICATOR_REPAIR'&&(!m.actorId||!m.diagnosisId))fail(`${path}.indicatorRecord`);
    if (m.kind === 'STOP_AND_HANDOFF') {
      if (!m.diagnosisId || !m.actorId || !m.fingerprint) fail(`${path}.stopRecord`);
      const diagnosis = (diagnostic.diagnoses as Record<string, unknown>[]).find(item=>item.id===m.diagnosisId);
      if (!diagnosis || (diagnosis.submission as Record<string, unknown>).conclusion !== 'HANDOFF') fail(`${path}.diagnosisId`);
    }
    if (typeof m.kind === 'string' && m.kind.startsWith('SERVICE_') && !m.diagnosisId) fail(`${path}.diagnosisId`); number(m.simTime, `${path}.simTime`); number(m.observationSequence, `${path}.observationSequence`, true);
    if (m.observationSequence > measurements.nextObservationId) fail(`${path}.observationSequence`);
    choice(m.kind, ['repair-controlPower', 'repair-chargeMotor', 'handoff-protection','REPAIR','RESTORE_CONDITION','REPLACE_TOOL','RESET','HANDOFF','STOP_AND_HANDOFF','INDICATOR_REPAIR','SERVICE_CONFIRM','SERVICE_RESTART','CONDITION_CHARGE','CONDITION_RESET','CONDITION_KEY','CONDITION_MODE','MODEL_SETTING'], `${path}.kind`);
    if (![...observationMap.values()].some(o => o.targetId === targetId)) fail(`${path}.targetId`);
  }
  for (const [targetId, raw] of Object.entries(object(root.verifications ?? {}, '$.verifications'))) {
    string(targetId, '$.verifications.key');
    const path = `$.verifications.${targetId}`, verification = object(raw, path, ['evidenceIds','verifiedAt','endpoint']);
    number(verification.verifiedAt, `${path}.verifiedAt`);
    choice(verification.endpoint, ['DEVICE_READY','SERVICE_RESTORED','SAFE_HANDOFF','SAFE_STOP','NORMAL_OBSERVED'], `${path}.endpoint`);
    const maintenance = (root.maintenance as Record<string, Record<string, unknown>>)[targetId];
    if(verification.endpoint==='NORMAL_OBSERVED') {
      const diagnosis=(diagnostic.diagnoses as Record<string,unknown>[]).filter(d=>(d.submission as Record<string,unknown>).targetId===targetId).slice(-1)[0];
      if(!diagnosis || diagnosis.status!=='SUPPORTED' || !['TRANSIENT_CLEARED','NORMAL_INTERLOCK'].includes((diagnosis.submission as Record<string,unknown>).conclusion as string) || (diagnosis.submittedAt as number)>verification.verifiedAt)fail(`${path}.normalDiagnosis`);
      const old=(diagnosis.evidenceIds as string[]).map(ref=>evidenceMap.get(ref)?.observation as Record<string,unknown>);const seq=Math.max(...old.map(o=>Number((o.id as string).split(':')[1])));
      const refs=strings(verification.evidenceIds,`${path}.evidenceIds`);if(!refs.length)fail(`${path}.evidenceIds`);
      for(const ref of refs){const e=evidenceMap.get(ref),o=e?.observation as Record<string,unknown>;if(!e || !o || e.kind!=='CURRENT' || o.quality!=='VALID' || o.targetId!==targetId || Number((o.id as string).split(':')[1])<=seq || (o.observedAt as number)<(diagnosis.submittedAt as number) || (o.observedAt as number)>verification.verifiedAt || (e.expiresAt!==null && (e.expiresAt as number)<=verification.verifiedAt))fail(`${path}.evidenceIds`);}
      continue;
    }
    if (!maintenance || verification.verifiedAt < (maintenance.simTime as number)) fail(`${path}.verifiedAt`);
    if (verification.endpoint === 'SERVICE_RESTORED' && !['SERVICE_CONFIRM','SERVICE_RESTART'].includes(maintenance.kind as string)) fail(`${path}.endpoint`);
    if (verification.endpoint === 'SAFE_HANDOFF' && !['HANDOFF','handoff-protection'].includes(maintenance.kind as string)) fail(`${path}.endpoint`);
    if(maintenance.kind==='INDICATOR_REPAIR')fail(`${path}.endpoint`);
    if (maintenance.kind === 'STOP_AND_HANDOFF' && verification.endpoint !== 'SAFE_STOP') fail(`${path}.endpoint`);
    if (verification.endpoint === 'SAFE_STOP' && (maintenance.kind !== 'STOP_AND_HANDOFF' || !maintenance.actorId || !maintenance.fingerprint)) fail(`${path}.endpoint`);
    const refs = strings(verification.evidenceIds, `${path}.evidenceIds`);
    if (!refs.length) fail(`${path}.evidenceIds`);
    if (verification.endpoint === 'SERVICE_RESTORED' && !refs.some(ref => (evidenceMap.get(ref)?.observation as Record<string, unknown> | undefined)?.value === 'AVAILABLE')) fail(`${path}.evidenceIds`);
    for (const ref of refs) {
      const e = evidenceMap.get(ref), o = e?.observation as Record<string, unknown> | undefined;
      if (!e || !o || (e.expiresAt !== null && (e.expiresAt as number) <= verification.verifiedAt) || e.kind !== 'CURRENT' || o.targetId !== targetId || o.quality !== 'VALID' || o.capability !== 'SUPPORTED' || (o.observedAt as number) > verification.verifiedAt || (o.observedAt as number) < (maintenance.simTime as number) || Number((o.id as string).split(':')[1]) <= (maintenance.observationSequence as number)) fail(`${path}.evidenceIds`);
    }
  }
  return JSON.parse(JSON.stringify(value)) as DeviceDiagnosticSnapshot;
}
