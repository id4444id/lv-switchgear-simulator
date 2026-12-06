/** Visible, actually drawn Canvas contracts. No private R3F handles, mesh-count or camera-trajectory claims. */
import {test,expect,type Page,type TestInfo} from '@playwright/test';
import {writeFileSync} from 'node:fs';
import {openTraining,selectDevice} from './helpers/training';

type BrowserErrors={pageErrors:string[];consoleErrors:string[];fatalConsoleMessages:string[]};
const observedErrors=new WeakMap<Page,BrowserErrors>();
const fatalMessage=/TypeError|ReferenceError|Uncaught|WebGL.*(?:error|fail|lost)|THREE.*(?:error|fail)|Shader Error|CONTEXT_LOST_WEBGL/i;
async function drawnScene(page:Page){
 const scene=page.locator('.scene-viewport');await expect(scene,'必须存在真实场景容器').toHaveCount(1);await expect(scene).toBeVisible();
 const canvas=scene.locator('canvas');await expect(canvas,'不能以缺少Canvas作为跳过理由').toHaveCount(1);await expect(canvas).toBeVisible();
 await expect(canvas).toHaveAttribute('data-scene-renderer-ready','true',{timeout:30000});
 await expect.poll(async()=>Number(await canvas.getAttribute('data-scene-first-draw-calls')),{timeout:30000,message:'必须由Three生产者报告真实首次绘制调用'}).toBeGreaterThan(0);
 const box=await canvas.boundingBox();if(!box)throw Error('真实已绘制Canvas缺少可见命中区域');expect(box.width).toBeGreaterThan(100);expect(box.height).toBeGreaterThan(100);
 return {scene,canvas,box};
}
async function producerMetadata(page:Page,info:TestInfo,label:string){
 const {canvas,box}=await drawnScene(page);
 // Metadata is published by the renderer that owns the context after a real draw. Do not request another context.
 const metadata=await canvas.evaluate(element=>{const canvas=element as HTMLCanvasElement;return{ready:canvas.dataset.sceneRendererReady,firstDrawCalls:Number(canvas.dataset.sceneFirstDrawCalls),renderer:canvas.dataset.sceneRenderer??'',antialias:canvas.dataset.sceneAntialias,pixelWidth:canvas.width,pixelHeight:canvas.height,visibility:document.visibilityState};});
 expect(metadata.ready).toBe('true');expect(metadata.firstDrawCalls).toBeGreaterThan(0);expect(metadata.pixelWidth).toBeGreaterThan(0);expect(metadata.pixelHeight).toBeGreaterThan(0);expect(metadata.antialias).toMatch(/^(true|false)$/);expect(metadata.visibility).toBe('visible');
 const file=info.outputPath(`${label}.json`);writeFileSync(file,JSON.stringify({...metadata,box,scope:'producer first draw and visible DOM; not a Three mesh count or full performance acceptance'},null,2));await info.attach(label,{path:file,contentType:'application/json'});return metadata;
}

