import { ThermalProfile, TransformerThermal } from '../models/TransformerThermal';
import data from '../../config-data/transformer-training-profiles.json';
const profile=data.profiles[0] as ThermalProfile;
const input={ambientC:25,loadPu:1,energized:true,fanRunning:false,ventilationFactor:1};
describe('standalone virtual transformer thermal model', () => {
  test('independent analytic one-time-constant reference and partition invariance', () => {
    const a=new TransformerThermal(profile,25), b=new TransformerThermal(profile,25);
    expect(a.advance(600,input).trueTemperatureC).toBeCloseTo(25+50*(1-Math.exp(-1)),10);
    for(let i=0;i<10;i++) b.advance(60,input);
    expect(b.exportState().trueTemperatureC).toBeCloseTo(a.exportState().trueTemperatureC,10);
    const restored=TransformerThermal.restore(profile,a.exportState());
    expect(restored.advance(20,input)).toEqual(a.advance(20,input));
  });
  test('fan and outage cool continuously, sensor failure does not change truth or other unit', () => {
    const a=new TransformerThermal(profile,90), b=new TransformerThermal(profile,90);
    const original=a.exportState();
    expect(a.observe({quality:'FAILED',biasC:100}).valueC).toBeNull(); expect(a.exportState()).toEqual(original);
    expect(a.advance(0,{...input,fanRunning:true})).toEqual(original);
    const cooled=a.advance(60,{...input,energized:false}); expect(cooled.trueTemperatureC).toBeGreaterThan(25); expect(cooled.trueTemperatureC).toBeLessThan(90);
    expect(b.exportState().trueTemperatureC).toBe(90);
    const fan=new TransformerThermal(profile,60), passive=new TransformerThermal(profile,60);
    expect(fan.advance(60,{...input,fanRunning:true}).trueTemperatureC).toBeLessThan(passive.advance(60,input).trueTemperatureC);
    expect(() => a.advance(1,{...input,loadPu:2})).toThrow();
  });
  test('four explicitly virtual asset bindings retain independent state', () => {
    const units=new Map(data.bindings.map(binding => [binding.virtualAssetId,new TransformerThermal(profile,25)]));
    units.get('virtual-T1')!.advance(60,input);
    expect(units.get('virtual-T2')!.exportState().trueTemperatureC).toBe(25);
    expect(new Set(data.bindings.map(binding=>binding.loadSourceId)).size).toBe(4);
  });
});
