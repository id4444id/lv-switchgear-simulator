/** The 12 required combinations. Prepared only: listing/type/lint is not browser acceptance. */
import { test, expect } from '@playwright/test';
import { tab } from './helpers/training';
import { WF_IDS, WF_MODES, openFiveTraining, performVisibleCourse, assertCompletedFiveReport } from './helpers/fivePrevention';
for (const id of WF_IDS) for (const mode of WF_MODES) {
    test(`${id} ${mode}: 可见控件完成课程、实际安全事实与下载报告一致`, async ({ page }, info) => {
        test.setTimeout(300_000);
        const scenario = await openFiveTraining(page, id, mode);
        // Full visible courses include 125-step backfeed; this is total workflow budget, not a safety validity extension.
        test.setTimeout(Math.max(300_000,scenario.course.steps.length*8_000+60_000));
        await page.screenshot({ path:info.outputPath('before.png'),fullPage:true });
        if (mode === 'demo') {
            await page.getByRole('button',{name:'快速演示',exact:true}).click();
            await page.getByRole('button',{name:'自动播放',exact:true}).click();
            await expect(page.locator('.task-panel .step-card.completed')).toHaveCount(scenario.course.steps.length,{timeout:240_000});
            await expect(page.locator('.task-panel [role="alert"]')).toHaveCount(0);
        } else {
            await expect(page.getByRole('button',{name:'自动播放',exact:true})).toHaveCount(0);
            await performVisibleCourse(page,scenario,info);
        }
        await tab(page,'任务');await expect(page.locator('.objective-row:not(.done)')).toHaveCount(0);
        await assertCompletedFiveReport(page,info,id,mode);
    });
}
