import { MAX_SESSION_FILE_BYTES, parseSessionFile, validateSavedSession } from './sessionRepository';

/** Latest selection wins even when two File.text() promises resolve out of order. */
export function createSessionImportGate() {
    let generation = 0;
    return {
        begin(contextCurrent: () => boolean) {
            const request = ++generation;
            return { isLatest: () => request === generation, isCurrent: () => request === generation && contextCurrent() };
        },
        invalidate() { generation++; },
    };
}
export async function readSessionImport(file: { size: number; text(): Promise<string> }, isCurrent: () => boolean) {
    if (!isCurrent()) throw new Error('导入已取消：当前会话或文件选择已切换');
    if (!Number.isFinite(file.size) || file.size < 0 || file.size > MAX_SESSION_FILE_BYTES) throw new Error('存档超过 128 MiB或大小无效，未读取文件');
    const text = await file.text();
    if (!isCurrent()) throw new Error('导入已取消：当前会话或文件选择已切换');
    return parseSessionFile(text);
}
export interface DownloadRuntime {
    createUrl(blob: Blob): string;
    revokeUrl(url: string): void;
    createTarget(): { href: string; download: string; click(): void };
    scheduleRelease(release: () => void): void;
}
const browserDownload: DownloadRuntime = {
    createUrl: blob => URL.createObjectURL(blob), revokeUrl: url => URL.revokeObjectURL(url),
    createTarget: () => document.createElement('a'), scheduleRelease: release => { setTimeout(release, 0); },
};
/** Export and import share the same envelope and byte budget; extra report metadata is retained. */
export function encodeSessionFile(value: unknown): string {
    const saved = validateSavedSession(value);
    const text = JSON.stringify({...saved,storagePolicy:{completeFileBytes:MAX_SESSION_FILE_BYTES,historyPolicy:'PRESERVE_ALL'}});
    if (new TextEncoder().encode(text).byteLength > MAX_SESSION_FILE_BYTES) throw new Error('导出文件超过 128 MiB，完整历史未裁剪，请保留当前会话');
    return text;
}
export function downloadSessionJson(value: unknown, filename: string, runtime: DownloadRuntime = browserDownload): void {
    downloadJsonText(encodeSessionFile(value),filename,runtime);
}
/** Learner reports are observations, not restoration envelopes. */
export function downloadReportJson(value:unknown,filename:string,runtime:DownloadRuntime=browserDownload):void {
    const text=JSON.stringify(value);
    if(typeof text !== 'string') throw new Error('报告不是有效JSON数据');
    if(new TextEncoder().encode(text).byteLength>MAX_SESSION_FILE_BYTES)throw new Error('报告超过128 MiB，未创建下载');
    downloadJsonText(text,filename,runtime);
}
function downloadJsonText(text:string,filename:string,runtime:DownloadRuntime):void {
    const url = runtime.createUrl(new Blob([text], { type: 'application/json' }));
    let released = false;
    const release = () => { if (!released) { released = true; runtime.revokeUrl(url); } };
    try {
        const target = runtime.createTarget(); target.href = url; target.download = filename; target.click();
    } catch (error) { release(); throw error; }
    // Let the browser consume the click before revoking; independent from component lifetime.
    try { runtime.scheduleRelease(release); } catch (error) { release(); throw error; }
}

/** UI workflow with stale results suppressed, including notifications and input cleanup. */
export async function importSessionSelection(file: { size: number; text(): Promise<string> },
    request: { isCurrent(): boolean; isLatest(): boolean }, handlers: {
        restore(saved: ReturnType<typeof parseSessionFile>): void;
        scopeCurrent(): boolean; success(): void; error(error: unknown): void; settle?(): void;
    }) {
    try {
        const saved = await readSessionImport(file, request.isCurrent);
        // The outer await is another microtask boundary after parsing.
        if (!request.isCurrent()) return;
        handlers.restore(saved);
        if (request.isLatest() && handlers.scopeCurrent()) handlers.success();
    } catch (error) {
        if (request.isCurrent()) handlers.error(error);
    } finally { if (request.isLatest()) handlers.settle?.(); }
}
