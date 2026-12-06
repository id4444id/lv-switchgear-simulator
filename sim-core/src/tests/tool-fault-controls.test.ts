import {ConfigLoader} from '../config/ConfigLoader';
import {loadFrontendPure} from './helpers/loadFrontendPure';
test('两工具同kind教员控制拒绝歧义/未知目标，指定spare注入清场不改变old工具',async()=>{
 const bundle=new ConfigLoader('./config-data').loadBundle('DX08');
 const provider={shared:bundle,catalog:{scenarios:[{id:bundle.scenario.id,modeOptions:{demo:true,practice:true,exam:false}}]},preloadScenario:async()=>bundle};
 const {SimBridge}=loadFrontendPure('bridge/SimBridge.ts',{'lv-switchgear-sim-core':require('../browser'),'./configProvider':{BrowserConfigProvider:{create:async()=>provider}}});
 const bridge=new SimBridge();try{await bridge.initialize();await bridge.loadScenario('DX08','practice');
 const controls=bridge.getTeachingSafetyFaultControls('1AA0').filter((c:any)=>c.kind==='VOLTAGE_TOOL_FAILURE');expect(controls.map((c:any)=>c.targetId).sort()).toEqual(['voltage-tool-shared','voltage-tool-spare']);
 const before=bridge.getState().safety;expect(bridge.injectTeachingSafetyFault('1AA0','VOLTAGE_TOOL_FAILURE').success).toBe(false);expect(bridge.injectTeachingSafetyFault('1AA0','VOLTAGE_TOOL_FAILURE','missing').success).toBe(false);expect(bridge.clearTeachingSafetyFault('1AA0','VOLTAGE_TOOL_FAILURE').success).toBe(false);expect(bridge.getState().safety).toEqual(before);
 expect(bridge.injectTeachingSafetyFault('1AA0','VOLTAGE_TOOL_FAILURE','voltage-tool-spare').success).toBe(true);expect(bridge.getState().safety.voltageTools['voltage-tool-spare'].condition).toBe('FAULTED');expect(bridge.getState().safety.voltageTools['voltage-tool-shared']).toEqual(before.voltageTools['voltage-tool-shared']);
 expect(bridge.clearTeachingSafetyFault('1AA0','VOLTAGE_TOOL_FAILURE','voltage-tool-spare').success).toBe(true);expect(bridge.getState().safety.voltageTools['voltage-tool-spare'].condition).toBe('SERVICEABLE');expect(bridge.getState().safety.voltageTools['voltage-tool-shared']).toEqual(before.voltageTools['voltage-tool-shared']);
 }finally{bridge.stopScenario();}
});
