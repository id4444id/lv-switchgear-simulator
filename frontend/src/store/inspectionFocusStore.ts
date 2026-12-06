export interface InspectionFocus {epoch:string;deviceId:string;regionId?:string;pointId:string;kind?:'DIAGNOSTIC'|'VOLTAGE'}
let current:InspectionFocus|null=null;
const listeners=new Set<()=>void>();
export function selectInspectionFocus(value:InspectionFocus|null){
  if(JSON.stringify(value)===JSON.stringify(current))return;
  current=value?{...value}:null;for(const listener of listeners)listener();
}
export function clearInspectionFocus(){selectInspectionFocus(null);}
export function getInspectionFocus(){return current;}
export function subscribeInspectionFocus(listener:()=>void){listeners.add(listener);return()=>{listeners.delete(listener);};}
