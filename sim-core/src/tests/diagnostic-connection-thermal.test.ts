import { ConnectionThermal, ConnectionThermalProfile } from '../models/ConnectionThermal';
import data from '../../config-data/connection-training-profiles.json';
const profile=data.profiles[0] as ConnectionThermalProfile;
const input={ambientC:25,bulkRiseC:10,currentA:100,contactResistanceOhm:0.001};
describe('standalone local connection heat teaching evidence',()=>{
  test('analytic I-squared-R rise, inertia, cooling and exact restoration',()=>{
    const m=new ConnectionThermal(profile,25);
    // target=25+10+100²*.001*2=55, one time constant.
    expect(m.advance(300,input).trueTemperatureC).toBeCloseTo(25+30*(1-Math.exp(-1)),10);
    const saved=m.exportState(), restored=ConnectionThermal.restore(profile,saved);
    expect(restored.advance(60,input)).toEqual(m.advance(60,input));
    const before=m.exportState().trueTemperatureC;
    const after=m.advance(30,{...input,currentA:0,bulkRiseC:0}).trueTemperatureC;
    expect(after).toBeGreaterThan(25); expect(after).toBeLessThan(before);
  });
  test('load and contact contribution differ; wrong measurement conditions are unknown',()=>{
    const local=new ConnectionThermal(profile,25), normal=new ConnectionThermal(profile,25);
    expect(local.advance(300,input).trueTemperatureC).toBeGreaterThan(normal.advance(300,{...input,contactResistanceOhm:0.0001}).trueTemperatureC);
    const truth=local.exportState();
    expect(local.observe('VALID',0,false).valueC).toBeNull(); expect(local.observe('FAILED').quality).toBe('FAILED');
    expect(local.exportState()).toEqual(truth); expect(local.observe('VALID').interpretation).toContain('No mechanical root cause inferred');
    expect(()=>local.advance(-1,input)).toThrow(); expect(local.exportState()).toEqual(truth);
  });
});
