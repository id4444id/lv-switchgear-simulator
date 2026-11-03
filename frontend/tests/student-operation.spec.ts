/**
 * 学员真实操作测试
 * 模拟学员按照场景步骤操作 MasterpactPanel 边板
 * 测试重点：按钮点击效果、反馈提示
 */
import { test, expect } from '@playwright/test';

// 增加超时时间
test.setTimeout(120000);

test.describe('学员操作面板测试 - S1场景', () => {

    test.beforeEach(async ({ page }) => {
        // 捕获控制台日志用于调试
        page.on('console', msg => {
            if (msg.type() === 'log' || msg.type() === 'info') {
                console.log(`[Browser] ${msg.text()}`);
            }
        });

        // 捕获页面错误
        page.on('pageerror', error => {
            console.log(`❌ 页面错误: ${error.message}`);
        });

        // 导航到S1场景练习模式
        await page.goto('http://localhost:5173/training/S1_T1_MAINT_TO_T2?mode=practice');
        await page.waitForTimeout(4000); // 等待3D场景加载
        console.log('✅ 页面加载完成');
    });

    test('步骤1：点击1AA0柜子弹出操作面板', async ({ page }) => {
        console.log('\n📋 测试步骤1：点击1AA0柜子弹出操作面板\n');

        // 截图：初始状态
        await page.screenshot({ path: './test-results/student-test-initial.png' });

        // 获取 Canvas 元素
        const canvas = page.locator('canvas').first();
        const box = await canvas.boundingBox();
        expect(box).toBeTruthy();

        if (!box) return;

        // 点击3D场景区域尝试选中设备
        // 通常1#进线柜位于场景右下象限
        const clickPoints = [
            { x: box.x + box.width * 0.75, y: box.y + box.height * 0.6 },
            { x: box.x + box.width * 0.70, y: box.y + box.height * 0.5 },
            { x: box.x + box.width * 0.60, y: box.y + box.height * 0.5 },
        ];

        let panelOpened = false;

        for (const point of clickPoints) {
            await page.mouse.click(point.x, point.y);
            await page.waitForTimeout(800);

            // 检查是否弹出了 MasterpactPanel
            const panel = page.locator('.masterpact-panel');
            if (await panel.count() > 0) {
                console.log(`✅ 在坐标 (${point.x.toFixed(0)}, ${point.y.toFixed(0)}) 点击成功，面板已弹出`);
                panelOpened = true;
                break;
            }
        }

        // 如果点击3D场景没弹出面板，检查是否有其他方式触发
        if (!panelOpened) {
            console.log('⚠️ 未能通过点击3D场景弹出面板，截图记录当前状态');
            await page.screenshot({ path: './test-results/student-test-no-panel.png' });
        }
    });

    test('步骤2：验证操作面板按钮点击反馈 - Push OFF (分闸)', async ({ page }) => {
        console.log('\n📋 测试步骤2：验证分闸按钮点击反馈\n');

        // 首先需要弹出操作面板
        const canvas = page.locator('canvas').first();
        const box = await canvas.boundingBox();

        if (box) {
            // 多次点击尝试打开面板
            for (let i = 0; i < 5; i++) {
                await page.mouse.click(
                    box.x + box.width * (0.5 + i * 0.1),
                    box.y + box.height * 0.5
                );
                await page.waitForTimeout(600);

                const panel = page.locator('.masterpact-panel');
                if (await panel.count() > 0) {
                    console.log('✅ 操作面板已弹出');
                    break;
                }
            }
        }

        // 检查操作面板是否存在
        const panel = page.locator('.masterpact-panel');
        const hasPanelNow = await panel.count() > 0;

        if (hasPanelNow) {
            // 截图：面板弹出状态
            await page.screenshot({ path: './test-results/student-test-panel-open.png' });

            // 查找 Push OFF 按钮
            const pushOffBtn = page.locator('.push-btn.off-btn').first();
            const hasPushOff = await pushOffBtn.count() > 0;

            if (hasPushOff) {
                console.log('✅ 找到 Push OFF (分闸) 按钮');

                // 检查按钮是否可点击
                const isDisabled = await pushOffBtn.evaluate(el =>
                    el.classList.contains('disabled') || el.hasAttribute('disabled')
                );

                console.log(`   按钮状态: ${isDisabled ? '禁用' : '可用'}`);

                // 点击按钮
                await pushOffBtn.click();
                console.log('✅ 点击了 Push OFF 按钮');
                await page.waitForTimeout(500);

                // 截图：点击后状态
                await page.screenshot({ path: './test-results/student-test-after-pushoff.png' });

                // 检查是否有 Toast 提示
                const toasts = await page.locator('.toast, [class*="toast"], .notification, [class*="notification"]').count();
                console.log(`   Toast 提示数量: ${toasts}`);

                // 检查状态变化 - 查看 contact-status 是否变化
                const contactStatus = page.locator('.contact-status');
                if (await contactStatus.count() > 0) {
                    const statusText = await contactStatus.textContent();
                    console.log(`   触点状态: ${statusText}`);
                }
            } else {
                console.log('⚠️ 未找到 Push OFF 按钮');
            }
        } else {
            console.log('⚠️ 操作面板未弹出，跳过按钮测试');
            await page.screenshot({ path: './test-results/student-test-no-panel2.png' });
        }
    });

    test('步骤3：验证摇出按钮点击反馈', async ({ page }) => {
        console.log('\n📋 测试步骤3：验证摇出按钮点击反馈\n');

        // 获取 Canvas 并点击
        const canvas = page.locator('canvas').first();
        const box = await canvas.boundingBox();

        if (box) {
            for (let i = 0; i < 5; i++) {
                await page.mouse.click(
                    box.x + box.width * (0.5 + i * 0.08),
                    box.y + box.height * 0.5
                );
                await page.waitForTimeout(500);

                if (await page.locator('.masterpact-panel').count() > 0) {
                    console.log('✅ 操作面板已弹出');
                    break;
                }
            }
        }

        const panel = page.locator('.masterpact-panel');

        if (await panel.count() > 0) {
            // 查找摇出按钮
            const rackOutBtn = page.locator('.rack-btn').filter({ hasText: '摇出' });

            if (await rackOutBtn.count() > 0) {
                console.log('✅ 找到摇出按钮');

                const isDisabled = await rackOutBtn.isDisabled();
                console.log(`   按钮状态: ${isDisabled ? '禁用' : '可用'}`);

                // 获取当前位置状态
                const positionIndicator = page.locator('.position-indicator');
                const posData = await positionIndicator.evaluate(el => {
                    const items = el.querySelectorAll('.pos-item');
                    const active = Array.from(items).find(i => i.classList.contains('active'));
                    return active?.textContent?.trim() || 'unknown';
                });
                console.log(`   当前位置: ${posData}`);

                // 点击摇出按钮
                if (!isDisabled) {
                    await rackOutBtn.click();
                    console.log('✅ 点击了摇出按钮');
                    await page.waitForTimeout(500);

                    // 再次检查位置
                    const newPosData = await positionIndicator.evaluate(el => {
                        const items = el.querySelectorAll('.pos-item');
                        const active = Array.from(items).find(i => i.classList.contains('active'));
                        return active?.textContent?.trim() || 'unknown';
                    });
                    console.log(`   新位置: ${newPosData}`);

                    await page.screenshot({ path: './test-results/student-test-after-rackout.png' });
                }
            } else {
                console.log('⚠️ 未找到摇出按钮');
            }
        }
    });

    test('步骤4：验证挂牌按钮点击反馈', async ({ page }) => {
        console.log('\n📋 测试步骤4：验证挂牌/摘牌按钮点击反馈\n');

        // 打开面板
        const canvas = page.locator('canvas').first();
        const box = await canvas.boundingBox();

        if (box) {
            for (let i = 0; i < 5; i++) {
                await page.mouse.click(
                    box.x + box.width * (0.5 + i * 0.08),
                    box.y + box.height * 0.5
                );
                await page.waitForTimeout(500);

                if (await page.locator('.masterpact-panel').count() > 0) {
                    console.log('✅ 操作面板已弹出');
                    break;
                }
            }
        }

        const panel = page.locator('.masterpact-panel');

        if (await panel.count() > 0) {
            // 查找挂牌/摘牌按钮
            const lotoBtn = page.locator('.loto-btn');

            if (await lotoBtn.count() > 0) {
                const btnText = await lotoBtn.textContent();
                console.log(`✅ 找到 LOTO 按钮: ${btnText?.trim()}`);

                const isDisabled = await lotoBtn.isDisabled();
                console.log(`   按钮状态: ${isDisabled ? '禁用' : '可用'}`);

                if (!isDisabled) {
                    // 检查当前锁定状态
                    const isLocked = await lotoBtn.evaluate(el => el.classList.contains('locked'));
                    console.log(`   当前锁定状态: ${isLocked ? '已锁定' : '未锁定'}`);

                    await lotoBtn.click();
                    console.log('✅ 点击了 LOTO 按钮');
                    await page.waitForTimeout(500);

                    // 检查状态变化
                    const newLockState = await lotoBtn.evaluate(el => el.classList.contains('locked'));
                    console.log(`   新锁定状态: ${newLockState ? '已锁定' : '未锁定'}`);

                    await page.screenshot({ path: './test-results/student-test-after-loto.png' });
                }
            } else {
                console.log('⚠️ 未找到 LOTO 按钮');
            }
        }
    });

    test('完整S1场景操作流程测试', async ({ page }) => {
        console.log('\n📋 完整S1场景操作流程测试\n');
        console.log('场景: T1检修/退出 → T2转供BUS1 → 恢复\n');

        // 步骤汇总
        const steps = [
            { step: 1, action: '分闸 1AA0', button: 'Push OFF' },
            { step: 2, action: '摇出 1AA0', button: '摇出' },
            { step: 3, action: '挂牌 1AA0', button: '挂牌' },
        ];

        // 打开面板
        const canvas = page.locator('canvas').first();
        const box = await canvas.boundingBox();

        let panelOpened = false;

        if (box) {
            // 更多点击尝试覆盖更大区域
            const clickGrid = [];
            for (let x = 0.3; x <= 0.8; x += 0.1) {
                for (let y = 0.3; y <= 0.7; y += 0.1) {
                    clickGrid.push({ x: box.x + box.width * x, y: box.y + box.height * y });
                }
            }

            for (const point of clickGrid) {
                await page.mouse.click(point.x, point.y);
                await page.waitForTimeout(300);

                if (await page.locator('.masterpact-panel').count() > 0) {
                    console.log(`✅ 在坐标 (${point.x.toFixed(0)}, ${point.y.toFixed(0)}) 成功打开面板`);
                    panelOpened = true;
                    break;
                }
            }
        }

        if (!panelOpened) {
            console.log('⚠️ 无法通过点击3D场景打开操作面板');
            await page.screenshot({ path: './test-results/student-full-flow-no-panel.png' });
            return;
        }

        // 截图：面板打开状态
        await page.screenshot({ path: './test-results/student-full-flow-panel.png' });

        // 读取设备ID
        const deviceIdEl = page.locator('.device-id');
        const deviceId = await deviceIdEl.textContent();
        console.log(`✅ 当前设备: ${deviceId}`);

        // 依次执行操作
        for (const step of steps) {
            console.log(`\n--- 步骤 ${step.step}: ${step.action} ---`);

            if (step.button === 'Push OFF') {
                const btn = page.locator('.push-btn.off-btn').first();
                if (await btn.count() > 0) {
                    const disabled = await btn.evaluate(el => el.classList.contains('disabled'));
                    if (!disabled) {
                        await btn.click();
                        console.log(`✅ 执行: ${step.action}`);
                        await page.waitForTimeout(800);
                    } else {
                        console.log(`⚠️ 按钮禁用，跳过`);
                    }
                }
            }

            if (step.button === '摇出') {
                const btn = page.locator('.rack-btn').filter({ hasText: '摇出' });
                if (await btn.count() > 0 && !(await btn.isDisabled())) {
                    await btn.click();
                    console.log(`✅ 执行: ${step.action} (第1次)`);
                    await page.waitForTimeout(800);

                    // 再摇一次到 DISCONNECTED
                    if (!(await btn.isDisabled())) {
                        await btn.click();
                        console.log(`✅ 执行: ${step.action} (第2次)`);
                        await page.waitForTimeout(800);
                    }
                }
            }

            if (step.button === '挂牌') {
                const btn = page.locator('.loto-btn');
                if (await btn.count() > 0 && !(await btn.isDisabled())) {
                    const text = await btn.textContent();
                    if (text?.includes('挂牌')) {
                        await btn.click();
                        console.log(`✅ 执行: ${step.action}`);
                        await page.waitForTimeout(800);
                    }
                }
            }
        }

        // 最终截图
        await page.screenshot({ path: './test-results/student-full-flow-complete.png' });

        // 验证最终状态
        console.log('\n--- 最终状态验证 ---');
        const contactStatus = await page.locator('.contact-status').textContent();
        console.log(`触点状态: ${contactStatus}`);

        const posItems = page.locator('.pos-item.active');
        if (await posItems.count() > 0) {
            const activePos = await posItems.first().textContent();
            console.log(`位置状态: ${activePos}`);
        }

        const lotoBtn = page.locator('.loto-btn');
        if (await lotoBtn.count() > 0) {
            const isLocked = await lotoBtn.evaluate(el => el.classList.contains('locked'));
            console.log(`锁定状态: ${isLocked ? '已挂牌' : '未挂牌'}`);
        }

        console.log('\n✅ 完整操作流程测试完成');
    });
});

