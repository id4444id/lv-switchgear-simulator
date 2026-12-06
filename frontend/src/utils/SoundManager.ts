/**
 * 音效管理器
 * 预加载和播放操作音效
 */

import { soundAssets } from './soundAssets';

// This build's explicit inventory, not a list of hoped-for filenames.
const SOUND_URLS = soundAssets;
const audioCache = new Map<string, HTMLAudioElement>();
const loading = new Map<string, Promise<HTMLAudioElement | null>>();
const failed = new Set<string>();
let preloadPromise: Promise<void> | undefined;

function loadSound(key: string): Promise<HTMLAudioElement | null> {
    if (!Object.hasOwn(SOUND_URLS, key) || failed.has(key)) return Promise.resolve(null);
    const cached = audioCache.get(key);
    if (cached) return Promise.resolve(cached);
    const pending = loading.get(key);
    if (pending) return pending;
    const promise = new Promise<HTMLAudioElement | null>(resolve => {
        let audio: HTMLAudioElement;
        try { audio = new Audio(); }
        catch { failed.add(key); resolve(null); return; }
        audio.preload = 'auto';
        let settled = false;
        const finish = (ready: boolean) => {
            if (settled) return;
            settled = true;
            clearTimeout(timeout);
            audio.oncanplaythrough = null;
            audio.onerror = null;
            if (ready) audioCache.set(key, audio);
            else {
                failed.add(key);
                try {
                    audio.pause();
                    audio.removeAttribute('src');
                    audio.load();
                } catch { /* Optional media cleanup must not prevent settlement. */ }
            }
            resolve(ready ? audio : null);
        };
        const timeout = setTimeout(() => finish(false), 3000);
        audio.oncanplaythrough = () => finish(true);
        audio.onerror = () => finish(false);
        try { audio.src = SOUND_URLS[key]; audio.load(); }
        catch { finish(false); }
    });
    loading.set(key, promise);
    void promise.finally(() => loading.delete(key));
    return promise;
}

/** Preload only installed recordings; concurrent callers share the same work. */
export function preloadAllSounds(): Promise<void> {
    preloadPromise ??= Promise.all(Object.keys(SOUND_URLS).map(loadSound)).then(() => undefined);
    return preloadPromise;
}

/** Existing action keys remain valid even when this build has no recording. */
export function playSound(soundKey: string, volume: number = 0.5): void {
    if (!Object.hasOwn(SOUND_URLS, soundKey) || failed.has(soundKey)) return;
    void loadSound(soundKey).then(audio => {
        if (!audio || failed.has(soundKey)) return;
        const clone = audio.cloneNode() as HTMLAudioElement;
        clone.volume = Math.max(0, Math.min(1, volume));
        const cleanup = () => { clone.onerror = null; clone.onended = null; };
        const unavailable = () => {
            failed.add(soundKey);
            audioCache.delete(soundKey);
            cleanup();
        };
        clone.onerror = unavailable;
        clone.onended = cleanup;
        void clone.play().catch(error => {
            // A gesture/autoplay denial is retryable; a missing/invalid recording is not.
            if (clone.error || error instanceof DOMException && error.name === 'NotSupportedError') unavailable();
            else cleanup();
        });
    });
}

/**
 * 音效类型映射 - 根据动作类型返回对应音效
 */
export function getSoundForAction(actionType: string, phase: 'start' | 'success' | 'fail'): string | null {
    const soundMap: Record<string, Record<string, string>> = {
        OPEN: {
            start: 'button_click',
            success: 'breaker_open',
            fail: 'failure_buzz',
        },
        CLOSE: {
            start: 'button_click',
            success: 'breaker_close',
            fail: 'failure_buzz',
        },
        CHARGE: {
            start: 'charge_pump',
            success: 'charge_complete',
            fail: 'failure_buzz',
        },
        RACK_IN: {
            start: 'rack_slide',
            success: 'rack_click',
            fail: 'failure_buzz',
        },
        RACK_OUT: {
            start: 'rack_slide',
            success: 'rack_click',
            fail: 'failure_buzz',
        },
        SWITCH_ON: {
            start: 'switch_rotate',
            success: 'switch_rotate',
            fail: 'failure_buzz',
        },
        SWITCH_OFF: {
            start: 'switch_rotate',
            success: 'switch_rotate',
            fail: 'failure_buzz',
        },
        LOTO_TAG_ON: {
            start: 'loto_attach',
            success: 'loto_attach',
            fail: 'failure_buzz',
        },
        LOTO_TAG_OFF: {
            start: 'loto_detach',
            success: 'loto_detach',
            fail: 'failure_buzz',
        },
        ATS_SET_SOURCE: {
            start: 'switch_rotate',
            success: 'switch_rotate',
            fail: 'failure_buzz',
        },
    };

    return soundMap[actionType]?.[phase] ?? null;
}

// 默认导出
export default {
    preloadAllSounds,
    playSound,
    getSoundForAction,
    SOUND_URLS,
};
