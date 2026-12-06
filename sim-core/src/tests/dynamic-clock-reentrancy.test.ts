import {ManualClock} from '../engine/SimulationClock';
test('nested official advance in a course timer cannot reverse time or lose future tasks',()=>{
 const clock=new ManualClock(),events:number[]=[];clock.schedule(100,()=>{events.push(clock.now());clock.advance(2000);});clock.schedule(500,()=>events.push(clock.now()));clock.schedule(3000,()=>events.push(clock.now()));
 clock.advance(100);expect(clock.now()).toBe(2100);expect(events).toEqual([100,500]);expect(clock.pendingCount()).toBe(1);clock.advance(900);expect(events).toEqual([100,500,3000]);
});
