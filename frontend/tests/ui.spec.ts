/**
 * 配电室倒闸仿真系统 - UI 自动化测试
 */
import { test, expect } from '@playwright/test';

test.describe('配电室倒闸仿真系统 UI 测试', () => {
    test('首页加载测试', async ({ page }) => {
        // 导航到首页
        await page.goto('http://localhost:5173/');
        await page.waitForLoadState('networkidle');

        // 截图：首页
        await page.screenshot({
            path: './test-results/homepage-full.png',
            fullPage: true
        });

        // 验证标题
        const title = await page.locator('h1').first().textContent();
        console.log('✅ 首页标题:', title);
        expect(title).toContain('配电室倒闸仿真系统');

        // 验证场景卡片
        const scenarioCards = await page.locator('.scenario-card').count();
        console.log('✅ 场景卡片数量:', scenarioCards);
        expect(scenarioCards).toBeGreaterThan(0);

        // 验证按钮
        const practiceButtons = await page.locator('button:has-text("练习")').count();
        console.log('✅ 练习按钮数量:', practiceButtons);
        expect(practiceButtons).toBeGreaterThan(0);
    });

    test('3D 训练页面加载测试', async ({ page }) => {
        // 导航到首页
        await page.goto('http://localhost:5173/');
        await page.waitForLoadState('networkidle');

        // 点击第一个场景的练习按钮
        await page.locator('button:has-text("练习")').first().click();
        await page.waitForURL(/\/training\//);

        // 等待 3D 场景加载
        await page.waitForTimeout(3000);

        // 截图：3D 训练页面
        await page.screenshot({
            path: './test-results/training-page.png',
            fullPage: true
        });

        // 检查 Canvas 是否存在（3D 场景）
        const canvas = await page.locator('canvas').count();
        console.log('✅ Canvas 元素数量:', canvas);

        // 检查训练页面标题
        const header = await page.locator('.training-header h1').textContent();
        console.log('✅ 训练页面标题:', header);

        // 检查母线状态面板
        const busItems = await page.locator('.bus-status-item').count();
        console.log('✅ 母线状态项数量:', busItems);

        // 检查步骤列表
        const steps = await page.locator('.step-item').count();
        console.log('✅ 操作步骤数量:', steps);

        // 检查分数显示
        const scoreBadge = await page.locator('.score-badge').textContent();
        console.log('✅ 分数显示:', scoreBadge);

        // 模拟 3D 场景交互（如果存在）
        if (canvas > 0) {
            const canvasElement = page.locator('canvas').first();
            const box = await canvasElement.boundingBox();

            if (box) {
                // 模拟鼠标拖拽旋转
                await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
                await page.mouse.down();
                await page.mouse.move(box.x + box.width / 2 + 100, box.y + box.height / 2);
                await page.mouse.up();

                // 等待动画完成
                await page.waitForTimeout(1000);

                // 截图：旋转后的 3D 场景
                await page.screenshot({
                    path: './test-results/training-page-rotated.png',
                    fullPage: true
                });
                console.log('✅ 3D 场景旋转交互成功');
            }
        }
    });

    test('UI 参数记录测试', async ({ page }) => {
        await page.goto('http://localhost:5173/');
        await page.waitForLoadState('networkidle');

        // 记录 CSS 变量
        const rootStyles = await page.evaluate(() => {
            const root = document.documentElement;
            const computedStyle = getComputedStyle(root);
            return {
                primaryColor: computedStyle.getPropertyValue('--color-primary').trim(),
                bgPrimary: computedStyle.getPropertyValue('--color-bg-primary').trim(),
                fontBase: computedStyle.getPropertyValue('--font-sans').trim(),
                spacingMd: computedStyle.getPropertyValue('--spacing-md').trim(),
            };
        });

        console.log('\n📊 CSS 设计令牌:');
        console.log('  主色调:', rootStyles.primaryColor || '未定义');
        console.log('  背景色:', rootStyles.bgPrimary || '未定义');
        console.log('  字体:', rootStyles.fontBase || '未定义');
        console.log('  间距 MD:', rootStyles.spacingMd || '未定义');

        // 记录视口尺寸
        const viewport = page.viewportSize();
        console.log('\n📐 视口尺寸:', viewport);

        // 记录首页元素尺寸
        const heroHeight = await page.locator('.hero-section').boundingBox();
        console.log('Hero Section 高度:', heroHeight?.height, 'px');

        const cardSize = await page.locator('.scenario-card').first().boundingBox();
        console.log('场景卡片尺寸:', cardSize?.width, 'x', cardSize?.height, 'px');
    });
});
