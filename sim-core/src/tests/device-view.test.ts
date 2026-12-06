import { loadFrontendPure } from './helpers/loadFrontendPure';
const { buildDeviceView, deviceViewForId, measurementSummary } = loadFrontendPure('config/deviceView.ts');
const { breakerIndicators } = loadFrontendPure('hooks/breakerIndicators.ts');
const { cabinetIndicator } = loadFrontendPure('config/cabinetIndicators.ts');
const breaker = { contact: 'OPEN', pos: 'CONNECTED', spring_energy: 'CHARGED', charged: true,
  trip_state: 'NOT_TRIPPED', protection_indication: 'NORMAL', tag_LOTO: 'OFF',
  position_contacts: { CE: true, CT: false, CD: false },
  engagement: { primary_clusters: 'ENGAGED', secondary_control: 'ENGAGED' } };

describe('G-02 共享设备显示契约', () => {
  test('闭合但母线失压：显示ON，显示电源仍可有电，测量无效而非假零值', () => {
    const view = buildDeviceView({ kind: 'ACB_DRAWOUT', state: { ...breaker, contact: 'CLOSED' },
      closeAllowed: false, busEnergized: false, displayPower: true });
    expect(view).toMatchObject({ contact: 'CLOSED', contactText: 'I  ON', closed: true,
      displayPower: true, busEnergized: false, reading: 'BUS_DE_ENERGIZED', ready: false });
    expect(measurementSummary({ powered: true, busEnergized: false }, '电流')).not.toMatch(/\b0\b/);
  });

  test('试验位本体合闸不改一次接入/二次接入和母线状态', () => {
    const view = buildDeviceView({ kind: 'ACB_DRAWOUT', state: { ...breaker, contact: 'CLOSED', pos: 'TEST',
      position_contacts: { CE: false, CT: true, CD: false },
      engagement: { primary_clusters: 'DISENGAGED', secondary_control: 'ENGAGED' } }, busEnergized: false });
    expect(view).toMatchObject({ closed: true, pos: 'TEST', position: '试验位', primaryEngaged: false,
      secondaryEngaged: true, busEnergized: false, ready: false });
  });

  test('已储能但内核拒合、挂牌或机械脱扣都不显示就绪', () => {
    for (const input of [
      { state: breaker, closeAllowed: false },
      { state: { ...breaker, tag_LOTO: 'ON' }, closeAllowed: true },
      { state: { ...breaker, trip_state: 'TRIPPED' }, closeAllowed: true },
    ]) {
      expect(buildDeviceView({ kind: 'ACB_DRAWOUT', ...input })).toMatchObject({ charged: true, ready: false, spring: 'CHARGED\nNOT READY' });
    }
  });

  test('保护指示复位后持续故障仍单独保留；复位不使拒合变为就绪', () => {
    const before = buildDeviceView({ kind: 'ACB_DRAWOUT', state: { ...breaker, protection_indication: 'TRIPPED' },
      faultActive: true, closeAllowed: false });
    const after = buildDeviceView({ kind: 'ACB_DRAWOUT', state: breaker, faultActive: true, closeAllowed: false });
    expect(before.protection).toBe(true);
    expect(after).toMatchObject({ protection: false, resetRaised: false, faultActive: true, ready: false });
    expect(buildDeviceView({ kind: 'ACB_DRAWOUT', state: breaker }).faultActive).toBeNull();
  });

  test('辅助显示供电与闭合/母线状态无耦合；电池仅能驱动指示检查', () => {
    const view = buildDeviceView({ kind: 'ACB_DRAWOUT', state: { ...breaker, contact: 'CLOSED' },
      busEnergized: true, displayPower: false, battery: 'OK', indicatorTest: true });
    expect(view).toMatchObject({ closed: true, reading: 'NO_DISPLAY_POWER', indication: true });
    expect(buildDeviceView({ kind: 'ACB_DRAWOUT', state: breaker, displayPower: false,
      battery: 'ABSENT', indicatorTest: true }).indication).toBe(false);
    expect(buildDeviceView({ kind: 'ACB_DRAWOUT', state: breaker, displayPower: true,
      busEnergized: true }).reading).toBe('NOT_CONNECTED');
  });

  test('未知设备和缺字段不伪造已分闸、分离位、释能或接入状态', () => {
    const unknown = deviceViewForId('NOT_LOADED', { breakers: {}, switches: {}, ats: {} });
    expect(unknown).toMatchObject({ kind: 'UNKNOWN', available: false, contact: null, contactMark: '?', closed: null, reading: null });
    expect(cabinetIndicator('NOT_LOADED', {}, {}, {})).toEqual({ contact: null });
    const incomplete = buildDeviceView({ kind: 'ACB_DRAWOUT', state: {} });
    expect(incomplete).toMatchObject({ contact: null, chargedKnown: false, spring: '储能未知', readinessKnown: false,
      position: '位置未知', primaryEngaged: null, secondaryEngaged: null });
    expect(incomplete).not.toHaveProperty('pos');
  });

  test('固定开关/ATS从实际状态表识别，不按柜号猜型，不出现ACB机构字段', () => {
    const tables = { breakers: {}, switches: { 'arbitrary-switch': { contact: 'CLOSED' } },
      ats: { 'arbitrary-ats': { selectedSource: 'EMERGENCY', contacts: { OUTPUT_ISOLATOR: 'OPEN' } } } };
    const fixed = deviceViewForId('arbitrary-switch', tables);
    const ats = deviceViewForId('arbitrary-ats', tables);
    expect(fixed).toMatchObject({ kind: 'SWITCH_FIXED_ROTARY', closed: true });
    expect(ats).toMatchObject({ kind: 'ATS_ASCO_BYPASS', selectedSource: 'EMERGENCY', closed: false });
    for (const view of [fixed, ats]) for (const field of ['pos', 'spring', 'charged', 'resetRaised', 'positionContacts']) {
      expect(view).not.toHaveProperty(field);
    }
  });

  test('旧面板与全景适配和新投影面对相同实际状态保持一致', () => {
    const state = { ...breaker, pos: 'TEST', spring_energy: 'DISCHARGED', charged: true, protection_indication: 'TRIPPED' };
    const view = buildDeviceView({ kind: 'ACB_DRAWOUT', state, closeAllowed: false });
    expect(breakerIndicators(state, false)).toMatchObject({ charged: false, ready: false,
      contact: view.contactText, spring: view.spring, protection: true, position: '试验位' });
    expect(cabinetIndicator('any', { any: state }, {}, {})).toMatchObject({ contact: view.contact, pos: view.pos });
  });

  test('就绪未满足原因按状态投影，不用红色圆点代替解释', () => {
    expect(buildDeviceView({ kind: 'ACB_DRAWOUT', state: { ...breaker, spring_energy: 'DISCHARGED', charged: false }, closeAllowed: false }).readyReasons)
      .toContain('合闸弹簧未储能');
    expect(buildDeviceView({ kind: 'ACB_DRAWOUT', state: { ...breaker, tag_LOTO: 'ON' }, closeAllowed: false }).readyReasons)
      .toContain('已挂牌“禁止合闸”');
    expect(buildDeviceView({ kind: 'ACB_DRAWOUT', state: { ...breaker, trip_state: 'TRIPPED' }, closeAllowed: false }).readyReasons)
      .toContain('机械脱扣未复位');
    expect(buildDeviceView({ kind: 'ACB_DRAWOUT', state: { ...breaker, pos: 'DISCONNECTED',
      position_contacts: { CE: false, CT: false, CD: true } }, closeAllowed: false }).readyReasons)
      .toContain('断路器在分离位，一次未接入');
    expect(buildDeviceView({ kind: 'ACB_DRAWOUT', state: breaker, closeAllowed: false }).readyReasons)
      .toEqual(['联锁或课程条件未满足']);
    expect(buildDeviceView({ kind: 'ACB_DRAWOUT', state: breaker, closeAllowed: true }).readyReasons).toEqual([]);
  });

  test('ATS 旁路手柄投影只显示状态，不改变接点', () => {
    const view = buildDeviceView({ kind: 'ATS_ASCO_BYPASS', state: { selectedSource: 'NORMAL', mode: 'AUTO',
      bypassHandle: 'BYPASS', contacts: { NORMAL_CONTACT: 'OPEN', EMERG_CONTACT: 'OPEN', OUTPUT_ISOLATOR: 'OPEN' } } });
    expect(view).toMatchObject({ kind: 'ATS_ASCO_BYPASS', bypassHandle: 'BYPASS', closed: false });
  });

  test('读取投影不污染权威状态及资料身份', () => {
    const state = structuredClone(breaker);
    const identity = { title: '教学设备', teaching: true };
    const view = buildDeviceView({ kind: 'ACB_DRAWOUT', state, identity });
    view.positionContacts.CE = false;
    view.identity.title = '外部修改';
    expect(state).toEqual(breaker);
    expect(identity.title).toBe('教学设备');
  });
});
