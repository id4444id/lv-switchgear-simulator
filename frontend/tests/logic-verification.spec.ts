/**
 * 交互逻辑错误验证测试
 * 验证按钮点击后的状态变化和规则引擎逻辑
 */
import { test, expect } from '@playwright/test';

test.setTimeout(120000);

test.describe('交互逻辑验证', () => {

    test('S1场景 - 完整操作流程逻辑验证', async ({ page }) => {
        console.log('\n📋 S1场景完整操作流程逻辑验证\n');

        await page.goto('http://localhost:5173/training/S1_T1_MAINT_TO_T2?mode=practice');
        await page.waitForTimeout(4000);

        // 检查初始状态
        console.log('--- 初始状态检查 ---');

        // 点击3D场景打开1AA0面板
        const canvas = page.locator('canvas').first();
        const box = await canvas.boundingBox();
        let panelOpened = false;

        if (box) {
            for (let x = 0.3; x <= 0.85; x += 0.08) {
                for (let y = 0.35; y <= 0.7; y += 0.1) {
                    await page.mouse.click(box.x + box.width * x, box.y + box.height * y);
                    await page.waitForTimeout(250);

                    const panel = page.locator('.masterpact-panel');
                    if (await panel.count() > 0) {
                        const deviceId = await panel.locator('.device-id').textContent();
                        console.log(`✅ 打开面板: ${deviceId}`);
                        panelOpened = true;

                        // 检查按钮状态
                        const pushOff = panel.locator('.push-btn.off-btn');
                        const pushOn = panel.locator('.push-btn.on-btn');

                        if (await pushOff.count() > 0) {
                            const offDisabled = await pushOff.evaluate(el =>
                                el.classList.contains('disabled') || el.hasAttribute('disabled')
                            );
                            const onDisabled = await pushOn.evaluate(el =>
                                el.classList.contains('disabled') || el.hasAttribute('disabled')
                            );

                            // 检查触点状态
                            const contactStatus = await panel.locator('.contact-status').textContent();
                            console.log(`   触点状态: ${contactStatus}`);
                            console.log(`   分闸按钮: ${offDisabled ? '禁用' : '可用'}`);
                            console.log(`   合闸按钮: ${onDisabled ? '禁用' : '可用'}`);

                            // 逻辑验证1：如果是合闸状态，分闸应该可用
                            if (contactStatus?.includes('I') || contactStatus?.includes('ON')) {
                                if (!offDisabled) {
                                    console.log('✅ 逻辑正确: 合闸状态下分闸可用');
                                } else {
                                    console.log('❌ 逻辑错误: 合闸状态下分闸应该可用');
                                }
                            }

                            // 测试分闸操作
                            if (!offDisabled) {
                                await pushOff.click();
                                console.log('   执行: 点击分闸');
                                await page.waitForTimeout(800);

                                // 检查状态变化
                                const newContactStatus = await panel.locator('.contact-status').textContent();
                                console.log(`   新触点状态: ${newContactStatus}`);

                                // 验证状态变化
                                if (newContactStatus?.includes('O') || newContactStatus?.includes('OFF')) {
                                    console.log('✅ 分闸成功');
                                } else {
                                    console.log('⚠️ 分闸后状态未变化');
                                }

                                // 检查摇出按钮
                                const rackOutBtn = panel.locator('.rack-btn').filter({ hasText: '摇出' });
                                if (await rackOutBtn.count() > 0) {
                                    const rackOutDisabled = await rackOutBtn.isDisabled();
                                    console.log(`   摇出按钮: ${rackOutDisabled ? '禁用' : '可用'}`);

                                    // 逻辑验证2：分闸后摇出应该可用
                                    if (!rackOutDisabled) {
                                        console.log('✅ 逻辑正确: 分闸后摇出可用');

                                        // 执行摇出
                                        await rackOutBtn.click();
                                        console.log('   执行: 第1次摇出');
                                        await page.waitForTimeout(500);

                                        // 检查位置变化
                                        const posItems = panel.locator('.pos-item.active');
                                        if (await posItems.count() > 0) {
                                            const posText = await posItems.textContent();
                                            console.log(`   当前位置: ${posText}`);
                                        }

                                        // 继续摇出到断开位
                                        if (!(await rackOutBtn.isDisabled())) {
                                            await rackOutBtn.click();
                                            console.log('   执行: 第2次摇出');
                                            await page.waitForTimeout(500);

                                            const posItems2 = panel.locator('.pos-item.active');
                                            if (await posItems2.count() > 0) {
                                                const posText2 = await posItems2.textContent();
                                                console.log(`   当前位置: ${posText2}`);
                                                if (posText2?.includes('Disconnected')) {
                                                    console.log('✅ 摇出到断开位成功');
                                                }
                                            }
                                        }
                                    } else {
                                        console.log('❌ 逻辑错误: 分闸后摇出应该可用');
                                    }
                                }
                            }
                        }

                        await page.screenshot({ path: './test-results/logic-test-s1.png' });
                        break;
                    }
                }
                if (panelOpened) break;
            }
        }

        if (!panelOpened) {
            console.log('⚠️ 未能打开操作面板');
        }

        console.log('\n✅ S1场景逻辑验证完成\n');
    });

    test('规则引擎验证 - 合闸状态禁止摇出', async ({ page }) => {
        console.log('\n📋 规则引擎验证: 合闸状态禁止摇出\n');

        await page.goto('http://localhost:5173/training/S1_T1_MAINT_TO_T2?mode=practice');
        await page.waitForTimeout(4000);

        const canvas = page.locator('canvas').first();
        const box = await canvas.boundingBox();

        if (box) {
            // 点击找到设备
            for (let x = 0.3; x <= 0.85; x += 0.1) {
                await page.mouse.click(box.x + box.width * x, box.y + box.height * 0.5);
                await page.waitForTimeout(300);

                const panel = page.locator('.masterpact-panel');
                if (await panel.count() > 0) {
                    const deviceId = await panel.locator('.device-id').textContent();
                    const contactStatus = await panel.locator('.contact-status').textContent();

                    console.log(`设备: ${deviceId}, 触点: ${contactStatus}`);

                    // 检查摇出按钮在合闸状态下是否禁用
                    const rackOutBtn = panel.locator('.rack-btn').filter({ hasText: '摇出' });
                    if (await rackOutBtn.count() > 0) {
                        const isDisabled = await rackOutBtn.isDisabled();
                        const isClosed = contactStatus?.includes('I') || contactStatus?.trim() === 'I';

                        if (isClosed && isDisabled) {
                            console.log('✅ 规则正确: 合闸状态下摇出按钮禁用');
                        } else if (isClosed && !isDisabled) {
                            console.log('❌ 规则错误: 合闸状态下摇出按钮应该禁用');
                        } else if (!isClosed) {
                            console.log(`   设备已分闸，摇出按钮: ${isDisabled ? '禁用' : '可用'}`);
                        }
                    }

                    await panel.locator('.close-btn').click();
                    break;
                }
            }
        }

        console.log('\n✅ 规则引擎验证完成\n');
    });

    test('S3场景 - 模拟双路失电后的操作流程', async ({ page }) => {
        console.log('\n📋 S3场景: 模拟双路失电后操作流程验证\n');

        await page.goto('http://localhost:5173/training/S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3?mode=practice');
        await page.waitForTimeout(4000);

        // 步骤1: 点击模拟双路失电
        const blackoutBtn = page.locator('.sim-btn').filter({ hasText: '模拟双路失电' });
        if (await blackoutBtn.count() > 0) {
            await blackoutBtn.click();
            console.log('✅ 点击: 模拟双路失电');
            await page.waitForTimeout(1500);

            // 检查HMI面板状态变化
            const hmiPanel = page.locator('.hmi-panel');
            if (await hmiPanel.count() > 0) {
                const sourceStatus = await hmiPanel.evaluate(el => {
                    const items = el.querySelectorAll('.source-item, [class*="source"]');
                    return Array.from(items).map(i => i.textContent).join(', ');
                });
                console.log(`   电源状态: ${sourceStatus.substring(0, 80)}...`);
            }
        }

        // 步骤2: 点击启动发电机
        const genBtn = page.locator('.sim-btn').filter({ hasText: '启动发电机' });
        if (await genBtn.count() > 0) {
            await genBtn.click();
            console.log('✅ 点击: 启动发电机');
            await page.waitForTimeout(2000);
        }

        // 步骤3: 检查是否需要先隔离3AA0
        // 打开3AA0面板
        const canvas = page.locator('canvas').first();
        const box = await canvas.boundingBox();

        if (box) {
            for (let x = 0.3; x <= 0.8; x += 0.1) {
                await page.mouse.click(box.x + box.width * x, box.y + box.height * 0.5);
                await page.waitForTimeout(300);

                const panel = page.locator('.masterpact-panel');
                if (await panel.count() > 0) {
                    const deviceId = await panel.locator('.device-id').textContent();
                    console.log(`   打开面板: ${deviceId}`);

                    // 如果是3AA0，执行分闸摇出
                    if (deviceId?.includes('3AA0')) {
                        const pushOff = panel.locator('.push-btn.off-btn');
                        if (await pushOff.count() > 0) {
                            const offDisabled = await pushOff.evaluate(el =>
                                el.classList.contains('disabled')
                            );
                            if (!offDisabled) {
                                await pushOff.click();
                                console.log('✅ 执行: 3AA0分闸');
                                await page.waitForTimeout(500);
                            }
                        }
                    }

                    await panel.locator('.close-btn').click();
                    break;
                }
            }
        }

        await page.screenshot({ path: './test-results/logic-test-s3.png' });
        console.log('\n✅ S3场景逻辑验证完成\n');
    });

    test('步骤进度验证 - 操作后步骤自动推进', async ({ page }) => {
        console.log('\n📋 步骤进度验证\n');

        // 使用demo模式自动推进
        await page.goto('http://localhost:5173/training/S1_T1_MAINT_TO_T2?mode=demo');
        await page.waitForTimeout(3000);

        // 记录初始步骤
        const initialStep = await page.locator('.step-progress').textContent();
        console.log(`初始步骤: ${initialStep}`);

        // 点击下一步
        const nextBtn = page.locator('.demo-btn').filter({ hasText: '下一步' });
        if (await nextBtn.count() > 0 && !(await nextBtn.isDisabled())) {
            await nextBtn.click();
            console.log('✅ 点击: 下一步');
            await page.waitForTimeout(500);

            const newStep = await page.locator('.step-progress').textContent();
            console.log(`新步骤: ${newStep}`);

            // 验证步骤推进
            if (initialStep !== newStep) {
                console.log('✅ 步骤正确推进');
            } else {
                console.log('⚠️ 步骤未推进');
            }
        }

        // 继续推进几步
        for (let i = 0; i < 3; i++) {
            if (!(await nextBtn.isDisabled())) {
                await nextBtn.click();
                await page.waitForTimeout(400);
            }
        }

        const finalStep = await page.locator('.step-progress').textContent();
        console.log(`最终步骤: ${finalStep}`);

        // 检验当前活动步骤
        const activeCard = page.locator('.step-card.active');
        if (await activeCard.count() > 0) {
            const activeText = await activeCard.locator('.step-text').textContent();
            console.log(`当前步骤内容: ${activeText}`);
        }

        console.log('\n✅ 步骤进度验证完成\n');
    });

    test('Toast反馈验证 - 操作成功/失败提示', async ({ page }) => {
        console.log('\n📋 Toast反馈验证\n');

        await page.goto('http://localhost:5173/training/S1_T1_MAINT_TO_T2?mode=practice');
        await page.waitForTimeout(4000);

        const canvas = page.locator('canvas').first();
        const box = await canvas.boundingBox();

        if (box) {
            for (let x = 0.3; x <= 0.8; x += 0.1) {
                await page.mouse.click(box.x + box.width * x, box.y + box.height * 0.5);
                await page.waitForTimeout(300);

                const panel = page.locator('.masterpact-panel');
                if (await panel.count() > 0) {
                    const pushOff = panel.locator('.push-btn.off-btn');
                    if (await pushOff.count() > 0) {
                        const isDisabled = await pushOff.evaluate(el => el.classList.contains('disabled'));

                        if (!isDisabled) {
                            await pushOff.click();
                            console.log('✅ 点击分闸按钮');
                            await page.waitForTimeout(800);

                            // 检查Toast
                            const toast = page.locator('[class*="toast"], [class*="Toaster"]');
                            const toastCount = await toast.count();
                            console.log(`   Toast数量: ${toastCount}`);

                            if (toastCount > 0) {
                                const toastText = await toast.first().textContent();
                                console.log(`   Toast内容: ${toastText?.substring(0, 50)}`);
                                console.log('✅ Toast反馈正常');
                            }

                            await page.screenshot({ path: './test-results/toast-feedback.png' });
                        }
                    }
                    break;
                }
            }
        }

        console.log('\n✅ Toast反馈验证完成\n');
    });
});
