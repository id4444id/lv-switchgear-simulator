import { SafetyScenePanelTarget } from './SafetyScenePanelTarget';
import { useContext, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { Group, Vector3 } from 'three';
import { SafetyDetailVisibility } from './SafetyDetailVisibility';
import { Html } from '@react-three/drei';
import type { Safety3DProps, SafetyPoint3D } from './safety3DView';
import type { SafetyActionOption } from './safetyPanelTypes';
import { projectSafetyActionOption, submitSafetyActionOption, safetyActionTargetLabel } from './safetyActionPreview';
import './safety.css';



// React 19 callback-ref cleanup owns this DOM-only positioning lifecycle.
// Drei moves the Html anchor with the camera without a DOM resize, so follow
// the anchor only while open; absolute offsets remain local to its transform.
function positionSceneMenu(menu: HTMLDetailsElement | null) {
    if (!menu) return;
    const list = menu.querySelector<HTMLElement>('.safety-controls-3d-list');
    const scene = menu.closest<HTMLElement>('.scene-viewport');
    if (!list || !scene) return;
    let frame = 0;
    const set = (key: 'width' | 'maxHeight' | 'left' | 'top', value: number) => {
        const px = `${value}px`;
        if (list.style[key] !== px) list.style[key] = px;
    };
    const place = () => {
        const viewport = scene.getBoundingClientRect();
        const anchor = menu.getBoundingClientRect();
        const left = Math.max(8, viewport.left + 8);
        const right = Math.min(window.innerWidth - 8, viewport.right - 8);
        const top = Math.max(8, viewport.top + 8);
        const bottom = Math.min(window.innerHeight, viewport.bottom) - 48;
        const scale = menu.offsetWidth > 0 ? anchor.width / menu.offsetWidth : 1;
        const pixelsPerCssPixel = Number.isFinite(scale) && scale > 0 ? scale : 1;
        const width = Math.min(236 * pixelsPerCssPixel, Math.max(1, right - left));
        set('width', width / pixelsPerCssPixel);
        set('maxHeight', Math.min(260, Math.max(1, bottom - top) / pixelsPerCssPixel));
        const height = list.getBoundingClientRect().height;
        const preferredLeft = anchor.right + 12 + width <= right ? anchor.right + 12 : anchor.left - width - 12;
        const x = Math.max(left, Math.min(preferredLeft, right - width));
        const y = Math.max(top, Math.min(anchor.top, bottom - height));
        // Absolute positioning starts at the padding edge, inside the border.
        set('left', (x - anchor.left) / pixelsPerCssPixel - menu.clientLeft);
        set('top', (y - anchor.top) / pixelsPerCssPixel - menu.clientTop);
    };
    const follow = () => {
        if (!menu.open) return;
        place();
        frame = window.requestAnimationFrame(follow);
    };
    const toggle = () => {
        window.cancelAnimationFrame(frame);
        if (menu.open) follow();
    };
    menu.addEventListener('toggle', toggle);
    toggle();
    return () => {
        menu.removeEventListener('toggle', toggle);
        window.cancelAnimationFrame(frame);
    };
}



export function SafetyPlate3D({ position, text, detail = false, alwaysVisible = false }: { position: SafetyPoint3D; text: string; detail?: boolean; alwaysVisible?:boolean }) {
    const visible = useContext(SafetyDetailVisibility);
    const anchor = useRef<Group>(null);
    const point = useMemo(()=>new Vector3(),[]);
    const [near,setNear] = useState(true);
    const lastNear=useRef(true);
    useFrame(({camera})=>{if(!anchor.current)return;anchor.current.getWorldPosition(point);const next=alwaysVisible||camera.position.distanceTo(point)<=8;if(next!==lastNear.current){lastNear.current=next;setNear(next);}});
    if (!visible) return null;
    return <group position={position} ref={anchor}>{near && <Html position={[0,0,0]} center zIndexRange={[2, 0]} distanceFactor={detail ? undefined : 3} style={{ pointerEvents: 'none' }}><div className={detail ? 'scene-label-sm safety-plate-3d safety-plate-detail' : 'safety-plate-3d'}>{text}</div></Html>}</group>;
}
export function SafetyControl3D({ options, context, position, title = '现场操作' }: {
    options: readonly SafetyActionOption[];
    context: Pick<Safety3DProps, 'busy' | 'readOnly' | 'onAction'>;
    position: SafetyPoint3D;
    title?: string;
}) {
    const target = useContext(SafetyScenePanelTarget);
    if (options.length === 0) return null;
    const menu = <details ref={positionSceneMenu} name="scene-safety-actions" className="safety-controls-3d" aria-label="三维等价操作入口"
        onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
        <summary>{title}（{options.length}）</summary>
        <div className="safety-controls-3d-list">
            {options.map(option => {
                const preview = projectSafetyActionOption(option, context);
                return <div className="safety-controls-3d-option" key={option.id}>
                    <button type="button" data-safety-command={JSON.stringify(option.action)} disabled={!preview.allowed} aria-label={`${option.label} · ${safetyActionTargetLabel(option.action)}：${preview.reason}`}
                        onClick={() => submitSafetyActionOption(option, context)}>{option.label}</button>
                    <p>{safetyActionTargetLabel(option.action)} · {preview.reason}</p>
                </div>;
            })}
        </div>
    </details>;
    return target ? <Html portal={target} wrapperClass="scene-flow-portal" style={{position:'static'}}>{menu}</Html> : <Html position={position} zIndexRange={[20, 10]} style={{ transform: 'translateX(-50%)' }}>{menu}</Html>;
}
