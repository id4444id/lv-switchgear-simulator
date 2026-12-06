import { evidencePath } from './helpers/evidencePath';
import { test, expect } from '@playwright/test';
import { readFileSync, mkdirSync, copyFileSync } from 'node:fs';
import path from 'node:path';
import { openTraining, tab, downloadReport } from './helpers/training';
import { performVisibleInput, selectSafety } from './helpers/fivePrevention';
import type { Scenario, CourseDefinition } from 'lv-switchgear-sim-core';
test.use({actionTimeout:15000});
const evidenceRoot=evidencePath('../docs/diagnostic-evidence/batch-g-ui-complete', process.env.COURSE_EVIDENCE_DIR);
const ids=['DX01_BRANCH_STOP','DX02_PUMP','DX03','DX04_COMBINED','DX05_TRANSIENT','DX06_RESPONSE_A','DX07_FEEDBACK_STOP','DX08_REPLACE_TOOL','CA01','CA02','CA03','CA04','DX09_DYNAMIC_SENSITIVE','DX10_DYNAMIC_HIGH_SOURCE','DX11_DYNAMIC_UNBALANCED_LOAD','DX12_DYNAMIC_OPEN_NEUTRAL','DX13_DYNAMIC_OVERLOAD','DX14_DYNAMIC_HIGH_RESISTANCE'];
for(const id of ids)test(`${id}真实可见完整课程、保存恢复与审查导出`,async({page},info)=>{
 test.setTimeout(600000);
 const scenario=JSON.parse(readFileSync(path.resolve(`public/data/scenario_${id}.json`),'utf8')) as Scenario & {course:CourseDefinition};
 await openTraining(page,id,'practice');let forcedExpiry=false;
 for(const [index,step]of scenario.course.steps.entries()){
  console.log(id,index+1,step.title);for(const instruction of step.instructions)if(instruction.input){console.log(JSON.stringify(instruction.input));if(process.env.FORCE_EXPIRED_VOLTAGE==='1'&&!forcedExpiry&&instruction.input.kind==='DIAGNOSTIC'&&instruction.input.operation==='OBSERVE'){const pre=scenario.course.steps.find(step=>step.instructions.some(i=>i.input?.kind==='COMMAND'&&i.input.action.type==='VOLTAGE_TOOL_PRECHECK'));if(pre?.deviceId){const safety=await selectSafety(page,pre.deviceId);const rows=safety.locator('[data-voltage-record-id]');if(await rows.count()){await expect(rows.last()).toContainText('失效',{timeout:75000});forcedExpiry=true;console.log('实际等待既有证据过期，随后读取新诊断证据并正式复验');}}}await performVisibleInput(page,instruction.input,step.deviceId??'1AA0',scenario);}
  await tab(page,'任务');await expect(page.locator('.task-panel .step-card').nth(index)).toHaveClass(/completed/,{timeout:30000});
  if(index===0){await tab(page,'工具');await page.getByRole('button',{name:'保存会话',exact:true}).click();await page.getByRole('button',{name:'恢复存档',exact:true}).click();await expect(page.locator('.session-pause-banner')).toBeVisible();await page.getByRole('button',{name:'继续会话',exact:true}).click();}
 }
 await tab(page,'工具');const pending=page.waitForEvent('download');await page.getByRole('button',{name:'导出复盘报告',exact:true}).click();const learner=await pending;const learnerPath=info.outputPath(`${id}-learner.json`);await learner.saveAs(learnerPath);const learnerReport=JSON.parse(readFileSync(learnerPath,'utf8'));expect(learnerReport.snapshot).toBeUndefined();expect(learnerReport.state).toBeUndefined();expect(learnerReport.faults).toBeUndefined();expect(learnerReport.diagnostic?.faults).toBeUndefined();const inspect=(value:unknown):void=>{if(value&&typeof value==='object')for(const [key,child]of Object.entries(value)){expect(['snapshot','faultDefinitions','activeFaults','initialState','initState'].includes(key),`学员报告不应泄露${key}`).toBe(false);inspect(child);}};inspect(learnerReport);
 const report=await downloadReport(page,info,id);mkdirSync(evidenceRoot,{recursive:true});copyFileSync(info.outputPath(`${id}.json`),path.join(evidenceRoot,`${id}.json`));expect(report.complete).toBe(true);expect(report.assessment.passed).toBe(true);
 mkdirSync(evidenceRoot,{recursive:true});copyFileSync(learnerPath,path.join(evidenceRoot,`${id}-learner.json`));copyFileSync(info.outputPath(`${id}.json`),path.join(evidenceRoot,`${id}.json`));
});
