import type { GlobalState } from '../types';
import type { ObservationSample } from '../types/Diagnostics';

/** Read-only teaching views of authoritative switching facts, never fault registry answers.
 * These views assert neither generator capacity nor actual field instrument readings.
 * Wire through getExternalObservation for field=basic-state measurement points.
 */
export function basicDiagnosticObservation(state: GlobalState, pointId: string, targetId: string): ObservationSample | undefined {
  if (!pointId.startsWith(`${targetId}:basic:`)) return undefined;
  const item = pointId.slice(`${targetId}:basic:`.length);
  // Explicit virtual diagnostic work order binds topology observations to 1AA0's safe handoff.
  const scoped: Record<string,[string,string]> = {
    'scope-branch-contact':['VBR_1AA4','branch-contact'],
    'scope-source-a':['UTILITY_A','available'], 'scope-source-b':['UTILITY_B','available'],
    'scope-generator-phase':['GEN','phase'], 'scope-ats-selected-source':['3AA7','selected-source'],
    'scope-main3-position':['3AA0','actual-position'], 'scope-main3-contact':['3AA0','actual-contact'], 'scope-main3-loto':['3AA0','loto'],
    'scope-generator-running':['GEN','running'], 'scope-generator-ready':['GEN','ready'],
    'scope-ats-output':['3AA7','output-isolator'], 'scope-ats-emergency':['3AA7','emergency-contact'],
    'scope-isolation-position':['isolation-cart','actual-position'], 'scope-isolation-feedback':['isolation-cart','position-feedback'],
    'scope-isolation-agreement':['isolation-cart','position-agreement'], 'scope-isolation-blocked':['isolation-cart','blocked-motion'],
    'scope-ats-normal':['3AA7','normal-contact'], 'scope-ats-mode':['3AA7','mode'],
    ...Object.fromEntries([1,2,3,4].map(i=>[`scope-region-${i}`,[`BUS${i}`,'energized'] as [string,string]]))
  };
  if (targetId === '1AA0' && scoped[item]) { const [target,check]=scoped[item]; return basicDiagnosticObservation(state, `${target}:basic:${check}`, target); }
  let value: ObservationSample['value'] = null;
  const breaker = state.breakers[targetId], node = state.nodes[targetId], ats = state.ats[targetId];
  if (targetId === 'GEN') {
    const gen = state.sources.gen;
    if (item === 'running') value = gen.running;
    if (item === 'ready') value = gen.ready;
    if (item === 'phase') value = gen.phase ?? null;
  }
  if (targetId === 'UTILITY_A' && item === 'available') value = state.sources.utilityA_ok;
  if (targetId === 'UTILITY_B' && item === 'available') value = state.sources.utilityB_ok;
  if (state.switches[targetId] && item==='branch-contact') value=state.switches[targetId].contact;
  if (node) {
    if (item === 'energized') value = node.energized;
    if (item === 'source') value = node.source;
    if (item === 'conflict') value = node.conflict;
    if (item === 'active-path') value = node.activePath ? JSON.stringify(node.activePath) : null;
  }
  if (ats) {
    if (item === 'mode') value = ats.mode;
    if (item === 'selected-source') value = ats.selectedSource;
    if (item === 'bypass-handle') value = ats.bypassHandle;
    if (item === 'transfer-phase') value = ats.transferPhase ?? null;
    if (item === 'normal-contact') value = ats.contacts.NORMAL_CONTACT;
    if (item === 'emergency-contact') value = ats.contacts.EMERG_CONTACT;
    if (item === 'output-isolator') value = ats.contacts.OUTPUT_ISOLATOR;
  }
  if (breaker) {
    if (item === 'display-power') value=state.cabinets?.[targetId]?.auxiliaryPower??null;
    if (item === 'control-mode') value=breaker.control_mode??null;
    if (item === 'loto') value = breaker.tag_LOTO ?? 'OFF';
    if (item === 'actual-position') value = breaker.pos;
    if (item === 'actual-contact') value = breaker.contact;
    if (item === 'position-feedback') value = breaker.position_contacts ? JSON.stringify(breaker.position_contacts) : null;
    if (item === 'position-agreement' && breaker.position_contacts) {
      const pc = breaker.position_contacts;
      value = pc.CE === (breaker.pos === 'CONNECTED') && pc.CT === (breaker.pos === 'TEST') && pc.CD === (breaker.pos === 'DISCONNECTED');
    }
    if (item === 'protection-indication') value = breaker.protection_indication ?? null;
    // Key IDs are operational facts, unlike undisclosed root-cause/variant identifiers.
    if (item === 'key-slot') value = breaker.keySlot ?? 'EMPTY';
  }
  if (state.keys[targetId] && item === 'key-location') value = state.keys[targetId].location;
  if (state.safety?.enabled) {
    const isolation = state.safety.isolationDevices[targetId];
    if (isolation && item === 'blocked-motion') value = isolation.jammed;
    if (isolation && item === 'actual-position') value = isolation.position;
    if (isolation && item === 'position-feedback') value = isolation.auxiliaryPosition;
    if (isolation && item === 'position-agreement') value = isolation.position === isolation.auxiliaryPosition;
  }
  if (value === 'UNKNOWN') value = null;
  return { value, quality: value === null ? 'UNKNOWN' : 'VALID', unit: null, sourceId: 'teaching-topology', message: value === null ? '现有模型缺少该项事实，不能按正常处理。' : '虚拟教学状态投影；非现场测量。' };
}

/** Dependency fingerprint uses exactly the same public facts as the observation view. */
export function basicDiagnosticFingerprint(state: GlobalState, pointId: string, targetId: string): string | undefined {
  const observation = basicDiagnosticObservation(state, pointId, targetId);
  return observation ? JSON.stringify([observation.quality, observation.value]) : undefined;
}
