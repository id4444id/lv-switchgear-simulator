/** Known blocked previews remain previews, never invented actual rejection/incident records. */
import { test, expect } from '@playwright/test';
import { tab } from './helpers/training';
import { openFiveTraining, selectSafety, safetyButton, captureFiveReport, enabledSafety, performVisibleCourse, configuredControl } from './helpers/fivePrevention';

test('带负荷隔离、带电接地与隔室进入的不可用原因可见，预检不改变事实也不冒记实际事故',async({page},info)=>{
    await openFiveTraining(page,'WF1_VIRTUAL_TRUCK','practice');await selectSafety(page,'cabinet-cart');
    const {report:before}=await captureFiveReport(page,info,'preview-before');
    for(const action of [{type:'ISOLATION_OPEN',isolationDeviceId:'isolation-cart'},{type:'EARTHING_CLOSE',earthingDeviceId:'earthing-cart'},{type:'COMPARTMENT_ENTER',compartmentId:'compartment-cart'}] as const){
        await selectSafety(page,'cabinet-cart');const button=await safetyButton(page,action);
        await expect(button).toBeDisabled();await expect(button.locator('..')).toContainText(/未知|缺少|不满足|禁止|拒绝|未|闭锁/);
        await button.locator('..').getByRole('button',{name:/选择并预演/}).click();
        await expect(page.getByRole('region',{name:'选择动作的只读预演',exact:true})).toBeVisible();
        await expect(page.getByRole('region',{name:'五防安全区域与路径',exact:true})).toContainText(/候选预检|尚无候选投影/);
    }
    const {report:after}=await captureFiveReport(page,info,'preview-after');
    expect(enabledSafety(after)).toEqual(enabledSafety(before));
    expect(after.safety?.coverage).toBe('TEACHING_SCOPE');
    if(before.safety?.coverage!=='TEACHING_SCOPE'||after.safety?.coverage!=='TEACHING_SCOPE')throw new Error('报告覆盖结构不符');
    expect(after.safety.rejectedAttempts).toEqual(before.safety.rejectedAttempts);expect(after.safety.actualIncidents).toEqual(before.safety.actualIncidents);
    await page.screenshot({path:info.outputPath('blocked-preview.png'),fullPage:true});
});

test('选择另一柜核对只能改变该柜证据，不把选择行为或错误对象自动授权',async({page},info)=>{
    await openFiveTraining(page,'WF1_VIRTUAL_TRUCK','practice');await selectSafety(page,'cabinet-fixed');
    const {report:before}=await captureFiveReport(page,info,'wrong-object-before');
    expect(Object.values(enabledSafety(before).verifications)).toEqual([]);
    await selectSafety(page,'cabinet-fixed');const verify=await safetyButton(page,{type:'VERIFY_DEVICE',deviceId:'cabinet-fixed'});await expect(verify).toBeEnabled();await verify.click();
    const {report:after}=await captureFiveReport(page,info,'wrong-object-after');
    expect(Object.values(enabledSafety(after).verifications).some(record=>record.deviceId==='cabinet-cart')).toBe(false);
    expect(Object.values(enabledSafety(after).permits)).toEqual([]);
    await tab(page,'任务');await expect(page.locator('.step-card.completed')).toHaveCount(0);
});

test('接地后相关送电入口保持闭锁且先显示原因，错误点击不使接地消失',async({page},info)=>{
    test.setTimeout(180000);
    const scenario=await openFiveTraining(page,'WF2_VIRTUAL_FIXED','practice');
    await performVisibleCourse(page,scenario,info,action=>action.type==='PORTABLE_EARTH_PHASE_CONNECT'&&action.phase==='L1');
    const {report:before}=await captureFiveReport(page,info,'grounded-before-close');
    const ground=enabledSafety(before).portableEarths['portable-earth-shared'];expect(ground.conductors.L1?.state).toBe('CONNECTED');
    const picker=page.getByRole('combobox',{name:'选择操作设备',exact:true});await picker.selectOption('2AA0');
    const inspector=page.getByRole('complementary',{name:'设备操作面板',exact:true});const close=inspector.getByRole('button',{name:/Push ON/});
    await expect(close).toHaveClass(/\bdisabled\b/);await expect(close).toHaveAttribute('title',/.+/);await close.click();
    const {report:after}=await captureFiveReport(page,info,'grounded-after-close');
    expect(after.snapshot.state.breakers['2AA0'].contact).toBe('OPEN');expect(enabledSafety(after).portableEarths).toEqual(enabledSafety(before).portableEarths);
});


