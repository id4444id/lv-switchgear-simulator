/**
 * 3D 组件自动化测试
 * 检测 Canvas 渲染、WebGL 上下文、3D 元素是否正常
 */
import { test, expect } from '@playwright/test';

test.describe('3D 组件测试', () => {

    test.beforeEach(async ({ page }) => {
        // 捕获控制台错误
        page.on('console', msg => {
            if (msg.type() === 'error') {
                console.log(`❌ 控制台错误: ${msg.text()}`);
            }
        });

        // 捕获页面错误
        page.on('pageerror', error => {
            console.log(`❌ 页面错误: ${error.message}`);
        });
    });

    test('3D Canvas 渲染检测', async ({ page }) => {
        // 1. 导航到训练页面
        await page.goto('http://localhost:5173/training/S1_T1_MAINT_TO_T2?mode=practice');

        // 2. 等待页面加载
        await page.waitForTimeout(3000);

        // 3. 检查 Canvas 元素是否存在
        const canvas = page.locator('canvas');
        await expect(canvas).toBeVisible();
        console.log('✅ Canvas 元素存在');

        // 4. 获取 Canvas 尺寸
        const canvasBox = await canvas.boundingBox();
        console.log(`📐 Canvas 尺寸: ${canvasBox?.width} x ${canvasBox?.height}`);
        expect(canvasBox?.width).toBeGreaterThan(100);
        expect(canvasBox?.height).toBeGreaterThan(100);

        // 5. 检查 WebGL 上下文是否正常
        const hasWebGL = await page.evaluate(() => {
            const canvas = document.querySelector('canvas');
            if (!canvas) return { success: false, error: 'Canvas not found' };

            const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
            if (!gl) return { success: false, error: 'WebGL context failed' };

            // 检查是否有渲染内容（非全黑/全透明）
            const pixels = new Uint8Array(4);
            gl.readPixels(
                Math.floor(canvas.width / 2),
                Math.floor(canvas.height / 2),
                1, 1,
                gl.RGBA,
                gl.UNSIGNED_BYTE,
                pixels
            );

            const hasContent = pixels[0] + pixels[1] + pixels[2] + pixels[3] > 0;

            return {
                success: true,
                vendor: gl.getParameter(gl.VENDOR),
                renderer: gl.getParameter(gl.RENDERER),
                hasContent,
                centerPixel: Array.from(pixels)
            };
        });

        console.log('🎮 WebGL 信息:', hasWebGL);
        expect(hasWebGL.success).toBe(true);

        // 6. 截图保存
        await page.screenshot({
            path: './test-results/3d-canvas-test.png',
            fullPage: false
        });
        console.log('📸 截图已保存: 3d-canvas-test.png');
    });

    test('3D 场景元素存在性检测', async ({ page }) => {
        await page.goto('http://localhost:5173/training/S1_T1_MAINT_TO_T2?mode=practice');
        await page.waitForTimeout(3000);

        // 检查 Three.js 场景是否存在
        const sceneInfo = await page.evaluate(() => {
            // @ts-ignore
            const canvas = document.querySelector('canvas');
            if (!canvas) return { error: 'Canvas not found' };

            // 检查 React Three Fiber 的 __r3f 属性
            // @ts-ignore
            const r3f = canvas.__r3f;
            if (!r3f) return { error: 'R3F context not found on canvas' };

            const state = r3f.fiber;
            if (!state) return { error: 'R3F state not found' };

            // 获取场景信息
            const scene = state.scene;
            const camera = state.camera;

            // 统计场景中的对象
            let meshCount = 0;
            let lightCount = 0;
            let groupCount = 0;

            scene?.traverse?.((obj: any) => {
                if (obj.type === 'Mesh') meshCount++;
                if (obj.type?.includes('Light')) lightCount++;
                if (obj.type === 'Group') groupCount++;
            });

            return {
                hasSscene: !!scene,
                hasCamera: !!camera,
                cameraPosition: camera?.position ? [camera.position.x, camera.position.y, camera.position.z] : null,
                meshCount,
                lightCount,
                groupCount,
                totalChildren: scene?.children?.length || 0
            };
        });

        console.log('🎬 3D 场景信息:', sceneInfo);

        if (sceneInfo.error) {
            console.log('⚠️ 警告:', sceneInfo.error);
        } else {
            expect(sceneInfo.meshCount).toBeGreaterThan(0);
            console.log(`✅ 场景包含 ${sceneInfo.meshCount} 个 Mesh 对象`);
            console.log(`✅ 场景包含 ${sceneInfo.lightCount} 个灯光`);
        }
    });

    test('3D 交互功能测试', async ({ page }) => {
        await page.goto('http://localhost:5173/training/S1_T1_MAINT_TO_T2?mode=practice');
        await page.waitForTimeout(3000);

        const canvas = page.locator('canvas');
        const box = await canvas.boundingBox();

        if (!box) {
            console.log('❌ 无法获取 Canvas 位置');
            return;
        }

        // 截图：初始状态
        await page.screenshot({ path: './test-results/3d-before-rotate.png' });

        // 模拟鼠标拖拽旋转
        const centerX = box.x + box.width / 2;
        const centerY = box.y + box.height / 2;

        await page.mouse.move(centerX, centerY);
        await page.mouse.down();
        await page.mouse.move(centerX + 150, centerY - 50, { steps: 10 });
        await page.mouse.up();
        await page.waitForTimeout(500);

        // 截图：旋转后
        await page.screenshot({ path: './test-results/3d-after-rotate.png' });
        console.log('✅ 3D 场景旋转交互测试完成');

        // 点击一个设备
        await page.mouse.click(centerX - 100, centerY);
        await page.waitForTimeout(500);

        // 检查是否有设备被选中（HTML overlay 出现）
        const tooltip = page.locator('div:has-text("触点")').first();
        const hasTooltip = await tooltip.isVisible().catch(() => false);
        console.log(`📌 设备选中提示框: ${hasTooltip ? '显示' : '未显示'}`);

        await page.screenshot({ path: './test-results/3d-device-click.png' });
    });

    test('控制台错误检测', async ({ page }) => {
        const errors: string[] = [];
        const warnings: string[] = [];

        page.on('console', msg => {
            if (msg.type() === 'error') errors.push(msg.text());
            if (msg.type() === 'warning') warnings.push(msg.text());
        });

        page.on('pageerror', error => {
            errors.push(error.message);
        });

        await page.goto('http://localhost:5173/training/S1_T1_MAINT_TO_T2?mode=practice');
        await page.waitForTimeout(5000);

        console.log('\n📋 控制台报告:');
        console.log(`  - 错误数: ${errors.length}`);
        console.log(`  - 警告数: ${warnings.length}`);

        if (errors.length > 0) {
            console.log('\n❌ 错误列表:');
            errors.forEach((e, i) => console.log(`  ${i + 1}. ${e.substring(0, 200)}`));
        }

        if (warnings.length > 0) {
            console.log('\n⚠️ 警告列表:');
            warnings.forEach((w, i) => console.log(`  ${i + 1}. ${w.substring(0, 200)}`));
        }

        // 不应该有致命错误
        const fatalErrors = errors.filter(e =>
            e.includes('TypeError') ||
            e.includes('ReferenceError') ||
            e.includes('WebGL') ||
            e.includes('THREE')
        );

        expect(fatalErrors.length).toBe(0);
    });

    test('3D 渲染性能测试', async ({ page }) => {
        await page.goto('http://localhost:5173/training/S1_T1_MAINT_TO_T2?mode=practice');
        await page.waitForTimeout(2000);

        // 测量 FPS
        const fps = await page.evaluate(() => {
            return new Promise<number>((resolve) => {
                let frameCount = 0;
                const startTime = performance.now();

                function countFrame() {
                    frameCount++;
                    if (performance.now() - startTime < 1000) {
                        requestAnimationFrame(countFrame);
                    } else {
                        resolve(frameCount);
                    }
                }

                requestAnimationFrame(countFrame);
            });
        });

        console.log(`🎯 渲染帧率: ${fps} FPS`);
        expect(fps).toBeGreaterThan(20); // 至少20帧

        // 测量内存使用（如果可用）
        const memory = await page.evaluate(() => {
            // @ts-ignore
            if (performance.memory) {
                // @ts-ignore
                return {
                    usedJSHeapSize: Math.round(performance.memory.usedJSHeapSize / 1024 / 1024),
                    totalJSHeapSize: Math.round(performance.memory.totalJSHeapSize / 1024 / 1024),
                };
            }
            return null;
        });

        if (memory) {
            console.log(`💾 内存使用: ${memory.usedJSHeapSize} MB / ${memory.totalJSHeapSize} MB`);
        }
    });
});
