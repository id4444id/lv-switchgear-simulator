/** Visible equipment controls; Canvas picking and continuous gestures have separate acceptance. */
import { test, expect } from '@playwright/test';
import { s1Scenario, sourceScenario, openTraining, selectDevice, downloadReport } from './helpers/training';

test.describe('断路器操作面板', () => {
    test('选择指定进线柜打开对应面板，切柜不误操作原设备', async ({ page }, info) => {
        await openTraining(page, s1Scenario!.id, 'practice');
        let inspector = await selectDevice(page, '1AA0');
        await expect(inspector.locator('.masterpact-panel')).toBeVisible();
        await expect(inspector.locator('.contact-status')).toHaveText('I');
        await expect(inspector.locator('.pos-item.active')).toHaveText('Connected');
        await expect(inspector.getByRole('button', { name: /Push OFF/ })).toBeVisible();
        inspector = await selectDevice(page, '2AA0');
        await expect(inspector.locator('.contact-status')).toHaveText('I');
        await inspector.getByRole('button', { name: /Push OFF/ }).click();
        await expect(inspector.locator('.contact-status')).toHaveText('O');
        const report = await downloadReport(page, info, 'selected-breaker');
        expect(report.snapshot.state.breakers['2AA0'].contact).toBe('OPEN');
        expect(report.snapshot.state.breakers['1AA0'].contact).toBe('CLOSED');
    });

    test('分闸后面板、母线指示与下载报告显示同一设备事实', async ({ page }, info) => {
        await openTraining(page, s1Scenario!.id, 'practice');
        const inspector = await selectDevice(page, '1AA0');
        await expect(inspector.locator('.contact-status')).toHaveText('I');
        const bus = page.locator('.top-status-bar .compact-bus').filter({ hasText: 'BUS1' });
        await expect(bus).toHaveClass(/\bon\b/);
        await inspector.getByRole('button', { name: /Push OFF/ }).click();
        await expect(inspector.locator('.contact-status')).toHaveText('O');
        await expect(bus).toHaveClass(/\boff\b/);
        await expect(page.locator('.top-status-bar .compact-breaker').filter({ hasText: '1AA0' })).toHaveClass(/\bopen\b/);
        const report = await downloadReport(page, info, 'panel-hmi-consistency');
        expect(report.snapshot.state.breakers['1AA0'].contact).toBe('OPEN');
        expect(report.snapshot.state.nodes.BUS1.energized).toBe(false);
        expect(report.assessment.score).toBe(100);
        expect(report.complete).toBe(false);
    });

    test('练习显示配置中的课程步骤和独立检查，不能因存在任意按钮判为通过', async ({ page }) => {
        await openTraining(page, s1Scenario!.id, 'practice');
        const source = sourceScenario(s1Scenario!);
        const steps = page.locator('.task-panel .step-card');
        await expect(steps).toHaveCount(source.course.steps.length);
        const active = page.locator('.task-panel .step-card.active');
        await expect(active).toHaveCount(1);
        await expect(active).toContainText('1AA0');
        await active.getByText('查看动作与独立检查', { exact: true }).click();
        await expect(active.locator('.sub-steps-list li').filter({ hasText: '1AA0' })).not.toHaveCount(0);
        for (const step of source.procedure.steps) {
            const row = page.locator('.check-row').filter({ hasText: step.title });
            await expect(row).toContainText('未检查');
            await expect(row.getByRole('button', { name: '检查确认', exact: true })).toBeEnabled();
        }
        await expect(page.locator('.score-badge')).toContainText('100');
        await expect(page.getByRole('button', { name: '自动播放', exact: true })).toHaveCount(0);
    });

    test('分闸、储能、合闸经可见控件实际提交并恢复供电', async ({ page }, info) => {
        await openTraining(page, s1Scenario!.id, 'practice');
        const inspector = await selectDevice(page, '1AA0');
        await expect(inspector.locator('.contact-status')).toHaveText('I');
        await inspector.getByRole('button', { name: /Push OFF/ }).click();
        await expect(inspector.locator('.contact-status')).toHaveText('O');
        await inspector.getByRole('button', { name: '手动储能', exact: true }).click();
        await expect(inspector.locator('.charge-status .status-indicator')).toHaveClass(/\bcharged\b/);
        const close = inspector.getByRole('button', { name: /Push ON/ });
        await expect(close).not.toHaveClass(/disabled/);
        await close.click();
        await expect(inspector.locator('.contact-status')).toHaveText('I');
        const report = await downloadReport(page, info, 'open-charge-close');
        expect(report.snapshot.state.breakers['1AA0']).toMatchObject({ contact: 'CLOSED', pos: 'CONNECTED' });
        expect(report.snapshot.state.nodes.BUS1).toMatchObject({ energized: true, source: 'T1' });
        const committed = report.snapshot.operationLog?.filter(operation => operation.status === 'COMMITTED').map(operation => operation.action.type);
        expect(committed).toEqual(['OPEN', 'BREAKER_CHARGE', 'CLOSE']);
        expect(report.complete).toBe(false); // Independent checks and the transfer course were not performed.
    });
});
