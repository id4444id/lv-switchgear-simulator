import fs from 'fs';
import {ConfigLoader} from '../config/ConfigLoader';
import {serviceMapForDiagnosticScenario} from '../config/virtualServiceOverrides';
import {adaptConfigProvider,bundleProvider} from '../config/ConfigProvider';
import type {ServiceMapConfig} from '../engine/ServiceEngine';
import type {Scenario} from '../types';
const loader=new ConfigLoader('./config-data');
function base(){const b=loader.loadBundle('DX03_RESET');b.scenario=JSON.parse(fs.readFileSync('./config-data/scenario_DX02_BRANCH_OPEN.json','utf8'));b.serviceMap=serviceMapForDiagnosticScenario(b.scenario,loader.loadServiceMap() as ServiceMapConfig,b.topology);return b;}
test('explicit same-bus feeder override clones only mapping and preserves primary/backup/recovery; Node/provider assemble identical facts',()=>{
 const bundle=base(),raw=loader.loadServiceMap() as ServiceMapConfig;
 const before=structuredClone(raw),map=serviceMapForDiagnosticScenario(bundle.scenario,raw,bundle.topology)!;
 expect(raw).toEqual(before);const old=raw.branches.find(b=>b.id==='BR_LIGHT_1')!,changed=map.branches.find(b=>b.id==='BR_LIGHT_1')!;
 expect(changed).toMatchObject({busId:old.busId,switchId:'VBR_1AA4',directConnected:false,recovery:old.recovery});expect(changed.backup).toEqual(old.backup);
 expect(bundle.serviceMap).toEqual(map);expect(adaptConfigProvider({loadTopology:()=>bundle.topology,loadRules:()=>bundle.rules,loadScenario:()=>bundle.scenario,loadServiceMap:()=>raw,loadDiagnostics:()=>bundle.diagnostics!,loadDeviceProfiles:()=>loader.loadDeviceProfiles(bundle.topology)}).loadBundle(bundle.scenario.id).serviceMap).toEqual(map);
 const elevator={...bundle.scenario,diagnostics:{...bundle.scenario.diagnostics!,virtualServiceOverrides:[{serviceId:'BR_ELEV_1',switchId:'VBR_1AA4'}]}} as Scenario;
 const e=serviceMapForDiagnosticScenario(elevator,raw,bundle.topology)!.branches.find(b=>b.id==='BR_ELEV_1')!;expect(e.backup).toEqual(raw.branches.find(b=>b.id===e.id)!.backup);expect(e.recovery).toEqual(raw.branches.find(b=>b.id===e.id)!.recovery);
});
test('undeclared, wrong bus, duplicate and recovery mutation service overrides refuse',()=>{
 const b=base(),raw=loader.loadServiceMap() as ServiceMapConfig;
 for(const overrides of [[{serviceId:'BR_LIGHT_1',switchId:'VBR_3AA4'}],[{serviceId:'BR_LIGHT_1',switchId:'VBR_1AA4'},{serviceId:'BR_LIGHT_1',switchId:'VBR_1AA4'}],[{serviceId:'BR_LIGHT_1',switchId:'VBR_1AA4',recovery:{delayMs:0}}]]){const s=structuredClone(b.scenario);s.diagnostics!.virtualServiceOverrides=overrides;expect(()=>serviceMapForDiagnosticScenario(s,raw,b.topology)).toThrow();}
 const real=structuredClone(b.scenario);real.diagnostics!.virtualTeaching=false;expect(()=>serviceMapForDiagnosticScenario(real,raw,b.topology)).toThrow();
});
