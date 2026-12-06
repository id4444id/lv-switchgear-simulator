import { evidencePath } from './helpers/evidencePath';
import { test, expect } from '@playwright/test';
import { mkdirSync, copyFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { openTraining, selectDevice, tab, downloadReport } from './helpers/training';
import { selectSafety } from './helpers/fivePrevention';

const scenarioId = 'DX04_AUTHORIZED';
const evidenceRoot = evidencePath('../docs/diagnostic-evidence/batch-b-ui');

for (const width of [1440, 1280]) {
  test(`DX04授权维修示范课通过页面自动播放完成并安全恢复 ${width}`, async ({ page }, info) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 720 });
    mkdirSync(evidenceRoot, { recursive: true });
    const errors: string[] = [];
    page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
    page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
    page.on('response', response => { if (response.status() >= 400) errors.push(`HTTP ${response.status()}: ${response.url()}`); });
    page.on('requestfailed', request => errors.push(`requestfailed: ${request.url()} ${request.failure()?.errorText}`));
    const capture = async (name: string) => {
      const file = path.join(evidenceRoot, `dx04-authorized-${width}-${name}.png`);
      await page.screenshot({ path: file, fullPage: true });
      await info.attach(`${width}-${name}`, { path: file, contentType: 'image/png' });
    };
    try {
      await openTraining(page, scenarioId, 'demo');
      await expect(page.getByRole('button', { name: '自动播放', exact: true })).toBeVisible();
      await page.getByRole('button', { name: '快速演示', exact: true }).click();
      await page.getByRole('button', { name: '自动播放', exact: true }).click();
      // The last configured step is diagnostic VERIFY, after real maintenance and service recovery.
      const steps = page.locator('.task-panel .step-card');
      await expect(steps).toHaveCount(43);
      await expect(steps.last()).toHaveClass(/completed/, { timeout: 120_000 });
      await expect(page.locator('.task-panel .step-card.completed')).toHaveCount(43);
      await expect(page.getByRole('button', { name: '执行当前步骤', exact: true })).toBeDisabled();
      await capture('course-complete');

      const inspector = await selectDevice(page, '1AA0');
      const summary = inspector.getByText('设备检查与动作复盘', { exact: true });
      await summary.click();
      const workspace = page.getByRole('region', { name: '设备诊断工作台', exact: true });
      await expect(workspace).toBeVisible();
      // Inspect through the visible control after completion; automatic course evidence
      // is engine-owned and is not automatically copied into this local panel history.
      await workspace.getByRole('button', { name: '检查控制电源', exact: true }).click();
      await expect(workspace).toContainText('观测值：可用');
      await workspace.scrollIntoViewIfNeeded();
      await capture('diagnostic-workspace');

      const report = await downloadReport(page, info, `dx04-authorized-${width}-report`);
      copyFileSync(info.outputPath(`dx04-authorized-${width}-report.json`), path.join(evidenceRoot, `dx04-authorized-${width}-report.json`));
      expect(report).toMatchObject({ scenarioId, mode: 'demo', complete: true, assessment: { passed: true } });
      const safety = report.snapshot.state.safety;
      if (!safety?.enabled) throw new Error('Report must contain authoritative five-prevention state');
      expect(safety.pendingTasks).toEqual([]);
      expect(safety.isolationDevices['isolation-cart']).toMatchObject({ position: 'CLOSED', auxiliaryPosition: 'CLOSED' });
      expect(safety.earthingDevices['earthing-cart']).toMatchObject({ position: 'OPEN', handle: 'STOWED' });
      expect(safety.compartments['compartment-cart']).toMatchObject({ door: 'CLOSED', locked: true, occupantIds: [] });
      expect(report.snapshot.state.breakers['1AA0'].contact).toBe('CLOSED');
      const maintenancePermits = Object.values(safety.permits).filter(permit => permit.allowedActions.includes('MAINTENANCE_ACTION'));
      expect(maintenancePermits).toHaveLength(1);
      expect(maintenancePermits[0].consumedByCommandId).toBeTruthy();
      const safetyPanel = await selectSafety(page, 'cabinet-cart');
      await expect(safetyPanel).toBeVisible();
      await safetyPanel.getByRole('heading', { level: 2 }).scrollIntoViewIfNeeded();
      await capture('safety-restored');
      await tab(page, '任务');
      expect(errors).toEqual([]);
    } catch (error) {
      const geometry = await page.locator('.left-panel, .workspace-scroll, .safety-panel, #workspace-tools').evaluateAll(elements => elements.map(element => { const rect = element.getBoundingClientRect(); const style = getComputedStyle(element); return { className: element.className, id: element.id, width: rect.width, height: rect.height, display: style.display, visibility: style.visibility, flexDirection: style.flexDirection, overflow: style.overflow }; }));
      writeFileSync(path.join(evidenceRoot, `dx04-authorized-${width}-geometry.json`), JSON.stringify(geometry, null, 2));
      await capture('failure');
      throw error;
    } finally {
      writeFileSync(path.join(evidenceRoot, `dx04-authorized-${width}-browser-errors.json`), JSON.stringify(errors, null, 2));
    }
  });
}
