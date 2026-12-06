import { loadFrontendPure } from './helpers/loadFrontendPure';
const { movementInputAllowed, createMovementKeys, clearMovementKeys, isEditingTarget } = loadFrontendPure('hooks/navigationInput.ts');
const { canOwnPointer, accumulatePointerMotion, keyAngleForMode } = loadFrontendPure('hooks/cabinetGesture.ts');

test('移动只在启用、锁定、未暂停和未编辑文本时允许', () => {
  const active = { enabled: true, locked: true, paused: false, editing: false };
  expect(movementInputAllowed(active)).toBe(true);
  for (const changed of [{ enabled: false }, { locked: false }, { paused: true }, { editing: true }]) expect(movementInputAllowed({ ...active, ...changed })).toBe(false);
});
test('进入输入框、暂停、失锁的清理可消除之前按住的WASD', () => {
  const keys = createMovementKeys(); keys.forward = true; keys.left = true;
  clearMovementKeys(keys);
  expect(Object.values(keys)).toEqual([false, false, false, false]);
  expect(isEditingTarget(null)).toBe(false);
  expect(isEditingTarget({ closest: (selector: string) => selector.includes('textarea') ? {} : null })).toBe(true);
});
test('第二指和重复按下不能接管已有指针，释放后可重新开始', () => {
  expect(canOwnPointer(null, 10)).toBe(true);
  expect(canOwnPointer(10, 11)).toBe(false);
  expect(canOwnPointer(10, 10)).toBe(false);
  expect(canOwnPointer(null, 11)).toBe(true);
});
test('多个小位移累加超过阈值才转动，反向抵消不会无中生有', () => {
  const first = accumulatePointerMotion(0, 1);
  expect(first).toEqual({ pending: 1, amount: 0 });
  expect(accumulatePointerMotion(first.pending, 1)).toEqual({ pending: 0, amount: 2 });
  expect(accumulatePointerMotion(first.pending, -1)).toEqual({ pending: 0, amount: 0 });
  expect(accumulatePointerMotion(0, NaN)).toEqual({ pending: 0, amount: 0 });
});
test('钥匙静态竖向启用/横向拔出与模型绝对角度一致，90度只表示教学行程', () => {
  expect(keyAngleForMode('enabled')).toBe(0);
  for (const mode of ['release', 'seated', 'tray']) expect(keyAngleForMode(mode)).toBe(Math.PI / 2);
});
