/** S1-B 母线停电检修：课程可加载、步骤完整、教学可视化元数据存在。 */
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { openTraining, selectDevice } from './helpers/training';

test('S1-B 母线停电检修课程可加载并显示隔离步骤', async ({ page }) => {
  await openTraining(page, 'S1B_T1_BUS_DEAD', 'practice');
  await expect(page.locator('.task-panel .step-card')).toHaveCount(9);
  await expect(page.locator('.task-panel .step-card.active')).toContainText('拔匙');
  const inspector = await selectDevice(page, '1AA0');
  await expect(inspector.locator('.contact-status')).toHaveText('I');
});

test('S1-B 演示到电容柜退出步骤时显示教学可视化提示', async ({ page }) => {
  await openTraining(page, 'S1B_T1_BUS_DEAD', 'demo');
  const advance = page.getByRole('button', { name: '执行当前步骤', exact: true });
  await expect(advance).toBeEnabled({ timeout: 15000 });
  await advance.click();
  await expect(page.locator('.teaching-visual-badge')).toHaveAttribute('data-visual-kind', 'CAPACITOR_OFF', { timeout: 20000 });
});

test('S1-B 电容/抽屉/母线确认步骤带教学可视化元数据', async () => {
  const scenario = JSON.parse(readFileSync('public/data/scenario_S1B_T1_BusDead.json', 'utf8')) as {
    scriptHints: Array<{ step: number; visual?: { kind: string } }>;
  };
  expect(scenario.scriptHints.find(hint => hint.step === 2)?.visual?.kind).toBe('CAPACITOR_OFF');
  expect(scenario.scriptHints.find(hint => hint.step === 4)?.visual?.kind).toBe('BUS_DEAD_VERIFY');
  expect(scenario.scriptHints.find(hint => hint.step === 5)?.visual?.kind).toBe('DRAWER_SHED');
  expect(scenario.scriptHints.find(hint => hint.step === 8)?.visual?.kind).toBe('DRAWER_RESTORE');
  expect(scenario.scriptHints.find(hint => hint.step === 9)?.visual?.kind).toBe('CAPACITOR_ON');
});
