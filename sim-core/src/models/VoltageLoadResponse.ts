import { advanceVoltageRideThrough, type VoltageRideThroughProfile, type VoltageRideThroughState } from './PowerQualityTrace';
export interface LoadResponseEvent { simTime: number; status: 'HOLDING' | 'DROPPED' | 'PENDING_MANUAL_RESTART' | 'UNKNOWN' }
export interface LoadResponseState extends VoltageRideThroughState { history: LoadResponseEvent[] }
export function validateLoadResponseProfile(p: VoltageRideThroughProfile): void {
  if (!p || Object.keys(p).sort().join(',') !== 'holdMs,minimumPu,restart') throw new Error('INVALID_LOAD_RESPONSE_PROFILE');
  advanceVoltageRideThrough(p,{elapsedLowMs:0,dropped:false},1,0);
}
/** Teaching projection only; deliberately has no ServiceEngine mutation or manual reset API. */
export function advanceLoadResponse(p: VoltageRideThroughProfile, state: LoadResponseState, from: number, to: number, read: (t:number)=>number|null, boundaries: number[]): LoadResponseState {
  const x:LoadResponseState=JSON.parse(JSON.stringify(state));
  const emit=(time:number,v:number|null)=> {
    const status:LoadResponseEvent['status']=v===null?'UNKNOWN':x.dropped?(v>=p.minimumPu && p.restart==='MANUAL'?'PENDING_MANUAL_RESTART':'DROPPED'):'HOLDING';
    if(x.history[x.history.length-1]?.status!==status)x.history.push({simTime:time,status});
  };
  const cuts=[from,...boundaries.filter(t=>t>from&&t<to),to].sort((a,b)=>a-b);
  for(let i=0;i<cuts.length-1;i++) {
    const start=cuts[i],end=cuts[i+1],v=read(start);
    // Missing voltage cannot establish uninterrupted low-voltage duration.
    if(v===null)x.elapsedLowMs=0;
    else {
      if(v>=p.minimumPu){x.elapsedLowMs=0;if(p.restart==='AUTOMATIC')x.dropped=false;}
      emit(start,v);
      if(v<p.minimumPu&&!x.dropped&&end-start>=Math.max(0,p.holdMs-x.elapsedLowMs)) {
        const trip=start+Math.max(0,p.holdMs-x.elapsedLowMs);x.dropped=true;emit(trip,v);
      }
      Object.assign(x,advanceVoltageRideThrough(p,x,v,end-start));
    }
    emit(start,v);
  }
  const final=read(to);
  if(final===null)x.elapsedLowMs=0;
  else if(final>=p.minimumPu){x.elapsedLowMs=0;if(p.restart==='AUTOMATIC')x.dropped=false;}
  else if(p.holdMs===0)x.dropped=true;
  emit(to,final);
  return x;
}
