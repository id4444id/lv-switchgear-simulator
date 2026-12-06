import * as path from 'path';
import { ConfigLoader } from '../config';
import { DeviceModelManager } from '../models/DeviceModelManager';
import { loadFrontendPure } from './helpers/loadFrontendPure';
const { projectDevicePresentation, deviceEvidenceReport } = loadFrontendPure('config/deviceEvidence.ts');
const loader = new ConfigLoader('./config-data'), topology = loader.loadTopology(), definitions = loader.loadDeviceProfiles(topology)!;
const acb = () => structuredClone(definitions.behaviors.find(profile => profile.kind === 'ACB_DRAWOUT')!);

describe('E-01/E-04 identity acceptance (pure projection and static React content, not page layout)', () => {
  test('photo/document verification and teaching flags never become site-confirmed instance parameters', () => {
    for (const source of ['document', 'teaching', 'site']) {
      const profile = acb(); profile.parameters.Ui = '800 V';
      profile.evidence!.Ui = { source: source as any, verified: true, confirmation: source === 'site' ? 'pending' : 'confirmed', quote: 'test scope' };
      const field = projectDevicePresentation(profile).fields.find((item: any) => item.key === 'Ui');
      expect(field).toMatchObject({ value: '1000 V', siteConfirmed: false });
      expect(field.statusLabel).not.toContain('现场已确认');
    }
  });
  test('only explicit confirmed site evidence plus an instance value can replace the reference display', () => {
    const profile = acb(); profile.parameters.Ui = '800 V';
    profile.evidence!.Ui = { source: 'site', verified: true, confirmation: 'confirmed', quote: '柜号对应铭牌', conditions: ['测试现场记录'] };
    expect(projectDevicePresentation(profile).fields.find((item: any) => item.key === 'Ui')).toMatchObject({ value: '800 V', siteConfirmed: true, sourceLabel: '本实例现场记录' });
    profile.evidence!.Ui.verified = false;
    expect(projectDevicePresentation(profile).fields.find((item: any) => item.key === 'Ui')).toMatchObject({ value: '1000 V', siteConfirmed: false });
  });
  test('generic virtual ACB and teaching report have no invented manufacturer or calibrated movement values', () => {
    const profile = acb(); for (const key of Object.keys(profile.parameters)) if (key.startsWith('reference')) delete profile.parameters[key];
    const view = projectDevicePresentation(profile), report = deviceEvidenceReport('TRAIN_ACB', profile);
    expect(view).toMatchObject({ brandLabel: '教学断路器', nameplateLabel: '教学参数 · 型号待核' });
    expect(view.fields.every((field: any) => field.value === '待核' && !field.siteConfirmed)).toBe(true);
    expect(report).toMatchObject({ definitionScope: 'teaching', mechanism: { scope: 'teaching-parameters-not-site-calibrated' }, visualMotion: { scope: 'teaching-visual-scale' } });
    expect(JSON.stringify(report)).not.toContain('Schneider');
  });
  test('report values/conditions are independent copies; fixed and ATS definitions have no ACB parameter projections', () => {
    const profile = acb(), report = deviceEvidenceReport('1AA0', profile);
    report.parameters[0].conditions.push('outside'); report.visualMotion.values.bodyDepth.TEST = 99;
    expect(profile.evidence!.referenceManufacturer.conditions).not.toContain('outside');
    expect(profile.visual!.motion!.bodyDepth.TEST).toBe(.1);
    for (const other of definitions.behaviors.filter(item => item.kind !== 'ACB_DRAWOUT')) {
      expect(deviceEvidenceReport('other', other).parameters).toEqual([]);
      expect(projectDevicePresentation(other).specs).toEqual([]);
    }
  });
  test('three new instances render the correct help family by configuration, without invented ACB controls or site claims', () => {
    const data = structuredClone(definitions), topo = structuredClone(topology);
    const mapping = [['TRAIN_ACB', '1AA0', 'mt32'], ['TRAIN_FIXED', '2AA5', 'rotary'], ['TRAIN_ATS', '3AA7', 'ats']];
    for (const [id, original] of mapping) {
      const reference = data.instances.find(item => item.id === original)!;
      data.instances.push({ id, profileId: reference.profileId });
      topo.devices.push({ ...topo.devices.find(item => item.id === original)!, id });
    }
    const manager = new DeviceModelManager(); manager.initFromProfiles(data, topo);
    const React = require(path.resolve(__dirname, '../../../frontend/node_modules/react'));
    const jsx = require(path.resolve(__dirname, '../../../frontend/node_modules/react/jsx-runtime'));
    const server = require(path.resolve(__dirname, '../../../frontend/node_modules/react-dom/server'));
    const bridge = { getDeviceProfile: (id: string) => manager.getProfileForDevice(id) };
    const bridgeModule = { getSimBridge: () => bridge };
    const { DeviceHelpPanel } = loadFrontendPure('components/devices/DeviceHelpPanel.tsx', {
      react: React, 'react/jsx-runtime': jsx, 'lucide-react': { BookOpen: () => null },
      '../../bridge': bridgeModule, '../bridge': bridgeModule,
    });
    for (const [id, , family] of mapping) {
      const html = server.renderToStaticMarkup(React.createElement(DeviceHelpPanel, { deviceId: id }));
      expect(html).toContain(`data-help-variant="${family}"`);
      expect(html).toContain('教学配置'); expect(html).not.toContain('现场已确认');
      expect(html).toContain('未取得的修订附件不作为已读原文');
      if (family === 'mt32') { expect(html).toContain('data-part-id="racking-handle"'); expect(html).toContain('当前教学机构'); }
      else { expect(html).not.toContain('data-part-id="racking-handle"'); expect(html).not.toContain('data-part-id="charge-handle"'); }
    }
  });
});
