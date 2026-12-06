/** Explicit virtual bank: three independent ideal transformers, fixed neutral on BOTH sides.
 * No magnetic cross coupling, delta winding, impedance, transient, or real T1 mapping. */
export interface IdealSinglePhaseBankInput {
 ratedHighLineV:number; ratedLowLineV:number;
 highNeutral:'FIXED';lowNeutral:'FIXED';
 highPhaseV:[number,number,number];phaseClosed:[boolean,boolean,boolean];
}
export function solveIdealSinglePhaseBank(input:IdealSinglePhaseBankInput){
 if(input.highNeutral!=='FIXED'||input.lowNeutral!=='FIXED')throw Error('BANK_REQUIRES_TWO_FIXED_NEUTRALS');
 if(![input.ratedHighLineV,input.ratedLowLineV,...input.highPhaseV].every(Number.isFinite)||input.ratedHighLineV<=0||input.ratedLowLineV<=0||input.highPhaseV.some(v=>v<0)||input.highPhaseV.length!==3||input.phaseClosed.length!==3||input.phaseClosed.some(v=>typeof v!=='boolean'))throw Error('INVALID_IDEAL_BANK_INPUT');
 const ratio=input.ratedHighLineV/input.ratedLowLineV;
 if(!Number.isFinite(ratio)||ratio<=0)throw Error('INVALID_BANK_RATIO');
 const angles=[0,-120,120] as const;
 const high=input.highPhaseV.map((v,i)=>({magnitude:input.phaseClosed[i]?v:0,angleDeg:angles[i]}));
 const low=high.map(v=>({magnitude:v.magnitude/ratio,angleDeg:v.angleDeg}));
 if(low.some(v=>!Number.isFinite(v.magnitude)))throw Error('INVALID_BANK_OUTPUT');
 const lowLineV=low.map((v,i)=>{const b=low[(i+1)%3],a=v.angleDeg*Math.PI/180,c=b.angleDeg*Math.PI/180;return Math.hypot(v.magnitude*Math.cos(a)-b.magnitude*Math.cos(c),v.magnitude*Math.sin(a)-b.magnitude*Math.sin(c));});
 return {scope:'VIRTUAL_THREE_INDEPENDENT_SINGLE_PHASE_FIXED_NEUTRAL_BANK' as const,ratio,high,low,lowLineV};
}
