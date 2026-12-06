/** 示范步骤与三维画面同步：子动作特写、固定开关专用标签、重置退出柜前特写。 */
import { test, expect } from '@playwright/test';
import { openTraining } from './helpers/training';

const s1 = 'S1_T1_MAINT_TO_T2';

test('示范镜头按子动作进入柜前特写，文字与画面一起推进，重置退出特写', async ({ page }, info) => {
    test.setTimeout(120_000);
    await openTraining(page, s1, 'demo');
    const guide = page.getByRole('region', { name: '当前操作引导' });
    const hud = page.locator('[data-demo-sync-hud]');
    await expect(hud).toBeVisible();
    await expect(hud).toHaveAttribute('data-demo-focus', 'body');
    await expect(hud).toContainText('特写：断路器本体');
    await page.getByRole('button', { name: '连续示范', exact: true }).click();

    await expect(hud).toHaveAttribute('data-demo-focus', 'key', { timeout: 20_000 });
    await expect(guide).toContainText('拔出钥匙');
    await expect(page.getByRole('complementary', { name: '柜前参数与操作' })).toBeVisible();
    await expect(hud).toContainText('钥匙联锁');
    // 当前步骤的实体动作悬浮编号：本体、钥匙、摇架（两次合并）、锁牌。
    await expect(page.locator('[data-demo-step-pin]')).toHaveCount(3);
    await expect(page.locator('.demo-step-pin.active')).toHaveAttribute('data-step-numbers', '2');
    await expect(page.locator('.inspector-step-badge')).toHaveAttribute('data-guide-action-number', '2');
    await expect(page.locator('.inspector-step-badge')).toContainText('/6');
    await page.screenshot({ path: info.outputPath('key-closeup.png') });

    await expect(hud).toHaveAttribute('data-demo-focus', 'rack', { timeout: 20_000 });
    await expect(guide).toContainText('摇出一档');
    await expect(hud).toContainText('摇架与摇柄机构');
    await page.screenshot({ path: info.outputPath('rack-closeup.png') });

    await page.locator('.task-panel .demo-btn.reset').click();
    await expect(hud).toHaveAttribute('data-demo-focus', 'body');
    await expect(page.getByRole('complementary', { name: '柜前参数与操作' })).toHaveCount(0);
    await expect(page.getByRole('complementary', { name: '设备操作面板' })).toHaveAttribute('data-device-id', '1AA0');
    await expect(page.locator('.task-panel .step-card').first()).toHaveClass(/active/);
});

test('固定式开关示范显示专用动作名并高亮旋转手柄', async ({ page }, info) => {
    test.setTimeout(120_000);
    await openTraining(page, s1, 'demo');
    await page.getByRole('button', { name: '连续示范', exact: true }).click();
    // 开关步骤只持续约 2.5 秒；在同一次页面读取中核对文字、面板和高亮，避免逐条断言跨过保持窗口。
    await expect.poll(async () => page.evaluate(() => {
        const guide = document.querySelector('.current-operation-guide')?.textContent ?? '';
        const hud = document.querySelector('[data-demo-sync-hud]');
        const panel = document.querySelector('[aria-label="设备操作面板"]');
        return {
            switchStep: guide.includes('2AA5 · 旋转开关闭合') && guide.includes('旋转固定式开关至闭合位'),
            generic: guide.includes('执行设备操作'),
            focus: hud?.getAttribute('data-demo-focus'),
            panel: panel?.getAttribute('data-device-id'),
            highlight: !!document.querySelector('.rotary-handle-container.highlight'),
            pins: document.querySelectorAll('[data-demo-step-pin]').length,
            activePin: document.querySelector('.demo-step-pin.active')?.getAttribute('data-step-numbers'),
            badge: document.querySelector('.inspector-step-badge')?.getAttribute('data-guide-action-number'),
        };
    }), { timeout: 60_000 }).toMatchObject({ switchStep: true, generic: false, focus: 'switch', panel: '2AA5', highlight: true, pins: 1, activePin: '1', badge: '1' });
    await page.screenshot({ path: info.outputPath('switch-guide.png') });
    await page.getByRole('button', { name: '暂停示范', exact: true }).click();
});

test('柜前高亮状态文字显示钥匙和抽架三位置', async ({ page }, info) => {
    test.setTimeout(120_000);
    await openTraining(page, s1, 'demo');
    await page.getByRole('button', { name: '连续示范', exact: true }).click();
    const hud = page.locator('[data-demo-sync-hud]');
    const card = page.locator('.cabinet-key-status');
    await expect(hud).toHaveAttribute('data-demo-focus', 'key', { timeout: 20_000 });
    await expect(card).toBeVisible();
    await expect(card).toHaveAttribute('data-drawer-state', 'CONNECTED');
    await expect(card).toContainText('钥匙');
    await expect(card).toContainText('连接位');
    await expect(page.locator('.cabinet-live-status')).toHaveAttribute('data-key-status', /已插入|拔出位/);

    await expect(hud).toHaveAttribute('data-demo-focus', 'lock', { timeout: 60_000 });
    await expect(card).toHaveAttribute('data-drawer-state', 'DISCONNECTED');
    await expect(card).toContainText('分离/退出位');
    await expect(page.locator('.cabinet-live-status')).toHaveAttribute('data-drawer-state', 'DISCONNECTED');
    await page.screenshot({ path: info.outputPath('key-drawer-status.png') });
});