test('验电后母联开合使旧证据失效，恢复相同表面供电不自动复活',async({page},info)=>{
    test.setTimeout(300_000);
    const scenario=await openFiveTraining(page,'WF4_BACKFEED','practice');
    await performVisibleCourse(page,scenario,info,action=>action.type==='VOLTAGE_TOOL_POSTCHECK');
    const {report:before}=await captureFiveReport(page,info,'voltage-before-tie-change');
    const records=Object.values(enabledSafety(before).voltageTests).filter(record=>record.status==='VALID');expect(records.length).toBeGreaterThan(0);
    await configuredControl(page,scenario,action=>action.type==='SWITCH_OPEN'&&action.switchId==='2AA5');
    const {report:opened}=await captureFiveReport(page,info,'voltage-tie-open');expect(opened.snapshot.state.switches['2AA5'].contact).toBe('OPEN');
    for(const record of records){expect(enabledSafety(opened).voltageTests[record.id]).toBeTruthy();expect(enabledSafety(opened).voltageTests[record.id].status).not.toBe('VALID');}
    await configuredControl(page,scenario,action=>action.type==='SWITCH_CLOSE'&&action.switchId==='2AA5');
    const {report:restored}=await captureFiveReport(page,info,'voltage-tie-returned');expect(restored.snapshot.state.switches['2AA5'].contact).toBe('CLOSED');
    for(const record of records)expect(enabledSafety(restored).voltageTests[record.id].status).not.toBe('VALID');
    await page.screenshot({path:info.outputPath('tie-returned-stale-evidence.png'),fullPage:true});
});

test('门开且隔离有效时上游来电仍记录真实事实，门与接地不因教员事件消失',async({page},info)=>{
    test.setTimeout(240_000);
    const scenario=await openFiveTraining(page,'WF2_VIRTUAL_FIXED','practice');
    await performVisibleCourse(page,scenario,info,action=>action.type==='COMPARTMENT_OPEN');
    const panel=await selectSafety(page,'cabinet-fixed');await expect(panel).toContainText('门打开');
    const {report:before}=await captureFiveReport(page,info,'open-door-before-supply');
    await page.getByRole('button',{name:'模拟双路失电',exact:true}).click();
    const {report:lost}=await captureFiveReport(page,info,'open-door-supply-lost');expect(lost.snapshot.state.sources).toMatchObject({utilityA_ok:false,utilityB_ok:false});
    await page.getByRole('button',{name:'恢复市电',exact:true}).click();
    const {report:after}=await captureFiveReport(page,info,'open-door-supply-returned');expect(after.snapshot.state.sources).toMatchObject({utilityA_ok:true,utilityB_ok:true});
    expect(enabledSafety(after).compartments['compartment-fixed'].door).toBe('OPEN');expect(enabledSafety(after).portableEarths).toEqual(enabledSafety(before).portableEarths);
    expect(after.snapshot.events?.some(record=>record.operator==='SYSTEM'&&record.event.kind==='COMMAND'&&record.event.action.type==='SOURCE_CHANGE'&&record.event.action.payload.utilityB_ok===true)).toBe(true);
    await selectSafety(page,'cabinet-fixed');await expect(page.getByRole('article',{name:'区域region-fixed-line',exact:true})).toContainText('带电（模型事实）');
    await expect(page.getByRole('article',{name:'区域region-fixed-work',exact:true})).toContainText('模型未检出供电');
    if(after.safety?.coverage!=='TEACHING_SCOPE')throw new Error('报告未包含正式五防范围');
    expect(after.safety.actualIncidents).toEqual(enabledSafety(after).incidents); // No invented live-access incident behind a still-open isolation boundary.
    await page.screenshot({path:info.outputPath('door-open-upstream-live.png'),fullPage:true});
});
