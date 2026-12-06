import * as path from 'path';
import type { OperationLogEntry, SafetyRuntimeView } from '../types';
import { safetyFixture } from './fixtures/fivePrevention';
import { loadFrontendPure } from './helpers/loadFrontendPure';
const { projectSafetyReport }=loadFrontendPure('components/safety/safetyReport.ts');
function sample() {
  const f=safetyFixture();
  const basis={ source:'teaching' as const,referenceId:'wf-plan',statement:'仅教学要求',verified:false };
  f.safety.incidents.push({ id:'physical-incident',kind:'LIVE_GROUND',inputEventId:'external-arrival',regionId:'region-fixed-work',sourcePaths:[],relatedIds:['portable-earth-shared'],attribution:'EXTERNAL_SUPPLY',detectedAt:20,status:'ACTIVE' });
  const operations:OperationLogEntry[]=[{ timestamp:10,action:{ type:'VERIFY_DEVICE',deviceId:'cabinet-fixed' },result:'BLOCKED',status:'REJECTED',operator:'TRAINEE',reasonCode:'TEST_UNKNOWN',denyReason:'验电状态未知',safety:{ conclusion:'UNKNOWN',diagnostics:[{ ruleId:'rule-fp3',prevention:'FP3',conclusion:'UNKNOWN',reasonCode:'TEST_UNKNOWN',message:'验电状态未知',deviceIds:['cabinet-fixed'],regionIds:['region-fixed-work'],basis },{ ruleId:'rule-fp5',prevention:'FP5',conclusion:'NOT_APPLICABLE',reasonCode:'NA',message:'该动作不访问隔室',deviceIds:['cabinet-fixed'],regionIds:['region-fixed-work'],basis }] } }];
  const view:SafetyRuntimeView={ enabled:true,deviceIds:f.scope.enabled?f.scope.deviceIds:[],regionIds:f.scope.enabled?f.scope.regionIds:[],state:f.safety };
  return { ...f,view,operations };
}
describe('WF21/31 report projection and static content, not standard certification/page acceptance',()=>{
  test('old courses explicitly leave all five targets uncovered; inconsistent enabled metadata remains unknown',()=>{
    const report=projectSafetyReport({ enabled:false,deviceIds:[],regionIds:[],state:{ enabled:false } },null,[]);
    expect(report.coverage).toBe('NOT_COVERED');expect(report.targets).toHaveLength(5);expect(report.targets.every((target:any)=>target.coverage==='NOT_ENABLED')).toBe(true);expect(report).not.toHaveProperty('passed');
    expect(projectSafetyReport({ enabled:true,deviceIds:[],regionIds:[],state:{ enabled:false } },null,[]).coverage).toBe('UNKNOWN');
  });
  test('actual rejected logs and actual incidents stay separate, with UNKNOWN/N_A scope and source references preserved',()=>{
    const f=sample(),report=projectSafetyReport(f.view,f.definition,f.operations);
    expect(report).toMatchObject({ coverage:'TEACHING_SCOPE',scope:{ siteConfirmed:false },rejectedAttempts:[{ reasonCode:'TEST_UNKNOWN' }],actualIncidents:[{ attribution:'EXTERNAL_SUPPLY',id:'physical-incident' }] });
    expect(report.targets.find((target:any)=>target.target==='FP3')).toMatchObject({ coverage:'RECORDED_SCOPE',counts:{ UNKNOWN:1,BLOCK:0 } });
    expect(report.targets.find((target:any)=>target.target==='FP5')).toMatchObject({ coverage:'NOT_APPLICABLE_OBSERVED',counts:{ NOT_APPLICABLE:1 } });
    expect(report.sources).toEqual(expect.arrayContaining([expect.objectContaining({ origin:'recorded-diagnostic',ruleId:'rule-fp3',basis:{ source:'teaching',referenceId:'wf-plan',statement:'仅教学要求',verified:false } })]));
    const noAttempts=projectSafetyReport(f.view,f.definition,[]);expect(noAttempts.rejectedAttempts).toEqual([]);expect(noAttempts.actualIncidents).toHaveLength(1);expect(noAttempts.targets.every((target:any)=>target.coverage!=='RECORDED_SCOPE')).toBe(true);
  });
  test('incomplete exams withhold diagnostic traces and rule sources while preserving the not-covered old-course label',()=>{
    const f=sample(),report=projectSafetyReport(f.view,f.definition,f.operations,false);
    expect(report.coverage).toBe('WITHHELD_DURING_EXAM');expect(report).not.toHaveProperty('sources');expect(report).not.toHaveProperty('rejectedAttempts');
    expect(projectSafetyReport({ enabled:false,deviceIds:[],regionIds:[],state:{ enabled:false } },null,[],false).coverage).toBe('NOT_COVERED');
  });
  test('report mutation cannot alter core facts, configured basis, or the original operation diagnostic',()=>{
    const f=sample(),before=JSON.stringify(f),report=projectSafetyReport(f.view,f.definition,f.operations);
    report.actualIncidents[0].status='RESOLVED';report.rejectedAttempts[0].diagnostics[0].basis.statement='outside';report.sources[0].basis.statement='outside';report.scope.deviceIds.push('outside');
    expect(JSON.stringify(f)).toBe(before);
  });
  test('static review distinguishes rejected attempts and real danger and never promotes snapshot presence to a five-target pass',()=>{
    const f=sample(); f.safety.incidents[0].kind='SOURCE_PARALLEL'; const safety=projectSafetyReport(f.view,f.definition,f.operations);
    const React=require(path.resolve(__dirname,'../../../frontend/node_modules/react')),jsx=require(path.resolve(__dirname,'../../../frontend/node_modules/react/jsx-runtime')),server=require(path.resolve(__dirname,'../../../frontend/node_modules/react-dom/server'));
    // SSR cannot run the deferred browser subscription. Supply its published snapshot
    // explicitly; this checks presentation only, never claims lifecycle/page acceptance.
    const published={scope:'WF/practice/static-session',report:{safety,complete:false,timeline:[]},history:[]};
    const { ReviewPanel }=loadFrontendPure('components/training/ReviewPanel.tsx',{ react:{...React,useState:()=>[published,()=>{}]},'react/jsx-runtime':jsx,'../../bridge':{ getSimBridge:()=>({ getDiagnosticSessionKey:()=> 'static-session',getReport:()=>published.report }) },'../../store':{ useToast:()=>({}) },'../../store/sessionFiles':{ downloadSessionJson:()=>{} },'../hmi':{ OperationHistory:()=>null,StateChangeAlert:()=>null },'../hmi/OperationLogList':{ OperationLogList:()=>null },'../hmi/SessionTools':{ SessionTools:()=>null } });
    const html=server.renderToStaticMarkup(React.createElement(ReviewPanel,{ view:'tools',active:true,scenarioId:'WF',mode:'practice',operations:[],changes:[],onDismissChange:()=>{},onCompleteChange:()=>{} }));
    for(const text of ['被拒尝试 1 条','实际事故 1 条','现场未核','UNKNOWN 1','记录动作不适用','外部来电','电源并列','wf-plan']) expect(html).toContain(text);
    expect(html).not.toContain('五防全部通过');
  });
});
