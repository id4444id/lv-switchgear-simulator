/** 演示工作区：虚拟支路、独立检查、物业服务与 S3 被跳过步骤的可见性。 */
import { test, expect } from '@playwright/test';
import { openTraining, selectDevice } from './helpers/training';

const s3 = 'S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3';
const s4 = 'S4_UTILITY1_LOSS';

async function playDemo(page: Parameters<typeof openTraining>[0], mode: 'fast' | 'normal' = 'normal') {
    if (mode === 'fast') await page.getByRole('button', { name: '快速演示', exact: true }).click();
    await page.getByRole('button', { name: '连续示范', exact: true }).click();
}

test('S4 虚拟教学支路步骤显示支路卡，不再残留 2AA5 面板', async ({ page }, info) => {
    test.setTimeout(150_000);
    await openTraining(page, s4, 'demo');
    await playDemo(page, 'fast');
    const guide = page.getByRole('region', { name: '当前操作引导' });
    await expect(guide).toContainText('步骤 6/26', { timeout: 30_000 });
    await page.getByRole('button', { name: '正常速度演示', exact: true }).click();
    await expect(guide).toContainText('VBR_1AA4', { timeout: 60_000 });
    await page.getByRole('button', { name: '暂停示范', exact: true }).click();
    const card = page.getByRole('complementary', { name: '虚拟教学支路', exact: true });
    await expect(card).toBeVisible();
    await expect(card).toContainText('1AA4 虚拟支路');
    await expect(card).toContainText('VBR_1AA4');
    await expect(card).toContainText('VLOAD_1AA4');
    await expect(page.locator('[data-device-id="2AA5"]')).toHaveCount(0);
    await expect(page.locator('[data-demo-sync-hud]')).toHaveAttribute('data-demo-workspace', 'virtual');
    await expect(page.locator('.scene-guide-bar')).toContainText('虚拟教学支路：状态见右侧卡片');
    await page.screenshot({ path: info.outputPath('virtual-workspace.png') });
    await card.getByRole('button', { name: '查看监测页负荷区', exact: true }).click();
    await expect(page.getByRole('tab', { name: '监测' })).toHaveAttribute('aria-selected', 'true');
});

