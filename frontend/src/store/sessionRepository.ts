/**
 * sessionRepository（I4-04b）——本地会话存档的薄包装。
 * 快照结构与兼容性校验在内核（ScenarioRunner.exportSession/restoreSession），
 * 本层只负责持久化与清单管理；加载前校验完整性，失败不覆盖当前有效会话。
 */

import type { SessionSnapshot } from 'lv-switchgear-sim-core';

const STORAGE_KEY = 'lv-sim-sessions';
const SCHEMA_VERSION = 1;

interface SessionIndexEntry {
    sessionId: string;
    savedAt: number;
    configVersion: string;
}

interface SessionStore {
    schemaVersion: number;
    sessions: Record<string, SessionSnapshot>;
    index: SessionIndexEntry[];
}

function readStore(): SessionStore {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return { schemaVersion: SCHEMA_VERSION, sessions: {}, index: [] };
        const parsed = JSON.parse(raw) as SessionStore;
        if (parsed.schemaVersion !== SCHEMA_VERSION) {
            return { schemaVersion: SCHEMA_VERSION, sessions: {}, index: [] };
        }
        return parsed;
    } catch {
        return { schemaVersion: SCHEMA_VERSION, sessions: {}, index: [] };
    }
}

function writeStore(store: SessionStore): void {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
}

export function saveSession(sessionId: string, snapshot: SessionSnapshot): void {
    const store = readStore();
    store.sessions[sessionId] = snapshot;
    const entry = store.index.find(e => e.sessionId === sessionId);
    const meta: SessionIndexEntry = {
        sessionId,
        savedAt: Date.now(),
        configVersion: snapshot.configVersion
    };
    if (entry) Object.assign(entry, meta);
    else store.index.push(meta);
    writeStore(store);
}

export function loadSession(sessionId: string): SessionSnapshot | null {
    const store = readStore();
    const snap = store.sessions[sessionId];
    if (!snap || snap.schemaVersion !== SCHEMA_VERSION || !snap.state) return null;
    return snap;
}

export function listSessions(): SessionIndexEntry[] {
    return [...readStore().index].sort((a, b) => b.savedAt - a.savedAt);
}

export function deleteSession(sessionId: string): void {
    const store = readStore();
    delete store.sessions[sessionId];
    store.index = store.index.filter(e => e.sessionId !== sessionId);
    writeStore(store);
}

/** 导出为文件（I6-02c 结构化会话记录） */
export function exportSessionToFile(sessionId: string, snapshot: SessionSnapshot): string {
    const payload = JSON.stringify({ ...snapshot, sessionId }, null, 2);
    const blob = new Blob([payload], { type: 'application/json' });
    return URL.createObjectURL(blob);
}

export default { saveSession, loadSession, listSessions, deleteSession, exportSessionToFile };
