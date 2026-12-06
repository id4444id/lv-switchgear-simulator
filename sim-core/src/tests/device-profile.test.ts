/**
 * Device Profile Tests（I1-03 / I1-04，验收 V02 / V03）
 * 设备行为配置结构、依据合法性、覆盖检查与坏配置 fail-fast。
 */

import { ConfigLoader } from '../config';
import { validateDeviceProfiles, findUncoveredDevices } from '../config/validate';
import { DeviceModelManager, resolveEffectiveDeviceProfile } from '../models/DeviceModelManager';
import { DeviceProfilesConfig, TopologyConfig } from '../types';

describe('Device Profiles（I1-03 / I1-04）', () => {
  let loader: ConfigLoader;
  let topology: TopologyConfig;
  const base = {
    id: 'b1', kind: 'ACB_DRAWOUT' as const, version: '1', title: 'x', teaching: true,
    capabilities: { rackIn: true, rackOut: true, manualCharge: true, electricRecharge: false, closeAtTest: false, loto: false, keyInterlock: false },
    attachments: [] as any[], parameters: {} as Record<string, never>
  };

  beforeAll(() => {
    loader = new ConfigLoader('./config-data');
    topology = loader.loadTopology();
  });

  test('当前教学配置可加载：4 行为 / 11 实例，全部设备被覆盖（V03 正向）', () => {
    const profiles = loader.loadDeviceProfiles(topology)!;
    expect(profiles.behaviors.length).toBe(4);
    expect(profiles.instances.length).toBe(topology.devices.length);
    expect(findUncoveredDevices(topology, profiles)).toEqual([]);

    const manager = new DeviceModelManager();
    manager.initFromTopology(topology);
    manager.initFromProfiles(profiles, topology);
    // 2AA5 的教学假设登记在案
    expect(manager.getProfileForDevice('2AA5')?.title).toBe('教学旋转开关（固定式）');
    expect(manager.getProfileForDevice('3AA7')?.teaching).toBe(true);
    expect(manager.getProfilesVersion()).toBe('1.2.0');
  });

  test('V02：实例引用不存在的行为配置 → 加载报出具体位置，不静默替换', () => {
    const bad: DeviceProfilesConfig = {
      version: '1.0.0',
      behaviors: [{
        id: 'b1', kind: 'ACB_DRAWOUT', version: '1', title: 'x', teaching: true,
        capabilities: { rackIn: true, rackOut: true, manualCharge: true, electricRecharge: false, closeAtTest: false, loto: false, keyInterlock: false },
        attachments: [], parameters: {}
      }],
      instances: [{ id: '1AA0', profileId: 'no-such-profile' }],
      legacyTypeMapping: {}
    };
    const problems = validateDeviceProfiles(bad);
    expect(problems.some(p => p.includes('instances[1AA0]') && p.includes('no-such-profile'))).toBe(true);
    // ConfigLoader 抛出可定位错误
    const loader2 = new ConfigLoader('./config-data');
    jest.spyOn(loader2 as any, 'loadJson').mockReturnValue(bad);
    expect(() => loader2.loadDeviceProfiles(topology)).toThrow(/no-such-profile/);
  });

  test('V03：行为配置缺必填能力字段被检出；能力矛盾（电动再储能无电机）被检出', () => {
    const missing = { version: '1', behaviors: [{ ...base, capabilities: { ...base.capabilities, manualCharge: undefined } } as any], instances: [], legacyTypeMapping: {} };
    expect(validateDeviceProfiles(missing).some(p => p.includes('manualCharge'))).toBe(true);

    const contradictory = {
      version: '1',
      behaviors: [{ ...base, capabilities: { ...base.capabilities, electricRecharge: true } }],
      instances: [], legacyTypeMapping: {}
    };
    expect(validateDeviceProfiles(contradictory).some(p => p.includes('chargeMotor'))).toBe(true);
  });

  test('依据合法性：teaching 依据不得编造页码；重复 id / 未知 kind / 旋转开关带摇架能力均报错', () => {
    const fakePage = {
      version: '1',
      behaviors: [{
        id: 'b1', kind: 'ACB_DRAWOUT' as const, version: '1', title: 'x', teaching: true,
        capabilities: { rackIn: true, rackOut: true, manualCharge: true, electricRecharge: false, closeAtTest: false, loto: false, keyInterlock: false },
        attachments: [], parameters: {},
        evidence: { rackIn: { source: 'teaching' as const, quote: '教学', page: 12, verified: false } }
      }],
      instances: [], legacyTypeMapping: {}
    };
    expect(validateDeviceProfiles(fakePage).some(p => p.includes('页码'))).toBe(true);

    const dup = {
      version: '1',
      behaviors: [1, 2].map(i => ({
        id: 'same', kind: 'ACB_DRAWOUT' as const, version: '1', title: 'x', teaching: true,
        capabilities: baseCaps(), attachments: [] as any[], parameters: {}
      })),
      instances: [], legacyTypeMapping: {}
    };
    expect(validateDeviceProfiles(dup as any).some(p => p.includes('重复'))).toBe(true);

    const badKind = {
      version: '1',
      behaviors: [{ ...base, id: 'b2', kind: 'MOTOR_BREAKER' }],
      instances: [], legacyTypeMapping: {}
    };
    expect(validateDeviceProfiles(badKind as any).some(p => p.includes('未知设备类型'))).toBe(true);

    const rotaryRack = {
      version: '1',
      behaviors: [{
        id: 'r1', kind: 'SWITCH_FIXED_ROTARY' as const, version: '1', title: 'x', teaching: true,
        capabilities: { ...baseCaps(), rackIn: true },
        attachments: [] as any[], parameters: {}
      }],
      instances: [], legacyTypeMapping: {}
    };
    expect(validateDeviceProfiles(rotaryRack as any).some(p => p.includes('旋转开关不得声明'))).toBe(true);

    function baseCaps() {
      return { rackIn: false, rackOut: false, manualCharge: false, electricRecharge: false, closeAtTest: false, loto: false, keyInterlock: false };
    }
  });

  test('未覆盖设备清单：实例缺失且无 legacy 映射时列出设备 ID', () => {
    const partial: DeviceProfilesConfig = {
      version: '1', behaviors: [{
        id: 'b1', kind: 'ACB_DRAWOUT', version: '1', title: 'x', teaching: true,
        capabilities: { rackIn: true, rackOut: true, manualCharge: true, electricRecharge: false, closeAtTest: false, loto: false, keyInterlock: false },
        attachments: [], parameters: {}
      }],
      instances: [{ id: '1AA0', profileId: 'b1' }],
      legacyTypeMapping: {}
    };
    const uncovered = findUncoveredDevices(topology, partial);
    expect(uncovered).toContain('3AA7');
    expect(uncovered).not.toContain('1AA0');
  });
});