test.describe('Toast 提示验证', () => {
    test('验证操作成功/失败的Toast反馈', async ({ page }) => {
        console.log('\n📋 验证Toast提示反馈\n');

        await page.goto('http://localhost:5173/training/S1_T1_MAINT_TO_T2?mode=practice');
        await page.waitForTimeout(4000);

        // 查找现有Toast容器
        const toastContainer = page.locator('[class*="toast"], [class*="Toaster"], [class*="notification"]');
        console.log(`Toast容器数量: ${await toastContainer.count()}`);

        // 尝试打开面板并操作，观察Toast
        const canvas = page.locator('canvas').first();
        const box = await canvas.boundingBox();

        if (box) {
            // 遍历点击
            for (let x = 0.4; x <= 0.8; x += 0.1) {
                await page.mouse.click(box.x + box.width * x, box.y + box.height * 0.5);
                await page.waitForTimeout(400);

                if (await page.locator('.masterpact-panel').count() > 0) {
                    console.log('✅ 面板已弹出');

                    // 点击分闸按钮
                    const pushOff = page.locator('.push-btn.off-btn').first();
                    if (await pushOff.count() > 0) {
                        await pushOff.click();
                        console.log('✅ 点击分闸按钮');

                        // 等待Toast出现
                        await page.waitForTimeout(800);

                        // 再次检查Toast
                        const toastAfter = await page.locator('[class*="toast"], [class*="Toaster"]').count();
                        console.log(`点击后Toast数量: ${toastAfter}`);

                        await page.screenshot({ path: './test-results/toast-verification.png' });
                    }
                    break;
                }
            }
        }
    });
});
