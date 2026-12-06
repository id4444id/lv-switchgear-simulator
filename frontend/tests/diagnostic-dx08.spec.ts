import { evidencePath } from './helpers/evidencePath';
import {test,expect,type Page} from '@playwright/test';
import {readFileSync,mkdirSync,copyFileSync} from 'node:fs';
import path from 'node:path';
import type {Scenario,CourseDefinition} from 'lv-switchgear-sim-core';
import {openTraining,selectDevice,downloadReport,tab} from './helpers/training';
import {performVisibleInput,selectSafety,safetyButton} from './helpers/fivePrevention';
test.use({actionTimeout:20000});
// Post-failure evidence only: no extra input/download during the measured path.
test.afterEach(async({page},info)=>{
 if(info.status===info.expectedStatus)return;
 try{
  const visible=await page.evaluate(()=>({
   feedback:Array.from(document.querySelectorAll('[data-safety-feedback-sequence]'),node=>({sequence:node.getAttribute('data-safety-feedback-sequence'),status:node.getAttribute('data-safety-feedback-status'),text:node.textContent})),
   commands:Array.from(document.querySelectorAll<HTMLButtonElement>('.safety-actions button[data-safety-command]'),button=>({command:button.getAttribute('data-safety-command'),disabled:button.disabled,label:button.getAttribute('aria-label')})),
  }));
  await info.attach('dx08-unexpected-failure-visible-state',{body:JSON.stringify(visible,null,2),contentType:'application/json'});
 }catch(error){await info.attach('dx08-failure-dom-capture-error',{body:String(error),contentType:'text/plain'});}
 try{await downloadReport(page,info,'dx08-unexpected-failure-audit');}
 catch(error){await info.attach('dx08-failure-audit-download-error',{body:String(error),contentType:'text/plain'});}
});
const root=evidencePath('../docs/diagnostic-evidence/batch-g-tool');
const scenario=JSON.parse(readFileSync(path.resolve('public/data/scenario_DX08.json'),'utf8')) as Scenario&{course:CourseDefinition};
async function steps(page:Page,from:number,to:number,progress=true){for(const[index,step]of scenario.course.steps.entries())if(index+1>=from&&index+1<=to){for(const i of step.instructions)if(i.input)await performVisibleInput(page,i.input,step.deviceId??'');if(progress){await tab(page,'任务');await expect(page.locator('.task-panel .step-card').nth(index)).toHaveClass(/completed/,{timeout:30000});}}}
async function workspace(page:Page){const inspector=await selectDevice(page,'1AA0');const content=page.getByRole('region',{name:'设备诊断工作台',exact:true});if(!await content.isVisible())await inspector.getByText('设备检查与动作复盘',{exact:true}).click();return{inspector,content};}
async function observe(page:Page,id:string){const{content}=await workspace(page);await content.locator(`[data-diagnostic-point=${JSON.stringify(id)}]`).click();return content.locator('.diagnostic-records').first().locator('li').last();}
async function teacher(page:Page,target:string){const{inspector}=await workspace(page);const detail=inspector.locator('details').filter({has:page.getByText('教员情境控制（教学设备）',{exact:true})}).last();if(await detail.getAttribute('open')===null)await detail.locator('summary').click();return detail.getByRole('group',{name:`教员情境对象 ${target}`,exact:true});}

test('DX08示范30步：可信初始故障、学员更换备件、完整验电与安全释放',async({page},info)=>{
 test.setTimeout(180000);await openTraining(page,'DX08','demo');
 await page.getByRole('button',{name:'快速演示',exact:true}).click();await page.getByRole('button',{name:'自动播放',exact:true}).click();
 await expect(page.locator('.task-panel .step-card')).toHaveCount(30);await expect(page.locator('.task-panel .step-card.completed')).toHaveCount(30,{timeout:140000});
 const report=await downloadReport(page,info,'dx08-demo-current');expect(report.complete).toBe(true);expect(report.assessment.passed).toBe(true);
 const s=report.snapshot.state.safety;if(!s?.enabled)throw Error('missing safety');expect(s.voltageTools['voltage-tool-shared'].replacedByToolId).toBe('voltage-tool-spare');expect(s.voltageTools['voltage-tool-shared'].retiredAt).toBeDefined();expect(s.voltageTools['voltage-tool-spare']).toMatchObject({ownerId:null,regionId:null,preCheck:'PASSED',postCheck:'PASSED'});
 expect(Object.values(s.faults).some(f=>f.active&&f.targetId==='voltage-tool-shared')).toBe(true);expect(s.earthingDevices['earthing-cart']).toMatchObject({position:'OPEN',handle:'STOWED',handleOwnerId:null});expect(s.compartments['compartment-cart']).toMatchObject({door:'CLOSED',locked:true,occupantIds:[]});expect(report.snapshot.state.breakers['1AA0'].contact).toBe('OPEN');
 mkdirSync(root,{recursive:true});copyFileSync(info.outputPath('dx08-demo-current.json'),path.join(root,'dx08-demo-current.json'));
});

