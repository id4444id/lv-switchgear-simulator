import { test, expect } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { tab, openTraining, selectDevice, downloadReport } from './helpers/training';
import { openFiveTraining, selectSafety, safetyButton, performVisibleCourse, captureFiveReport, enabledSafety } from './helpers/fivePrevention';

test('部分地线连接后切柜和Esc保持已提交端，真实下载再导入仍保留同一事实',async({page},info)=>{
    test.setTimeout(180_000);
    const scenario=await openFiveTraining(page,'WF2_VIRTUAL_FIXED','practice');
    await performVisibleCourse(page,scenario,info,action=>action.type==='PORTABLE_EARTH_PHASE_CONNECT'&&action.phase==='L1');
    const {report:partial,file}=await captureFiveReport(page,info,'partial-ground');
    const kit=enabledSafety(partial).portableEarths['portable-earth-shared'];expect(kit.groundEnd).toBe('CONNECTED');expect(kit.conductors.L1?.state).toBe('CONNECTED');
    expect(kit.conductors.L2?.state).toBe('DISCONNECTED');
    await selectSafety(page,'cabinet-cart');await page.keyboard.press('Escape');
    await selectSafety(page,'cabinet-fixed');
    await expect(page.getByRole('region',{name:'验电与接地教学工具运行状态',exact:true})).toContainText('L1：已连接');
    await tab(page,'工具');await page.getByLabel('导入完整恢复 / 审查 JSON').setInputFiles(file);
    await expect(page.locator('.session-pause-banner')).toBeVisible();
    const {report:restored}=await captureFiveReport(page,info,'restored-partial-ground');expect(enabledSafety(restored).portableEarths).toEqual(enabledSafety(partial).portableEarths);
    await expect(page.getByRole('button',{name:'继续会话',exact:true})).toBeVisible();
    await page.screenshot({path:info.outputPath('restored-partial.png'),fullPage:true});
});

test('键盘只触发聚焦的正式按钮，选柜不产生验电记录，工具与门状态均从核心显示',async({page},info)=>{
    await openFiveTraining(page,'WF2_VIRTUAL_FIXED','practice');const panel=await selectSafety(page,'cabinet-fixed');
    await expect(panel).toContainText('尚无验电记录');await expect(panel).toContainText('残余储能');
    const button=await safetyButton(page,{type:'VERIFY_DEVICE',deviceId:'cabinet-fixed'});await button.focus();await expect(button).toBeFocused();await page.keyboard.press('Enter');
    const {report}=await captureFiveReport(page,info,'keyboard-verification');
    expect(Object.values(enabledSafety(report).verifications).some(record=>record.deviceId==='cabinet-fixed')).toBe(true);
    expect(Object.keys(enabledSafety(report).voltageTests)).toHaveLength(0);
});


