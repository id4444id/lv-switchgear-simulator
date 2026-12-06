/** WF30 SPA resources: visible navigation + browser-protocol samples, never runtime state writes. */
import { test, expect, type CDPSession, type Locator, type Page, type TestInfo } from '@playwright/test';
import { readFileSync,writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Scenario } from 'lv-switchgear-sim-core';
import { allCatalog, tab, selectDevice } from './helpers/training';
import { WF_IDS, selectSafety, safetyButton, openFiveTraining, performVisibleCourse, prepareConfiguredControl, captureFiveReport } from './helpers/fivePrevention';

type Resources = { documents: number; nodes: number; jsEventListeners: number; heapUsedBytes: number; heapTotalBytes: number; canvases: number };
async function resources(page: Page, cdp: CDPSession): Promise<Resources> {
    // Installed R3F unmountComponentAtNode disposes renderer/events in a bounded 500ms callback.
    // Apply the same fixed quiescence horizon to the baseline and every exit sample.
    await page.waitForTimeout(600);
    // Home's staggered native entrance animations can finish at 600ms and
    // initiate a final CSS transition. Sample retirement only after those actual
    // finite animations settle; use the same bounded condition at both boundaries.
    await page.waitForFunction(() => document.getAnimations().every(animation => {
        const endTime = animation.effect?.getComputedTiming().endTime;
        return typeof endTime !== 'number' || !Number.isFinite(endTime)
            || (!animation.pending && animation.playState !== 'running');
    }), undefined, { timeout: 2500 });
    await cdp.send('HeapProfiler.collectGarbage');
    const dom = await cdp.send('Memory.getDOMCounters') as { documents:number;nodes:number;jsEventListeners:number };
    const heap = await cdp.send('Runtime.getHeapUsage') as { usedSize:number;totalSize:number };
    const value = { ...dom,heapUsedBytes:heap.usedSize,heapTotalBytes:heap.totalSize,canvases:await page.locator('canvas').count() };
    for(const number of Object.values(value)) expect(Number.isFinite(number),'缺失浏览器指标不能填零').toBe(true);
    return value;
}
async function waitForSceneReady(page:Page){
    await page.waitForFunction(()=>document.querySelector<HTMLCanvasElement>('canvas')?.dataset.sceneRendererReady==='true',undefined,{timeout:15000});
}
async function foregroundFrames(page: Page) {
    return page.evaluate(async()=>{
        if(document.visibilityState!=='visible')throw new Error('前台不可见，不能验收帧时间');
        const canvas=document.querySelector<HTMLCanvasElement>('canvas');
        const graphics=canvas?.dataset.sceneRendererReady==='true'?{renderer:canvas.dataset.sceneRenderer,antialias:canvas.dataset.sceneAntialias==='true',firstDrawCalls:Number(canvas.dataset.sceneFirstDrawCalls),cssWidth:canvas.clientWidth,cssHeight:canvas.clientHeight,bufferWidth:canvas.width,bufferHeight:canvas.height}:null;
        if(!graphics||!(graphics.firstDrawCalls>0))throw new Error('实际三维首帧尚未绘制，不能采样空Canvas');
        const durationMs=1500,intervals:number[]=[];let previous:number|undefined;
        const start=performance.now();
        await new Promise<void>((resolve,reject)=>{
            const frame=(now:number)=>{
                if(document.visibilityState!=='visible'){reject(new Error('采样期间页面转为后台'));return;}
                if(previous!==undefined)intervals.push(now-previous);previous=now;
                if(now-start<durationMs)requestAnimationFrame(frame);else resolve();
            };requestAnimationFrame(frame);
        });
        const sorted=[...intervals].sort((a,b)=>a-b);
        return { method:'foreground requestAnimationFrame intervals; not GPU timing',graphics,durationMs:performance.now()-start,samples:intervals,p95FrameMs:sorted.length?sorted[Math.ceil(sorted.length*.95)-1]:null,p95ComparedMs:sorted.length?Math.round(sorted[Math.ceil(sorted.length*.95)-1]*1000)/1000:null,comparisonPrecisionMs:0.001 };
    });
}

