import { useEffect, useRef } from 'react';
import { useFrame, useThree, type RootState } from '@react-three/fiber';
import type { Material, Texture } from 'three';

type FrameSubscription = RootState['internal']['subscribers'][number];
const retiredFrame: FrameSubscription['ref']['current'] = () => {};

function releaseRetiredFrames(subscriptions: readonly FrameSubscription[], gl: RootState['gl']) {
    for (const { ref, store } of subscriptions) {
        const owner = store.getState();
        // A recorded array can contain portal subscriptions: verify ownership at
        // release time, and never alter a callback belonging to any live renderer.
        if (owner.gl === gl && !owner.internal.active) ref.current = retiredFrame;
    }
}

function disconnectRetiredEvents(events: { disconnect?: () => void; connected?: unknown }) {
    events.disconnect?.();
    // R3F disconnect publishes a new manager object. Retire the captured old
    // manager too, so development ContextBridge snapshots cannot retain its DOM target.
    events.connected = undefined;
}

/** Owns the GPU resources that R3F's context-loss-only teardown does not release. */
export function SceneRendererLifetime() {
    const gl = useThree(state => state.gl);
    const get = useThree(state => state.get);
    const lease = useRef(0);
    const lookup = useRef<Texture | null>(null);
    const lastFrame = useRef<readonly FrameSubscription[]>([]);
    useFrame(({ scene, internal }) => {
        // Keep only the actual last array, not a history of retired subscriptions.
        lastFrame.current = internal.subscribers;
        if(!gl.domElement.dataset.sceneRendererReady)queueMicrotask(()=>{
            // Observe the context owned by Three after an actual draw. External
            // probes must never create a default context before Canvas initializes.
            if(!get().internal.active||get().gl!==gl||gl.info.render.calls===0)return;
            const context=gl.getContext();if(context.isContextLost())return;
            const debug=context.getExtension('WEBGL_debug_renderer_info');
            const renderer:unknown=debug?context.getParameter(debug.UNMASKED_RENDERER_WEBGL):'';
            gl.domElement.dataset.sceneRenderer=typeof renderer==='string'?renderer:'';
            gl.domElement.dataset.sceneAntialias=String(context.getContextAttributes()?.antialias??false);
            gl.domElement.dataset.sceneFirstDrawCalls=String(gl.info.render.calls);
            gl.domElement.dataset.sceneRendererReady='true';
        });
        if (lookup.current) return;
        // Three r182 uploads a module-shared DFG lookup for standard materials. Each
        // upload adds a dispose listener retaining that renderer's WebGL context.
        // Read its actual uniform once; do not import a second copy of Three's LUT.
        const findLookup = () => scene.traverse(object => {
            if (lookup.current || !('material' in object)) return;
            const materials = (Array.isArray(object.material) ? object.material : [object.material]) as Material[];
            for (const material of materials) {
                if (!gl.properties.has(material)) continue;
                const cached = gl.properties.get(material) as { uniforms?: { dfgLUT?: { value?: Texture } } };
                const texture = cached.uniforms?.dfgLUT?.value;
                if (texture?.isTexture && texture.name === 'DFG_LUT') lookup.current = texture;
            }
        });
        findLookup();
        // A paused demand-rendered Canvas may render only once: its first upload
        // happens after useFrame, so observe it in the same turn after rendering.
        if (!lookup.current) queueMicrotask(findLookup);
    });
    useEffect(() => {
        const generation = ++lease.current;
        const ownsRenderer = () => lease.current === generation;
        const mountedFrames = get().internal.subscribers;
        return () => {
            // StrictMode's setup-cleanup-setup replay must not dispose its live renderer.
            queueMicrotask(() => {
                const state = get();
                if (!ownsRenderer() || state.gl !== gl || state.internal.active) return;
                // R3F keeps module-level references to its last subscriber array and
                // callback. Its unsubscribe removes entries from the store, but does
                // not clear those old callback refs (which retain entire Html roots).
                // Release only snapshots of this retired Canvas; no global patch or
                // synthetic frame, and no changes to the live continuous frame loop.
                releaseRetiredFrames(mountedFrames, gl);
                releaseRetiredFrames(lastFrame.current, gl);
                releaseRetiredFrames(state.internal.subscribers, gl);
                lastFrame.current = [];
                const events = state.events;
                const target = events.connected;
                const ownsTarget = target instanceof HTMLElement && target !== document.body && target.contains(gl.domElement);
                disconnectRetiredEvents(events);
                // R3F retains its last frame subscription between Canvas roots. Html's
                // callback captures this Canvas-owned target: detach its retired subtree
                // so the callback cannot keep the entire former training page alive.
                // External event sources are never removed.
                if (ownsTarget) target.remove();
                gl.domElement.remove();
                // Texture.dispose releases per-renderer GPU allocations/listeners, not
                // its source data. A subsequently mounted renderer uploads it normally.
                lookup.current?.dispose();
                lookup.current = null;
                gl.dispose();
            });
        };
    }, [gl, get]);
    return null;
}
