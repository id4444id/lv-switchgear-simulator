import { loadFrontendPure } from './helpers/loadFrontendPure';
const { breakerIndicators } = loadFrontendPure('hooks/breakerIndicators.ts');
const base = { contact: 'OPEN', pos: 'CONNECTED', spring_energy: 'CHARGED', trip_state: 'NOT_TRIPPED', protection_indication: 'NORMAL' };
test('已储能不直接显示就绪：闭合、挂牌、待复位或内核拒绝时不显示 OK', () => {
  expect(breakerIndicators(base, true).ready).toBe(true);
  for (const state of [{ ...base, contact: 'CLOSED' }, { ...base, tag_LOTO: 'ON' }, { ...base, trip_state: 'TRIPPED' }]) {
    expect(breakerIndicators(state, true)).toMatchObject({ charged: true, ready: false, spring: 'CHARGED\nNOT READY' });
  }
  expect(breakerIndicators(base, false).ready).toBe(false);
});
test('机械复位与保护指示分别显示，权威储能字段优先于兼容别名', () => {
  expect(breakerIndicators({ ...base, protection_indication: 'TRIPPED' }, true)).toMatchObject({ resetRaised: false, protection: true });
  expect(breakerIndicators({ ...base, spring_energy: 'DISCHARGED', charged: true }, true)).toMatchObject({ charged: false, ready: false });
});
