import { evidencePath } from './helpers/evidencePath';
import {test,expect} from '@playwright/test';import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';import path from 'node:path';
import {openTraining,selectDevice,downloadReport} from './helpers/training';
test.use({actionTimeout:15000});
const dir=evidencePath('../docs/diagnostic-evidence/batch-g-generic-points');
const scene=JSON.parse(readFileSync(path.resolve('public/data/scenario_DX11_DYNAMIC_OPEN_POLE.json'),'utf8'));
const pointId=scene.course.steps.flatMap((step:{instructions:Array<{input?:{kind:string;operation?:string;request?:{pointId:string}}}>})=>step.instructions).find((instruction:{input?:{kind:string;operation?:string}})=>instruction.input?.kind==='DIAGNOSTIC'&&instruction.input.operation==='OBSERVE').input.request.pointId;
test('普通动态测点由三维设备锚点定位二维正式检查，定位不产生观测或验电',async({page},info)=>{
 test.setTimeout(150000);mkdirSync(dir,{recursive:true});const samples=[];
 for(const size of [{width:1280,height:720},{width:1440,height:900},{width:1920,height:1080}]){
  await page.setViewportSize(size);await openTraining(page,'DX11_DYNAMIC_OPEN_POLE','practice');await page.getByRole('button',{name:'电路操作',exact:true}).click();await selectDevice(page,'1AA0');await page.getByRole('button',{name:'定位设备',exact:true}).click();
  const anchor=page.locator('[data-diagnostic-anchor="1AA0"]');await expect(anchor).toHaveCount(1);const summary=anchor.locator('summary');await summary.focus();await page.keyboard.press('Enter');const button=anchor.locator(`[data-select-diagnostic-point=${JSON.stringify(pointId)}]`);await expect(button).toBeVisible();
  const before=await downloadReport(page,info,`before-point-${size.width}`);expect(before.snapshot.diagnostic?.measurements.observations).toHaveLength(0);
  // Exporting intentionally changes the workspace tab; reopen only the read-only scene menu.
  if(await anchor.getAttribute('open')===null)await summary.click();await button.click();
  const panel=page.getByRole('region',{name:'设备诊断工作台',exact:true});await expect(panel).toBeVisible();await expect(panel.locator('[data-focused-diagnostic-point]')).toHaveAttribute('data-focused-diagnostic-point',pointId);const formal=panel.locator(`[data-diagnostic-point=${JSON.stringify(pointId)}]`);await expect(formal).toBeFocused();await expect(formal).toHaveAttribute('aria-pressed','true');await expect(panel).toContainText('正式检查证据（0）');
  const box=await formal.boundingBox();expect(box!.width).toBeGreaterThan(60);await page.screenshot({path:path.join(dir,`selected-${size.width}.png`),fullPage:true});
  await formal.click();await expect(panel).toContainText('正式检查证据（1）');const after=await downloadReport(page,info,`after-point-${size.width}`);expect(after.snapshot.diagnostic?.measurements.observations).toHaveLength(1);expect(after.snapshot.diagnostic?.measurements.observations[0].pointId).toBe(pointId);const safety=after.snapshot.state.safety;if(!safety?.enabled)throw new Error('本课应启用正式五防');expect(Object.keys(safety.voltageTests)).toHaveLength(0);expect(safety).toEqual(before.snapshot.state.safety);
  await selectDevice(page,'2AA0');await expect(page.locator('[data-diagnostic-anchor="1AA0"]')).toHaveCount(0);await expect(page.locator('[data-focused-diagnostic-point]')).toHaveCount(0);samples.push({size,pointId,physicalStateUnchanged:true,formalObservationCount:1});
 }
 writeFileSync(path.join(dir,'acceptance.json'),JSON.stringify({samples,method:'visible keyboard/menu/formal check controls; no runtime dispatch or state assignment'},null,2));
});