describe('E-01/E-03 有效设备配置与依据边界', () => {
  const loader = new ConfigLoader('./config-data');
  const topology = loader.loadTopology();
  const profileConfig = () => loader.loadDeviceProfiles(topology)!;

  test('实例参数/证据覆盖仅影响该实例，型号参数及其他实例不被污染', () => {
    const config = profileConfig();
    const first = config.instances.find(item => item.id === '1AA0')!;
    first.overrides = { parameters: { referenceUi: '教学变体 800 V' } };
    first.evidence = { ...first.evidence, referenceUi: { source: 'teaching', quote: '显式教学变体', verified: false, confirmation: 'reference' } };
    const manager = new DeviceModelManager();
    manager.initFromProfiles(config, topology);
    const one = manager.getProfileForDevice('1AA0')!;
    const two = manager.getProfileForDevice('2AA0')!;
    expect(one.parameters.referenceUi).toBe('教学变体 800 V');
    expect(one.resolution.parameterSources.referenceUi).toBe('instance');
    expect(one.resolution.evidenceSources.referenceUi).toBe('instance');
    expect(two.parameters.referenceUi).toBe('1000 V');
    expect(two.resolution.parameterSources.referenceUi).toBe('profile');
    one.parameters.referenceUi = '外部污染';
    one.capabilities.manualCharge = false;
    expect(manager.getProfileForDevice('1AA0')!.parameters.referenceUi).toBe('教学变体 800 V');
    expect(manager.getProfileForDevice('1AA0')!.capabilities.manualCharge).toBe(true);
    expect(config.behaviors.find(item => item.id === first.profileId)!.parameters.referenceUi).toBe('1000 V');
  });

  test('显式错误引用不回退legacy；无显式实例时仍能解析legacy并注明来源', () => {
    const config = profileConfig();
    config.instances = config.instances.filter(item => item.id !== '2AA5');
    const device = topology.devices.find(item => item.id === '2AA5')!;
    expect(resolveEffectiveDeviceProfile(config, device)?.resolution.mapping).toBe('legacy');
    config.instances.push({ id: '2AA5', profileId: 'missing' });
    expect(resolveEffectiveDeviceProfile(config, device)).toBeUndefined();
  });

  test('附件只在显式覆盖时整表替换，三类设备不互相获得机构能力', () => {
    const config = profileConfig();
    const first = config.instances.find(item => item.id === '1AA0')!;
    first.overrides = { attachments: [{ id: 'visualReference', installed: false }] };
    const manager = new DeviceModelManager();
    manager.initFromProfiles(config, topology);
    expect(manager.getProfileForDevice('1AA0')!.attachments).toEqual([{ id: 'visualReference', installed: false }]);
    expect(manager.getProfileForDevice('2AA0')!.attachments).toEqual([]);
    for (const id of ['2AA5', '3AA7']) {
      const effective = manager.getProfileForDevice(id)!;
      expect(effective.capabilities.rackIn).toBe(false);
      expect(effective.capabilities.manualCharge).toBe(false);
      expect(effective.visual?.helpVariant).toBe(id === '2AA5' ? 'rotary' : 'ats');
    }
  });

  test('照片参考与实例现场证据分离；分断能力条件保留，不标为实机已核', () => {
    const config = profileConfig();
    const device = topology.devices.find(item => item.id === '1AA0')!;
    const effective = resolveEffectiveDeviceProfile(config, device)!;
    expect(effective.evidence?.referenceIcu).toMatchObject({ source: 'document', documentId: 'site-photo', confirmation: 'reference', verified: false });
    expect(effective.evidence?.referenceIcu.conditions?.join(' ')).toContain('220/440');
    expect(effective.evidence?.referenceIcw.conditions?.join(' ')).toContain('1 s');
    expect(effective.evidence?.siteNameplate).toMatchObject({ source: 'site', confirmation: 'pending', verified: false });
    expect(effective.parameters).not.toHaveProperty('dimensions');
    expect(effective.parameters).not.toHaveProperty('Ui');
  });
});

test('E-04 实例部分机制覆盖保留型号其他逻辑字段，视觉变体不反向更改机制', () => {
  const loader = new ConfigLoader('./config-data'), topology = loader.loadTopology();
  const config = structuredClone(loader.loadDeviceProfiles(topology)!);
  const instance = config.instances.find(item => item.id === '1AA0')!;
  const profile = config.behaviors.find(item => item.id === instance.profileId)!;
  instance.overrides = { mechanism: { chargeStrokes: 6 }, visual: { ...profile.visual!,
    motion: { ...profile.visual!.motion!, chargeAngleRadians: .4, bodyDepth: { CONNECTED: 0, TEST: .7, DISCONNECTED: 1.5 } } } };
  const effective = resolveEffectiveDeviceProfile(config, topology.devices.find(item => item.id === '1AA0')!)!;
  expect(effective.mechanism).toEqual({ chargeStrokes: 6, rackStageDegrees: 180, engageThreshold: 6 });
  expect(profile.mechanism?.chargeStrokes).toBe(4);
  expect(effective.visual?.motion?.bodyDepth.TEST).toBe(.7);
});
