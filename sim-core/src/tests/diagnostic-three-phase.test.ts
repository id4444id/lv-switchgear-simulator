import { ThreePhaseTeachingModel, ThreePhaseProfile, ThreePhaseInput } from '../models/ThreePhaseTeachingModel';
import data from '../../config-data/three-phase-training-profiles.json';
const profile=data.profiles[0] as ThreePhaseProfile;
const input:ThreePhaseInput={conditionId:profile.conditionIds[0],sourcePhaseV:[230,230,230],poleClosed:[true,true,true],loadResistanceOhm:[10,10,10],neutralResistanceOhm:0};
describe('standalone ideal-source resistive-star analytical teaching model',()=>{
  test('balanced reference phase voltage, line voltage, neutral and current',()=>{
    const model=new ThreePhaseTeachingModel(profile), r=model.solve(input);
    expect(r.quality).toBe('VALID');
    for(const v of r.phaseV) expect(v).toBeCloseTo(230,10);
    for(const v of r.lineV) expect(v).toBeCloseTo(Math.sqrt(3)*230,10);
    for(const a of r.currentA) expect(a).toBeCloseTo(23,10);
    expect(r.neutralCurrentA).toBeCloseTo(0,10);
    expect(ThreePhaseTeachingModel.restore(model.exportState()).solve(input)).toEqual(r);
  });
  test('independent two-load series reference under open neutral',()=>{
    // A and B loads in series across V_AB; R_A=10, R_B=20, current=V_AB/30.
    const r=new ThreePhaseTeachingModel(profile).solve({...input,loadResistanceOhm:[10,20,null],neutralResistanceOhm:null});
    const current=230*Math.sqrt(3)/30;
    expect(r.currentA[0]).toBeCloseTo(current,10); expect(r.currentA[1]).toBeCloseTo(current,10);
    expect(r.phaseV[0]).toBeCloseTo(current*10,10); expect(r.phaseV[1]).toBeCloseTo(current*20,10);
    // N=(2*Va+Vb)/3 => 115 - j(230*sqrt(3)/6).
    expect(r.neutralV!.re).toBeCloseTo(115,10); expect(r.neutralV!.im).toBeCloseTo(-230*Math.sqrt(3)/6,10);
    expect(r.neutralCurrentA).toBeCloseTo(0,10);
  });
  test('finite neutral impedance, pole opening, no-load and unsupported conditions',()=>{
    const m=new ThreePhaseTeachingModel(profile);
    // Only A load: voltage divider Rload=10, Rneutral=5 -> N=230/3.
    const r=m.solve({...input,loadResistanceOhm:[10,null,null],neutralResistanceOhm:5});
    expect(r.neutralV!.re).toBeCloseTo(230/3,10); expect(r.phaseV[0]).toBeCloseTo(460/3,10);
    const pole=m.solve({...input,poleClosed:[false,true,true]}); expect(pole.currentA[0]).toBe(0); expect(pole.phaseV[0]).toBe(0);
    const empty=m.solve({...input,loadResistanceOhm:[null,null,null]}); expect(empty.phaseV[0]).toBe(230); expect(empty.currentA).toEqual([0,0,0]);
    expect(m.solve({...input,loadResistanceOhm:[null,null,null],neutralResistanceOhm:null}).quality).toBe('UNKNOWN');
    expect(m.solve({...input,conditionId:'HV_A_OPEN'}).phaseV).toEqual([null,null,null]);
    expect(m.solve({...input,sourcePhaseV:[NaN,230,230]}).quality).toBe('UNKNOWN');
  });
});
