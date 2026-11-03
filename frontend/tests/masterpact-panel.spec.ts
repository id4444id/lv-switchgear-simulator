/**
 * Masterpact 面板交互测试
 */
import { test, expect } from '@playwright/test';

test.describe('Masterpact 面板交互测试', () => {

    test.beforeEach(async ({ page }) => {
        // 捕获页面错误
        page.on('pageerror', error => {
            console.log(`❌ 页面错误: ${error.message}`);
        });
    });

    test('进线柜点击弹出 Masterpact 面板', async ({ page }) => {
        // 导航到训练页面
        await page.goto('http://localhost:5173/training/S1_T1_MAINT_TO_T2?mode=practice');
        await page.waitForTimeout(3000);

        const canvas = page.locator('canvas');
        const box = await canvas.boundingBox();
        if (!box) {
            console.log('❌ Canvas 未找到');
            return;
        }

        // 计算场景中心区域
        const centerX = box.x + box.width / 2;
        const centerY = box.y + box.height / 2;

        // 点击接近中心的位置（应该在柜体区域）
        await page.mouse.click(centerX + 50, centerY);
        await page.waitForTimeout(500);

        // 检查是否有面板弹出
        // Masterpact 面板的标识元素
        const panelCheck = await page.evaluate(() => {
            // 查找面板样式关键字
            const panels = document.querySelectorAll('[class*="masterpact"], [class*="panel"], [class*="操作"]');
            const buttons = Array.from(document.querySelectorAll('button'));
            const hasCloseButton = buttons.some(btn =>
                btn.textContent?.includes('分闸') || btn.textContent?.includes('合闸')
            );
            return {
                panelCount: panels.length,
                buttonCount: buttons.length,
                hasCloseButton
            };
        });

        console.log('📋 面板检测结果:', panelCheck);
        await page.screenshot({ path: './test-results/masterpact-panel-click.png' });
    });


    test('设备状态显示正确', async ({ page }) => {
        await page.goto('http://localhost:5173/training/S1_T1_MAINT_TO_T2?mode=practice');
        await page.waitForTimeout(3000);

        // 检查母线状态面板是否存在
        const busStatusPanel = page.locator('.bus-status-panel, .bus-status, [class*="bus"]');
        const hasBusPanel = await busStatusPanel.count() > 0;
        console.log(`📊 母线状态面板: ${hasBusPanel ? '存在' : '不存在'}`);

        // 检查设备状态
        const deviceInfo = await page.evaluate(() => {
            // 查找所有设备相关的 HTML 元素
            const labels = document.querySelectorAll('[class*="label"], [class*="device"], span');
            const deviceLabels: string[] = [];
            labels.forEach(el => {
                const text = el.textContent?.trim();
                if (text && /^[0-9A-Z]+AA[0-9]+$/.test(text)) {
                    deviceLabels.push(text);
                }
            });
            return {
                deviceLabelsFound: deviceLabels.length,
                sampleLabels: deviceLabels.slice(0, 5)
            };
        });

        console.log('🏷️ 设备标签:', deviceInfo);
        await page.screenshot({ path: './test-results/device-status-display.png' });
    });

    test('操作步骤面板测试', async ({ page }) => {
        await page.goto('http://localhost:5173/training/S1_T1_MAINT_TO_T2?mode=practice');
        await page.waitForTimeout(3000);

        // 检查步骤列表
        const stepItems = page.locator('.step-item, [class*="step"]');
        const stepCount = await stepItems.count();
        console.log(`📝 步骤项数量: ${stepCount}`);

        if (stepCount > 0) {
            // 获取第一个步骤的文本
            const firstStep = await stepItems.first().textContent();
            console.log(`📍 第一个步骤: ${firstStep?.substring(0, 50)}`);
        }

        // 检查分数徽章
        const scoreBadge = page.locator('.score-badge, [class*="score"]');
        const hasScore = await scoreBadge.count() > 0;
        console.log(`🏆 分数显示: ${hasScore ? '存在' : '不存在'}`);

        await page.screenshot({ path: './test-results/step-panel-test.png' });
    });

    test('完整操作流程测试 - 分闸操作', async ({ page }) => {
        await page.goto('http://localhost:5173/training/S1_T1_MAINT_TO_T2?mode=practice');
        await page.waitForTimeout(3000);

        // 初始截图
        await page.screenshot({ path: './test-results/operation-flow-initial.png' });

        // 检查是否有操作按钮
        const operationButtons = await page.evaluate(() => {
            const buttons = document.querySelectorAll('button');
            const btnInfo: { text: string; disabled: boolean }[] = [];
            buttons.forEach(btn => {
                const text = btn.textContent?.trim();
                if (text && (text.includes('闸') || text.includes('摇') || text.includes('挂牌'))) {
                    btnInfo.push({
                        text: text,
                        disabled: btn.disabled || btn.getAttribute('disabled') !== null
                    });
                }
            });
            return btnInfo;
        });

        console.log('🔘 操作按钮:', operationButtons);

        // 如果有分闸按钮，尝试点击
        const openButton = page.locator('button:has-text("分闸")').first();
        if (await openButton.count() > 0 && await openButton.isEnabled()) {
            await openButton.click();
            await page.waitForTimeout(500);
            console.log('✅ 点击了分闸按钮');
            await page.screenshot({ path: './test-results/operation-flow-after-open.png' });
        }
    });
});
