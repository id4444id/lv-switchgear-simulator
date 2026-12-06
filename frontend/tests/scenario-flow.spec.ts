/** Complete five-course demo flows, driven only by visible controls and downloaded reports. */
import { test, expect } from '@playwright/test';
import { catalog, s1Scenario, sourceScenario, openTraining, tab, downloadReport } from './helpers/training';

test.describe('五课程演示完整页面流程', () => {
    for (const entry of catalog.filter(item => item.family === item.id)) {
        test(`${entry.id} demo: 独立检查、服务恢复和结果报告一致`, async ({ page }, info) => {
            test.setTimeout(150_000);
            expect(entry.modeOptions.demo, '完整演示用例要求该配置明确支持demo').toBe(true);
            const scenario = sourceScenario(entry);
            await openTraining(page, entry.id, 'demo');
            const cards = page.locator('.task-panel .step-card');
            await expect(cards).toHaveCount(scenario.course.steps.length);
            await expect(cards.first()).toHaveClass(/active/);
            await page.screenshot({ path: info.outputPath('before.png'), fullPage: true });
            await page.getByRole('button', { name: '快速演示', exact: true }).click();
            await page.getByRole('button', { name: '自动播放', exact: true }).click();
            await expect(page.getByRole('button', { name: '暂停', exact: true })).toBeVisible();
            await expect(page.locator('.task-panel .step-card.completed')).toHaveCount(scenario.course.steps.length, { timeout: 120_000 });
            await expect(page.locator('.task-panel [role="alert"]')).toHaveCount(0);
            await expect(page.locator('.objective-row:not(.done)')).toHaveCount(0);
            await expect(page.locator('.score-badge')).toContainText('示范操作');
            await tab(page, '监测');
            await expect(page.locator('.session-tools[aria-label="物业服务"] .service-row')).toHaveCount(4);
            await expect(page.locator('.session-tools[aria-label="物业服务"] .service-row.available')).toHaveCount(4);
            const report = await downloadReport(page, info, `${entry.id}-completed`);
            expect(report).toMatchObject({ scenarioId: entry.id, mode: 'demo', complete: true, assessment: { passed: true, score: 100, failureReasons: [] } });
            expect(report.objectives.every(objective => objective.passed)).toBe(true);
            expect(report.snapshot.course?.stepId).toBeNull();
            expect(new Set(report.snapshot.course?.completedStepIds)).toEqual(new Set(scenario.course.steps.map(step => step.id)));
            for (const id of scenario.scoring.requiredCheckIds) expect(report.checks.find(check => check.id === id)?.valid, `必要检查 ${id}`).toBe(true);
            expect(report.snapshot.services).toHaveLength(4);
            expect(report.snapshot.services?.every(service => service.status === 'AVAILABLE')).toBe(true);
            expect(report.snapshot.events?.some(event => event.origin === 'DERIVED' && event.event.kind === 'COURSE_INPUT')).toBe(true);
            await expect(page.getByRole('region', { name: '课程评分报告' })).toContainText('示范操作');
            await page.screenshot({ path: info.outputPath('after-report.png'), fullPage: true });
        });
    }

    test('单步执行不能只跳提示；暂停与重置有可见状态断言', async ({ page }, info) => {
        await openTraining(page, s1Scenario!.id, 'demo');
        await page.getByRole('button', { name: '快速演示', exact: true }).click();
        await page.getByRole('button', { name: '执行当前步骤', exact: true }).click();
        await expect(page.locator('.step-card.completed')).toHaveCount(1, { timeout: 20_000 });
        await expect(page.getByRole('button', { name: '自动播放', exact: true })).toBeVisible();
        const partial = await downloadReport(page, info, 'one-step');
        expect(partial.complete).toBe(false); expect(partial.snapshot.course?.completedStepIds).toHaveLength(1);
        expect(partial.snapshot.operationLog?.some(operation => operation.status === 'COMMITTED')).toBe(true);
        await tab(page, '任务');
        await page.getByRole('button', { name: '重置', exact: true }).click();
        await expect(page.locator('.step-card.completed')).toHaveCount(0);
        await expect(page.locator('.step-card').first()).toHaveClass(/active/);
        await expect(page.locator('.score-badge')).toContainText('示范操作');
        const reset = await downloadReport(page, info, 'reset');
        expect(reset.snapshot.course?.completedStepIds).toEqual([]);
        expect(reset.snapshot.operationLog).toEqual([]);
    });
});
