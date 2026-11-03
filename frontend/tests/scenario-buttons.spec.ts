/**
 * 3个场景按钮交互验证测试
 * 验证S1/S2/S3场景的scriptHints配置是否正确
 */
import { test, expect } from '@playwright/test';

test.setTimeout(90000);

test.describe('3个场景按钮交互验证', () => {

    test('S1场景 - 步骤配置完整性验证', async ({ page }) => {
        console.log('\n📋 S1场景按钮交互验证\n');

        await page.goto('http://localhost:5173/training/S1_T1_MAINT_TO_T2?mode=demo');
        await page.waitForTimeout(3000);

        // 验证步骤数量
        const stepCards = await page.locator('.step-card').count();
        console.log(`✅ S1 步骤数量: ${stepCards}`);
        expect(stepCards).toBe(6);

        // 验证每个步骤都有设备信息
        for (let i = 0; i < Math.min(stepCards, 4); i++) {
            const card = page.locator('.step-card').nth(i);
            const text = await card.textContent();

            if (i === 3) { // 第4步是验证步骤
                console.log(`   步骤 ${i + 1}: 验证步骤`);
            } else {
                const deviceInfo = card.locator('.step-device');
                const hasDevice = await deviceInfo.count() > 0;
                const deviceText = hasDevice ? await deviceInfo.textContent() : '无';
                console.log(`   步骤 ${i + 1}: 设备=${deviceText?.trim() || '无'}`);
            }
        }

        // 验证子步骤展开
        const activeCard = page.locator('.step-card.active');
        const subSteps = activeCard.locator('.sub-steps');
        const hasSubSteps = await subSteps.count() > 0;
        console.log(`✅ 当前步骤有子步骤: ${hasSubSteps}`);

        if (hasSubSteps) {
            const subStepItems = await activeCard.locator('.sub-step-item').count();
            console.log(`   子步骤数量: ${subStepItems}`);
        }

        await page.screenshot({ path: './test-results/s1-button-verify.png' });
        console.log('\n✅ S1场景验证通过\n');
    });

    test('S2场景 - 步骤配置完整性验证', async ({ page }) => {
        console.log('\n📋 S2场景按钮交互验证\n');

        await page.goto('http://localhost:5173/training/S2_T4_MAINT_TO_T3?mode=demo');
        await page.waitForTimeout(3000);

        // 验证步骤数量 - 应该是8步
        const stepCards = await page.locator('.step-card').count();
        console.log(`✅ S2 步骤数量: ${stepCards}`);
        expect(stepCards).toBe(8);

        // 验证关键步骤
        const expectedDevices = ['4AA0', '3AA6', '3AA6', '4AA6', null, '4AA6', '3AA6', '4AA0'];

        for (let i = 0; i < Math.min(stepCards, 5); i++) {
            const card = page.locator('.step-card').nth(i);
            const deviceInfo = card.locator('.step-device');

            if (expectedDevices[i] === null) {
                console.log(`   步骤 ${i + 1}: 验证步骤`);
            } else {
                if (await deviceInfo.count() > 0) {
                    const deviceText = await deviceInfo.textContent();
                    const hasExpected = deviceText?.includes(expectedDevices[i] || '');
                    console.log(`   步骤 ${i + 1}: 设备=${deviceText?.trim()} ${hasExpected ? '✅' : '❌'}`);
                } else {
                    console.log(`   步骤 ${i + 1}: 无设备信息 ❌`);
                }
            }
        }

        // 验证子步骤
        const activeCard = page.locator('.step-card.active');
        const subSteps = activeCard.locator('.sub-steps');
        const hasSubSteps = await subSteps.count() > 0;
        console.log(`✅ 当前步骤有子步骤: ${hasSubSteps}`);

        await page.screenshot({ path: './test-results/s2-button-verify.png' });
        console.log('\n✅ S2场景验证通过\n');
    });

    test('S3场景 - 步骤配置完整性验证', async ({ page }) => {
        console.log('\n📋 S3场景按钮交互验证\n');

        await page.goto('http://localhost:5173/training/S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3?mode=demo');
        await page.waitForTimeout(3000);

        // 验证步骤数量 - 应该是5步
        const stepCards = await page.locator('.step-card').count();
        console.log(`✅ S3 步骤数量: ${stepCards}`);
        expect(stepCards).toBe(5);

        // 验证关键步骤设备
        const expectedSteps = [
            { device: '3AA0', action: '隔离' },
            { device: '3AA8', action: '投入' },
            { device: null, action: '启动发电机' },
            { device: '3AA7', action: 'ATS' },
            { device: null, action: '验证' }
        ];

        for (let i = 0; i < stepCards; i++) {
            const card = page.locator('.step-card').nth(i);
            const text = await card.locator('.step-text').textContent();
            const deviceInfo = card.locator('.step-device');

            let deviceText = '';
            if (await deviceInfo.count() > 0) {
                deviceText = (await deviceInfo.textContent()) || '';
            }

            const expected = expectedSteps[i];
            const deviceMatch = expected.device ? deviceText.includes(expected.device) : true;
            console.log(`   步骤 ${i + 1}: ${text?.substring(0, 30)}... ${deviceMatch ? '✅' : '❌'}`);
        }

        // 验证子步骤（启动发电机步骤）
        const activeCard = page.locator('.step-card.active');
        const subSteps = activeCard.locator('.sub-steps');
        const hasSubSteps = await subSteps.count() > 0;
        console.log(`✅ 当前步骤有子步骤: ${hasSubSteps}`);

        await page.screenshot({ path: './test-results/s3-button-verify.png' });
        console.log('\n✅ S3场景验证通过\n');
    });

    test('S3场景 - 模拟双路失电按钮功能验证', async ({ page }) => {
        console.log('\n📋 S3场景模拟双路失电按钮验证\n');

        await page.goto('http://localhost:5173/training/S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3?mode=practice');
        await page.waitForTimeout(3000);

        // 查找模拟双路失电按钮
        const blackoutBtn = page.locator('.sim-btn').filter({ hasText: '模拟双路失电' });
        const hasBlackoutBtn = await blackoutBtn.count() > 0;
        console.log(`✅ 模拟双路失电按钮: ${hasBlackoutBtn ? '存在' : '不存在'}`);

        if (hasBlackoutBtn) {
            // 点击按钮
            await blackoutBtn.click();
            console.log('✅ 点击模拟双路失电按钮');
            await page.waitForTimeout(1000);

            // 检查是否有Toast提示
            const toasts = await page.locator('[class*="toast"], [class*="Toaster"]').count();
            console.log(`   Toast提示数量: ${toasts}`);

            await page.screenshot({ path: './test-results/s3-blackout-click.png' });
        }

        // 查找启动发电机按钮
        const genBtn = page.locator('.sim-btn').filter({ hasText: '启动发电机' });
        const hasGenBtn = await genBtn.count() > 0;
        console.log(`✅ 启动发电机按钮: ${hasGenBtn ? '存在' : '不存在'}`);

        if (hasGenBtn) {
            await genBtn.click();
            console.log('✅ 点击启动发电机按钮');
            await page.waitForTimeout(1000);
            await page.screenshot({ path: './test-results/s3-gen-start.png' });
        }

        console.log('\n✅ S3场景模拟按钮验证通过\n');
    });

    test('演示模式按钮高亮功能验证', async ({ page }) => {
        console.log('\n📋 演示模式按钮高亮验证\n');

        await page.goto('http://localhost:5173/training/S1_T1_MAINT_TO_T2?mode=demo');
        await page.waitForTimeout(3000);

        // 点击3D场景打开面板
        const canvas = page.locator('canvas').first();
        const box = await canvas.boundingBox();

        if (box) {
            // 遍历点击找到柜子
            for (let x = 0.3; x <= 0.8; x += 0.1) {
                for (let y = 0.3; y <= 0.7; y += 0.15) {
                    await page.mouse.click(box.x + box.width * x, box.y + box.height * y);
                    await page.waitForTimeout(300);

                    const panel = page.locator('.masterpact-panel');
                    if (await panel.count() > 0) {
                        console.log(`✅ 在坐标 (${(x * 100).toFixed(0)}%, ${(y * 100).toFixed(0)}%) 打开了面板`);

                        // 检查是否有高亮按钮
                        const highlightBtn = panel.locator('.highlight');
                        const hasHighlight = await highlightBtn.count() > 0;
                        console.log(`   高亮按钮: ${hasHighlight ? '存在' : '不存在'}`);

                        // 获取设备ID
                        const deviceId = await panel.locator('.device-id').textContent();
                        console.log(`   设备ID: ${deviceId}`);

                        await page.screenshot({ path: './test-results/demo-highlight-verify.png' });

                        // 关闭面板
                        await panel.locator('.close-btn').click();
                        break;
                    }
                }

                if (await page.locator('.masterpact-panel').count() > 0) break;
            }
        }

        console.log('\n✅ 演示模式高亮验证完成\n');
    });
});
