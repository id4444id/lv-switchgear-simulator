/**
 * V26 泄漏验证：连续进入、重置、切换场景 20 轮
 * 观察页面对象数与控制台错误趋势；不作为精确内存测试，作为回归泄漏检测。
 */

import { test, expect } from '@playwright/test';

test.setTimeout(240000);

test('V26：连续进入和重置场景 20 轮，无旧会话动作与持续增长的对象', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', msg => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', err => consoleErrors.push(String(err)));

    const scenarios = ['S1_T1_MAINT_TO_T2', 'S2_T4_MAINT_TO_T3', 'S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3'];

    for (let round = 0; round < 20; round++) {
        const scenarioId = scenarios[round % scenarios.length];
        await page.goto(`/training/${scenarioId}?mode=practice`);
        await page.waitForTimeout(1200);
        // 每轮执行一次重置（重建运行器的路径）
        const resetBtn = page.locator('.demo-btn.reset');
        if (await resetBtn.count() > 0) {
            await resetBtn.click();
            await page.waitForTimeout(400);
        }
    }

    // 页面对象数不随轮次累积的粗检：DOM 节点数有上界（<20000，正常页面数千级）
    const domCount = await page.evaluate(() => document.getElementsByTagName('*').length);
    expect(domCount, 'DOM 节点数不应随 20 轮切换持续累积').toBeLessThan(20000);

    // 无页面级错误（引擎异常、旧定时器触发报错等）
    const realErrors = consoleErrors.filter(e => !e.includes('manifest') && !e.includes('favicon'));
    expect(realErrors, `页面错误: ${realErrors.slice(0, 3).join(' | ')}`).toHaveLength(0);
});
