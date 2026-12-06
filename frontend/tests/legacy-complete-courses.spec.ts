import {test,expect} from '@playwright/test';
import {writeFileSync,copyFileSync} from 'node:fs';
import path from 'node:path';
import {openTraining,tab} from './helpers/training';
import {LEGACY_COMPLETE_IDS,legacyCompleteScenario,performLegacyCompleteInput,expectLegacyVisibleCondition,legacyEvidenceDirectory,legacyStepScreenshot,assertLegacyCompleteReport,writeLegacyLedger,type LegacyCompleteMode} from './helpers/legacyComplete';

test.use({actionTimeout:20000});
for(const id of LEGACY_COMPLETE_IDS)for(const mode of ['practice','exam'] as const)test(`${id} ${mode}: real learner completes every configured step, independent checks and services`,async({page},info)=>{
 test.setTimeout(600000);
 const {scenario,entry,scenarioSha256,manifestSha256}=legacyCompleteScenario(id),directory=legacyEvidenceDirectory(id,mode);
 expect(entry.modeOptions[mode]).toBe(true);
 const ledger:{scenarioId:string;mode:LegacyCompleteMode;scenarioSha256:string;manifestSha256:string;steps:Array<{id:string;index:number;title:string;startedAt:string;completedAt?:string;inputs:unknown[];conditions:unknown[]}>}={scenarioId:id,mode,scenarioSha256,manifestSha256,steps:[]};
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 await openTraining(page,id,mode);
 try{
  for(const [index,step]of scenario.course.steps.entries())await test.step(`${index+1}. ${step.id} — ${step.title}`,async()=>{
   const row={id:step.id,index:index+1,title:step.title,startedAt:new Date().toISOString(),completedAt:undefined as string|undefined,inputs:[] as unknown[],conditions:[] as unknown[]};ledger.steps.push(row);
   try{
    for(const instruction of step.instructions){
     if(instruction.input){row.inputs.push({instructionId:instruction.id,input:instruction.input,requestedAt:new Date().toISOString()});await performLegacyCompleteInput(page,instruction.input,step.deviceId??'');}
     for(const condition of instruction.until){await expectLegacyVisibleCondition(page,condition);row.conditions.push({instructionId:instruction.id,condition,observedAt:new Date().toISOString()});}
     if(instruction.input?.kind==='START_GENERATOR'){await expectLegacyVisibleCondition(page,{target:'node',id:'BUS3',expect:{energized:false}});await expectLegacyVisibleCondition(page,{target:'device',id:'3AA7',expect:{'contacts.OUTPUT_ISOLATOR':'OPEN'}});}
    }
    await tab(page,'任务');
    if(mode==='practice')await expect(page.locator('.task-panel .step-card').nth(index)).toHaveClass(/completed/,{timeout:30000});
    else await expect(page.locator('.task-panel .step-card')).toHaveCount(0);
    row.completedAt=new Date().toISOString();
   }finally{writeLegacyLedger(directory,ledger);await legacyStepScreenshot(page,info,directory,index);}
  });
  // Inspect actual delayed service recovery rather than treating restored bus voltage as business availability.
  await tab(page,'监测');await expect(page.locator('.service-row')).toHaveCount(4);await expect(page.locator('.service-row.available')).toHaveCount(4,{timeout:30000});
  await tab(page,'任务');await expect(page.locator('.objective-row:not(.done)')).toHaveCount(0,{timeout:30000});
  const report=await assertLegacyCompleteReport(page,info,scenario,mode,directory);
  expect(report.assessment.score).toBe(100);expect(report.assessment.failureReasons).toEqual([]);
  expect(errors).toEqual([]);writeFileSync(path.join(directory,'page-errors.json'),JSON.stringify(errors,null,2));
  const final=info.outputPath('final-complete.png');await page.screenshot({path:final,fullPage:true});copyFileSync(final,path.join(directory,'final-complete.png'));
  await info.attach('visible-step-ledger',{path:path.join(directory,'visible-step-ledger.json'),contentType:'application/json'});
 }finally{writeLegacyLedger(directory,ledger);writeFileSync(path.join(directory,'page-errors.json'),JSON.stringify(errors,null,2));}
});