test('S4 物业服务步骤自动切监测页并显示具体服务', async ({ page }, info) => {
    test.setTimeout(180_000);
    await openTraining(page, s4, 'demo');
    await playDemo(page, 'fast');
    const guide = page.getByRole('region', { name: '当前操作引导' });
    await expect(guide).toContainText('步骤 20/26', { timeout: 40_000 });
    await page.getByRole('button', { name: '正常速度演示', exact: true }).click();
    await expect(guide).toContainText('核对物业服务', { timeout: 90_000 });
    await page.getByRole('button', { name: '暂停示范', exact: true }).click();
    await expect(page.getByRole('tab', { name: '监测' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('[data-service-id]').filter({ hasText: '客梯' })).toBeVisible();
    await expect(page.locator('[data-service-id]').first()).toBeVisible();
    await expect(page.locator('[data-device-id="3AA0"]')).toHaveCount(0);
    await expect(page.locator('[data-demo-sync-hud]')).toHaveAttribute('data-demo-workspace', 'service');
    await expect(page.locator('.scene-guide-bar')).toContainText('物业服务：已在监测页定位');
    await page.screenshot({ path: info.outputPath('service-workspace.png') });
});

test('S3 独立检查步骤定位检查行并清掉上一台设备面板', async ({ page }, info) => {
    test.setTimeout(90_000);
    await openTraining(page, s3, 'demo');
    const guide = page.getByRole('region', { name: '当前操作引导' });
    await page.getByRole('button', { name: '示范本步后暂停', exact: true }).click();
    await expect(guide).toContainText('步骤 2/14', { timeout: 60_000 });
    await expect(guide).toContainText('提交独立检查：检查 3AA0 已分闸并分离');
    await expect(page.locator('[data-check-id]').first()).toBeVisible();
    await expect(page.locator('[data-device-id="3AA0"]')).toHaveCount(0);
    await expect(page.locator('[data-demo-sync-hud]')).toHaveAttribute('data-demo-workspace', 'check');
    await expect(page.locator('.scene-guide-bar')).toContainText('独立检查：已在左侧定位本项检查');
    await page.screenshot({ path: info.outputPath('check-workspace.png') });
});

test('S3 油机步骤在演示中成为当前步并显示油机状态', async ({ page }, info) => {
    test.setTimeout(90_000);
    await openTraining(page, s3, 'demo');
    await playDemo(page, 'normal');
    const guide = page.getByRole('region', { name: '当前操作引导' });
    await expect(guide).toContainText('步骤 4/14', { timeout: 60_000 });
    await expect(guide).toContainText('启动发电机');
    await expect(page.locator('[data-demo-generator]')).toHaveAttribute('data-demo-generator', 'READY');
    await page.screenshot({ path: info.outputPath('generator-step-visible.png') });
});

test('S3 ATS 选择电源时右侧源选择行高亮', async ({ page }, info) => {
    test.setTimeout(90_000);
    await openTraining(page, s3, 'demo');
    await playDemo(page, 'normal');
    const guide = page.getByRole('region', { name: '当前操作引导' });
    await expect(guide).toContainText('3AA7 · ATS 选择电源', { timeout: 45_000 });
    await page.getByRole('button', { name: '暂停示范', exact: true }).click();
    const panel = page.getByRole('complementary', { name: '设备操作面板', exact: true });
    await expect(panel).toHaveAttribute('data-device-id', '3AA7');
    await expect(panel.locator('.ats-asco .control-row.highlight')).toBeVisible();
    await expect(panel.locator('.ats-asco .control-row.highlight')).toHaveCount(1);
    await page.screenshot({ path: info.outputPath('ats-highlight.png') });
});

test('S4 多设备步骤的悬浮编号带设备号', async ({ page }, info) => {
    test.setTimeout(150_000);
    await openTraining(page, s4, 'demo');
    await playDemo(page, 'fast');
    const guide = page.getByRole('region', { name: '当前操作引导' });
    await expect(guide).toContainText('步骤 6/26', { timeout: 30_000 });
    await page.getByRole('button', { name: '正常速度演示', exact: true }).click();
    await expect(guide).toContainText('2AA5 · 旋转开关断开', { timeout: 90_000 });
    await page.getByRole('button', { name: '暂停示范', exact: true }).click();
    const pins = page.locator('[data-demo-step-pin]');
    await expect(pins).toHaveCount(3);
    const pinInfo = await pins.evaluateAll(elements => elements.map(element => ({ device: element.getAttribute('data-step-device'), text: element.textContent ?? '' })));
    expect(new Set(pinInfo.map(item => item.device)).size).toBeGreaterThan(1);
    expect(pinInfo.some(item => /1AA5|3AA6|4AA6/.test(item.text))).toBe(true);
    await page.screenshot({ path: info.outputPath('multi-device-pins.png') });
});

test('2AA5/3AA0 的镜头世界坐标与象限布局一致', async ({ page }, info) => {
    test.setTimeout(120_000);
    const guide = page.getByRole('region', { name: '当前操作引导' });
    const hud = page.locator('[data-demo-sync-hud]');
    await openTraining(page, 'S1_T1_MAINT_TO_T2', 'demo');
    await playDemo(page, 'normal');
    await expect(guide).toContainText('2AA5 · 旋转开关闭合', { timeout: 60_000 });
    await expect(hud).toHaveAttribute('data-guide-x', '-11.5');
    await expect(hud).toHaveAttribute('data-guide-z', '8');
    await page.screenshot({ path: info.outputPath('t2-2aa5-position.png') });
    await openTraining(page, s3, 'demo');
    await playDemo(page, 'normal');
    await expect(guide).toContainText('3AA0 · 分闸', { timeout: 20_000 });
    await expect(hud).toHaveAttribute('data-guide-x', '6');
    await expect(hud).toHaveAttribute('data-guide-z', '8');
    await page.screenshot({ path: info.outputPath('t3-3aa0-position.png') });
});


test('右侧设备面板滚动后子动作编号徽标仍可见', async ({ page }) => {
    await openTraining(page, 'S1_T1_MAINT_TO_T2', 'practice');
    const inspector = await selectDevice(page, '1AA0');
    await expect(inspector.locator('.inspector-step-badge')).toHaveCount(1);
    await inspector.evaluate(element => { element.scrollTop = element.scrollHeight; });
    await expect(inspector.locator('.inspector-step-badge')).toBeInViewport();
});
