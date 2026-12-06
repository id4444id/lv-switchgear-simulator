import { safetyFixture } from './fixtures/fivePrevention';
import { queryDiagnosticPermission } from '../engine/DiagnosticPermissionEngine';
function fixture(){
 const f=safetyFixture(),device=f.definition.devices[0];
 f.state.breakers[device.mainSwitchId].contact='OPEN';
 for(const fact of Object.values(f.safety.compartments)){fact.door='CLOSED';fact.locked=true;fact.occupantIds=[];}
 for(const fact of Object.values(f.safety.earthingDevices)){fact.position='OPEN';fact.auxiliaryPosition='OPEN';fact.handle='STOWED';fact.handleOwnerId=null;delete fact.motion;}
 for(const fact of Object.values(f.safety.portableEarths)){fact.groundEnd='DISCONNECTED';fact.conductors={L1:{state:'DISCONNECTED'},L2:{state:'DISCONNECTED'},L3:{state:'DISCONNECTED'}};fact.ownerId=null;fact.workId=null;}
 for(const fact of Object.values(f.safety.voltageTools)){fact.ownerId=null;fact.regionId=null;}
 f.safety.pendingTasks=[];
 // Unproven and contradictory isolation remains unsafe to access, but can be stopped.
 const isolation=f.safety.isolationDevices[device.isolationDeviceIds[0]];isolation.position='CLOSED';isolation.auxiliaryPosition='UNKNOWN';
 return {...f,device,query:()=>queryDiagnosticPermission({...f,targetId:device.mainSwitchId})};
}
test('safe stop preserves unknown isolation; no access or dead voltage assertion is granted',()=>{const f=fixture(),before=structuredClone(f.state);expect(f.query()).toMatchObject({safeStop:true,isolated:false,access:false});expect(f.state).toEqual(before);});
test.each(['main-closed','door-open','door-unknown','unlocked','occupied','earth-closed','earth-feedback-unknown','handle-held','portable-connected','portable-unknown','tool-held','pending'] as const)('%s prevents safe stop',reason=>{
 const f=fixture(),door=Object.values(f.safety.compartments)[0],earth=Object.values(f.safety.earthingDevices)[0];
 if(reason==='main-closed')f.state.breakers[f.device.mainSwitchId].contact='CLOSED';
 if(reason==='door-open')door.door='OPEN';if(reason==='door-unknown')door.door='UNKNOWN';if(reason==='unlocked')door.locked=false;if(reason==='occupied')door.occupantIds=['trainee'];
 if(reason==='earth-closed')earth.position='CLOSED';if(reason==='earth-feedback-unknown')earth.auxiliaryPosition='UNKNOWN';if(reason==='handle-held'){earth.handle='INSERTED';earth.handleOwnerId='trainee';}
 if(reason==='portable-connected'||reason==='portable-unknown'){const portable=Object.values(f.safety.portableEarths)[0];portable.groundEnd=reason==='portable-connected'?'CONNECTED':'UNKNOWN';}
 if(reason==='tool-held')Object.values(f.safety.voltageTools)[0].ownerId='trainee';
 if(reason==='pending')f.safety.pendingTasks.push({id:'pending'} as never);
 expect(f.query().safeStop).toBe(false);
});
