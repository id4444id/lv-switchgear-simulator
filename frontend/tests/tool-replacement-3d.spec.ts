import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { performVisibleInput, selectSafety } from './helpers/fivePrevention';
import { openTraining } from './helpers/training';

test('故障工具与库存备件身份在三维更换菜单一致，未授权拒绝并切柜清理', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openTraining(page, 'DX08_REPLACE_TOOL', 'practice');
  const selector = page.getByRole('combobox', { name: '选择三维五防教学柜', exact: true });
  await selector.selectOption('cabinet-cart');
  await page.getByRole('button', { name: '定位设备', exact: true }).click();
  const scene = page.locator('.scene-viewport');
  const menu = scene.locator('.safety-controls-3d').filter({ has: page.locator('button[data-safety-command*="VOLTAGE_TOOL_REPLACE"]') });
  await expect(menu).toHaveCount(1);
  await menu.locator('summary').click();
  const replace = menu.locator('button[data-safety-command*="VOLTAGE_TOOL_REPLACE"]');
  await replace.scrollIntoViewIfNeeded();
  await expect(replace).toBeDisabled();
  await expect(replace).toHaveAttribute('aria-label', /voltage-tool-shared.*voltage-tool-spare/);
  const box = await menu.locator('.safety-controls-3d-list').boundingBox();
  const bounds = await scene.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(bounds!.x);
  expect(box!.x + box!.width).toBeLessThanOrEqual(bounds!.x + bounds!.width);
  await selector.selectOption('');
  await expect(scene.locator('button[data-safety-command*="VOLTAGE_TOOL_REPLACE"]')).toHaveCount(0);
  await expect(scene.locator('.safety-controls-3d[open]')).toHaveCount(0);
});

test('实际更换后2D3D停用关联一致，多视口键盘菜单',async({page})=>{
 test.setTimeout(150000);
 const scenario=JSON.parse(readFileSync(path.resolve('public/data/scenario_DX08_REPLACE_TOOL.json'),'utf8'));
 await openTraining(page,'DX08_REPLACE_TOOL','practice');
 for(const step of scenario.course.steps.slice(0,8))for(const i of step.instructions)if(i.input)await performVisibleInput(page,i.input,step.deviceId);
 const panel=await selectSafety(page,'cabinet-cart');
 await expect(panel.locator('[data-tool-id="voltage-tool-shared"]').first()).toContainText('已停用');
 const scene=page.locator('.scene-viewport');
 await page.getByRole('combobox',{name:'选择三维五防教学柜',exact:true}).selectOption('cabinet-cart');
 await page.getByRole('button',{name:'定位设备',exact:true}).click();
 await expect(scene).toContainText('停用 → voltage-tool-spare');
 const pre=scenario.course.steps[8];for(const i of pre.instructions)if(i.input)await performVisibleInput(page,i.input,pre.deviceId);
 await performVisibleInput(page,{kind:'COMMAND',action:{type:'VOLTAGE_TOOL_CANCEL',toolId:'voltage-tool-spare'}},'cabinet-cart');
 await expect(panel.locator('[data-tool-id="voltage-tool-spare"]').first()).toContainText('已取消');
 await expect(scene).toContainText('voltage-tool-spare：已取消');
 for(const [width,height,zoom]of [[1280,800,1],[1440,900,1],[1920,1080,1],[1440,900,1.25]]){
 await page.setViewportSize({width,height});await page.locator('body').evaluate((body,z)=>{body.style.zoom=String(z);},zoom);
 const menu=scene.locator('.safety-controls-3d').filter({has:page.locator('button[data-safety-command*="VOLTAGE_TOOL_PRECHECK"]')});
 await menu.locator('summary').focus();await page.keyboard.press('Enter');await expect(menu).toHaveAttribute('open','');
 const box=await menu.locator('.safety-controls-3d-list').boundingBox();const bounds=await scene.boundingBox();expect(box!.x).toBeGreaterThanOrEqual(bounds!.x-2);expect(box!.x+box!.width).toBeLessThanOrEqual(bounds!.x+bounds!.width+2);
 await menu.locator('summary').focus();await page.keyboard.press('Enter');await expect(menu).not.toHaveAttribute('open','');
 }
});
