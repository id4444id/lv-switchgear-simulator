import fs from 'fs';
import path from 'path';
import { ConfigLoader } from '../config/ConfigLoader';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';
import type { Scenario } from '../types';
const dir = path.resolve(__dirname, '../../config-data');
const read = (name: string) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
const ids = Array.from({length: 8}, (_, n) => `DX${String(n + 1).padStart(2, '0')}`);
describe('diagnostic course data: formal executable courses and truthful assessment metadata', () => {
  test.each(ids)('%s completes its real workflow without instructor clearance and publishes verified exam mode', id => {
    const loader = new ConfigLoader(dir);
    const scenario = read(`scenario_${id}.json`) as Scenario;
    const clock = new ManualClock();
    const runner = new ScenarioRunner({...loader.loadBundle(id), scenario, clock, mode: 'demo'});
    try {
      runner.start();
      runner.dispatchInput({kind: 'COURSE_CONTROL', control: 'PLAY'});
      for (let n = 0; n < 100 && !runner.course!.getView().complete && !runner.course!.getView().failure; n++) clock.advance(500);
      expect(runner.course!.getView().failure).toBeUndefined();
      expect(runner.course!.getView().complete).toBe(true);
      expect(scenario.modeOptions.exam).toBe(true);
      expect(runner.getAssessmentResult()).toMatchObject({passed:true,examinationPassed:false,applicability:'DEMONSTRATION'});
      expect(runner.getSessionEvents().some(event => event.event.kind === 'FAULT_CLEAR')).toBe(false);
    } finally { runner.stop(); }
  });
  test('all templates trace evidence; eighteen canonical courses publish formal assessment while unbound models stay closed', () => {
    const evidence = read('diagnostic-evidence.json');
    const sources = new Set(evidence.sources.map((source: {id: string}) => source.id));
    const templates = read('diagnostic-catalog.json').templates;
    expect(templates.map((t: {id:string})=>t.id)).toEqual(expect.arrayContaining([...Array.from({length:14},(_,i)=>`DX${String(i+1).padStart(2,'0')}`),...Array.from({length:4},(_,i)=>`CA${String(i+1).padStart(2,'0')}`)]));
    expect(new Set(templates.map((t: {id:string})=>t.id)).size).toBe(templates.length);
    for (const template of templates) {
      for (const sourceId of template.sourceIds) expect(sources.has(sourceId)).toBe(true);
      if (template.scenarioId===null) {expect(template.modes).toEqual([]);expect(template.assessmentReady).toBe(false);} else {
        const scenario=new ConfigLoader('./config-data').loadScenario(template.scenarioId);expect(scenario.id).toBe(template.scenarioId);
        if(template.modes.includes('exam')){expect(template.assessmentReady).toBe(true);expect(scenario.modeOptions.exam).toBe(true);}
        if([...Array.from({length:14},(_,i)=>`DX${String(i+1).padStart(2,'0')}`),...Array.from({length:4},(_,i)=>`CA${String(i+1).padStart(2,'0')}`)].includes(template.id)){expect(template.assessmentReady).toBe(true);expect(template.modes).toEqual(expect.arrayContaining(['demo','practice','exam']));expect(scenario.course!.steps.length).toBeGreaterThan(2);}
      }
    }
  });
});