test.describe('连续指针取消保留已提交档位',()=>{
    test.use({hasTouch:true});
    for(const secondFinger of [false,true])test(secondFinger?'双指原生触控只让主指转动，取消不偷偷到档':'可见摇柄slider小行程后原生touchCancel清理手势，不偷偷到档',async({page,context},info)=>{
        const nativeEvents: Array<{type:string;pointerId?:number;isPrimary?:boolean;x?:number;touches?:Array<{id:number}>;changed?:Array<{id:number}>}> = [];
        page.on('console',message=>{
            const text=message.text();
            if(text.startsWith('NATIVETOUCH '))nativeEvents.push(JSON.parse(text.slice('NATIVETOUCH '.length)));
        });
        // Observe browser-dispatched events only; never synthesize PointerEvents or alter engine facts.
        await page.addInitScript(()=>{
            for(const type of ['pointerdown','pointermove','pointerup','pointercancel','lostpointercapture','touchstart','touchmove','touchend','touchcancel']) window.addEventListener(type,event=>{
                const pad=(event.target as Element)?.closest?.('.racking-drag-pad');
                if(!pad)return;
                const touches=(items:TouchList|undefined)=>items?Array.from(items,t=>({id:t.identifier,x:t.clientX,y:t.clientY})):undefined;
                const pointer=event as PointerEvent,touch=event as TouchEvent;
                console.log('NATIVETOUCH',JSON.stringify({type,pointerId:pointer.pointerId,isPrimary:pointer.isPrimary,x:pointer.clientX,touches:touches(touch.touches),changed:touches(touch.changedTouches),value:pad.getAttribute('aria-valuenow')}));
            },true);
        });
        await openTraining(page,'S1_T1_MAINT_TO_T2','practice');const inspector=await selectDevice(page,'1AA0');
        await inspector.getByRole('button',{name:/Push OFF/}).click();await inspector.getByRole('button',{name:/进入第一视角操作/}).click();
        const console=page.getByRole('complementary',{name:'柜前参数与操作',exact:true});
        await console.getByRole('button',{name:'展开教学柜门，开始操作',exact:true}).click();
        await page.getByRole('combobox',{name:'部件特写',exact:true}).selectOption('rack');
        const controls=page.getByLabel('精细抽架操作',{exact:true});
        await controls.getByRole('button',{name:'插入摇柄',exact:true}).click();await expect(controls.getByRole('button',{name:'啮合摇柄',exact:true})).toBeEnabled();
        await controls.getByRole('button',{name:'啮合摇柄',exact:true}).click();await controls.getByRole('button',{name:'按下位置释放',exact:true}).click();
        const pad=controls.getByRole('slider',{name:'摇柄连续转动手势',exact:true});await pad.scrollIntoViewIfNeeded();await expect(pad).toHaveAttribute('aria-disabled','false');
        const box=await pad.boundingBox();if(!box)throw new Error('可见slider无命中区域');
        if(!secondFinger)await page.screenshot({path:info.outputPath('rack-fixed-labels-before.png'),fullPage:true});
        const cdp=await context.newCDPSession(page),x=box.x+box.width/2,y=box.y+box.height/2;
        try{
            await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y,id:1}]});
            await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x-1,y,id:1}]});
            await expect.poll(async()=>Math.abs(Number(await pad.getAttribute('aria-valuenow')))).toBeGreaterThan(0);
            expect(Math.abs(Number(await pad.getAttribute('aria-valuenow')))).toBeLessThan(Number(await pad.getAttribute('aria-valuemax')));
            if(!secondFinger)await page.screenshot({path:info.outputPath('rack-fixed-labels-during.png'),fullPage:true});
            if(secondFinger){
                const primary=Number(await pad.getAttribute('aria-valuenow'));
                await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:x-1,y,id:1},{x:x+20,y,id:2}]});
                await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x-1,y,id:1},{x:x+30,y,id:2}]});
                await expect(pad).toHaveAttribute('aria-valuenow',String(primary));
                const primaryPointer=nativeEvents.find(event=>event.type==='pointerdown'&&event.isPrimary)?.pointerId;
                const secondaryPointer=nativeEvents.find(event=>event.type==='pointerdown'&&event.isPrimary===false)?.pointerId;
                expect(primaryPointer).toBeDefined();expect(secondaryPointer).toBeDefined();expect(secondaryPointer).not.toBe(primaryPointer);
                // Chrome dispatches touchEnd for the listed point, not for the omitted point.
                // Release finger 2, then prove finger 1 remains active in real native events.
                await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[{x:x+30,y,id:2}]});
                await expect.poll(()=>nativeEvents.find(event=>event.type==='touchend')?.changed?.map(touch=>touch.id)).toEqual([2]);
                expect(nativeEvents.find(event=>event.type==='touchend')?.touches?.map(touch=>touch.id)).toEqual([1]);
                expect(nativeEvents.filter(event=>event.type==='pointerup').map(event=>event.pointerId)).toEqual([secondaryPointer]);
                expect(nativeEvents.some(event=>event.type==='pointercancel'&&event.pointerId===primaryPointer)).toBe(false);
                await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x-2,y,id:1}]});
                await expect.poll(async()=>Math.abs(Number(await pad.getAttribute('aria-valuenow')))).toBeGreaterThan(Math.abs(primary));
            }
            await cdp.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]});
            await expect(pad).toHaveAttribute('aria-valuenow','0');
            const report=await downloadReport(page,info,'pointer-cancelled');
            expect(report.snapshot.state.breakers['1AA0'].pos).toBe('CONNECTED');expect(report.snapshot.state.cabinets?.['1AA0'].racking.rotationDeg).toBe(0);
            expect(report.snapshot.operationLog?.some(entry=>entry.action.type==='CABINET_CONTROL'&&entry.action.payload.operation==='RACK_ABORT')).toBe(true);
            if(!secondFinger)await page.screenshot({path:info.outputPath('rack-fixed-labels-after-cancel.png'),fullPage:true});
            await page.screenshot({path:info.outputPath('pointer-cancelled.png'),fullPage:true});
        }finally{const trace=info.outputPath('native-touch-events.json');writeFileSync(trace,JSON.stringify(nativeEvents,null,2));await info.attach('native-touch-events',{path:trace,contentType:'application/json'});await cdp.detach();}
    });
});
