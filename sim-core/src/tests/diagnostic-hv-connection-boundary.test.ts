import { ThreePhaseTeachingModel, ThreePhaseProfile, ThreePhaseInput } from '../models/ThreePhaseTeachingModel';
import profiles from '../../config-data/three-phase-training-profiles.json';
const profile=profiles.profiles[0] as ThreePhaseProfile;
const lv:ThreePhaseInput={conditionId:profile.conditionIds[0],sourcePhaseV:[230,230,230],poleClosed:[true,true,true],loadResistanceOhm:[10,10,10],neutralResistanceOhm:0};
test('unknown HV winding/neutral/vector group never implies LV single phase zero',()=>{
 const model=new ThreePhaseTeachingModel(profile);
 for(const conditionId of ['HV_A_OPEN','HV_VECTOR_GROUP_UNKNOWN','HV_NEUTRAL_UNKNOWN']){
  const result=model.solve({...lv,conditionId});expect(result.quality).toBe('UNKNOWN');expect(result.phaseV).toEqual([null,null,null]);expect(result.currentA).toEqual([null,null,null]);expect(result.lineV).toEqual([null,null,null]);expect(result.neutralV).toBeNull();expect(result.reason).toContain('Undeclared');
 }
 const explicitLV=model.solve({...lv,poleClosed:[false,true,true]});expect(explicitLV.quality).toBe('VALID');expect(explicitLV.phaseV[0]).toBe(0);
 expect(()=>new ThreePhaseTeachingModel({...profile,topology:'HV_UNKNOWN_CONNECTION'} as unknown as ThreePhaseProfile)).toThrow();
 for(const phase of model.solve(lv).phaseV)expect(phase).toBeCloseTo(230,10);
});
