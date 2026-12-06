import { evidencePath } from './helpers/evidencePath';
import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { openTraining, downloadReport } from './helpers/training';

const evidenceRoot = evidencePath('../docs/diagnostic-evidence/batch-d-ui/3d');
test('三维现场操作展开后保持正式核验及禁用地刀原因，折叠不提交动作', async ({ page }, info) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openTraining(page, 'WF1_VIRTUAL_TRUCK', 'practice');
  await page.getByRole('combobox', { name: '选择三维五防教学柜', exact: true }).selectOption('cabinet-cart');
  await page.getByRole('button', { name: '定位设备', exact: true }).click();
  const scene = page.locator('.scene-viewport');
  const menus = scene.locator('.safety-controls-3d');
  const expectInsideScene = async (menu: typeof menus) => {
    await expect.poll(async () => {
      const box = await menu.locator('.safety-controls-3d-list').boundingBox();
      const area = await scene.boundingBox();
      return Boolean(box && area && box.x >= area.x && box.y >= area.y &&
        box.x + box.width <= area.x + area.width && box.y + box.height <= area.y + area.height - 40 &&
        box.y + box.height <= 900 - 40);
    }).toBe(true);
  };
  const verificationMenu = menus.filter({ has: page.locator('button[data-safety-command*="VERIFY_DEVICE"]') });
  await expect(verificationMenu).toHaveCount(1);
  await expect(verificationMenu).not.toHaveAttribute('open', '');
  await verificationMenu.locator('summary').click();
  const verify = verificationMenu.locator('button[data-safety-command*="VERIFY_DEVICE"]');
  await expect(verify).toBeVisible();
  await expect(verify).toBeEnabled();
  const list = verificationMenu.locator('.safety-controls-3d-list');
  const bounds = await list.boundingBox();
  expect(bounds!.width).toBeGreaterThanOrEqual(200);
  expect(bounds!.height).toBeLessThanOrEqual(260);
  await expectInsideScene(verificationMenu);
  await verify.click();
  const earthMenu = menus.filter({ has: page.locator('button[data-safety-command*="EARTHING_CLOSE"]') });
  await earthMenu.locator('summary').click();
  await expect(verificationMenu).not.toHaveAttribute('open', '');
  await expect(scene.locator('.safety-controls-3d[open]')).toHaveCount(1);
  await expect(scene.locator('.safety-cabinet-heading[data-selected="true"]')).toContainText('残余储能未覆盖');
  const earth = earthMenu.locator('button[data-safety-command*="EARTHING_CLOSE"]');
  await earth.scrollIntoViewIfNeeded();
  await expect(earth).toBeVisible();
  await expect(earth).toBeDisabled();
  await expect(earth.locator('..').locator('p')).not.toBeEmpty();
  await earthMenu.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(earthMenu).not.toHaveAttribute('open', '');
  await page.keyboard.press('Enter');
  await expect(earthMenu).toHaveAttribute('open', '');
  await expectInsideScene(earthMenu);
  mkdirSync(evidenceRoot, { recursive: true });
  const image = path.join(evidenceRoot, '3d-controls-expanded.png');
  await page.screenshot({ path: image, fullPage: true });
  await info.attach('3d-controls-expanded', { path: image, contentType: 'image/png' });
  const report = await downloadReport(page, info, '3d-control-verification');
  const safety = report.snapshot.state.safety;
  if (!safety?.enabled) throw new Error('必须读取权威五防报告');
  expect(Object.values(safety.verifications).some(record => record.deviceId === 'cabinet-cart')).toBe(true);
  expect(safety.earthingDevices['earthing-cart'].position).toBe('OPEN');
  expect(Object.keys(safety.voltageTests)).toHaveLength(0);
});
