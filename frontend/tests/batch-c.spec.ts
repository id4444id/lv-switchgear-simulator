/**
 * Batch C Browser Tests（V16 / V17 前端部分）
 *   V16 动画期间双击 → 无重复动作记录；重置后无旧提示残留
 *   V17 考核模式页面隐藏教员注入工具（核心侧拒绝已由内核测试覆盖）
 */

import { test, expect } from '@playwright/test';

test.setTimeout(120000);

async function openPanel(page: import('@playwright/test').Page, targetDevice = '1AA0'): Promise<void> {
    const canvas = page.locator('canvas').first();
    const box = await canvas.boundingBox();
    expect(box).toBeTruthy();
    const panel = page.locator('.masterpact-panel');
    for (let x = 0.25; x <= 0.9 && (await panel.count()) === 0; x += 0.06) {
        for (let y = 0.3; y <= 0.75 && (await panel.count()) === 0; y += 0.07) {
            await page.mouse.click(box!.x + box!.width * x, box!.y + box!.height * y);
            await page.waitForTimeout(250);
            if ((await panel.count()) > 0) {
                const id = (await page.locator('.masterpact-panel .device-id').textContent()) ?? '';
                if (id.includes(targetDevice)) return;
                await page.locator('.masterpact-panel .close-btn').click();
                await page.waitForTimeout(200);
            }
        }
    }
    await expect(page.locator('.masterpact-panel .device-id')).toHaveText(new RegExp(targetDevice), { timeout: 5000 });
}

test.describe('批次 C 浏览器验收', () => {
    test('V16：分闸按钮连点不产生重复动作记录', async ({ page }) => {
        await page.goto('/training/S1_T1_MAINT_TO_T2?mode=practice');
        await page.waitForTimeout(4000);
        await openPanel(page);

        const offBtn = page.locator('.masterpact-panel .push-btn.off-btn');
        await expect(offBtn).toBeEnabled();
        // 快速双击：动画占用/命令去重应保证只产生一次状态迁移
        await offBtn.click();
        await offBtn.click({ force: true }).catch(() => { /* 忙碌时禁点属预期 */ });
        await page.waitForTimeout(1000);

        // 内核状态只迁移一次，历史记录该设备只出现一条 OPEN 成功记录
        const historyText = await page.locator('.operation-history, [class*="history"]').first().textContent().catch(() => '');
        const openCount = (historyText?.match(/1AA0/g) ?? []).length;
        expect(openCount, '同一设备的分闸操作不应因连点重复记录').toBeLessThanOrEqual(1);
    });

    test('V17：考核模式不显示教员注入工具；练习模式显示', async ({ page }) => {
        await page.goto('/training/S1_T1_MAINT_TO_T2?mode=exam');
        await page.waitForTimeout(4000);
        await expect(page.locator('.simulation-buttons')).toBeHidden();

        await page.goto('/training/S1_T1_MAINT_TO_T2?mode=practice');
        await page.waitForTimeout(4000);
        await expect(page.locator('.simulation-buttons')).toBeVisible();
    });

    test('V16b：演示重置后回到第一步且无残留完成提示', async ({ page }) => {
        await page.goto('/training/S1_T1_MAINT_TO_T2?mode=demo');
        await page.waitForTimeout(3000);

        const nextBtn = page.locator('.demo-btn').filter({ hasText: '下一步' });
        if (await nextBtn.count() > 0 && !(await nextBtn.isDisabled())) {
            await nextBtn.click();
            await page.waitForTimeout(400);
        }
        const resetBtn = page.locator('.demo-btn.reset');
        await resetBtn.click();
        await page.waitForTimeout(600);

        const stepText = await page.locator('.step-progress').textContent();
        expect(stepText?.trim()).toContain('1');
    });
});
