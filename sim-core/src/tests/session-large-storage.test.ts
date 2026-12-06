import {loadFrontendPure} from './helpers/loadFrontendPure';
const api=loadFrontendPure('store/sessionRepository.ts');
test('异步完整存档事务失败保留旧档，容量超过快速缓存仍原样恢复',async()=>{
 const rows=new Map<string,unknown>();let fail=false;
 const db={close:()=>{},transaction:()=>{const tx:any={objectStore:()=>({put:(value:unknown,id:string)=>queueMicrotask(()=>{if(fail){tx.error=Error('quota');tx.onabort();}else{rows.set(id,structuredClone(value));tx.oncomplete();}}),get:(id:string)=>{const r:any={};queueMicrotask(()=>{r.result=rows.get(id);r.onsuccess();});return r;}})};return tx;}};
 const previous=(globalThis as any).indexedDB;(globalThis as any).indexedDB={open:()=>{const request:any={};queueMicrotask(()=>{request.result=db;request.onsuccess();});return request;}};
 try{const saved={scenarioId:'S',mode:'practice',snapshot:{schemaVersion:4,configVersion:'cfg',state:{},simNow:1},history:'完整'.repeat(1100000)};await api.saveSessionAsync('slot',saved);expect((await api.loadSessionAsync('slot','S','practice')).history).toBe(saved.history);const old=structuredClone(rows.get('slot'));fail=true;await expect(api.saveSessionAsync('slot',{...saved,history:'new'})).rejects.toThrow('quota');expect(rows.get('slot')).toEqual(old);expect((await api.loadSessionAsync('slot','S','practice')).history).toBe(saved.history);}finally{(globalThis as any).indexedDB=previous;}
});
