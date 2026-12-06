/** Directory/permission smoke tests. These do not claim full course completion. */
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
const manifest = JSON.parse(readFileSync(path.resolve('public/data/manifest.json'), 'utf8')) as {
    scenarios: Array<{ id: string; publicId?:string; family?:string; name: string; modeOptions: Record<string, boolean> }>;
};
for (const scenario of manifest.scenarios) for (const [mode, label] of Object.entries({ demo: '演示', practice: '练习', exam: '考核' })) {
    test(`${scenario.id} ${mode}: directory matches config and opens selected mode`, async ({ page }) => {
        await page.goto('/?category=all');
        const baseName = manifest.scenarios.find(item => item.id === (scenario.family ?? scenario.id))?.name ?? scenario.name;
        let card = page.locator('.scenario-card').filter({ has: page.getByRole('heading', { name: baseName, exact: true }) });
        await expect(card).toHaveCount(1);
        const variant=card.getByRole('combobox');
        if(await variant.count()) {
            await variant.selectOption(scenario.publicId??scenario.id);
            card = page.locator('.scenario-card').filter({ has: page.getByRole('heading', { name: scenario.name, exact: true }) });
            await expect(card).toHaveCount(1);
        }
        const button = card.getByRole('button', { name: label, exact: true });
        if (!scenario.modeOptions[mode]) { await expect(button).toBeDisabled(); return; }
        await button.click();
        await expect(page).toHaveURL(new RegExp(`/training/${scenario.publicId??scenario.id}\\?mode=${mode}$`));
        await expect(page.locator('.training-page')).toBeVisible();
        await expect(page.locator(`.mode-badge.${mode}`)).toBeVisible();
        if (mode === 'exam') {
            await expect(page.getByRole('button', { name: '自动播放', exact: true })).toHaveCount(0);
            await page.getByRole('tab', { name: '工具', exact: true }).click();
            await expect(page.getByRole('heading', { name: '教员情境控制' })).toHaveCount(0);
        }
    });
}