/** Browser click-to-visible-confirmation clock; no Node duration substitutes for browser feedback. */
async function measureVisibleFeedback(button: Locator): Promise<() => Promise<number>> {
    const handle=await button.elementHandle();
    if(!handle)throw new Error('缺少反馈触发控件');
    await handle.evaluate(element => {
        const promise=new Promise<number>((resolve, reject) => {
            const region = element.closest('[aria-label="五防教学工作区"]');
            if (!region) { reject(new Error('缺少可见确认区域')); return; }
            const previous=region.querySelector('[data-safety-feedback-sequence]')?.getAttribute('data-safety-feedback-sequence');
            let observer: MutationObserver | undefined;
            const cleanup = () => { observer?.disconnect(); element.removeEventListener('click', clicked); clearTimeout(timer); };
            const clicked = () => {
                const start = performance.now();
                const check = () => {
                    const feedback=region.querySelector<HTMLElement>('[data-safety-feedback-sequence]');
                    const rect=feedback?.getBoundingClientRect();
                    const x=rect ? rect.left+rect.width/2 : -1, y=rect ? rect.top+rect.height/2 : -1;
                    const visible=Boolean(feedback && rect && rect.width>0 && rect.height>0
                        && x>=0 && x<innerWidth && y>=0 && y<innerHeight
                        && feedback.contains(document.elementFromPoint(x,y)));
                    if (visible && feedback?.getAttribute('data-safety-feedback-sequence')!==previous && feedback?.getAttribute('data-safety-feedback-status')==='COMMITTED' && feedback.textContent?.includes('最近提交结果：内核已提交')) { const elapsed = performance.now() - start; cleanup(); resolve(elapsed); }
                };
                observer = new MutationObserver(check); observer.observe(region, { childList:true,characterData:true,subtree:true,attributes:true,attributeFilter:['data-safety-feedback-sequence','data-safety-feedback-status'] }); queueMicrotask(check);
            };
            const timer = setTimeout(() => { cleanup(); reject(new Error('可见确认超过5秒')); }, 5000);
            element.addEventListener('click', clicked, { once:true });
        });
        promise.catch(()=>{});
        Reflect.set(element,'__wfVisibleFeedback',promise);
    });
    // Await installation before the caller clicks; separate CDP evaluations otherwise race.
    return async()=>{try{return await handle.evaluate(element=>Reflect.get(element,'__wfVisibleFeedback') as Promise<number>);}finally{await handle.dispose();}};
}

