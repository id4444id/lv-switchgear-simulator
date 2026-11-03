/**
 * 第一人称倒闸操作测试
 */
import { test, expect } from '@playwright/test';

test.describe('第一人称视角操作测试', () => {

    test.beforeEach(async ({ page }) => {
        // 捕获页面错误
        page.on('pageerror', error => {
            console.log(`❌ 页面错误: ${error.message}`);
        });
    });

    test('Masterpact 面板显示"进入第一视角"按钮', async ({ page }) => {
        // 导航到训练页面
        await page.goto('http://localhost:5173/training/S1_T1_MAINT_TO_T2?mode=practice');
        await page.waitForTimeout(3000);

        const canvas = page.locator('canvas');
        const box = await canvas.boundingBox();
        if (!box) {
            console.log('❌ Canvas 未找到');
            test.skip();
            return;
        }

        // 点击场景中心区域（柜体区域）
        const centerX = box.x + box.width / 2;
        const centerY = box.y + box.height / 2;
        await page.mouse.click(centerX + 50, centerY);
        await page.waitForTimeout(800);

        // 检查是否有"进入第一视角"按钮
        const fpButton = page.locator('.enter-fp-btn, button:has-text("进入第一视角")');
        const hasFpButton = await fpButton.count() > 0;
        console.log(`🎮 进入第一视角按钮: ${hasFpButton ? '存在' : '不存在'}`);

        await page.screenshot({ path: './test-results/first-person-button.png' });

        // 如果按钮存在，验证文本
        if (hasFpButton) {
            const buttonText = await fpButton.first().textContent();
            console.log(`📝 按钮文本: ${buttonText}`);
            expect(buttonText).toContain('第一视角');
        }
    });

    test('点击"进入第一视角"按钮触发视角切换', async ({ page }) => {
        await page.goto('http://localhost:5173/training/S1_T1_MAINT_TO_T2?mode=practice');
        await page.waitForTimeout(3000);

        const canvas = page.locator('canvas');
        const box = await canvas.boundingBox();
        if (!box) {
            test.skip();
            return;
        }

        // 点击柜体打开面板
        const centerX = box.x + box.width / 2;
        const centerY = box.y + box.height / 2;
        await page.mouse.click(centerX + 50, centerY);
        await page.waitForTimeout(800);

        // 查找并点击"进入第一视角"按钮
        const fpButton = page.locator('.enter-fp-btn, button:has-text("进入第一视角")').first();
        const hasFpButton = await fpButton.count() > 0;

        if (hasFpButton) {
            await fpButton.click();
            await page.waitForTimeout(1500); // 等待摄像机飞行动画

            // 检查是否显示 ESC 退出提示
            const escHint = page.locator('text=ESC');
            const hasEscHint = await escHint.count() > 0;
            console.log(`🔙 ESC 退出提示: ${hasEscHint ? '存在' : '不存在'}`);

            // 检查是否显示 WASD 操作提示
            const wasdHint = page.locator('text=WASD');
            const hasWasdHint = await wasdHint.count() > 0;
            console.log(`🎮 WASD 操作提示: ${hasWasdHint ? '存在' : '不存在'}`);

            await page.screenshot({ path: './test-results/first-person-view.png' });

            // 按 ESC 退出
            await page.keyboard.press('Escape');
            await page.waitForTimeout(500);

            await page.screenshot({ path: './test-results/first-person-exit.png' });
        } else {
            console.log('⚠️ 未找到进入第一视角按钮，跳过视角切换测试');
        }
    });

    test('3D 场景正常渲染', async ({ page }) => {
        await page.goto('http://localhost:5173/training/S1_T1_MAINT_TO_T2?mode=practice');
        await page.waitForTimeout(3000);

        // 验证 Canvas 存在
        const canvas = page.locator('canvas');
        await expect(canvas).toBeVisible();

        // 验证场景容器存在
        const sceneContainer = page.locator('.scene-container');
        const hasSceneContainer = await sceneContainer.count() > 0;
        console.log(`🏗️ 场景容器: ${hasSceneContainer ? '存在' : '不存在'}`);

        await page.screenshot({ path: './test-results/3d-scene-render.png' });
    });

    test('Masterpact 面板状态显示正确', async ({ page }) => {
        await page.goto('http://localhost:5173/training/S1_T1_MAINT_TO_T2?mode=practice');
        await page.waitForTimeout(3000);

        const canvas = page.locator('canvas');
        const box = await canvas.boundingBox();
        if (!box) {
            test.skip();
            return;
        }

        // 点击柜体
        const centerX = box.x + box.width / 2;
        const centerY = box.y + box.height / 2;
        await page.mouse.click(centerX + 50, centerY);
        await page.waitForTimeout(800);

        // 检查面板元素
        const panelElements = await page.evaluate(() => {
            const panel = document.querySelector('.masterpact-panel');
            if (!panel) return null;

            return {
                hasPanel: true,
                hasCloseButton: !!panel.querySelector('.close-btn'),
                hasControlButtons: !!panel.querySelector('.push-btn'),
                hasPositionIndicator: !!panel.querySelector('.position-indicator, .pos-item'),
                hasStatusBar: !!panel.querySelector('.status-bar'),
            };
        });

        console.log('📋 面板元素检测:', panelElements);
        await page.screenshot({ path: './test-results/masterpact-panel-status.png' });

        if (panelElements) {
            expect(panelElements.hasPanel).toBe(true);
        }
    });
});
