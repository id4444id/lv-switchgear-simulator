import { evidencePath } from './helpers/evidencePath';
/**
 * 配电室倒闸仿真系统 - UI 自动化测试
 */
import { test, expect } from '@playwright/test';
import { writeFileSync } from 'node:fs';

test.describe('配电室倒闸仿真系统 UI 测试', () => {
    test('首页加载测试', async ({ page }) => {
        // 导航到首页
        await page.goto('http://localhost:5173/');
        await page.waitForLoadState('networkidle');

        // 截图：首页
        await page.screenshot({
            path: evidencePath('./test-results/homepage-full.png'),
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

    test('3D 训练页面加载测试', async ({ page },info) => {
        // This is a load/navigation check, not evidence of a completed switching course.
        await openTraining(page,s1Scenario!.id,'practice');
        const canvas=page.locator('canvas');await expect(canvas).toHaveCount(1);
        await expect(canvas).toHaveAttribute('data-scene-renderer-ready','true');
        await expect(page.locator('.training-header h1')).not.toBeEmpty();
        await expect(page.locator('.top-status-bar .compact-bus')).toHaveCount(4);
        await expect(page.locator('.task-panel .step-card')).toHaveCount(sourceScenario(s1Scenario!).course.steps.length);
        await expect(page.locator('.task-panel .step-card.active')).toHaveCount(1);
        await expect(page.locator('.score-badge')).toContainText('100');
        await page.screenshot({path:info.outputPath('training-page.png'),fullPage:true});
        const zone=page.getByRole('combobox',{name:'分区视图',exact:true});
        await zone.selectOption('T2');await expect(zone).toHaveValue('T2');
        await expect(canvas).toHaveAttribute('data-scene-renderer-ready','true');
        await page.screenshot({path:info.outputPath('training-page-zone-T2.png'),fullPage:true});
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

// G-04: these are page assertions, not a claim that browser validation ran in a restricted session.
for (const viewport of [
    { width: 1920, height: 1080 },
    { width: 1440, height: 900 },
    { width: 1280, height: 720 },
    { width: 1024, height: 768 },
    { width: 390, height: 844 },
]) {
    test(`工作区 ${viewport.width}x${viewport.height}：控件可达、上下文保留且无横向溢出`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await page.goto('/training/S1_T1_MAINT_TO_T2?mode=practice');
        const picker = page.getByRole('combobox', { name: '选择操作设备' });
        await expect(picker).toBeVisible({ timeout: 30_000 });
        await picker.selectOption('1AA0');
        const inspector = page.getByRole('complementary', { name: '设备操作面板' });
        await expect(inspector).toHaveAttribute('data-device-id', '1AA0');
        const score = await page.locator('.score-badge').textContent();
        for (const tab of ['监测', '记录', '工具', '任务']) {
            const button = page.getByRole('tab', { name: tab, exact: true });
            await button.scrollIntoViewIfNeeded(); await button.click();
            await expect(button).toHaveAttribute('aria-selected', 'true');
            await expect(picker).toHaveValue('1AA0');
            await expect(page.locator('.score-badge')).toHaveText(score ?? '');
        }
        await picker.scrollIntoViewIfNeeded();
        const unobscured = await picker.evaluate(element => {
            const rect = element.getBoundingClientRect();
            const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
            return hit === element || element.contains(hit);
        });
        expect(unobscured).toBe(true);
        await page.getByRole('button', { name: '关闭设备面板', exact: true }).scrollIntoViewIfNeeded();
        await expect(page.getByRole('button', { name: '关闭设备面板', exact: true })).toBeVisible();
        const overflow = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - document.documentElement.clientWidth);
        expect(overflow).toBeLessThanOrEqual(1);
        const canvas = await page.locator('canvas').first().boundingBox();
        expect(canvas?.width).toBeGreaterThan(240); expect(canvas?.height).toBeGreaterThan(200);
        await page.screenshot({ path: evidencePath(`test-results/workspace-${viewport.width}x${viewport.height}.png`), fullPage: true });
    });
}

// WF26 preparation: these tests require actual visible browser execution before acceptance.
import { openFiveTraining, selectSafety } from './helpers/fivePrevention';
import { openTraining, selectDevice as chooseLegacyDevice,s1Scenario,sourceScenario } from './helpers/training';
const safetyViewports = [
    { width:1920,height:1080 }, { width:1440,height:900 }, { width:1366,height:768 },
    { width:1024,height:768 }, { width:390,height:844 },
];
test.describe('WF26 五防布局与文本放大',()=>{
    for(const viewport of safetyViewports) test(`${viewport.width}x${viewport.height}：普通及200%文字保留选择/状态/原因/滚动入口`,async({page},info)=>{
        await page.setViewportSize(viewport);await openFiveTraining(page,'WF2_VIRTUAL_FIXED','practice');
        const panel=await selectSafety(page,'cabinet-fixed');
        await expect(panel).not.toContainText('当前没有已装配的操作');
        const select=page.getByRole('combobox',{name:'选择五防教学柜',exact:true});await expect(select).toBeVisible();
        const button=panel.locator('button[data-safety-command]').first();await button.scrollIntoViewIfNeeded();await expect(button).toBeVisible();
        const normal=await button.boundingBox();expect(normal).not.toBeNull();expect(normal!.height).toBeGreaterThanOrEqual(44);expect(normal!.width).toBeGreaterThanOrEqual(44);
        const normalFont=await button.evaluate(element=>parseFloat(getComputedStyle(element).fontSize));
        const normalSelectFont=await select.evaluate(element=>parseFloat(getComputedStyle(element).fontSize));
        const command=await button.getAttribute('data-safety-command');
        await page.screenshot({path:info.outputPath(`${viewport.width}-normal.png`),fullPage:true});
        const fontSnapshot=await page.evaluate(()=>{
            // Read every original value before changing any ancestor: inherited/rem
            // text must become exactly 2x, never recursively multiply parent and child.
            const snapshot=Array.from(document.querySelectorAll('*')).filter((element):element is HTMLElement=>element instanceof HTMLElement)
                .map(element=>({element,fontSize:parseFloat(getComputedStyle(element).fontSize)}));
            for(const entry of snapshot){if(!Number.isFinite(entry.fontSize))throw new Error('Invalid computed font size');}
            for(const {element,fontSize} of snapshot)element.style.setProperty('font-size',`${fontSize*2}px`,'important');
            return {elements:snapshot.length,method:'All HTMLElement computed px sizes snapshotted first, then inline important original-size x2; no DPR/Canvas zoom'};
        });
        await button.scrollIntoViewIfNeeded();await expect(button).toBeVisible();
        const enlargedFont=await button.evaluate(element=>parseFloat(getComputedStyle(element).fontSize));
        const enlargedSelectFont=await select.evaluate(element=>parseFloat(getComputedStyle(element).fontSize));
        const enlarged=await button.boundingBox();
        const overflow=await page.evaluate(()=>({viewport:document.documentElement.clientWidth,scroll:Math.max(document.documentElement.scrollWidth,document.body.scrollWidth),
            candidates:Array.from(document.querySelectorAll('*')).filter((element):element is HTMLElement=>element instanceof HTMLElement).map(element=>{
                const rect=element.getBoundingClientRect();return {tag:element.tagName,classes:element.className,text:element.textContent?.slice(0,120),left:rect.left,right:rect.right,width:rect.width,height:rect.height,font:getComputedStyle(element).fontSize};
            }).filter(rect=>rect.width>0&&rect.height>0&&(rect.left< -1||rect.right>document.documentElement.clientWidth+1)).slice(0,40)}));
        writeFileSync(info.outputPath('text-200-metrics.json'),JSON.stringify({viewport,fontSnapshot,command,normalFont,enlargedFont,normalSelectFont,enlargedSelectFont,normal,enlarged,overflow},null,2));
        await page.screenshot({path:info.outputPath(`${viewport.width}-text-200.png`),fullPage:true});
        // Flow-based scene controls must remain distinct at actual doubled text,
        // not merely avoid document overflow.
        const scene=page.locator('.scene-viewport');
        await expect(scene.locator('[data-observation-id]')).toHaveCount(5);
        await expect(scene.locator('.safety-cabinet-heading')).toHaveCount(1);
        const flowBoxes=await scene.locator('.supply-observation-summary, .scene-selected-safety-panel .safety-cabinet-heading, .scene-selected-safety-panel .safety-controls-3d > summary, .scene-selected-safety-panel [data-inspect-point]').evaluateAll(elements=>elements.map(element=>{const r=element.getBoundingClientRect();return {text:element.textContent,x:r.x,y:r.y,right:r.right,bottom:r.bottom};}));
        for(let a=0;a<flowBoxes.length;a++)for(let b=a+1;b<flowBoxes.length;b++){
            const x=flowBoxes[a],y=flowBoxes[b];
            expect(x.right<=y.x+1||y.right<=x.x+1||x.bottom<=y.y+1||y.bottom<=x.y+1,`scene control overlap: ${x.text} / ${y.text}`).toBe(true);
        }
        writeFileSync(info.outputPath('scene-flow-200.json'),JSON.stringify(flowBoxes,null,2));
        expect(fontSnapshot.elements).toBeGreaterThan(0);
        expect(enlargedFont).toBe(normalFont*2);expect(enlargedSelectFont).toBe(normalSelectFont*2);
        await expect(button).toHaveAttribute('data-safety-command',command!);await expect(select).toHaveValue('cabinet-fixed');
        expect(enlarged).not.toBeNull();expect(enlarged!.height).toBeGreaterThanOrEqual(44);expect(enlarged!.width).toBeGreaterThanOrEqual(44);
        expect(overflow.scroll).toBeLessThanOrEqual(overflow.viewport+1);
        await expect(panel).toContainText('现场未核');
        const reason=panel.getByText('全部检查原因与依据',{exact:true}).first();
        await reason.scrollIntoViewIfNeeded();await expect(reason).toBeVisible();await reason.click();
        const reasons=panel.locator('.safety-reasons').first();await reasons.scrollIntoViewIfNeeded();await expect(reasons).toBeInViewport();
        await page.screenshot({path:info.outputPath(`${viewport.width}-text-200.png`),fullPage:true});
        const lastSceneMenu=scene.locator('.scene-selected-safety-panel .safety-controls-3d > summary').last();
        await lastSceneMenu.scrollIntoViewIfNeeded();await expect(lastSceneMenu).toBeInViewport();
        const caption=scene.locator('.scene-caption');
        const actionBox=await lastSceneMenu.boundingBox(),captionBox=await caption.boundingBox();
        expect(actionBox!.y+actionBox!.height).toBeLessThanOrEqual(captionBox!.y+1);
        await page.screenshot({path:info.outputPath(`${viewport.width}-scene-actions-text-200.png`),fullPage:true});
    });
    test('聚焦原生按钮或summary后F不切换柜前布局，Esc只中断准备而不伪造开关事实',async({page},info)=>{
        await openTraining(page,'S1_T1_MAINT_TO_T2','practice');await chooseLegacyDevice(page,'1AA0');
        await page.getByRole('button',{name:/进入第一视角操作/}).click();
        const console=page.getByRole('complementary',{name:'柜前参数与操作',exact:true});await expect(console).toBeVisible();
        const button=page.getByRole('button',{name:'开启鼠标环顾',exact:true});await button.focus();await page.keyboard.press('f');
        await expect(button).toBeFocused();await expect(page.locator('.scene-container')).not.toHaveClass(/panel-open/);
        await page.keyboard.press('Escape');await expect(console).toBeVisible();
        await expect(page.locator('.scene-toolbar')).toContainText('柜前操作');
        await page.screenshot({path:info.outputPath('focused-button-escape.png'),fullPage:true});
    });
});

test.describe('WF26 触屏原生入口',()=>{
    test.use({hasTouch:true});
    test('工具状态与完整原因可触达，真实tap只核对所选教学柜',async({page},info)=>{
        await page.setViewportSize({width:390,height:844});await openFiveTraining(page,'WF2_VIRTUAL_FIXED','practice');
        const panel=await selectSafety(page,'cabinet-fixed');const button=panel.getByRole('button',{name:/^核对设备身份/});
        await button.tap();await expect(page.getByRole('region',{name:'五防教学工作区',exact:true})).toContainText('最近提交结果：内核已提交');
        await page.screenshot({path:info.outputPath('touch-identity.png'),fullPage:true});
    });
});