test('WF30: 20轮SPA进入/换柜/保存恢复/重置/退出，保留前台帧时间与资源原始样本',async({page,context,browser},info)=>{
    test.setTimeout(360_000);
    for(const id of WF_IDS)expect(allCatalog.some(entry=>entry.id===id),`缺课程${id}，不能宣称完整资源轮次`).toBe(true);
    const scenarios=allCatalog.filter(entry=>entry.modeOptions.demo&&!/^(DX|CA)/.test(entry.id));expect(scenarios.length).toBeGreaterThan(0);
    const cdp=await context.newCDPSession(page),errors:string[]=[];page.on('pageerror',error=>errors.push(String(error)));
    const samples:Array<{round:number;scenarioId:string;resources:Resources}>=[];
    const environment=await page.evaluate(()=>({userAgent:navigator.userAgent,hardwareConcurrency:navigator.hardwareConcurrency,deviceMemoryGiB:Reflect.get(navigator,'deviceMemory')??null,dpr:devicePixelRatio,width:innerWidth,height:innerHeight,visibility:document.visibilityState}));
    let baseline:Resources|undefined,frames:Awaited<ReturnType<typeof foregroundFrames>>|undefined,feedbackMs:number|undefined;
    const enter=async(index:number)=>{
        const entry=scenarios[index%scenarios.length],card=page.locator('.scenario-card').filter({has:page.getByRole('heading',{name:entry.name,exact:true})});
        await card.getByRole('button',{name:'演示',exact:true}).click();await expect(page.getByLabel('选择操作设备',{exact:true})).toBeVisible();await expect(page.locator('canvas')).toHaveCount(1);return entry;
    };
    const exit=async()=>{await page.getByRole('link',{name:'← 返回',exact:true}).click();await expect(page.locator('.scenario-card')).toHaveCount(new Set(allCatalog.map(entry=>entry.id.match(/^(DX[0-9]+|CA[0-9]+)/)?.[1]??entry.id)).size);await expect(page.locator('.training-page, canvas')).toHaveCount(0);};
    try {
        await page.goto('/');await expect(page.locator('.scenario-card')).toHaveCount(new Set(allCatalog.map(entry=>entry.id.match(/^(DX[0-9]+|CA[0-9]+)/)?.[1]??entry.id)).size);
        // Warm the shared training bundle before evaluating retention; this is not counted as one of the 20 rounds.
        const warmupIndex=scenarios.findIndex(entry=>entry.id==='WF2_VIRTUAL_FIXED');
        const warmup=await enter(warmupIndex),warmupSource=JSON.parse(readFileSync(path.resolve('public/data',warmup.file),'utf8')) as Scenario;
        if(!warmupSource.fivePrevention?.enabled)throw new Error('预热课程缺少明确五防定义');
        await selectSafety(page,warmupSource.fivePrevention.deviceIds[0]);await selectSafety(page,warmupSource.fivePrevention.deviceIds[1]);
        // Warm the same feedback/ElementHandle instrumentation before both resource boundaries.
        const warmButton=await safetyButton(page,{type:'VERIFY_DEVICE',deviceId:warmupSource.fivePrevention.deviceIds[1]});const warmFeedback=await measureVisibleFeedback(warmButton);await warmButton.click();await warmFeedback();
        await page.getByLabel('选择操作设备',{exact:true}).selectOption({index:1});await page.getByLabel('选择操作设备',{exact:true}).selectOption({index:2});
        await tab(page,'工具');await page.getByRole('button',{name:'保存会话',exact:true}).click();await page.getByRole('button',{name:'恢复存档',exact:true}).click();await page.getByRole('button',{name:'继续会话',exact:true}).click();
        await exit();baseline=await resources(page,cdp);
        for(let round=0;round<20;round++){
            const entry=await enter(round),source=JSON.parse(readFileSync(path.resolve('public/data',entry.file),'utf8')) as Scenario;
            if(source.fivePrevention?.enabled){
                expect(source.fivePrevention.deviceIds.length,'本轮必须有两个明确可选教学柜').toBeGreaterThanOrEqual(2);
                await selectSafety(page,source.fivePrevention.deviceIds[1]);await selectSafety(page,source.fivePrevention.deviceIds[0]);
                if(feedbackMs===undefined){
                    const button=await safetyButton(page,{type:'VERIFY_DEVICE',deviceId:source.fivePrevention.deviceIds[0]});await expect(button).toBeEnabled();
                    const feedback=await measureVisibleFeedback(button);await button.click();feedbackMs=await feedback();
                    await page.locator('.scene-viewport').scrollIntoViewIfNeeded();await waitForSceneReady(page);frames=await foregroundFrames(page);
                }
            }else{
                const picker=page.getByLabel('选择操作设备',{exact:true});await picker.selectOption({index:1});await picker.selectOption({index:2});
            }
            await tab(page,'工具');await page.getByRole('button',{name:'保存会话',exact:true}).click();await page.getByRole('button',{name:'恢复存档',exact:true}).click();
            await expect(page.locator('.session-pause-banner')).toBeVisible();await page.getByRole('button',{name:'继续会话',exact:true}).click();await expect(page.locator('.session-pause-banner')).toHaveCount(0);
            await tab(page,'任务');await page.getByRole('button',{name:'重置',exact:true}).click();await expect(page.locator('.step-card.active')).toHaveCount(1);
            await page.getByRole('button',{name:'自动播放',exact:true}).click();await expect(page.getByRole('button',{name:'暂停',exact:true})).toBeVisible();
            await page.screenshot({path:info.outputPath(`round-${String(round+1).padStart(2,'0')}.png`),fullPage:true});
            await exit();samples.push({round:round+1,scenarioId:entry.id,resources:await resources(page,cdp)});
        }
        expect(samples).toHaveLength(20);expect(errors).toEqual([]);
        const last=samples[samples.length-1].resources;
        expect(last.documents).toBeLessThanOrEqual(baseline.documents);expect(last.jsEventListeners).toBeLessThanOrEqual(baseline.jsEventListeners);
        const nodes=samples.slice(5).map(sample=>sample.resources.nodes);expect(Math.max(...nodes)-Math.min(...nodes)).toBeLessThan(30); // Existing DOM-retention threshold, unchanged.
        expect(frames?.p95FrameMs,'缺前台样本不能当性能通过').not.toBeNull();expect(frames?.p95ComparedMs).toBeLessThanOrEqual(33.3);expect(feedbackMs).toBeLessThanOrEqual(200);
    } finally {
        const report={browserVersion:browser.version(),environment,baseline:baseline??null,samples,errors,frames:frames??null,feedbackMs:feedbackMs??null,feedbackMethod:'browser click-to-visible confirmation MutationObserver/performance.now',budgets:{p95FrameMs:33.3,feedbackMs:200},limitations:['JS heap recorded without invented universal heap budget','WebGL geometry/material/texture counts not exposed by this sampler','old core scheduler/subscription counts not inferred from DOM','this script requires actual browser execution; list/type/lint are not performance evidence']};
        const reportPath=info.outputPath('wf30-spa-resources.json');writeFileSync(reportPath,JSON.stringify(report,null,2));await info.attach('wf30-spa-resources',{path:reportPath,contentType:'application/json'});
        await cdp.detach();
    }
});


