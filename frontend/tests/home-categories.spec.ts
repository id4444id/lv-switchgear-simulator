import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
const catalog = JSON.parse(readFileSync('public/data/course-catalog.json', 'utf8')).scenarios as Array<{ id: string; family?: string }>;

test('分类完整且互斥，默认突出倒闸课程', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.scenario-card')).toHaveCount(5);
    await expect(page.getByRole('button', { name: '倒闸操作 5 主题' })).toHaveAttribute('aria-pressed', 'true');
    const titles: string[] = [];
    for (const [name, count] of [['倒闸操作', 5], ['五防联锁', 4], ['基础寻障', 8], ['测量与趋势', 6], ['资料研判', 4], ['模型实验室', 1]] as const) {
        await page.getByRole('button', { name: `${name} ${count} 主题` }).click();
        await expect(page.locator('.scenario-card')).toHaveCount(count);
        titles.push(...await page.locator('.scenario-card h3').allTextContents());
        await expect(page.locator('.scenario-meta > span:first-child')).toHaveText(Array(count).fill(name));
    }
    expect(new Set(titles).size).toBe(new Set(catalog.map(entry => entry.family ?? entry.id)).size);
    await page.getByRole('button', { name: '全部课程 28 主题' }).click();
    await expect(page.locator('.scenario-card')).toHaveCount(28);
    expect(new Set(await page.locator('.scenario-card h3').allTextContents())).toEqual(new Set(titles));
    const variants = await page.locator('.scenario-card').evaluateAll(cards => cards.reduce((n, card) => n + (card.querySelectorAll('option').length || 1), 0));
    expect(variants).toBe(catalog.length);
});

test('搜索跨类别，空结果可恢复，返回首页保留类别和搜索', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('searchbox').fill('  DX04  ');
    await expect(page.locator('.scenario-card')).toHaveCount(1);
    await expect(page.getByRole('button', { name: '全部课程 28 主题' })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: '五防联锁 4 主题' }).click();
    await expect(page.getByText('没有找到匹配课程')).toBeVisible();
    await page.getByRole('button', { name: '查看全部课程', exact: true }).click();
    await expect(page.locator('.scenario-card')).toHaveCount(28);
    await page.getByRole('searchbox').fill('不可能存在的课程');
    await expect(page.locator('.scenario-card')).toHaveCount(0);
    await page.getByRole('button', { name: '清除搜索', exact: true }).click();
    await page.getByRole('searchbox').fill('S1_T1');
    await expect(page.locator('.scenario-card')).toHaveCount(1);
    await page.getByRole('button', { name: '练习', exact: true }).click();
    await expect(page).toHaveURL(/training\/S1_T1_MAINT_TO_T2\?mode=practice/);
    await expect(page.locator('.mode-badge.practice')).toBeVisible();
    await page.goBack();
    await expect(page.getByRole('searchbox')).toHaveValue('S1_T1');
    await expect(page.locator('.scenario-card')).toHaveCount(1);
});

for (const width of [1440, 1024, 390]) test(`首页 ${width}px 分类可点且无横向溢出`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await expect(page.locator('.scenario-card')).toHaveCount(5);
    await page.getByRole('button', { name: '基础寻障 8 主题' }).click();
    await expect(page.locator('.scenario-card')).toHaveCount(8);
    await page.locator('.scenario-card select').first().selectOption({ index: 1 });
    const controls = page.locator('.course-categories button, .scenario-actions button, .course-filter input, .scenario-card select');
    for (const box of await controls.evaluateAll(nodes => nodes.map(node => { const r = node.getBoundingClientRect(); return { x: r.x, right: r.right, height: r.height }; }))) {
        expect(box.x).toBeGreaterThanOrEqual(0); expect(box.right).toBeLessThanOrEqual(width); expect(box.height).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath(`categories-${width}.png`), fullPage: true });
});

test('分类支持键盘，刷新保留选择，文字放大不遮挡', async ({ page }) => {
    await page.goto('/?category=interlocks');
    await expect(page.locator('.scenario-card')).toHaveCount(4);
    const button = page.getByRole('button', { name: '资料研判 4 主题' });
    await button.focus(); await page.keyboard.press('Enter');
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await page.reload();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole('searchbox').fill('DX04');
    await expect(page.locator('.scenario-card')).toHaveCount(1);
});
