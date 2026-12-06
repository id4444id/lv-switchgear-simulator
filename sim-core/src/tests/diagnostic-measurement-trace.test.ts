import { PowerQualityTrace, PowerQualityTraceProfile, advanceVoltageRideThrough } from '../models/PowerQualityTrace';
import profiles from '../../config-data/measurement-traces.json';
const profile = profiles.profiles[0] as PowerQualityTraceProfile;
describe('standalone recorded teaching voltage trace', () => {
  test('exact time boundaries, history, point and changed operating condition', () => {
    const trace = new PowerQualityTrace(profile);
    const read = (t: number) => trace.read(t, profile.pointId, profile.conditionId);
    expect(read(1999).value).toBe(230); expect(read(2000).value).toBe(115); expect(read(2200).value).toBe(230);
    expect(read(2000).value).toBe(115); expect(read(10000).quality).toBe('UNKNOWN');
    expect(trace.read(2000,'other',profile.conditionId).value).toBeNull();
    expect(trace.read(2000,profile.pointId,'new topology').quality).toBe('UNKNOWN');
    expect(PowerQualityTrace.restore(trace.exportState()).read(2100,profile.pointId,profile.conditionId)).toEqual(read(2100));
  });
  test('different virtual loads respond differently to same 200ms dip', () => {
    const initial = {elapsedLowMs:0,dropped:false};
    const sensitive = {minimumPu:0.8,holdMs:100,restart:'MANUAL' as const};
    const tolerant = {minimumPu:0.7,holdMs:500,restart:'AUTOMATIC' as const};
    const dropped=advanceVoltageRideThrough(sensitive,initial,0.5,200);
    expect(dropped.dropped).toBe(true); expect(advanceVoltageRideThrough(tolerant,initial,0.5,200).dropped).toBe(false);
    expect(advanceVoltageRideThrough(sensitive,dropped,1,100).dropped).toBe(true);
    expect(advanceVoltageRideThrough(sensitive,dropped,null,100)).toEqual(dropped);
    expect(advanceVoltageRideThrough(sensitive,initial,0.5,0)).toEqual(initial);
  });
  test('rejects malformed samples, unknown is never zero', () => {
    expect(() => new PowerQualityTrace({...profile,maxSamples:1})).toThrow();
    expect(() => new PowerQualityTrace({...profile,samples:[{timeMs:0,value:0,quality:'FAILED'}]})).toThrow();
    const trace=new PowerQualityTrace({...profile,samples:[{timeMs:0,value:null,quality:'FAILED'}]});
    expect(trace.read(0,profile.pointId,profile.conditionId)).toMatchObject({quality:'FAILED',value:null});
  });
});