/** A failing action still leaves its raw sample/error attachment; no budget is raised on failure. */
async function sampledScene(page: Page, info: TestInfo, label: string, action: () => Promise<void>, verifyEndpoint?:()=>Promise<void>) {
    await waitForSceneReady(page);
    const profiler=process.env.WF30_CPU_PROFILE ? await page.context().newCDPSession(page):null;
    if(profiler){await profiler.send('Profiler.enable');await profiler.send('Profiler.start');}
    const environment=await page.evaluate(()=>({visibility:document.visibilityState,width:innerWidth,height:innerHeight,dpr:devicePixelRatio,userAgent:navigator.userAgent}));
    const frames=foregroundFrames(page);let actionError:unknown;
    try { await action(); } catch(error) { actionError=error; }
    let samplingError:unknown;const sample=await frames.catch(error=>{samplingError=error;return null;});
    if(profiler){const profile=await profiler.send('Profiler.stop');writeFileSync(info.outputPath(`${label}.cpuprofile`),JSON.stringify(profile.profile));await profiler.detach();}
    // Endpoint assertions still run against real visible state. Keep Playwright's
    // repeated role/visibility queries outside the frame-sampling window.
    if(actionError===undefined&&verifyEndpoint)try{await verifyEndpoint();}catch(error){actionError=error;}
    const reportPath=info.outputPath(`${label}-frames.json`);writeFileSync(reportPath,JSON.stringify({label,environment,actionCompleted:actionError===undefined,actionError:actionError===undefined?null:String(actionError),samplingError:samplingError===undefined?null:String(samplingError),sample,budgetP95Ms:33.3},null,2));await info.attach(label,{path:reportPath,contentType:'application/json'});
    if(actionError!==undefined)throw actionError;if(samplingError!==undefined)throw samplingError;
    expect(sample?.p95FrameMs).not.toBeNull();expect(sample?.p95ComparedMs).toBeLessThanOrEqual(33.3);
    await page.screenshot({path:info.outputPath(`${label}.png`),fullPage:true});
}
async function measureBusFeedback(button: Locator, target: Locator): Promise<() => Promise<{ackMs:number;physicalMs:number}>> {
    const handle=await button.elementHandle();
    if(!handle)throw new Error('供电切换控件缺失');
    await target.evaluate((node,trigger)=>{
        const promise=new Promise<{ackMs:number;physicalMs:number}>((resolve,reject)=>{
            let observer:MutationObserver|undefined,ackMs:number|undefined;
            const cleanup=()=>{observer?.disconnect();document.removeEventListener('click',clicked,true);clearTimeout(timer);};
            const clicked=(event:Event)=>{
                if(!trigger.contains(event.target as Node))return;
                const start=performance.now(),check=()=>{
                    const elapsed=performance.now()-start;
                    const current=document.querySelectorAll('.top-status-bar .compact-bus');
                    const physicalOff=Array.from(current).some(bus=>bus.textContent?.includes('BUS1')&&bus.classList.contains('off'));
                    if(ackMs===undefined&&((trigger.hasAttribute('disabled')&&trigger.textContent?.includes('旋转中'))||physicalOff))ackMs=elapsed;
                    if(physicalOff&&ackMs!==undefined){cleanup();resolve({ackMs,physicalMs:elapsed});}
                };
                observer=new MutationObserver(check);observer.observe(document.body,{attributes:true,childList:true,characterData:true,subtree:true});queueMicrotask(check);
            };
            const timer=setTimeout(()=>{cleanup();reject(new Error(`母线可见失压超过5秒；起始目标仍连接=${node.isConnected}`));},5000);document.addEventListener('click',clicked,true);
        });
        promise.catch(()=>{});Reflect.set(trigger,'__wfBusFeedback',promise);
    },handle);
    return async()=>{try{return await handle.evaluate(element=>Reflect.get(element,'__wfBusFeedback') as Promise<{ackMs:number;physicalMs:number}>);}finally{await handle.dispose();}};
}

