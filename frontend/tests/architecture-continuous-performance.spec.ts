/** Architecture H04: one continuous foreground window; no runtime/clock injection. */
import {test,expect,type Locator} from '@playwright/test';
import {writeFileSync} from 'node:fs';
import {cpus,totalmem,platform,release} from 'node:os';
import {openFiveTraining,selectSafety,safetyButton} from './helpers/fivePrevention';

const SAMPLE_KEY='__architectureContinuousPerformance';
type Ack={previousSequence:string|null;sequence:string|null;status:string|null;startMs:number;relativeStartMs:number;ackMs:number|null;error:string|null};
async function prepareAcknowledgement(button:Locator,startMs:number){
 const handle=await button.elementHandle();if(!handle)throw new Error('正式核验按钮缺失');
 await handle.evaluate((element,windowStart)=>{
  const region=element.closest('[aria-label="五防教学工作区"]');if(!region)throw new Error('正式反馈区域缺失');
  const promise=new Promise<Ack>(resolve=>{
   let observer:MutationObserver|undefined,timer:ReturnType<typeof setTimeout>|undefined;
   const result:Ack={previousSequence:null,sequence:null,status:null,startMs:0,relativeStartMs:0,ackMs:null,error:null};
   const finish=(error:string|null)=>{observer?.disconnect();if(timer)clearTimeout(timer);element.removeEventListener('click',clicked);resolve({...result,error});};
   const clicked=()=>{
    result.startMs=performance.now();result.relativeStartMs=result.startMs-windowStart;
    result.previousSequence=region.querySelector('[data-safety-feedback-sequence]')?.getAttribute('data-safety-feedback-sequence')??null;
    const inspect=()=>{
     const feedback=region.querySelector<HTMLElement>('[data-safety-feedback-sequence]');
     result.sequence=feedback?.getAttribute('data-safety-feedback-sequence')??null;result.status=feedback?.getAttribute('data-safety-feedback-status')??null;
     const rect=feedback?.getBoundingClientRect();
     const x=rect ? rect.left+rect.width/2 : -1,y=rect ? rect.top+rect.height/2 : -1;
     const visible=Boolean(feedback&&rect&&rect.width>0&&rect.height>0
      &&x>=0&&x<innerWidth&&y>=0&&y<innerHeight
      &&feedback.contains(document.elementFromPoint(x,y)));
     if(result.sequence!==null&&result.sequence!==result.previousSequence&&result.status==='COMMITTED'&&feedback?.textContent?.includes('最近提交结果：内核已提交')&&visible){result.ackMs=performance.now()-result.startMs;finish(null);}
    };
    observer=new MutationObserver(inspect);observer.observe(region,{childList:true,characterData:true,subtree:true,attributes:true,attributeFilter:['data-safety-feedback-sequence','data-safety-feedback-status']});
    timer=setTimeout(()=>finish('新增可见COMMITTED确认超过5秒'),5000);queueMicrotask(inspect);
   };
   element.addEventListener('click',clicked,{once:true});
  });
  Reflect.set(element,'__architectureVisibleAck',promise);
 },startMs);
 return {click:()=>handle.click({timeout:3000}),read:async()=>{try{return await handle.evaluate(element=>Reflect.get(element,'__architectureVisibleAck') as Promise<Ack>);}finally{await handle.dispose();}}};
}
const p95=(values:number[])=>{const sorted=[...values].sort((a,b)=>a-b);return sorted.length?sorted[Math.ceil(sorted.length*.95)-1]:null;};

