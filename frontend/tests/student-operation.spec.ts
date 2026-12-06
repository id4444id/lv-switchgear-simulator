/** Manual input and mode boundaries. UI visibility is not a substitute for core authorization tests. */
import { test, expect } from '@playwright/test';
import { s1Scenario, sourceScenario, openTraining, selectDevice, tab, downloadReport } from './helpers/training';

test('练习：选定设备后分闸更新真实报告，机械动作不自动提交独立检查', async ({ page }, info) => {
    await openTraining(page, s1Scenario!.id, 'practice');
    const inspector = await selectDevice(page, '1AA0');
    await expect(inspector.locator('.contact-status')).toHaveText('I');
    await inspector.getByRole('button', { name: /Push OFF/ }).click();
    await expect(inspector.locator('.contact-status')).toHaveText('O');
    const report = await downloadReport(page, info, 'manual-open');
    expect(report.snapshot.state.breakers['1AA0'].contact).toBe('OPEN');
    expect(report.snapshot.course?.completedStepIds).toEqual([]);
    const firstCheck = sourceScenario(s1Scenario!).procedure.steps[0];
    expect(report.checks.find(check => check.id === firstCheck.id)?.valid).toBe(false);
    expect(report.assessment.score).toBe(100); expect(report.complete).toBe(false);
});

test('练习：合闸设备禁止摇架；不满足合闸条件时只显示拒绝且不改变设备事实', async ({ page }, info) => {
    await openTraining(page, s1Scenario!.id, 'practice');
    let inspector = await selectDevice(page, '1AA0');
    await expect(inspector.getByRole('button', { name: '摇出', exact: true })).toBeDisabled();
    inspector = await selectDevice(page, '1AA5');
    await expect(inspector.locator('.contact-status')).toHaveText('O');
    const close = inspector.getByRole('button', { name: /Push ON/ });
    await expect(close).toHaveClass(/disabled/); await expect(close).toHaveAttribute('title', /.+/);
    await close.click();
    await expect(inspector.locator('.contact-status')).toHaveText('O');
    const report = await downloadReport(page, info, 'refused-preview');
    expect(report.snapshot.state.breakers['1AA5']).toMatchObject({ contact: 'OPEN', pos: 'DISCONNECTED' });
    expect(report.complete).toBe(false);
});

test('考核：允许正常分闸，教员工具与电源注入不可用，结束前仅开放脱敏摘要', async ({ page }) => {
    await openTraining(page, s1Scenario!.id, 'exam');
    const inspector = await selectDevice(page, '1AA0');
    await expect(page.getByRole('button', { name: '自动播放', exact: true })).toHaveCount(0);
    await expect(page.locator('.task-panel .step-card')).toHaveCount(0);
    await inspector.getByRole('button', { name: /Push OFF/ }).click();
    await expect(inspector.locator('.contact-status')).toHaveText('O');
    await inspector.getByRole('button', { name: '展开教学柜门', exact: true }).click();
    await expect(inspector.getByRole('checkbox', { name: '教学辅助24V显示供电' })).toHaveCount(0);
    await expect(inspector.getByRole('combobox', { name: '教学电池状态', exact: true })).toBeDisabled();
    await inspector.getByText('设备检查与动作复盘', { exact: true }).click();
    await expect(inspector.getByText('教员情境控制（教学设备）', { exact: true })).toHaveCount(0);
    await tab(page, '工具');
    await expect(page.getByRole('heading', { name: '教员情境控制', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '导出完整审查档', exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: '下载完整恢复文件', exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: '导出复盘报告', exact: true })).toBeEnabled();
    await expect(page.getByRole('button', { name: '运行完整会话重放核对', exact: true })).toHaveCount(0);
});
