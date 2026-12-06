import { evidencePath } from './helpers/evidencePath';
import { test, expect } from '@playwright/test';
import { mkdirSync, copyFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { openTraining, selectDevice, downloadReport } from './helpers/training';
import { selectSafety } from './helpers/fivePrevention';

const evidenceRoot = evidencePath('../docs/diagnostic-evidence/batch-c-ui/endpoints');
const courses = [
  { id: 'DX02_SERVICE_RECOVERY', endpoint: 'SERVICE_RESTORED', label: '服务恢复', count: 7 },
  { id: 'DX05_SAFE_HANDOFF', endpoint: 'SAFE_HANDOFF', label: '安全交接', count: 27 },
] as const;

for (const course of courses) {
  test(`${course.id}通过正常页面快速播放验收${course.endpoint}`, async ({ page }, info) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    mkdirSync(evidenceRoot, { recursive: true });
    const errors: string[] = [];
    page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
    page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
    page.on('response', response => { if (response.status() >= 400) errors.push(`HTTP ${response.status()}: ${response.url()}`); });
    page.on('requestfailed', request => errors.push(`requestfailed: ${request.url()} ${request.failure()?.errorText}`));
    const capture = async (name: string) => {
      const file = path.join(evidenceRoot, `${course.id.toLowerCase()}-${name}.png`);
      await page.screenshot({ path: file, fullPage: true });
      await info.attach(name, { path: file, contentType: 'image/png' });
    };
    try {
      await openTraining(page, course.id, 'demo');
      await page.getByRole('button', { name: '快速演示', exact: true }).click();
      await page.getByRole('button', { name: '自动播放', exact: true }).click();
      const steps = page.locator('.task-panel .step-card');
      await expect(steps).toHaveCount(course.count);
      await expect(steps.last()).toHaveClass(/completed/, { timeout: 60_000 });
      await expect(page.locator('.task-panel .step-card.completed')).toHaveCount(course.count);
      await expect(page.getByRole('button', { name: '执行当前步骤', exact: true })).toBeDisabled();
      await capture('course-complete');

      const inspector = await selectDevice(page, '1AA0');
      await inspector.getByText('设备检查与动作复盘', { exact: true }).click();
      const workspace = page.getByRole('region', { name: '设备诊断工作台', exact: true });
      await expect(workspace).toBeVisible();
      await expect(workspace.getByLabel('当前诊断进度')).toContainText(`已通过（${course.label}）`);
      await expect(workspace).toContainText('正式检查证据（2）');
      if (course.endpoint === 'SAFE_HANDOFF') {
        await workspace.getByRole('button', { name: '读取保护条件', exact: true }).click();
        await expect(workspace).toContainText('正式检查证据（3）');
        await expect(workspace.getByLabel('当前诊断进度')).toContainText('已通过（安全交接）');
      }
      await workspace.scrollIntoViewIfNeeded();
      await capture('verified-endpoint');

      const reportLabel = `${course.id.toLowerCase()}-report`;
      const report = await downloadReport(page, info, reportLabel);
      copyFileSync(info.outputPath(`${reportLabel}.json`), path.join(evidenceRoot, `${reportLabel}.json`));
      expect(report).toMatchObject({ scenarioId: course.id, mode: 'demo', complete: true, assessment: { passed: true } });
      expect(report.snapshot.diagnostic?.verifications?.['1AA0']).toMatchObject({ endpoint: course.endpoint, evidenceIds: ['evidence:2'] });
      expect(report.snapshot.diagnostic?.diagnostic.evidence).toHaveLength(course.endpoint === 'SAFE_HANDOFF' ? 3 : 2);

      if (course.endpoint === 'SERVICE_RESTORED') {
        expect(report.snapshot.diagnostic?.maintenance['1AA0'].kind).toBe('SERVICE_RESTART');
        expect(report.snapshot.diagnostic?.diagnostic.evidence.map(item => item.observation.value)).toEqual(['PENDING_RECOVERY', 'AVAILABLE']);
        expect(report.snapshot.services?.find(service => service.branchId === 'BR_ELEV_1')?.status).toBe('AVAILABLE');
      } else {
        expect(report.snapshot.state.breakers['1AA0']).toMatchObject({ contact: 'OPEN', trip_state: 'TRIPPED' });
        expect(report.snapshot.faults?.some(fault => fault.faultId === 'initial:1AA0:protection')).toBe(true);
        expect(report.snapshot.diagnostic?.maintenance['1AA0'].kind).toBe('HANDOFF');
        expect(report.snapshot.diagnostic?.diagnostic.evidence.map(item => item.observation.value)).toEqual(['PERSISTENT_CONDITION', 'PERSISTENT_CONDITION', 'PERSISTENT_CONDITION']);
        const safety = report.snapshot.state.safety;
        if (!safety?.enabled) throw new Error('安全交接报告必须包含权威五防状态');
        expect(safety.pendingTasks).toEqual([]);
        expect(safety.isolationDevices['isolation-cart']).toMatchObject({ position: 'OPEN', auxiliaryPosition: 'OPEN' });
        expect(safety.earthingDevices['earthing-cart']).toMatchObject({ position: 'CLOSED', auxiliaryPosition: 'CLOSED', handle: 'STOWED' });
        expect(safety.compartments['compartment-cart']).toMatchObject({ door: 'CLOSED', locked: true, occupantIds: [] });
        expect(safety.permits['DX05_SAFE_HANDOFF:handoff-permit'].consumedByCommandId).toBeTruthy();
        const panel = await selectSafety(page, 'cabinet-cart');
        await expect(panel).toBeVisible();
        await page.getByRole('combobox', { name: '选择三维五防教学柜', exact: true }).selectOption('cabinet-cart');
        await panel.getByRole('heading', { level: 2 }).scrollIntoViewIfNeeded();
        await capture('grounded-isolated-handoff');
      }
      expect(errors).toEqual([]);
    } catch (error) {
      await capture('failure');
      throw error;
    } finally {
      writeFileSync(path.join(evidenceRoot, `${course.id.toLowerCase()}-browser-errors.json`), JSON.stringify(errors, null, 2));
    }
  });
}
