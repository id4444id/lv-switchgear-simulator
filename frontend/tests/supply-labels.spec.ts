/** 四台变压器上方的市电来源悬浮标：市电 I/II 两款色，失电统一红色闪烁。 */
import { test, expect } from '@playwright/test';
import { openTraining } from './helpers/training';

const s1 = 'S1_T1_MAINT_TO_T2';
const s3 = 'S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3';
const transformers = ['T1', 'T2', 'T3', 'T4'] as const;

test('四台变压器上方显示市电 I/II 高亮悬浮标', async ({ page }, info) => {
    await openTraining(page, s1, 'practice');
    const expected = { T1: 'A', T2: 'B', T3: 'A', T4: 'B' } as const;
    for (const id of transformers) {
        await expect(page.locator(`[data-transformer-id="${id}"]`)).toBeVisible();
        await expect(page.locator(`[data-transformer-id="${id}"]`)).toHaveText(id);
        const label = page.locator(`[data-transformer-supply="${id}"]`);
        await expect(label).toBeVisible();
        await expect(label).toHaveAttribute('data-utility', expected[id]);
        await expect(label).toHaveAttribute('data-supply-state', 'SUPPLIED');
        await expect(label).toHaveClass(expected[id] === 'A' ? /utility-a/ : /utility-b/);
        await expect(label).toContainText(expected[id] === 'A' ? '市电 I' : '市电 II');
        await expect(label).not.toContainText('失电');
        await expect(label).not.toContainText('换电');
    }
    await page.screenshot({ path: info.outputPath('supply-labels-live.png') });
});

test('市电失电时四台变压器标签统一红色闪烁', async ({ page }, info) => {
    await openTraining(page, s3, 'practice');
    for (const id of transformers) {
        await expect(page.locator(`[data-transformer-id="${id}"]`)).toBeVisible();
        await expect(page.locator(`[data-transformer-id="${id}"]`)).toHaveText(id);
        const label = page.locator(`[data-transformer-supply="${id}"]`);
        await expect(label).toBeVisible();
        await expect(label).toHaveAttribute('data-supply-state', 'LOST');
        await expect(label).toHaveClass(/lost/);
        await expect(label).toContainText('失电');
        await expect(label).toHaveCSS('animation-name', 'transformer-supply-flash');
        await expect(label).toHaveCSS('color', 'rgb(239, 68, 68)');
    }
    await page.screenshot({ path: info.outputPath('supply-labels-lost.png') });
});


test('转供时 T1 悬浮标显示换电和琥珀色', async ({ page }, info) => {
    test.setTimeout(90_000);
    await openTraining(page, s1, 'demo');
    await page.getByRole('button', { name: '连续示范', exact: true }).click();
    const label = page.locator('[data-transformer-supply="T1"]');
    await expect(label).toHaveAttribute('data-supply-state', 'TRANSFER', { timeout: 60_000 });
    await expect(label).toHaveAttribute('data-source', 'T2');
    await expect(label).toContainText('换电 T2');
    await expect(label).toHaveClass(/transfer/);
    await expect(label).toHaveCSS('color', 'rgb(251, 191, 36)');
    await page.screenshot({ path: info.outputPath('supply-labels-transfer.png') });
});
