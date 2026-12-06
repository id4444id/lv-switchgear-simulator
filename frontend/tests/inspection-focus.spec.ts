import { evidencePath } from './helpers/evidencePath';
import {test,expect} from '@playwright/test';
import {mkdirSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {openTraining,tab,downloadReport} from './helpers/training';
const evidence=evidencePath('../docs/diagnostic-evidence/batch-g-focus');
test('三维测点只定位同一区域，键盘与切柜、暂停恢复和切课清理不生成验电证据',async({page},info)=>{
 test.setTimeout(150000);mkdirSync(evidence,{recursive:true});const samples=[];
 for(const size of [{width:1280,height:720},{width:1440,height:900},{width:1920,height:1080}]){
  await page.setViewportSize(size);await openTraining(page,'WF1_VIRTUAL_TRUCK','practice');
  const picker=page.getByRole('combobox',{name:'选择三维五防教学柜',exact:true});await picker.selectOption('cabinet-cart');await page.getByRole('button',{name:'定位设备',exact:true}).click();
  const point=page.locator('.scene-viewport [data-inspect-point]').first();await expect(point).toBeVisible();const bounds=await point.boundingBox();expect(bounds!.width).toBeGreaterThanOrEqual(64);expect(bounds!.height).toBeGreaterThanOrEqual(28);const pointId=await point.getAttribute('data-inspect-point');expect(pointId).toBeTruthy();
  await point.focus();await page.keyboard.press('Enter');await expect(point).toHaveAttribute('aria-pressed','true');await expect(page.getByRole('tab',{name:'工具',exact:true})).toHaveAttribute('aria-selected','true');
  const focus=page.locator('[data-focused-safety-point]');await expect(focus).toHaveAttribute('data-focused-safety-point',pointId!);await expect(focus).toContainText('选择仅定位，不生成验电记录');
  await page.screenshot({path:path.join(evidence,`point-${size.width}.png`),fullPage:true});
  await picker.selectOption('cabinet-fixed');await expect(page.locator('[data-focused-safety-point]')).toHaveCount(0);await picker.selectOption('cabinet-cart');await expect(page.locator('[data-focused-safety-point]')).toHaveCount(0);
  const report=await downloadReport(page,info,`focus-only-${size.width}`);const safety=report.snapshot.state.safety;if(!safety?.enabled)throw new Error('缺少权威五防状态');expect(Object.keys(safety.voltageTests)).toHaveLength(0);expect(Object.keys(safety.verifications)).toHaveLength(0);expect(Object.keys(safety.observations)).toHaveLength(0);
  samples.push({size,pointId,keyboard:true,noPhysicalEvidence:true});
 }
 await page.locator('.scene-viewport [data-inspect-point]').first().click();await expect(page.locator('[data-focused-safety-point]')).toHaveCount(1);
 await page.getByRole('button',{name:'暂停会话',exact:true}).click();await expect(page.locator('[data-focused-safety-point]')).toHaveCount(0);await page.getByRole('button',{name:'继续会话',exact:true}).click();
 await tab(page,'工具');await page.getByRole('button',{name:'保存会话',exact:true}).click();await page.locator('.scene-viewport [data-inspect-point]').first().click();await expect(page.locator('[data-focused-safety-point]')).toHaveCount(1);await page.getByRole('button',{name:'恢复存档',exact:true}).click();await expect(page.locator('[data-focused-safety-point]')).toHaveCount(0);await page.getByRole('button',{name:'继续会话',exact:true}).click();
 await openTraining(page,'WF2_VIRTUAL_FIXED','practice');await expect(page.locator('[data-focused-safety-point]')).toHaveCount(0);await expect(page.locator('[data-inspect-point][aria-pressed="true"]')).toHaveCount(0);
 writeFileSync(path.join(evidence,'acceptance.json'),JSON.stringify({samples,pauseCleared:true,restoreCleared:true,lessonCleared:true,method:'visible controls and exported audit only'},null,2));
});
