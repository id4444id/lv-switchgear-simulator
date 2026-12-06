/** 五种方式扩展变体：都能从公开目录进入练习并显示课程步骤。 */
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { openTraining, selectDevice } from './helpers/training';

const variants: Array<[string, number]> = [
  ['S1C_T1_FAULT_TRANSFER', 4],
  ['S2B_T4_ATS_CHECK', 5],
  ['S3B_GENERATOR_FAIL', 6],
  ['S3C_ATS_MANUAL', 7],
  ['S4B_PRIORITY_TRANSFER', 5],
  ['S5B_LOAD_SHED_TRANSFER', 6],
];

test('S3-C ATS 面板可真正切到 MANUAL，不只做文字确认', async ({ page }) => {
  await openTraining(page, 'S3C_ATS_MANUAL', 'practice');
  const panel = await selectDevice(page, '3AA7');
  await expect(panel.locator('.mode-value')).toHaveText('AUTO');
  await panel.getByRole('button', { name: /模式：AUTO/ }).click();
  await expect(panel.locator('.mode-value')).toHaveText('MANUAL');
});

test('ATS 手动核对步骤带教学可视化元数据', () => {
  const s2b = JSON.parse(readFileSync('public/data/scenario_S2B_T4_ATS_CHECK.json', 'utf8')) as { scriptHints: Array<{ step: number; visual?: { kind: string } }> };
  const s3c = JSON.parse(readFileSync('public/data/scenario_S3C_ATS_MANUAL.json', 'utf8')) as { scriptHints: Array<{ step: number; visual?: { kind: string } }> };
  expect(s2b.scriptHints.find(hint => hint.step === 1)?.visual?.kind).toBe('ATS_MANUAL');
  expect(s3c.scriptHints.find(hint => hint.step === 5)?.visual?.kind).toBe('ATS_MANUAL');
});

for (const [id, steps] of variants) {
  test(`${id} 可从目录进入并显示 ${steps} 个步骤`, async ({ page }) => {
    await openTraining(page, id, 'practice');
    await expect(page.locator('.task-panel .step-card')).toHaveCount(steps);
    await expect(page.locator('.task-panel .step-card.active')).toHaveCount(1);
  });
}