test.describe('3D 组件测试',()=>{
 test.describe.configure({timeout:60000});
 test.beforeEach(async({page})=>{
  const errors:BrowserErrors={pageErrors:[],consoleErrors:[],fatalConsoleMessages:[]};observedErrors.set(page,errors);
  page.on('pageerror',error=>errors.pageErrors.push(error.message));
  page.on('console',message=>{const text=message.text();if(message.type()==='error')errors.consoleErrors.push(text);if(fatalMessage.test(text))errors.fatalConsoleMessages.push(text);});
  await openTraining(page,'S1_T1_MAINT_TO_T2','practice');await drawnScene(page);
 });
 test.afterEach(async({page},info)=>{
  const errors=observedErrors.get(page);expect(errors,'每项均必须安装实际浏览器错误监听').toBeDefined();
  const file=info.outputPath('browser-errors.json');writeFileSync(file,JSON.stringify(errors,null,2));await info.attach('browser-errors',{path:file,contentType:'application/json'});
  expect(errors!.pageErrors,'真实pageerror不能只打印后仍通过').toEqual([]);expect(errors!.consoleErrors,'实际console.error必须清空').toEqual([]);expect(errors!.fatalConsoleMessages,'WebGL/Three/shader/context致命消息不能忽略').toEqual([]);
 });

 test('3D Canvas 渲染检测',async({page},info)=>{
  await producerMetadata(page,info,'canvas-first-draw');await page.screenshot({path:info.outputPath('3d-canvas-test.png'),fullPage:false});
 });

 test('3D 场景元素存在性检测',async({page},info)=>{
  await producerMetadata(page,info,'scene-visible-elements');const {scene}=await drawnScene(page);
  // These are real rendered scene-anchor DOM observations, not invented access to a Three scene tree.
  for(const id of ['T1','T2','T3','T4']){const marker=scene.locator(`[data-observation-id="${id}"]`);await expect(marker).toHaveCount(1);await expect(marker.getByRole('button').first()).toBeVisible();await expect(marker).toHaveAttribute('data-observed-supply','SUPPLIED');}
  const picker=page.getByRole('combobox',{name:'选择操作设备',exact:true});await expect(picker.locator('option[value="1AA0"]')).toHaveCount(1);const inspector=await selectDevice(page,'1AA0');await expect(picker).toHaveValue('1AA0');await expect(inspector.locator('.inspector-heading')).toContainText('1AA0');
  await page.screenshot({path:info.outputPath('scene-elements-and-known-device.png'),fullPage:true});
 });

 test('3D 交互功能测试',async({page},info)=>{
  await producerMetadata(page,info,'interaction-first-draw');const {scene}=await drawnScene(page);await page.screenshot({path:info.outputPath('3d-before-selection.png')});
  const t1=scene.locator('[data-observation-id="T1"]'),t2=scene.locator('[data-observation-id="T2"]');
  await t1.getByRole('button').first().click();await expect(t1).toHaveClass(/\bselected\b/);await expect(t1.getByRole('button').first()).toHaveAttribute('aria-expanded','true');const detail1=scene.getByRole('region',{name:'1# 变压器区可观察详情',exact:true});await expect(detail1).toBeVisible();await expect(detail1).toContainText('观测节点：BUS1');await expect(detail1).toContainText('来源：T1');await expect(page.getByRole('complementary',{name:'设备操作面板',exact:true})).toHaveAttribute('data-device-id','1AA0');
  await t2.getByRole('button').first().click();await expect(t2).toHaveClass(/\bselected\b/);await expect(t1).not.toHaveClass(/\bselected\b/);await expect(detail1).toHaveCount(0);const detail2=scene.getByRole('region',{name:'2# 变压器区可观察详情',exact:true});await expect(detail2).toBeVisible();await expect(detail2).toContainText('观测节点：BUS2');await expect(detail2).toContainText('来源：T2');await expect(page.getByRole('complementary',{name:'设备操作面板',exact:true})).toHaveAttribute('data-device-id','2AA0');
  const inspector=await selectDevice(page,'1AA0');await expect(page.getByRole('combobox',{name:'选择操作设备',exact:true})).toHaveValue('1AA0');await expect(inspector.locator('.inspector-heading')).toContainText('当前设备 · 1AA0');await expect(detail2).toHaveCount(0);
  await page.screenshot({path:info.outputPath('3d-after-real-selection.png')});
  // Screenshots record two real selection states; there is no pixel assertion or camera-rotation claim.
 });

 test('控制台错误检测',async({page},info)=>{
  await producerMetadata(page,info,'console-check-first-draw');await page.waitForTimeout(5000);await drawnScene(page);
  // The shared afterEach asserts captured page errors, console errors and fatal warnings for all five cases.
  await page.screenshot({path:info.outputPath('console-observation.png'),fullPage:false});
 });

 test('3D 渲染性能测试',async({page},info)=>{
  await producerMetadata(page,info,'performance-first-draw');await drawnScene(page);
  const sample=await page.evaluate(()=>new Promise<{frames:number;elapsedMs:number;rafFps:number;visibility:string}>((resolve,reject)=>{if(document.visibilityState!=='visible')throw Error('FPS采样要求真实可见页面');let frames=0;const start=performance.now();const tick=(now:number)=>{if(document.visibilityState!=='visible'){reject(Error('FPS采样期间页面不可见'));return;}frames++;const elapsedMs=now-start;if(elapsedMs<1000)requestAnimationFrame(tick);else resolve({frames,elapsedMs,rafFps:frames*1000/elapsedMs,visibility:document.visibilityState});};requestAnimationFrame(tick);}));
  expect(sample.visibility).toBe('visible');expect(sample.elapsedMs).toBeGreaterThanOrEqual(1000);expect(sample.rafFps).toBeGreaterThan(20);
  const memory=await page.evaluate(()=>{const perf=performance as Performance&{memory?:{usedJSHeapSize:number;totalJSHeapSize:number}};return perf.memory?{available:true as const,usedJSHeapSize:perf.memory.usedJSHeapSize,totalJSHeapSize:perf.memory.totalJSHeapSize}:{available:false as const,reason:'performance.memory unavailable in this browser'};});
  if(memory.available){expect(Number.isFinite(memory.usedJSHeapSize)).toBe(true);expect(memory.usedJSHeapSize).toBeGreaterThanOrEqual(0);expect(memory.totalJSHeapSize).toBeGreaterThan(0);}
  const file=info.outputPath('visible-canvas-raf-sample.json');writeFileSync(file,JSON.stringify({sample,memory,scope:'visible browser RAF >20 after producer-confirmed first Canvas draw; not WF30 strict frame/feedback or resource-release acceptance'},null,2));await info.attach('visible-canvas-raf-sample',{path:file,contentType:'application/json'});await drawnScene(page);
 });
});
