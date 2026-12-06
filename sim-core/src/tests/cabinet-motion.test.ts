import { CABINET_SPEC, getCabinetMechanismSpec } from '../models/CabinetMechanism';
import { loadFrontendPure } from './helpers/loadFrontendPure';
const { resolveCabinetMotion } = loadFrontendPure('config/cabinetMotion.ts', { 'lv-switchgear-sim-core': { CABINET_SPEC } });

test('E-04 视觉角度/位移变更不能反向修改逻辑储能次数、啮合阈值或到档角度', () => {
  const profile: any = { mechanism: { chargeStrokes: 6, rackStageDegrees: 90, engageThreshold: 4 },
    visual: { motion: { keyTurnRadians: .7, chargeAngleRadians: .4, chargeDragPixels: 200, rackPullPixels: 100,
      rotationDegreesPerPixel: .2, bodyDepth: { CONNECTED: 0, TEST: .8, DISCONNECTED: 1.5 } } } };
  const logic = getCabinetMechanismSpec(profile);
  const motion = resolveCabinetMotion(profile);
  expect(motion).toMatchObject({ keyTurnRadians: .7, chargeDragPixels: 200, bodyDepth: { TEST: .8 } });
  motion.bodyDepth.TEST = 99;
  expect(profile.visual.motion.bodyDepth.TEST).toBe(.8);
  expect(getCabinetMechanismSpec(profile)).toEqual(logic);
  expect(logic).toMatchObject({ chargeStrokes: 6, stageDegrees: 90, engageThreshold: 4 });
  expect(resolveCabinetMotion().bodyDepth.TEST).toBe(CABINET_SPEC.bodyDepth.TEST);
});
