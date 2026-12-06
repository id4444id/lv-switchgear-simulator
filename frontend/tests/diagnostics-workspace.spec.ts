import { test, expect } from '@playwright/test';
import { openTraining, selectDevice } from './helpers/training';

test('首批诊断工作台：检查回执、假设草稿和教员清场边界', async ({ page }, info) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openTraining(page, 'S1_T1_MAINT_TO_T2', 'practice');
    const inspector = await selectDevice(page, '1AA0');
    await inspector.getByText('设备检查与动作复盘', { exact: true }).click();
    const workspace = page.getByRole('region', { name: '设备诊断工作台', exact: true });
    await expect(workspace).toBeVisible();
    const workspaceBox = await workspace.boundingBox();
    expect(workspaceBox?.width).toBeGreaterThanOrEqual(320);
    await expect(workspace).not.toContainText('当前无已注入');
    await workspace.getByRole('button', { name: '检查面板指示', exact: true }).click();
    await expect(workspace).toContainText('CHECK-1');
    await expect(workspace).toContainText('仿真');
    await workspace.getByRole('textbox', { name: '诊断假设与待排除原因' }).fill('需区分正常闭锁与控制电源异常，继续核对控制电源。');
    await expect(workspace.getByRole('textbox')).toHaveValue(/正常闭锁/);
    await workspace.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath('workspace-1440.png'), fullPage: true });
    await inspector.getByText('教员情境控制（教学设备）', { exact: true }).click();
    const clear = inspector.getByRole('button', { name: '教员清场（清除教学故障）', exact: true });
    await clear.scrollIntoViewIfNeeded();
    await expect(clear).toBeVisible();
    await expect(inspector).toContainText('清场不代表学员完成诊断');
    await page.screenshot({ path: info.outputPath('instructor-clear-1440.png'), fullPage: true });
});

test('DX03正式观测与结构化诊断：未知不冒称正常，证据不足不冒称通过', async ({ page }, info) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    page.on('console', message => { if (message.type() === 'error') console.log('DX03 console:', message.text()); });
    page.on('pageerror', error => console.log('DX03 page error:', error.message));
    await openTraining(page, 'DX03', 'practice');
    const inspector = await selectDevice(page, '1AA0');
    await inspector.getByText('设备检查与动作复盘', { exact: true }).click();
    const workspace = page.getByRole('region', { name: '设备诊断工作台', exact: true });
    await workspace.getByRole('button', { name: '检查储能电机', exact: true }).click();
    await expect(workspace).toContainText('未知');
    await expect(workspace).toContainText('无数据');
    await expect(workspace.getByRole('checkbox').first()).toBeDisabled();
    await workspace.getByRole('button', { name: '检查控制电源', exact: true }).click();
    await expect(workspace.getByRole('checkbox').last()).toBeEnabled();
    await workspace.getByRole('checkbox').last().check();
    await workspace.getByRole('combobox', { name: '诊断原因类别' }).selectOption('undetermined');
    await workspace.getByRole('button', { name: '提交诊断', exact: true }).click();
    await expect(workspace).toContainText('证据不足（不代表维修完成）');
    await expect(workspace.getByRole('button', { name: '申请授权处置', exact: true })).toBeDisabled();
    await page.screenshot({ path: info.outputPath('dx03-formal-insufficient-1440.png'), fullPage: true });
    await workspace.getByRole('combobox', { name: '诊断原因类别' }).selectOption('controlPower');
    await workspace.getByRole('button', { name: '提交诊断', exact: true }).click();
    // DX03 now explicitly provides a healthy virtual control supply; available power
    // cannot support a control-power fault or authorize component repair.
    await expect(workspace).toContainText('观测值：可用');
    await expect(workspace.getByRole('status')).toContainText('证据不足');
    await expect(workspace.getByRole('button', { name: '申请授权处置', exact: true })).toBeDisabled();
    await workspace.getByRole('status').scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath('dx03-normal-power-not-fault-1440.png'), fullPage: true });
});
