/**
 * H-03 读数状态分级：无显示供电 / 一次失电 / 未接入测量 三态可区分；
 * 教学版没有测量模型，所以不存在“真实零值”，也不允许把缺失值写成 0。
 */

import { loadFrontendPure } from './helpers/loadFrontendPure';
const { readingState, measurementSummary, READING_TEXT } = loadFrontendPure('hooks/micrologicReading.ts');

test('供电优先：无辅助 24V 时一律显示“无显示供电”', () => {
  expect(readingState({ powered: false, busEnergized: true })).toBe('NO_DISPLAY_POWER');
  expect(readingState({ powered: false, busEnergized: false })).toBe('NO_DISPLAY_POWER');
  expect(readingState({ powered: false, busEnergized: null })).toBe('NO_DISPLAY_POWER');
});

test('有显示供电但一次失电：读数无效，不冒充测量值', () => {
  expect(readingState({ powered: true, busEnergized: false })).toBe('BUS_DE_ENERGIZED');
  expect(measurementSummary({ powered: true, busEnergized: false }, '相电流 I（A）')).toContain('一次失电');
});

test('有电但无测量模型：显示“未接入测量”，不是 0', () => {
  const text = measurementSummary({ powered: true, busEnergized: true }, '相电流 I（A）');
  expect(text).toContain('未接入测量');
  expect(text).not.toMatch(/\b0\b/);
  expect(readingState({ powered: true, busEnergized: null })).toBe('NOT_CONNECTED');
});

test('三态文案互不相同，且没有“真实零值”这一态', () => {
  const texts = Object.values(READING_TEXT).map(String);
  expect(new Set(texts).size).toBe(3);
  expect(texts.join('')).not.toContain('零值');
  expect(readingState({ powered: true, busEnergized: true })).not.toBe('ZERO');
});
