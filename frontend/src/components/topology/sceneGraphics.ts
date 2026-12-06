/** Rendering quality only: device state, geometry, labels and input targets are unchanged. */
export interface SceneGraphicsPolicy {
    tier: 'standard' | 'software';
    antialias: boolean;
    shadows: boolean;
}
const standard: SceneGraphicsPolicy = Object.freeze({ tier: 'standard', antialias: true, shadows: true });
const software: SceneGraphicsPolicy = Object.freeze({ tier: 'software', antialias: false, shadows: false });
let cached: SceneGraphicsPolicy | undefined;

/** Probe once, then release the temporary context; MSAA must be selected before Canvas creates its context. */
export function getSceneGraphicsPolicy(): SceneGraphicsPolicy {
    if (cached) return cached;
    if (typeof document === 'undefined') return standard;
    const canvas = document.createElement('canvas');
    let gl: WebGL2RenderingContext | null = null;
    try {
        gl = canvas.getContext('webgl2', { antialias: false });
        const debug = gl?.getExtension('WEBGL_debug_renderer_info');
        const renderer: unknown = debug && gl ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : '';
        // Unknown/blocked renderer information retains the standard path rather than guessing hardware capabilities.
        cached = typeof renderer === 'string' && /swiftshader|llvmpipe|lavapipe|software rasterizer/i.test(renderer) ? software : standard;
        return cached;
    } catch {
        return (cached = standard);
    } finally {
        gl?.getExtension('WEBGL_lose_context')?.loseContext();
    }
}