test('DX08练习：旧新工具身份分离、漏相拒后检、备件真实故障清场不复活、新完整验电后释放',async({page},info)=>{
 test.setTimeout(360000);await openTraining(page,'DX08','practice');
 let row=await observe(page,'1AA0:voltage-tool-condition');await expect(row).toContainText('工具故障');await expect(row).toContainText('voltage-tool-shared');
 row=await observe(page,'1AA0:voltage-tool-spare-condition');await expect(row).toContainText('工具可用');await expect(row).toContainText('voltage-tool-spare');
 row=await observe(page,'1AA0:voltage-test-spare-status');await expect(row).toContainText('无数据');
 await steps(page,1,10);let panel=await selectSafety(page,'cabinet-cart');const record=panel.locator('[data-voltage-record-id][data-tool-id="voltage-tool-spare"]').first();await record.getByText('规定检测点与各相观测',{exact:true}).click();
 await expect(record.locator('[data-voltage-phase="L1"]')).toHaveText('L1：无电观测');await expect(record.locator('[data-voltage-phase="L2"]')).toHaveText('L2：未检测');await expect(record.locator('[data-voltage-phase="L3"]')).toHaveText('L3：未检测');
 await expect(await safetyButton(page,{type:'VOLTAGE_TOOL_POSTCHECK',toolId:'voltage-tool-spare',regionId:'region-cart-work'})).toBeDisabled();
 await steps(page,11,13);row=await observe(page,'1AA0:voltage-test-spare-status');await expect(row).toContainText('规定区域正式验电已合格');
 let control=await teacher(page,'voltage-tool-spare');await control.getByRole('button',{name:'注入验电工具故障',exact:true}).click();
 row=await observe(page,'1AA0:voltage-tool-spare-condition');await expect(row).toContainText('工具故障');await row.getByRole('checkbox').check();
 const {content}=await workspace(page);await content.getByRole('combobox',{name:'诊断原因类别',exact:true}).selectOption('voltageTool');await content.getByRole('combobox',{name:'判断类型',exact:true}).selectOption('DEVICE_FAULT');await content.getByRole('textbox',{name:'结论覆盖范围',exact:true}).fill('仅本次voltage-tool-spare工具状态');await content.getByRole('button',{name:'提交诊断',exact:true}).click();await expect(content).toContainText('证据支持');await expect(content.getByRole('button',{name:'申请授权处置',exact:true})).toBeDisabled();
 row=await observe(page,'1AA0:voltage-test-spare-status');await expect(row).toContainText('无数据');await expect(row.getByRole('checkbox')).toBeDisabled();
 panel=await selectSafety(page,'cabinet-cart');await expect(await safetyButton(page,{type:'EARTHING_CLOSE',earthingDeviceId:'earthing-cart'})).toBeDisabled();
 await page.getByRole('button',{name:'保存会话',exact:true}).click();await expect(page.getByText('完整会话已保存至本机',{exact:true})).toBeVisible();await page.getByRole('button',{name:'恢复存档',exact:true}).click();await expect(page.locator('.session-pause-banner')).toBeVisible();
 control=await teacher(page,'voltage-tool-spare');await expect(control.getByRole('button',{name:'恢复验电工具（教员清场）',exact:true})).toBeDisabled();await page.getByRole('button',{name:'继续会话',exact:true}).click();
 control=await teacher(page,'voltage-tool-spare');await control.getByRole('button',{name:'恢复验电工具（教员清场）',exact:true}).click();
 row=await observe(page,'1AA0:voltage-test-spare-status');await expect(row).toContainText('已过期');await expect(row.getByRole('checkbox')).toBeDisabled();
 row=await observe(page,'1AA0:voltage-tool-condition');await expect(row).toContainText('工具故障');
 await steps(page,9,13,false);row=await observe(page,'1AA0:voltage-test-spare-status');await expect(row).toContainText('规定区域正式验电已合格');await expect(row.getByRole('checkbox')).toBeEnabled();
 await steps(page,14,30);const report=await downloadReport(page,info,'dx08-fault-retested-current');expect(report.complete).toBe(true);expect(report.assessment.passed).toBe(false);expect(report.assessment.failureReasons).toContain('INSTRUCTOR_CLEAR_IS_NOT_LEARNER_COMPLETION');const s=report.snapshot.state.safety;if(!s?.enabled)throw Error('missing safety');
 expect(s.voltageTools['voltage-tool-shared'].replacedByToolId).toBe('voltage-tool-spare');expect(Object.values(s.faults).some(f=>f.active&&f.targetId==='voltage-tool-shared')).toBe(true);expect(s.earthingDevices['earthing-cart']).toMatchObject({position:'OPEN',handle:'STOWED'});expect(s.voltageTools['voltage-tool-spare'].ownerId).toBeNull();
 expect(report.snapshot.diagnostic?.measurements.observations.some(o=>o.toolId==='voltage-tool-spare'&&o.quality==='FAILED'&&o.value===null)).toBe(true);expect(report.snapshot.events?.some(e=>e.operator==='SYSTEM'&&e.event.kind==='COMMAND'&&e.event.action.type==='SAFETY_FAULT_CLEAR')).toBe(true);expect(report.snapshot.events?.some(e=>e.event.kind==='COMMAND'&&e.event.action.type==='VOLTAGE_TOOL_REPLACE')).toBe(true);
 mkdirSync(root,{recursive:true});copyFileSync(info.outputPath('dx08-fault-retested-current.json'),path.join(root,'dx08-fault-retested-current.json'));
});
