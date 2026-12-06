import { evidencePath } from './evidencePath';
/** Legacy acceptance uses visible controls and downloaded files only. No runtime globals or clock overrides. */
import {expect,type Page,type TestInfo} from '@playwright/test';
import {readFileSync,writeFileSync,mkdirSync,copyFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import type {Scenario,CourseDefinition,CourseCondition,SessionInput} from 'lv-switchgear-sim-core';
import {performVisibleInput} from './fivePrevention';
import {selectDevice,tab,downloadReport} from './training';
export const LEGACY_COMPLETE_IDS=['S1_T1_MAINT_TO_T2','S2_T4_MAINT_TO_T3','S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3','S4_UTILITY1_LOSS','S5_UTILITY2_LOSS'] as const;
export type LegacyCompleteMode='practice'|'exam';
type PublicManifest={scenarios:Array<{id:string;file:string;modeOptions:Record<string,boolean>}>;files:Array<{file:string;sha256:string}>};
const publicRoot=path.resolve('public/data'),sourceRoot=path.resolve('../sim-core/config-data');
const manifest=JSON.parse(readFileSync(path.join(publicRoot,'manifest.json'),'utf8')) as PublicManifest;
const sourceManifest=JSON.parse(readFileSync(path.join(sourceRoot,'manifest.json'),'utf8')) as {contents:Array<{type:string;file:string}>};
const topologyFile=sourceManifest.contents.find(entry=>entry.type==='topology')!.file;
const topology=JSON.parse(readFileSync(path.join(sourceRoot,topologyFile),'utf8')) as {keys:Array<{keyId:string;linkedDevices:string[]}>};
export function legacyCompleteScenario(id:string){
 const entry=manifest.scenarios.find(entry=>entry.id===id);if(!entry)throw Error(`manifest缺少必须实测课程${id}`);
 expect(sourceManifest.contents.some(item=>item.file===entry.file)).toBe(true);
 const source=readFileSync(path.join(sourceRoot,entry.file)),published=readFileSync(path.join(publicRoot,entry.file));expect(published.equals(source),'测试读取manifest引用的实际同源配置').toBe(true);
 const hash=createHash('sha256').update(source).digest('hex');expect(manifest.files.find(item=>item.file===entry.file)?.sha256).toBe(hash.slice(0,12));
 const scenario=JSON.parse(source.toString('utf8')) as Scenario&{course:CourseDefinition};expect(scenario.id).toBe(id);expect(scenario.course.steps.length).toBeGreaterThan(0);
 return {scenario,entry,scenarioSha256:hash,manifestSha256:createHash('sha256').update(readFileSync(path.join(publicRoot,'manifest.json'))).digest('hex')};
}
async function virtualBranchRow(page:Page,id:string){await tab(page,'任务');const row=page.locator('.check-row').filter({hasText:`${id.slice(4)}（虚拟）`});await expect(row).toHaveCount(1);await expect(row).toBeVisible();return row;}
async function inspector(page:Page,id:string){if(!await page.getByRole('combobox',{name:'选择操作设备',exact:true}).isVisible()){const show=page.getByRole('button',{name:'电路操作',exact:true});if(await show.isVisible())await show.click();}return selectDevice(page,id);}
/** Narrow additions are private to this suite; shared WF helpers remain unchanged. */
export async function performLegacyCompleteInput(page:Page,input:SessionInput,deviceId:string){
 if(input.kind==='COMMAND'&&(input.action.type==='LOTO_ATTACH'||input.action.type==='LOTO_REMOVE')){
  const action=input.action,panel=await inspector(page,action.breakerId),button=panel.getByRole('button',{name:action.type==='LOTO_ATTACH'?/挂牌$/:/摘牌$/});
  await expect(button).toBeVisible();await expect(button).toBeEnabled();await button.click();await expect(panel.locator('.loto-btn')).toHaveClass(action.type==='LOTO_ATTACH'?/locked/:/^(?!.*\blocked\b)/);return;
 }
 if(input.kind==='COMMAND'&&(input.action.type==='SWITCH_CLOSE'||input.action.type==='SWITCH_OPEN')&&input.action.switchId.startsWith('VBR_')){
  const action=input.action,row=await virtualBranchRow(page,action.switchId),closed=action.type==='SWITCH_CLOSE',button=row.getByRole('button',{name:closed?'复电':'断开',exact:true});await expect(button).toBeEnabled();await button.click();await expect(row.locator('span')).toHaveText(`${action.switchId.slice(4)}（虚拟） · ${closed?'闭合':'断开'}`);return;
 }
 if(input.kind==='START_GENERATOR'){
  expect(input.delayMs,'真实学员只能按课程声明策略启动').toBeUndefined();await tab(page,'任务');
  const button=page.getByRole('button',{name:'按课程策略启动发电机',exact:true});await expect(button,'缺少学员启动入口，禁止用教员注入替代').toBeVisible();await expect(button).toBeEnabled();await button.click();return;
 }
 if(!['COMMAND','SUBMIT_CHECK','SERVICE_CONFIRM','SERVICE_RESTART'].includes(input.kind))throw Error(`旧课程输入${input.kind}无已审查可见入口，禁止运行时派发或时间跳转`);
 await performVisibleInput(page,input,deviceId);
}
export async function expectLegacyVisibleCondition(page:Page,condition:CourseCondition){
 if(condition.target==='check'){await tab(page,'任务');await expect(page.locator(`.check-row[data-check-id=${JSON.stringify(condition.id)}]`)).toContainText('✓ 有效',{timeout:30000});return;}
 if(condition.target==='generator'||condition.target==='sources'){
  await tab(page,'监测');const gen=page.locator('.power-source').filter({hasText:'柴油发电机'});for(const [field,value]of Object.entries(condition.expect)){expect(['ready','gen.ready'].includes(field)).toBe(true);expect(value).toBe(true);await expect(gen.locator('.source-status')).toHaveText('运行中',{timeout:45000});}return;
 }
 if(condition.target==='node'){await tab(page,'监测');const bus=page.locator('.bus-data-card').filter({has:page.locator('.bus-data-id',{hasText:new RegExp(`^${condition.id}$`)})});expect(Object.keys(condition.expect)).toEqual(['energized']);await expect(bus.locator('.bus-data-status')).toHaveClass(condition.expect.energized?/\bon\b/:/\boff\b/,{timeout:30000});return;}
 if(condition.target==='key'){
  const key=topology.keys.find(key=>key.keyId===condition.id);if(!key?.linkedDevices.length)throw Error(`未知钥匙${condition.id}`);const target=key.linkedDevices[0],panel=await inspector(page,target),row=panel.locator('.key-interlock-area > div').filter({hasText:condition.id});
  const location=condition.expect.location;await expect(row).toContainText(location==='OPERATOR'?'在操作员手中':location===target?'已插入':`在 ${String(location)}`);return;
 }
 if(condition.target==='service'){
  await tab(page,'监测');const row=page.locator(`.service-row[data-service-id=${JSON.stringify(condition.id)}]`);await expect(row).toBeVisible();
  for(const [field,value]of Object.entries(condition.expect)){
   if(field==='status'){expect(value).toBe('AVAILABLE');await expect(row).toHaveClass(/\bavailable\b/,{timeout:30000});}
   else if(field==='running'){expect(value).toBe(true);await expect(row).toHaveClass(/\bavailable\b/,{timeout:30000});}
   else if(field==='powerAvailable'){expect(value).toBe(true);await expect(row).not.toHaveClass(/\binterrupted\b/);}
   else if(field==='canConfirm'){expect(value).toBe(false);await expect(row.getByRole('button',{name:'确认恢复条件',exact:true})).toHaveCount(0);}
   else throw Error(`未映射可见服务事实${field}`);
  }return;
 }
 if(condition.target==='device'&&condition.id.startsWith('VBR_')){
  expect(Object.keys(condition.expect)).toEqual(['contact']);const row=await virtualBranchRow(page,condition.id);await expect(row.locator('span')).toHaveText(`${condition.id.slice(4)}（虚拟） · ${condition.expect.contact==='CLOSED'?'闭合':'断开'}`);return;
 }
 if(condition.target==='device'){
  const panel=await inspector(page,condition.id);
  for(const [field,value]of Object.entries(condition.expect)){
   if(field==='pos')await expect(panel.locator('.position-indicator .pos-item.active')).toHaveText(({CONNECTED:'Connected',TEST:'Test',DISCONNECTED:'Disconnected'} as Record<string,string>)[String(value)]!);
   else if(field==='spring_energy')await expect(panel.locator('.charge-status .status-indicator')).toHaveClass(value==='CHARGED'?/\bcharged\b/:/\bdischarged\b/,{timeout:20000});
   else if(field==='tag_LOTO')await expect(panel.locator('.loto-btn')).toHaveClass(value==='ON'?/\blocked\b/:/^(?!.*\blocked\b)/);
   else if(field==='contact'){
    if(await panel.locator('.indicator-label').count())await expect(panel.locator('.indicator-label')).toHaveText(value==='CLOSED'?'ON':'OFF');
    else if(await panel.locator('.rotary-state').count())await expect(panel.locator('.rotary-state')).toHaveClass(value==='CLOSED'?/\bon\b/:/\boff\b/);
    else await expect(panel.locator('.contact-status')).toHaveClass(value==='CLOSED'?/\bon\b/:/\boff\b/);
   }else if(field==='contacts.OUTPUT_ISOLATOR')await expect(panel.locator('.output-status')).toHaveClass(value==='CLOSED'?/\bclosed\b/:/\bopen\b/);
   else if(field==='selectedSource')await expect(panel.getByRole('button',{name:value==='EMERGENCY'?'应急源 (E)':'常用源 (N)',exact:true})).toHaveClass(value==='EMERGENCY'?/\bbtn-danger\b/:/\bbtn-primary\b/);
   else throw Error(`未映射可见设备事实${field}`);
  }return;
 }
 throw Error(`未映射旧课程条件${JSON.stringify(condition)}`);
}
export function legacyEvidenceDirectory(id:string,mode:LegacyCompleteMode){const dir=path.join(evidencePath('../docs/diagnostic-evidence/batch-g-legacy-complete', process.env.LEGACY_COMPLETE_EVIDENCE_DIR),`${id}-${mode}`);mkdirSync(dir,{recursive:true});return dir;}
export async function legacyStepScreenshot(page:Page,info:TestInfo,dir:string,index:number){const name=`step-${String(index+1).padStart(2,'0')}.png`,file=info.outputPath(name);await page.screenshot({path:file,fullPage:true});copyFileSync(file,path.join(dir,name));}
export async function assertLegacyCompleteReport(page:Page,info:TestInfo,scenario:Scenario&{course:CourseDefinition},mode:LegacyCompleteMode,dir:string){
 const report=await downloadReport(page,info,`${scenario.id}-${mode}-complete`);expect(report).toMatchObject({scenarioId:scenario.id,mode,complete:true,assessment:{passed:true}});
 expect(report.snapshot.course?.stepId).toBeNull();expect(new Set(report.snapshot.course?.completedStepIds)).toEqual(new Set(scenario.course.steps.map(step=>step.id)));
 expect(report.objectives.length).toBe(scenario.objectives.length);expect(report.objectives.every(objective=>objective.passed)).toBe(true);
 for(const id of scenario.scoring.requiredCheckIds??[])expect(report.checks.find(check=>check.id===id)?.valid,`必需独立检查${id}`).toBe(true);
 expect(report.snapshot.services).toHaveLength(4);expect(report.snapshot.services!.every(service=>service.status==='AVAILABLE')).toBe(true);
 const events=report.snapshot.events??[];expect(events.length).toBeGreaterThan(0);const digests=[...new Set(events.map(event=>event.configDigest))];expect(digests).toHaveLength(1);expect(digests[0]).toMatch(/^[a-f0-9]{64}$/);expect(events.every(event=>event.configVersion===report.snapshot.configVersion)).toBe(true);
 expect(events.some(event=>event.event.kind==='COURSE_INPUT')).toBe(false);expect(events.some(event=>event.event.kind==='COURSE_CONTROL')).toBe(false);expect(events.some(event=>event.event.kind==='ADVANCE_TIME')).toBe(false);
 const commands=events.filter(event=>event.origin==='EXTERNAL'&&event.event.kind==='COMMAND');expect(commands.length).toBeGreaterThan(0);const learnerInputs=events.filter(event=>event.origin==='EXTERNAL'&&['COMMAND','SUBMIT_CHECK','SERVICE_CONFIRM','SERVICE_RESTART','START_GENERATOR'].includes(event.event.kind));expect(learnerInputs.every(event=>event.operator==='TRAINEE')).toBe(true);expect(commands.every(event=>event.operator==='TRAINEE'&&event.origin==='EXTERNAL')).toBe(true);
 expect(commands.some(event=>event.event.kind==='COMMAND'&&['SOURCE_CHANGE','FAULT_INJECT','FAULT_CLEAR','SAFETY_FAULT_INJECT','SAFETY_FAULT_CLEAR'].includes(event.event.action.type))).toBe(false);
 expect(report.operations?.some(operation=>operation.status==='REJECTED'||operation.result==='BLOCKED')).toBe(false);
 if(scenario.id==='S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3'){
  const starts=events.filter(event=>event.event.kind==='START_GENERATOR');expect(starts).toHaveLength(1);expect(starts[0]).toMatchObject({operator:'TRAINEE',origin:'EXTERNAL',result:{status:'COMMITTED'}});expect(starts[0].event).toEqual({kind:'START_GENERATOR'});
  const close=events.find(event=>event.event.kind==='COMMAND'&&event.event.action.type==='ATS_CLOSE_OUTPUT'&&event.result?.status==='COMMITTED');expect(close).toBeTruthy();expect(close!.sequence).toBeGreaterThan(starts[0].sequence);
 }
 copyFileSync(info.outputPath(`${scenario.id}-${mode}-complete.json`),path.join(dir,'complete-audit.json'));
 writeFileSync(path.join(dir,'events-and-digest.json'),JSON.stringify({scenarioId:scenario.id,mode,configVersion:report.snapshot.configVersion,configDigest:digests[0],events},null,2));
 return report;
}
export function writeLegacyLedger(dir:string,value:unknown){writeFileSync(path.join(dir,'visible-step-ledger.json'),JSON.stringify(value,null,2));}
