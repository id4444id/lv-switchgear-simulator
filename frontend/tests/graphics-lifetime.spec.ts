/** Read-only browser API accounting; never reads or writes the electrical runtime. */
import {test,expect} from '@playwright/test';
import {writeFileSync} from 'node:fs';
import {allCatalog} from './helpers/training';

test('20轮实际Canvas退出后WebGL资源已删除或由真实上下文丢失释放',async({page,context},info)=>{
 test.setTimeout(180000);
 await page.addInitScript(()=>{
  type GL=WebGLRenderingContext|WebGL2RenderingContext;
  type Counts=Record<string,number>;
  const contexts:Array<{ref:WeakRef<GL>;created:Counts;deleted:Counts}>=[],owners=new WeakMap<GL,typeof contexts[number]>(),resources=new WeakMap<object,{kind:string;deleted:boolean}>();
  const wrapped=new WeakSet<(...args:unknown[])=>unknown>();
  const originalContext=HTMLCanvasElement.prototype.getContext;
  Reflect.set(HTMLCanvasElement.prototype,'getContext',function(this:HTMLCanvasElement,...args:unknown[]){
   const result=Reflect.apply(originalContext,this,args);
   if((result instanceof WebGLRenderingContext || result instanceof WebGL2RenderingContext)&&!owners.has(result)){
    const entry={ref:new WeakRef(result),created:{} as Counts,deleted:{} as Counts};owners.set(result,entry);contexts.push(entry);
   }
   return result;
  });
  for(const prototype of [WebGLRenderingContext.prototype,WebGL2RenderingContext.prototype])for(const kind of ['Buffer','Texture','Framebuffer','Renderbuffer','Program','Shader','VertexArray','Query','Sampler','TransformFeedback'])for(const operation of ['create','delete']){
   const method=operation+kind,original=Reflect.get(prototype,method) as (...args:unknown[])=>unknown;
   if(typeof original!=='function'||wrapped.has(original))continue;
   const wrapper=function(this:GL,...args:unknown[]){
    const result=Reflect.apply(original,this,args),entry=owners.get(this);
    if(entry&&operation==='create'&&result&&typeof result==='object'){entry.created[kind]=(entry.created[kind]??0)+1;resources.set(result,{kind,deleted:false});}
    if(entry&&operation==='delete'&&args[0]&&typeof args[0]==='object'){
     const resource=resources.get(args[0]);if(resource&&!resource.deleted){resource.deleted=true;entry.deleted[kind]=(entry.deleted[kind]??0)+1;}
    }
    return result;
   };wrapped.add(wrapper);Reflect.set(prototype,method,wrapper);
  }
  Reflect.set(window,'__readGraphicsLifetime',()=>contexts.map(entry=>{
   const gl=entry.ref.deref(),collected=!gl,contextLost=gl?.isContextLost()??false;
   return {created:entry.created,explicitlyDeleted:entry.deleted,collected,contextLost,effectiveLive:Object.fromEntries(Object.entries(entry.created).map(([kind,total])=>[kind,collected||contextLost?0:total-(entry.deleted[kind]??0)]))};
  }));
 });
 const cdp=await context.newCDPSession(page),samples=[];
 try{
  await page.goto('/');
  for(let round=0;round<20;round++){
   const id=['S1_T1_MAINT_TO_T2','WF2_VIRTUAL_FIXED','S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3','WF1_VIRTUAL_TRUCK'][round%4],entry=allCatalog.find(item=>item.id===id);
   if(!entry)throw new Error(`缺少场景${id}`);
   await page.locator('.scenario-card').filter({has:page.getByRole('heading',{name:entry.name,exact:true})}).getByRole('button',{name:'练习',exact:true}).click();
   await expect(page.getByLabel('选择操作设备',{exact:true})).toBeVisible();
   await expect(page.locator('canvas')).toHaveCount(1);
   await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
   await page.getByRole('link',{name:'← 返回',exact:true}).click();await expect(page.locator('.training-page, canvas')).toHaveCount(0);
   await page.waitForTimeout(600);await cdp.send('HeapProfiler.collectGarbage');
   const graphics=await page.evaluate(()=>{const read=Reflect.get(window,'__readGraphicsLifetime') as ()=>Array<{created:Record<string,number>;explicitlyDeleted:Record<string,number>;collected:boolean;contextLost:boolean;effectiveLive:Record<string,number>}>;return read();});
   samples.push({round:round+1,graphics});
   expect(Object.values(graphics.at(-1)?.created??{}).some(total=>total>0),'必须实际观察到资源创建').toBe(true);
   expect(graphics.flatMap(entry=>Object.values(entry.effectiveLive)).every(count=>count===0),'退出后仍存活的GPU资源').toBe(true);
  }
 }finally{
  writeFileSync(info.outputPath('graphics-lifetime.json'),JSON.stringify({method:'WebGL public create/delete APIs plus weak context references and actual isContextLost; context loss releases all remaining allocations, distinct from explicit deletion. No frame timings inferred.',samples},null,2));await cdp.detach();
 }
});
