/** Evidence is never evicted: admission fails before sampling or mutating IDs. */
export const HISTORY_LIMITS = Object.freeze({ observations: 12000, evidence: 12000, diagnoses: 4000 });
export function assertHistoryCapacity(kind: keyof typeof HISTORY_LIMITS, count: number, additional = 1): void {
  if (!Number.isSafeInteger(count) || count < 0 || !Number.isSafeInteger(additional) || additional < 0 || count + additional > HISTORY_LIMITS[kind])
    throw new Error(`HISTORY_CAPACITY_EXCEEDED:${kind}:${HISTORY_LIMITS[kind]}`);
}
export function historyCapacity(kind: keyof typeof HISTORY_LIMITS, count: number) {
  return { used: count, limit: HISTORY_LIMITS[kind], remaining: Math.max(0, HISTORY_LIMITS[kind] - count), policy: 'REJECT_NEW_KEEP_EVIDENCE' as const };
}
