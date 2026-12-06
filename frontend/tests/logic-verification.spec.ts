/** UI behaviour through visible controls; report downloads verify facts without runtime access. */
import { test, expect } from '@playwright/test';
import { catalog, s1Scenario, sourceScenario, openTraining, selectDevice, tab, downloadReport } from './helpers/training';

test.describe('操作逻辑与独立检查', () => {
    test('S1分闸并两档摇出后，必须另行提交隔离检查', async ({ page }, info) => {
        await openTraining(page, s1Scenario!.id, 'practice');
        const inspector = await selectDevice(page, '1AA0');
        await expect(inspector.locator('.contact-status')).toHaveText('I');
        await inspector.getByRole('button', { name: /Push OFF/ }).click();
        await expect(inspector.locator('.contact-status')).toHaveText('O');
        const rack = inspector.getByRole('button', { name: '摇出', exact: true });
        await expect(rack).toBeEnabled(); await rack.click();
        await expect(inspector.locator('.pos-item.active')).toHaveText('Test');
        await expect(rack).toBeEnabled(); await rack.click();
        await expect(inspector.locator('.pos-item.active')).toHaveText('Disconnected');
        await expect(rack).toBeDisabled();
        const row = page.locator('.check-row').filter({ hasText: sourceScenario(s1Scenario!).procedure.steps[0].title });
        await expect(row).toContainText('未检查');
        await row.getByRole('button', { name: '检查确认', exact: true }).click();
        await expect(row).toContainText('✓ 有效');
        const report = await downloadReport(page, info, 's1-isolation');
        expect(report.snapshot.state.breakers['1AA0']).toMatchObject({ contact: 'OPEN', pos: 'DISCONNECTED' });
        expect(report.checks.find(check => check.id === 'STEP_ISOLATE_CHECK')?.valid).toBe(true);
        expect(report.snapshot.course?.completedStepIds).toEqual([]); // Key transfer and LOTO were not performed.
        expect(report.complete).toBe(false);
    });

    test('合闸设备的摇出控件明确禁用，设备事实与日志不伪造抽架动作', async ({ page }, info) => {
        await openTraining(page, s1Scenario!.id, 'practice');
        const inspector = await selectDevice(page, '1AA0');
        await expect(inspector.locator('.contact-status')).toHaveText('I');
        const rack = inspector.getByRole('button', { name: '摇出', exact: true });
        await expect(rack).toBeVisible(); await expect(rack).toBeDisabled();
        await expect(rack).toHaveAttribute('title', /.+/);
        const report = await downloadReport(page, info, 'closed-rack-guard');
        expect(report.snapshot.state.breakers['1AA0']).toMatchObject({ contact: 'CLOSED', pos: 'CONNECTED' });
        expect(report.snapshot.operationLog?.filter(operation => operation.action.type === 'BREAKER_RACK_OUT')).toEqual([]);
        // This verifies a UI guard, not a fabricated kernel refusal attempt.
    });

    test('S3可见教员启动、就绪显示与3AA0隔离检查一致（不冒充完整回切）', async ({ page }, info) => {
        test.setTimeout(60_000);
        const s3 = catalog.find(entry => entry.id === 'S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3');
        expect(s3, '目录必须保留S3课程').toBeDefined();
        await openTraining(page, s3!.id, 'practice');
        await expect(page.locator('.top-status-bar .compact-status').filter({ hasText: /^市电 I /  })).toHaveText('市电 I 失电');
        await expect(page.locator('.top-status-bar .compact-status').filter({ hasText: /^市电 II /  })).toHaveText('市电 II 失电');
        await tab(page, '工具');
        await page.getByRole('button', { name: '启动发电机', exact: true }).click();
        await expect(page.locator('.top-status-bar .compact-status.running')).toHaveText('发电✔', { timeout: 20_000 });
        const inspector = await selectDevice(page, '3AA0');
        await inspector.getByRole('button', { name: /Push OFF/ }).click();
        await expect(inspector.locator('.contact-status')).toHaveText('O');
        await inspector.getByRole('button', { name: '摇出', exact: true }).click();
        await expect(inspector.locator('.pos-item.active')).toHaveText('Test');
        await inspector.getByRole('button', { name: '摇出', exact: true }).click();
        await expect(inspector.locator('.pos-item.active')).toHaveText('Disconnected');
        await tab(page, '任务');
        const row = page.locator('.check-row').filter({ hasText: sourceScenario(s3!).procedure.steps[0].title });
        await expect(row).toContainText('未检查');
        await row.getByRole('button', { name: '检查确认', exact: true }).click();
        await expect(row).toContainText('✓ 有效');
        const report = await downloadReport(page, info, 's3-generator-isolation');
        expect(report.snapshot.state.sources).toMatchObject({ utilityA_ok: false, utilityB_ok: false });
        expect(report.snapshot.state.gen.ready).toBe(true);
        expect(report.snapshot.state.breakers['3AA0']).toMatchObject({ contact: 'OPEN', pos: 'DISCONNECTED' });
        expect(report.checks.find(check => check.id === 'ISO_3AA0')?.valid).toBe(true);
        expect(report.snapshot.state.nodes.BUS3.energized).toBe(false);
        expect(report.complete).toBe(false);
    });

    test('演示单步提交真实动作和独立检查后推进，不只改变提示', async ({ page }, info) => {
        await openTraining(page, s1Scenario!.id, 'demo');
        const activeText = page.locator('.step-card.active .step-text');
        await expect(activeText).toBeVisible();
        const before = await activeText.innerText(); expect(before.trim()).not.toBe('');
        await page.getByRole('button', { name: '快速演示', exact: true }).click();
        await page.getByRole('button', { name: '执行当前步骤', exact: true }).click();
        await expect(page.locator('.step-card.completed')).toHaveCount(1, { timeout: 20_000 });
        await expect(activeText).not.toHaveText(before);
        await expect(page.getByRole('button', { name: '自动播放', exact: true })).toBeVisible();
        await expect(page.locator('.check-row').filter({ hasText: sourceScenario(s1Scenario!).procedure.steps[0].title })).toContainText('✓ 有效');
        const report = await downloadReport(page, info, 'demo-one-step-facts');
        expect(report.snapshot.course?.completedStepIds).toHaveLength(1);
        expect(report.snapshot.state.breakers['1AA0']).toMatchObject({ contact: 'OPEN', pos: 'DISCONNECTED' });
        expect(report.checks.find(check => check.id === 'STEP_ISOLATE_CHECK')?.valid).toBe(true);
    });

    test('成功提示对应分闸事实，错误检查提示对应未生成证据', async ({ page }, info) => {
        await openTraining(page, s1Scenario!.id, 'practice');
        const inspector = await selectDevice(page, '1AA0');
        await inspector.getByRole('button', { name: /Push OFF/ }).click();
        await expect(inspector.locator('.contact-status')).toHaveText('O');
        await expect(page.locator('.toast.success .toast-message').filter({ hasText: '1AA0 分闸' })).toBeVisible();
        const row = page.locator('.check-row').filter({ hasText: sourceScenario(s1Scenario!).procedure.steps.find(step => step.id === 'STEP_RESTORE_CHECK')!.title });
        await row.getByRole('button', { name: '检查确认', exact: true }).click();
        await expect(page.locator('.toast.error .toast-message')).toContainText('检查不通过：1AA0');
        await expect(row).toContainText('未检查');
        const report = await downloadReport(page, info, 'check-error-feedback');
        expect(report.snapshot.state.breakers['1AA0'].contact).toBe('OPEN');
        expect(report.checks.find(check => check.id === 'STEP_RESTORE_CHECK')?.valid).toBe(false);
        expect(report.complete).toBe(false);
    });
});
