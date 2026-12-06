/** Cancellation, persistence and mode boundaries through visible controls; no page core calls. */
import { test, expect } from '@playwright/test';
import { s1Scenario, openTraining, selectDevice, tab, downloadReport } from './helpers/training';

test('重复分闸输入只提交一次设备变化，报告保留无变化尝试', async ({ page }, info) => {
    await openTraining(page, s1Scenario!.id, 'practice');
    const inspector = await selectDevice(page, '1AA0');
    await inspector.getByRole('button', { name: /Push OFF/ }).dblclick();
    await expect(inspector.locator('.contact-status')).toHaveText('O');
    const report = await downloadReport(page, info, 'double-open');
    const entries = report.snapshot.operationLog?.filter(operation => 'breakerId' in operation.action && operation.action.breakerId === '1AA0' && ['OPEN','BREAKER_OPEN'].includes(operation.action.type)) ?? [];
    expect(entries.length).toBeGreaterThanOrEqual(1);
    expect(entries.filter(operation => operation.status === 'COMMITTED')).toHaveLength(1);
    expect(entries.every(operation => operation.status === 'COMMITTED' || operation.noChange)).toBe(true);
    expect(report.snapshot.state.breakers['1AA0'].contact).toBe('OPEN'); expect(report.assessment.score).toBe(100);
});

test('保存后继续操作再恢复：回到保存事实并保持暂停', async ({ page }, info) => {
    await openTraining(page, s1Scenario!.id, 'practice');
    const inspector = await selectDevice(page, '1AA0');
    await inspector.getByRole('button', { name: /Push OFF/ }).click();
    await expect(inspector.locator('.contact-status')).toHaveText('O');
    await tab(page, '工具');
    await page.getByRole('button', { name: '保存会话', exact: true }).click();
    await expect(page.locator('.toast-message').filter({ hasText: '会话已保存至本机' })).toBeVisible();
    await inspector.getByRole('button', { name: '手动储能', exact: true }).click();
    await inspector.getByRole('button', { name: /Push ON/ }).click();
    await expect(inspector.locator('.contact-status')).toHaveText('I');
    await page.getByRole('button', { name: '恢复存档', exact: true }).click();
    await expect(page.locator('.session-pause-banner')).toBeVisible();
    await expect(inspector.locator('.contact-status')).toHaveText('O');
    const restored = await downloadReport(page, info, 'restored-paused');
    expect(restored.snapshot.clock?.paused).toBe(true); expect(restored.snapshot.state.breakers['1AA0'].contact).toBe('OPEN');
    expect(restored.complete).toBe(false);
    await page.getByRole('button', { name: '继续会话', exact: true }).click();
    await expect(page.locator('.session-pause-banner')).toHaveCount(0);
    await expect(inspector.locator('.contact-status')).toHaveText('O');
});

test('损坏JSON及跨模式存档经文件控件拒绝，当前状态和评分保持', async ({ page }, info) => {
    await openTraining(page, s1Scenario!.id, 'practice');
    const inspector = await selectDevice(page, '1AA0');
    await inspector.getByRole('button', { name: /Push OFF/ }).click();
    const before = await downloadReport(page, info, 'before-invalid-import');
    const input = page.getByLabel(/导入完整恢复 \/ 审查 JSON/);
    await input.setInputFiles({ name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{') });
    await expect(page.locator('.toast-message').filter({ hasText: '存档不是有效 JSON' })).toBeVisible();
    const foreign = { scenarioId: before.scenarioId, mode: 'exam', snapshot: before.snapshot };
    await input.setInputFiles({ name: 'wrong-mode.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(foreign)) });
    await expect(page.locator('.toast-message').filter({ hasText: '存档场景或模式与当前会话不一致' })).toBeVisible();
    const after = await downloadReport(page, info, 'after-invalid-import');
    expect(after.snapshot.state).toEqual(before.snapshot.state);
    expect(after.snapshot.stateVersion).toBe(before.snapshot.stateVersion);
    expect(after.assessment).toEqual(before.assessment);
    await expect(inspector.locator('.contact-status')).toHaveText('O');
});

test('取消锁牌准备清理手势，不撤销已确认分闸也不伪造挂牌', async ({ page }, info) => {
    await openTraining(page, s1Scenario!.id, 'practice');
    const inspector = await selectDevice(page, '1AA0');
    await inspector.getByRole('button', { name: /Push OFF/ }).click();
    await inspector.getByRole('button', { name: /进入第一视角操作/ }).click();
    const console = page.getByRole('complementary', { name: '柜前参数与操作', exact: true });
    const gestures = console.locator('.cabinet-gesture-controls');
    await expect(gestures).toBeVisible();
    await gestures.getByRole('button', { name: '展开教学柜门', exact: true }).click();
    const prepare = gestures.getByRole('button', { name: '准备教学挂锁与警示牌', exact: true });
    await expect(prepare).toBeEnabled(); await prepare.click();
    const commit = gestures.getByRole('button', { name: '挂锁挂牌并确认', exact: true });
    await expect(commit).toBeEnabled();
    await gestures.getByRole('button', { name: '取消未完成手势', exact: true }).click();
    await expect(commit).toBeDisabled();
    const report = await downloadReport(page, info, 'cancelled-loto-preparation');
    expect(report.snapshot.state.cabinets?.['1AA0'].lockPrepared).toBe(false);
    expect(report.snapshot.state.breakers['1AA0']).toMatchObject({ contact: 'OPEN', tag_LOTO: 'OFF' });
    expect(report.snapshot.operationLog?.some(operation => operation.status === 'CANCELLED' && operation.action.type === 'CABINET_CONTROL')).toBe(true);
    await page.screenshot({ path: info.outputPath('cancelled.png'), fullPage: true });
});

test('演示重置清理课程游标、已提交动作和完成记录', async ({ page }, info) => {
    await openTraining(page, s1Scenario!.id, 'demo');
    await page.getByRole('button', { name: '快速演示', exact: true }).click();
    await page.getByRole('button', { name: '执行当前步骤', exact: true }).click();
    await expect(page.locator('.step-card.completed')).toHaveCount(1, { timeout: 20_000 });
    await page.getByRole('button', { name: '重置', exact: true }).click();
    await expect(page.locator('.step-card.completed')).toHaveCount(0);
    await expect(page.locator('.step-card').first()).toHaveClass(/active/);
    const report = await downloadReport(page, info, 'reset-clean');
    expect(report.snapshot.course?.completedStepIds).toEqual([]); expect(report.snapshot.operationLog).toEqual([]);
    expect(report.snapshot.state.breakers['1AA0'].contact).toBe('CLOSED'); expect(report.assessment.score).toBe(100);
});
