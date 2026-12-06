import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';
const filename = path.resolve(__dirname, '../../../frontend/src/store/sessionRepository.ts');
const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const api = new Function('exports', 'TextEncoder', compiled + ';return exports;')({}, TextEncoder);
function setup() {
  const data = new Map<string,string>();
  let fail = false;
  const storage = { getItem: (key:string) => data.get(key) ?? null, setItem: (key:string,value:string) => { if(fail) throw new Error('quota'); data.set(key,value); } };
  return { data, repo: api.createSessionRepository(storage, () => 123), fail: () => {fail=true;} };
}
const saved = () => ({ scenarioId:'S1', mode:'practice', snapshot:{schemaVersion:2,configVersion:'cfg',simNow:5,state:{}} });
describe('H01 session storage boundary', () => {
  test('container version differs from core schema and roundtrips envelope',()=>{
    const {repo}=setup(); repo.save('one',saved()); expect(repo.load('one','S1','practice')).toEqual(saved()); expect(repo.list()).toEqual([{sessionId:'one',savedAt:123,scenarioId:'S1',mode:'practice',configVersion:'cfg'}]);
  });
  test('reads original UI complete envelope without deleting original',()=>{
    const {repo,data}=setup(); data.set('lv-active-session:S1:practice',JSON.stringify(saved())); expect(repo.load('lv-active-session:S1:practice','S1','practice')).toEqual(saved()); expect(data.size).toBe(1);
  });
  test('deleted legacy save does not reappear and unrelated ids do not fall back',()=>{
    const {repo,data}=setup(); const id='lv-active-session:S1:practice'; data.set(id,JSON.stringify(saved())); expect(repo.load('other','S1','practice')).toBeNull(); repo.delete(id); expect(repo.load(id,'S1','practice')).toBeNull(); expect(data.has(id)).toBe(true);
  });
  test('storage failure preserves previous bytes and reports failure',()=>{
    const {repo,data,fail}=setup(); repo.save('one',saved()); const before=data.get('lv-sim-sessions'); fail(); expect(()=>repo.save('two',saved())).toThrow('保存失败'); expect(data.get('lv-sim-sessions')).toBe(before);
  });
  test('corrupt index is not silently overwritten',()=>{
    const {repo,data}=setup(); data.set('lv-sim-sessions','{"schemaVersion":2,"sessions":{"bad":null}}'); expect(()=>repo.save('one',saved())).toThrow('索引损坏'); expect(data.get('lv-sim-sessions')).toContain('null');
  });
  test('incomplete legacy repository is not guessed into a scenario',()=>{
    const {repo,data}=setup(); data.set('lv-sim-sessions',JSON.stringify({schemaVersion:1,sessions:{one:saved().snapshot}})); expect(()=>repo.load('one','S1','practice')).toThrow('无法无损迁移');
  });
  test('wrong mode, corrupt JSON and oversized import fail explicitly',()=>{
    const {repo}=setup(); repo.save('one',saved()); expect(()=>repo.load('one','S1','exam')).toThrow('不匹配'); expect(()=>api.parseSessionFile('{')).toThrow('有效 JSON'); expect(()=>api.parseSessionFile(' '.repeat(api.MAX_SESSION_FILE_BYTES+1))).toThrow('超过');
  });
  test('count cap never deletes old records, explicit delete frees a slot',()=>{
    const {repo}=setup(); for(let i=0;i<16;i++)repo.save(String(i),saved()); expect(()=>repo.save('17',saved())).toThrow('上限'); expect(repo.list()).toHaveLength(16); repo.delete('0'); repo.save('17',saved()); expect(repo.list()).toHaveLength(16);
  });
  test('duplicate save replaces one slot and caller mutation cannot change stored data',()=>{
    const {repo}=setup(); const x=saved();repo.save('one',x);x.snapshot.simNow=50;expect(repo.load('one','S1','practice').snapshot.simNow).toBe(5);repo.save('one',saved());expect(repo.list()).toHaveLength(1);
  });
});
test('review: deleting a migrated replacement cannot resurrect the original legacy save', () => {
  const { repo, data } = setup(), id = 'lv-active-session:S1:practice';
  const original = saved(); original.snapshot.simNow = 1; data.set(id, JSON.stringify(original));
  const updated = saved(); updated.snapshot.simNow = 2; repo.save(id, updated);
  expect(repo.load(id, 'S1', 'practice').snapshot.simNow).toBe(2);
  repo.delete(id); expect(repo.load(id, 'S1', 'practice')).toBeNull();
  repo.save(id, updated); expect(repo.load(id, 'S1', 'practice').snapshot.simNow).toBe(2);
  repo.delete(id); expect(repo.load(id, 'S1', 'practice')).toBeNull();
  expect(JSON.parse(data.get(id)!).snapshot.simNow).toBe(1);
});
