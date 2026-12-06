/** Narrow, explicit teaching-only attachment schema shared by assembly and validation. */
export function virtualDiagnosticOverrideError(input: unknown): string | undefined {
 if(!input || typeof input!=='object' || Array.isArray(input))return '覆盖必须为对象';
 const item=input as Record<string,any>;
 if(Object.keys(item).some(key=>!['deviceId','attachments','capabilities','parameters'].includes(key)) || typeof item.deviceId!=='string' || !item.deviceId.trim() || !Array.isArray(item.attachments) || !item.attachments.length)return '设备/附件或字段非法';
 const ids=new Set<string>();
 for(const attachment of item.attachments){
  if(!attachment || typeof attachment!=='object' || Array.isArray(attachment) || Object.keys(attachment).some(key=>!['id','installed','parameters'].includes(key)) || !['controlPower','chargeMotor','controlSelector','displaySupplyControl','externalPositionIndicator'].includes(attachment.id) || ids.has(attachment.id) || attachment.installed!==true)return '附件必须唯一、已安装且仅为控制供电/储能电机';
  ids.add(attachment.id);
  if(attachment.id==='controlPower' && (!attachment.parameters || Object.keys(attachment.parameters).some(key=>key!=='powered') || typeof attachment.parameters.powered!=='boolean'))return '控制供电必须明确powered布尔值';
  if(attachment.id==='externalPositionIndicator'&&(!attachment.parameters||Object.keys(attachment.parameters).some(key=>!['externalAccessible','isolationDeviceId'].includes(key))||attachment.parameters.externalAccessible!==true||typeof attachment.parameters.isolationDeviceId!=='string'||!attachment.parameters.isolationDeviceId.trim()))return '外置指示必须显式可接近并绑定隔离装置';
  if(['chargeMotor','controlSelector','displaySupplyControl'].includes(attachment.id) && attachment.parameters!==undefined && (!attachment.parameters || typeof attachment.parameters!=='object' || Array.isArray(attachment.parameters) || Object.keys(attachment.parameters).length>0))return '电机附件不接受其他参数';
 }
 if(item.capabilities!==undefined && (!item.capabilities || typeof item.capabilities!=='object' || Array.isArray(item.capabilities) || Object.keys(item.capabilities).length!==1 || item.capabilities.electricRecharge!==true))return '仅允许明确electricRecharge=true';
 if(item.parameters!==undefined && (!item.parameters || typeof item.parameters!=='object' || Array.isArray(item.parameters) || Object.keys(item.parameters).length!==1 || typeof item.parameters.electricRechargeMs!=='number' || !Number.isFinite(item.parameters.electricRechargeMs) || item.parameters.electricRechargeMs<=0))return '仅允许正有限electricRechargeMs';
 if(ids.has('controlSelector')&&!ids.has('controlPower'))return '选择器须明确配套虚拟控制供电';
 if(ids.has('chargeMotor') ? !ids.has('controlPower') || item.capabilities?.electricRecharge!==true || item.parameters?.electricRechargeMs===undefined : item.capabilities!==undefined || item.parameters!==undefined)return '电动再储能须同时明确控制供电、电机、能力及教学延时';
 return undefined;
}
