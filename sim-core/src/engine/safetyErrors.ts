export class SafetyActionError extends Error {
  constructor(readonly reasonCode: string, message: string) { super(message); this.name = 'SafetyActionError'; }
}
export function safetyRequire(condition: unknown, reasonCode: string, message: string): asserts condition {
  if (!condition) throw new SafetyActionError(reasonCode, message);
}
