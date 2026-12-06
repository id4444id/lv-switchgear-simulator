import type { SessionSnapshot } from 'lv-switchgear-sim-core';

/** Storage format version is independent from the kernel snapshot schema. */
const STORE_VERSION = 2;
const STORAGE_KEY = 'lv-sim-sessions';
export const MAX_SESSION_BYTES = 4 * 1024 * 1024;
export const MAX_SESSION_FILE_BYTES = 128 * 1024 * 1024;
export const SESSION_STORAGE_POLICY = Object.freeze({quickCacheBytes:MAX_SESSION_BYTES,completeFileBytes:MAX_SESSION_FILE_BYTES,historyPolicy:'PRESERVE_ALL'});
const MAX_SESSIONS = 16;
export interface SavedSession {
    scenarioId: string;
    mode: 'demo' | 'practice' | 'exam';
    snapshot: SessionSnapshot;
}
export interface SessionStorage {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
}
interface Entry { savedAt: number; value: SavedSession }
interface Store { schemaVersion: 2; sessions: Record<string, Entry>; deletedLegacyIds?: string[] }
const bytes = (text: string) => new TextEncoder().encode(text).byteLength;
function record(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
export function validateSavedSession(value: unknown): SavedSession {
    if (!record(value) || typeof value.scenarioId !== 'string' || !value.scenarioId.trim()
        || !['demo', 'practice', 'exam'].includes(String(value.mode))
        || !record(value.snapshot) || !Number.isSafeInteger(value.snapshot.schemaVersion)
        || typeof value.snapshot.configVersion !== 'string' || !record(value.snapshot.state)
        || typeof value.snapshot.simNow !== 'number' || !Number.isFinite(value.snapshot.simNow) || value.snapshot.simNow < 0) {
        throw new Error('存档缺少有效场景、模式或核心快照');
    }
    // Full state/configuration validation remains in the kernel's atomic restore.
    return value as unknown as SavedSession;
}
export function parseSessionFile(text: string): SavedSession {
    if (bytes(text) > MAX_SESSION_FILE_BYTES) throw new Error('完整恢复文件超过 128 MiB，原会话保持不变');
    let parsed: unknown;
    try { parsed = JSON.parse(text); } catch { throw new Error('存档不是有效 JSON'); }
    return validateSavedSession(parsed);
}
export function createSessionRepository(storage: SessionStorage, now: () => number = Date.now) {
    const read = (): Store => {
        const raw = storage.getItem(STORAGE_KEY);
        if (raw === null) return { schemaVersion: STORE_VERSION, sessions: {} };
        let parsed: unknown;
        try { parsed = JSON.parse(raw); } catch { throw new Error('本地存档库损坏，未覆盖原数据'); }
        if (!record(parsed) || !record(parsed.sessions)) throw new Error('本地存档库结构损坏');
        if (parsed.schemaVersion === 1) throw new Error('旧版多存档库缺少场景与模式，无法无损迁移；请使用原场景存档或导入完整报告');
        if (parsed.schemaVersion !== STORE_VERSION) throw new Error('本地存档库版本不兼容');
        if (parsed.deletedLegacyIds !== undefined && (!Array.isArray(parsed.deletedLegacyIds) || parsed.deletedLegacyIds.some(id => typeof id !== 'string'))) throw new Error('本地存档迁移索引损坏');
        for (const [id, entry] of Object.entries(parsed.sessions)) {
            if (!id || !record(entry) || typeof entry.savedAt !== 'number' || !Number.isFinite(entry.savedAt) || entry.savedAt < 0) throw new Error('本地存档索引损坏');
            validateSavedSession(entry.value);
        }
        return parsed as unknown as Store;
    };
    const write = (store: Store) => {
        try { storage.setItem(STORAGE_KEY, JSON.stringify(store)); }
        catch { throw new Error('本地保存失败，可能空间不足；已有存档未主动清除，可导出文件保存'); }
    };
    return {
        save(id: string, value: unknown): void {
            if (!id.trim() || ['__proto__', 'constructor', 'prototype'].includes(id)) throw new Error('存档标识无效');
            const saved = validateSavedSession(value);
            if (bytes(JSON.stringify(saved)) > MAX_SESSION_BYTES) throw new Error('快速缓存超过 4 MiB，请保存完整恢复文件；不会裁剪历史');
            const store = read();
            if (!Object.prototype.hasOwnProperty.call(store.sessions, id) && Object.keys(store.sessions).length >= MAX_SESSIONS) throw new Error('已达 16 个存档上限，请先导出并删除不需要的存档');
            store.sessions[id] = { savedAt: now(), value: saved };
            write(store);
        },
        load(id: string, scenarioId: string, mode: string): SavedSession | null {
            // The formerly active UI used this complete envelope, independent of the unused v1 repository.
            const legacy = storage.getItem(`lv-active-session:${scenarioId}:${mode}`);
            const store = read();
            const entry = Object.prototype.hasOwnProperty.call(store.sessions, id) ? store.sessions[id] : undefined;
            const saved = entry ? entry.value : legacy && id === `lv-active-session:${scenarioId}:${mode}` && !store.deletedLegacyIds?.includes(id) ? parseSessionFile(legacy) : null;
            if (saved && (saved.scenarioId !== scenarioId || saved.mode !== mode)) throw new Error('存档场景或模式不匹配');
            return saved;
        },
        list(): Array<{ sessionId: string; savedAt: number; scenarioId: string; mode: string; configVersion: string }> {
            return Object.entries(read().sessions).map(([sessionId, entry]) => ({ sessionId, savedAt: entry.savedAt, scenarioId: entry.value.scenarioId, mode: entry.value.mode, configVersion: entry.value.snapshot.configVersion })).sort((a,b) => b.savedAt - a.savedAt);
        },
        delete(id: string): void {
            const store = read();
            if (id.startsWith('lv-active-session:') && storage.getItem(id) !== null && !store.deletedLegacyIds?.includes(id)) store.deletedLegacyIds = [...(store.deletedLegacyIds ?? []), id];
            delete store.sessions[id];
            write(store);
        },
    };
}
export const getSessionRepository = () => createSessionRepository(localStorage);

/** IndexedDB commits whole envelopes atomically; a failed transaction preserves the previous slot. */
function openSessionDatabase(): Promise<IDBDatabase> {
 return new Promise((resolve,reject)=>{if(typeof indexedDB==='undefined'){reject(new Error('浏览器不支持大档本机存储，请下载完整恢复文件'));return;}const request=indexedDB.open('lv-complete-sessions',1);request.onupgradeneeded=()=>{request.result.createObjectStore('sessions');};request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
}
export async function saveSessionAsync(id:string,value:unknown):Promise<void>{
 if(!id.trim()||['__proto__','constructor','prototype'].includes(id))throw Error('存档标识无效');
 const saved=validateSavedSession(value);const text=JSON.stringify(saved);if(bytes(text)>MAX_SESSION_FILE_BYTES)throw Error('完整存档超过128 MiB');
 const db=await openSessionDatabase();try{await new Promise<void>((resolve,reject)=>{const transaction=db.transaction('sessions','readwrite');transaction.objectStore('sessions').put({savedAt:Date.now(),value:saved,storagePolicy:SESSION_STORAGE_POLICY},id);transaction.oncomplete=()=>resolve();transaction.onerror=()=>reject(transaction.error??Error('大档本机保存失败'));transaction.onabort=()=>reject(transaction.error??Error('大档事务取消，旧档保留'));});}finally{db.close();}
}
export async function loadSessionAsync(id:string,scenarioId:string,mode:string):Promise<SavedSession|null>{
 const db=await openSessionDatabase();let entry:Entry|undefined;try{entry=await new Promise((resolve,reject)=>{const request=db.transaction('sessions','readonly').objectStore('sessions').get(id);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});}finally{db.close();}
 if(!entry)return getSessionRepository().load(id,scenarioId,mode);const saved=validateSavedSession(entry.value);if(saved.scenarioId!==scenarioId||saved.mode!==mode)throw Error('存档场景或模式不匹配');return saved;
}
