import { RuleEngine } from '../engine/RuleEngine';
import { ConfigLoader } from '../config';
import { StateStore } from '../state/StateStore';
const loader = new ConfigLoader('./config-data'), store = new StateStore(); store.initFromTopology(loader.loadTopology());
const state = store.getState();
const pairs = [
  ['CLOSE','BREAKER_CLOSE'], ['OPEN','BREAKER_OPEN'], ['RACK_IN','BREAKER_RACK_IN'],
  ['RACK_OUT','BREAKER_RACK_OUT'], ['CHARGE','BREAKER_CHARGE'], ['RESET_TRIP','BREAKER_RESET'],
];
describe('review: symmetric rule aliases remain fail-closed', () => {
  test.each(pairs)('%s / %s rules match both command spellings and canonical ctx.action', (canonical, verbose) => {
    for (const configured of [canonical, verbose]) for (const incoming of [canonical, verbose]) {
      const engine = new RuleEngine({ version: 'review', name: 'alias', description: 'review', exprLanguage: 'jsonlogic', rules: [{
        id: 'alias-block', severity: 'BLOCK', appliesTo: { deviceIds: ['1AA0'], actions: [configured] },
        when: { '==': [{ var: 'ctx.action' }, canonical] }, denyIf: true, denyMessage: 'alias block',
      }] });
      expect(engine.evaluate({ type: incoming, breakerId: '1AA0' } as any, state)).toMatchObject({ allowed: false, ruleId: 'alias-block' });
      expect(engine.evaluate({ type: incoming, breakerId: '1AA5' } as any, state).allowed).toBe(true);
      expect(engine.evaluate({ type: canonical === 'OPEN' ? 'BREAKER_CLOSE' : 'BREAKER_OPEN', breakerId: '1AA0' } as any, state).allowed).toBe(true);
    }
  });
  test('fixed-switch close aliases use the same existing CLOSE rule vocabulary', () => {
    const engine = new RuleEngine({ version: 'review', name: 'alias', description: 'review', exprLanguage: 'jsonlogic', rules: [{
      id: 'fixed-block', severity: 'BLOCK', appliesTo: { deviceIds: ['2AA5'], actions: ['SWITCH_CLOSE'] },
      when: true, denyIf: true, denyMessage: 'blocked',
    }] });
    expect(engine.evaluate({ type: 'SWITCH_CLOSE', switchId: '2AA5' }, state).allowed).toBe(false);
    expect(engine.evaluate({ type: 'SWITCH_OPEN', switchId: '2AA5' }, state).allowed).toBe(true);
  });
});