test('H04真实连续60秒前台交互：12次正式核验的新增提交反馈与完整帧P95',async({page,browser},info)=>{
 test.setTimeout(120000);await page.setViewportSize({width:1440,height:900});
 const errors:string[]=[];page.on('pageerror',error=>errors.push(String(error)));
 await openFiveTraining(page,'WF2_VIRTUAL_FIXED','practice');await selectSafety(page,'cabinet-fixed');
 const verify=await safetyButton(page,{type:'VERIFY_DEVICE',deviceId:'cabinet-fixed'});
 await expect(verify).toBeVisible();await expect(verify).toBeEnabled();
 // Warm the first feedback paragraph before sampling, so the measured repeated
 // operation uses the actual stable visible layout, without screenshot stalls.
 const warmup=await prepareAcknowledgement(verify,0);await warmup.click();const warmupAck=await warmup.read();expect(warmupAck.error).toBeNull();
 await page.waitForFunction(()=>document.querySelector<HTMLCanvasElement>('canvas')?.dataset.sceneRendererReady==='true');
 const setup=await page.evaluate(key=>{
  const canvas=document.querySelector<HTMLCanvasElement>('canvas');
  if(!canvas||canvas.dataset.sceneRendererReady!=='true'||!(Number(canvas.dataset.sceneFirstDrawCalls)>0))throw new Error('缺少owned renderer实际首draw，不能采样空Canvas');
  if(document.visibilityState!=='visible')throw new Error('必须在可见前台采样');
  if(!canvas.dataset.sceneRenderer)throw new Error('owned renderer未提供实际renderer标识，环境不满足本验收');
  const rect=canvas.getBoundingClientRect();
  if(!(rect.width>0&&rect.height>0&&canvas.width>0&&canvas.height>0))throw new Error('实际Canvas尺寸无效');
  const environment={visibility:document.visibilityState,userAgent:navigator.userAgent,hardwareConcurrency:navigator.hardwareConcurrency,deviceMemoryGiB:Reflect.get(navigator,'deviceMemory')??null,viewport:{width:innerWidth,height:innerHeight,dpr:devicePixelRatio},graphics:{physicalRenderer:canvas.dataset.sceneRenderer??null,antialias:canvas.dataset.sceneAntialias??null,firstDrawCalls:Number(canvas.dataset.sceneFirstDrawCalls),canvasGeometry:{left:rect.left,top:rect.top,cssWidth:rect.width,cssHeight:rect.height,bufferWidth:canvas.width,bufferHeight:canvas.height},tier:canvas.closest<HTMLElement>('[data-graphics-tier]')?.dataset.graphicsTier??null}};
  const startMs=performance.now(),intervals:number[]=[],frameTimes:number[]=[];let previous:number|undefined,frameId=0;
  let finish:(value:unknown)=>void=()=>{};
  const done=new Promise(resolve=>{finish=resolve;});
  const complete=(error:string|null)=>{cancelAnimationFrame(frameId);document.removeEventListener('visibilitychange',visibility);finish({startMs,endMs:performance.now(),durationMs:performance.now()-startMs,intervals,frameTimes,error,visibilityAtEnd:document.visibilityState,rendererStillReady:canvas.isConnected&&canvas.dataset.sceneRendererReady==='true'});};
  const visibility=()=>{if(document.visibilityState!=='visible')complete('采样期间页面进入后台');};
  const frame=(now:number)=>{if(previous!==undefined)intervals.push(now-previous);previous=now;frameTimes.push(now-startMs);if(now-startMs>=60000)complete(null);else frameId=requestAnimationFrame(frame);};
  document.addEventListener('visibilitychange',visibility);frameId=requestAnimationFrame(frame);
  // Browser-only instrumentation owns its own Promise/arrays; no app state writes,
  // context initialization, renderer calls, synthetic frames or clock overrides.
  Reflect.set(window,key,{done});return {startMs,environment};
 },SAMPLE_KEY);
 const nodeStart=performance.now(),acks:Ack[]=[];let inputError:string|null=null;
 try{
  for(let index=0;index<12;index++){
   const remaining=index*5000-(performance.now()-nodeStart);if(remaining>0)await new Promise(resolve=>setTimeout(resolve,remaining));
   const acknowledgement=await prepareAcknowledgement(verify,setup.startMs);
   await acknowledgement.click();const ack=await acknowledgement.read();acks.push(ack);
   if(ack.error)throw new Error(ack.error);
  }
 }catch(error){inputError=String(error);}
 const sample=await page.evaluate(async key=>{
  const state=Reflect.get(window,key) as {done:Promise<{startMs:number;endMs:number;durationMs:number;intervals:number[];frameTimes:number[];error:string|null;visibilityAtEnd:string;rendererStillReady:boolean}>};
  try{return await state.done;}finally{Reflect.deleteProperty(window,key);}
 },SAMPLE_KEY);
 const frameP95=p95(sample.intervals),ackP95=p95(acks.flatMap(ack=>ack.ackMs===null?[]:[ack.ackMs]));
 const report={scope:'one continuous >=60s foreground interaction window, not a claim of 60s for each mechanism/supply workload',browserVersion:browser.version(),host:{platform:platform(),release:release(),cpu:cpus()[0]?.model??null,logicalCpus:cpus().length,totalMemoryBytes:totalmem()},environment:setup.environment,method:'owned renderer-ready producer dataset; passive browser rAF intervals; actual visible VERIFY_DEVICE clicks every 5s; MutationObserver COMMITTED sequence acknowledgement; no screenshots or repeated role polls within sample',budgets:{minimumDurationMs:60000,inputCount:12,inputIntervalMs:5000,frameP95Ms:33.3,ackP95Ms:200},warmupAck,sample,acks,inputError,pageErrors:errors,frameP95Ms:frameP95,ackP95Ms:ackP95};
 const file=info.outputPath('architecture-continuous-60s.json');writeFileSync(file,JSON.stringify(report,null,2));await info.attach('architecture-continuous-60s',{path:file,contentType:'application/json'});
 // Raw samples are written before any budget assertion, including failure.
 expect(inputError).toBeNull();expect(sample.error).toBeNull();expect(errors).toEqual([]);
 expect(sample.durationMs).toBeGreaterThanOrEqual(60000);expect(sample.visibilityAtEnd).toBe('visible');expect(sample.rendererStillReady).toBe(true);
 expect(acks).toHaveLength(12);expect(new Set(acks.map(ack=>ack.sequence)).size).toBe(12);
 expect(acks[11].relativeStartMs-acks[0].relativeStartMs).toBeGreaterThanOrEqual(54000);
 for(const ack of acks){expect(ack.status).toBe('COMMITTED');expect(ack.sequence).not.toBe(ack.previousSequence);expect(ack.ackMs).not.toBeNull();}
 expect(frameP95).not.toBeNull();expect(frameP95!).toBeLessThanOrEqual(33.3);expect(ackP95).not.toBeNull();expect(ackP95!).toBeLessThanOrEqual(200);
});