test('WF30稳定浏览以外：可见分区控制引起镜头旋转的前台帧时间',async({page},info)=>{
    await openFiveTraining(page,'WF2_VIRTUAL_FIXED','practice');
    const zone=page.getByRole('combobox',{name:'分区视图',exact:true});await zone.selectOption('T1');await expect(zone).toHaveValue('T1');
    await sampledScene(page,info,'camera-preset-rotation',async()=>{
        await zone.selectOption('T2');await expect(zone).toHaveValue('T2');
        // Screenshots follow the sampling window; captureScreenshot otherwise stalls the measured compositor.
        await zone.selectOption('T3');await expect(zone).toHaveValue('T3');await expect(page.locator('canvas')).toHaveCount(1);
    });
    await info.attach('rotation-scope',{body:'Camera yaw changes through the visible zone selector; no blind Canvas drag and no claim of continuous manual orbit coverage.',contentType:'text/plain'});
});

test('WF30机构操作：正式地刀动作期间前台帧时间和可见提交反馈',async({page},info)=>{
    test.setTimeout(240_000);const scenario=await openFiveTraining(page,'WF1_VIRTUAL_TRUCK','practice');
    await performVisibleCourse(page,scenario,info,action=>action.type==='EARTHING_HANDLE_INSERT');
    const prepared=await prepareConfiguredControl(page,scenario,action=>action.type==='EARTHING_CLOSE');
    if(prepared.input.kind!=='COMMAND')throw new Error('缺少正式地刀命令');
    await selectSafety(page,prepared.deviceId);const button=await safetyButton(page,prepared.input.action);await expect(button).toBeEnabled();
    const feedback=await measureVisibleFeedback(button);let feedbackMs:number|undefined;
    await sampledScene(page,info,'earthing-mechanism',async()=>{
        await button.click();feedbackMs=await feedback();
        writeFileSync(info.outputPath('earthing-feedback.json'),JSON.stringify({feedbackMs,budgetMs:200},null,2));
    },async()=>{await expect(page.getByRole('region',{name:'五防联锁',exact:true})).toContainText('当前接地：合位');});
    await info.attach('earthing-feedback',{body:JSON.stringify({feedbackMs,budgetMs:200,meaning:'click to command acknowledgement; physical teaching motion duration is separate'}),contentType:'application/json'});
    expect(feedbackMs).toBeLessThanOrEqual(200);
    const {report}=await captureFiveReport(page,info,'earthing-mechanism-final');expect(report.snapshot.state.safety?.enabled&&report.snapshot.state.safety.earthingDevices['earthing-cart'].position).toBe('CLOSED');
});

test('WF30区域供电切换：实际母联断开与BUS1失压的前台帧/反馈',async({page},info)=>{
    test.setTimeout(300_000);const scenario=await openFiveTraining(page,'WF4_BACKFEED','practice');
    await performVisibleCourse(page,scenario,info,action=>action.type==='VOLTAGE_TOOL_POSTCHECK');
    await prepareConfiguredControl(page,scenario,action=>action.type==='SWITCH_OPEN'&&action.switchId==='2AA5');
    const inspector=await selectDevice(page,'2AA5'),button=inspector.getByRole('button',{name:/旋转至 OFF|^断开开关$/});
    const bus=page.locator('.top-status-bar .compact-bus').filter({hasText:'BUS1'});await expect(bus).toHaveClass(/\bon\b/);await expect(button).toBeEnabled();
    const feedback=await measureBusFeedback(button,bus);let measured:{ackMs:number;physicalMs:number}|undefined;
    await sampledScene(page,info,'tie-supply-switch',async()=>{await button.click();measured=await feedback();writeFileSync(info.outputPath('supply-feedback.json'),JSON.stringify({measured,feedbackBudgetMs:200,configuredTeachingCommitDelayMs:350},null,2));},async()=>{await expect(bus).toHaveClass(/\boff\b/);});
    const feedbackPath=info.outputPath('supply-feedback.json');writeFileSync(feedbackPath,JSON.stringify({measured,feedbackBudgetMs:200,configuredTeachingCommitDelayMs:350,meaning:'200ms applies to visible command acknowledgement; actual BUS1 off is separately required and timed after the declared 350ms teaching commit delay'},null,2));await info.attach('supply-feedback',{path:feedbackPath,contentType:'application/json'});expect(measured?.ackMs).toBeLessThanOrEqual(200);
    const {report}=await captureFiveReport(page,info,'supply-switch-final');expect(report.snapshot.state.switches['2AA5'].contact).toBe('OPEN');expect(report.snapshot.state.nodes.BUS1.energized).toBe(false);
});
