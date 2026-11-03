/**
 * 音效管理器
 * 预加载和播放操作音效
 */

// 音效 URL 映射
const SOUND_URLS: Record<string, string> = {
    // 按钮音效
    button_click: '/sounds/button-click.mp3',

    // 断路器音效
    breaker_close: '/sounds/breaker-close.mp3',
    breaker_open: '/sounds/breaker-open.mp3',

    // 储能音效
    charge_pump: '/sounds/charge-pump.mp3',
    charge_complete: '/sounds/charge-complete.mp3',

    // 摇柄音效
    rack_slide: '/sounds/rack-slide.mp3',
    rack_click: '/sounds/rack-click.mp3',

    // 旋转开关
    switch_rotate: '/sounds/switch-rotate.mp3',

    // LOTO
    loto_attach: '/sounds/loto-attach.mp3',
    loto_detach: '/sounds/loto-detach.mp3',

    // 失败/警告
    failure_buzz: '/sounds/failure-buzz.mp3',
    warning_beep: '/sounds/warning-beep.mp3',
};

// 音效缓存
const audioCache: Map<string, HTMLAudioElement> = new Map();

// 是否已预加载
let preloaded = false;

/**
 * 预加载所有音效
 * 应在应用初始化时调用
 */
export async function preloadAllSounds(): Promise<void> {
    if (preloaded) return;

    const loadPromises = Object.entries(SOUND_URLS).map(async ([key, url]) => {
        try {
            const audio = new Audio();
            audio.preload = 'auto';

            // 创建一个加载完成的 Promise
            await new Promise<void>((resolve, reject) => {
                audio.oncanplaythrough = () => resolve();
                audio.onerror = () => reject(new Error(`Failed to load ${url}`));
                audio.src = url;
                audio.load();

                // 超时保护
                setTimeout(resolve, 3000);
            });

            audioCache.set(key, audio);
        } catch (error) {
            // 音效文件缺失时静默处理（生产环境不必要有音效）
            // 如需调试，可取消下面注释
            // console.debug(`[SoundManager] Skipped ${key}:`, error);
        }
    });

    await Promise.allSettled(loadPromises);
    preloaded = true;
    console.log('[SoundManager] Preloaded', audioCache.size, 'sounds');
}

/**
 * 播放音效
 * @param soundKey 音效键名
 * @param volume 音量 0-1
 */
export function playSound(soundKey: string, volume: number = 0.5): void {
    const audio = audioCache.get(soundKey);

    if (!audio) {
        // 尝试直接播放（如果未预加载）
        const url = SOUND_URLS[soundKey];
        if (url) {
            const newAudio = new Audio(url);
            newAudio.volume = Math.max(0, Math.min(1, volume));
            newAudio.play().catch(() => {
                // 忽略自动播放限制错误
            });
        }
        return;
    }

    // 克隆音频以支持重叠播放
    const clone = audio.cloneNode() as HTMLAudioElement;
    clone.volume = Math.max(0, Math.min(1, volume));
    clone.play().catch(() => {
        // 忽略自动播放限制错误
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
