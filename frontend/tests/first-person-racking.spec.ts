/** Real UI acceptance. Missing Canvas/controls are failures, never skipped passes. */
import { test, expect } from '@playwright/test';
import { openTraining, selectDevice, downloadReport } from './helpers/training';
async function enterCabinet(page: import('@playwright/test').Page, id = '1AA0', open = false) {
    await openTraining(page, 'S1_T1_MAINT_TO_T2', 'practice');
    const inspector = await selectDevice(page, id);
    if (open) await inspector.getByRole('button', {name:/Push OFF/}).click();
    await inspector.getByRole('button', { name: /进入第一视角操作/ }).click();
    await expect(page.getByRole('button', { name: '退出柜前操作', exact: true })).toBeVisible();
    await expect(page.getByRole('complementary', { name: '柜前参数与操作', exact: true })).toContainText(id);
}
test('柜前模式、部件定位和退出保持所选设备', async ({ page }, info) => {
    await enterCabinet(page, '1AA0', true);
    await expect(page.locator('.supply-observation-summary')).toHaveCount(5);
    await expect(page.locator('.supply-observation-details')).toHaveCount(0);
    const focus = page.getByRole('combobox', { name: '部件特写', exact: true });
    for (const part of ['key', 'rack', 'spring', 'reset', 'lock', 'meter', 'contacts', 'ready', 'trip']) {
        await focus.selectOption(part);
        await expect(focus).toHaveValue(part);
        await expect(page.getByRole('complementary', { name: '柜前参数与操作', exact: true })).toContainText('1AA0');
    }
    // 钥匙孔大号“竖向/横向”提示已取消；这里验证单行高亮状态文字仍在，
    // 并随钥匙对位/转出/收管更新。No timing override or engine mutation.
    await focus.selectOption('key');
    const gestures=page.getByRole('region',{name:'柜门储能钥匙挂牌操作',exact:true});
    await page.getByRole('button',{name:'展开教学柜门，开始操作',exact:true}).click();
    const keyStatus = page.locator('.cabinet-key-status');
    await expect(keyStatus).toBeVisible();
    await expect(keyStatus).toHaveAttribute('data-key-status', '已插入');
    await expect(keyStatus).toContainText('抽架 连接位');
    await expect(page.locator('.console-key-legend')).toHaveCount(0);
    // Let the selected-part camera settle before comparing actual key poses.
    await page.waitForTimeout(900);
    await page.screenshot({path:info.outputPath('key-static-before.png'),fullPage:true});
    await gestures.getByRole('button',{name:'转动钥匙至拔出位置',exact:true}).click();
    await expect(gestures.locator('p.console-note').first()).toContainText('钥匙实体移动中');
    await expect(keyStatus).toHaveAttribute('data-key-status', '拔出位');
    await page.screenshot({path:info.outputPath('key-static-during.png'),fullPage:true});
    const remove=gestures.getByRole('button',{name:'拔出并收管钥匙',exact:true});
    await expect(remove).toBeEnabled();
    await page.screenshot({path:info.outputPath('key-static-release.png'),fullPage:true});
    await remove.click();
    await expect(gestures.locator('p.console-note').first()).toContainText('钥匙在收管区');
    await expect(keyStatus).toHaveAttribute('data-key-status', '随身');
    await page.screenshot({path:info.outputPath('key-static-after.png'),fullPage:true});
    const keyReport=await downloadReport(page,info,'key-static-current-facts');
    expect(keyReport.snapshot.state.breakers['1AA0'].contact).toBe('OPEN');
    expect(keyReport.snapshot.operationLog?.filter(entry=>entry.status==='COMMITTED'&&entry.action.type==='KEY_REMOVE')).toHaveLength(1);
    await page.screenshot({ path: info.outputPath('cabinet-focus.png'), fullPage: true });
    await page.getByRole('button', { name: '退出柜前操作', exact: true }).click();
    await expect(focus).toHaveCount(0);
    await expect(page.getByRole('button', { name: '开启鼠标环顾', exact: true })).toHaveCount(0);
    await selectDevice(page, '2AA0');
    await page.getByRole('button', { name: /进入第一视角操作/ }).click();
    await expect(page.getByRole('complementary', { name: '柜前参数与操作', exact: true })).toContainText('2AA0');
});
test('柜前状态带显示位置触点与未就绪原因', async ({ page }) => {
    await enterCabinet(page, '1AA0');
    await expect(page.locator('.cabinet-position-contacts')).toContainText('CE');
    await expect(page.locator('.cabinet-position-contacts .on')).toHaveText('CE');
    await expect(page.locator('.cabinet-ready-reasons')).toContainText('主触头已合闸');
    await expect(page.locator('.live-tool')).toHaveText('收管架');
    await expect(page.locator('.cabinet-ownership')).toContainText('KEY_T1_LINK');
    await expect(page.locator('.cabinet-key-row').filter({ hasText: 'KEY_T1_LINK' })).toContainText('在本机锁芯');
    await expect(page.locator('.cabinet-trip-history')).toContainText('本会话无脱扣记录');
});

test('锁鼠标成功路径必须真实获取并释放，失败环境不得算通过', async ({ page }, info) => {
    await enterCabinet(page);
    const visibility = await page.evaluate(() => document.visibilityState);
    expect(visibility, '锁鼠标验收必须在可见页面执行').toBe('visible');
    await page.getByRole('button', { name: '开启鼠标环顾', exact: true }).click();
    await expect.poll(() => page.evaluate(() => document.pointerLockElement?.tagName ?? null), {
        message: '未真实获取Canvas指针锁：本项未通过，其他降级操作不能替代', timeout: 5000,
    }).toBe('CANVAS');
    await info.attach('pointer-lock-acquired', { body: JSON.stringify({ visibility, lockedElement: 'CANVAS' }), contentType: 'application/json' });
    await page.keyboard.press('Escape');
    await expect.poll(() => page.evaluate(() => document.pointerLockElement === null)).toBe(true);
    await expect(page.getByRole('combobox', { name: '部件特写', exact: true })).toBeVisible();
});
test('未开启环顾仍可定位部件并切柜，不要求伪造锁定失败', async ({ page }, info) => {
    await enterCabinet(page);
    expect(await page.evaluate(() => document.pointerLockElement === null)).toBe(true);
    await page.getByRole('combobox', { name: '部件特写', exact: true }).selectOption('rack');
    await expect(page.getByRole('combobox', { name: '部件特写', exact: true })).toHaveValue('rack');
    await selectDevice(page, '2AA5');
    await expect(page.getByRole('button', { name: '退出柜前操作', exact: true })).toHaveCount(0);
    await expect(page.getByRole('complementary', { name: '设备操作面板', exact: true })).toHaveAttribute('data-device-id', '2AA5');
    await page.screenshot({ path: info.outputPath('without-pointer-lock.png'), fullPage: true });
});
