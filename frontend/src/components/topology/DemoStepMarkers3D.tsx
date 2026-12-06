import { Html } from '@react-three/drei';
import { demoFocusForAction, worldFocusPoint, type DemoStepInstruction } from './demoFocus';

type PositionInfo = { position: [number, number, number]; rotationY: number };

/** 让相邻部件（本体按钮与右下锁牌）的编号错开，避免悬浮标签互相压住。 */
const PIN_OFFSET: Record<string, [number, number, number]> = {
    body: [-.12, .02, .02],
    lock: [.30, -.02, .06],
    key: [-.02, .04, .04],
    rack: [.04, .02, .04],
    spring: [.02, .03, .04],
    switch: [.05, .02, .04],
    ats: [.05, .02, .04],
    whole: [0, 0, 0],
    reset: [.06, .03, .04],
    meter: [.06, .02, .04],
};

/**
 * 示范步骤的悬浮编号。
 *
 * 只画当前步骤里能落到实体部件的动作：同一部件的重复动作合并成一个编号（如“3·4”），
 * 当前动作琥珀色，已完成绿色，未到灰色。独立检查等无实体动作不画针脚，但仍占编号。
 */
export function DemoStepMarkers3D({ instructions, activeId, positionOf }: {
    instructions: DemoStepInstruction[];
    activeId?: string;
    positionOf: (deviceId: string) => PositionInfo | null;
}) {
    if (!activeId) return null;
    const activeIndex = instructions.findIndex(item => item.id === activeId);
    if (activeIndex < 0) return null;
    const groups = new Map<string, { numbers: number[]; action: string; label: string; point: [number, number, number]; rotationY: number; deviceId: string }>();
    for (const instruction of instructions) {
        if (!instruction.action || !instruction.deviceId) continue;
        const info = positionOf(instruction.deviceId);
        if (!info) continue;
        const focus = demoFocusForAction(instruction.action);
        const key = `${instruction.deviceId}:${focus.kind}:${focus.point.join(',')}`;
        const offset = PIN_OFFSET[focus.kind] ?? [0, 0, 0];
        const point: [number, number, number] = [focus.point[0] + offset[0], focus.point[1] + offset[1], focus.point[2] + offset[2]];
        const world = worldFocusPoint(info.position, info.rotationY, point);
        const group = groups.get(key);
        if (group) group.numbers.push(instruction.index + 1);
        else groups.set(key, { numbers: [instruction.index + 1], action: instruction.action, label: focus.actionLabel, point: world, rotationY: info.rotationY, deviceId: instruction.deviceId! });
    }
    const all = [...groups.entries()];
    const multiDevice = new Set(all.map(([, group]) => group.deviceId)).size > 1;
    const activeEntry = all.find(([, group]) => group.numbers.includes(activeIndex + 1));
    // 只保留当前动作和下两个实体动作，避免 5–6 个标签在柜前叠成一团；完整顺序在左侧步骤卡和顶部动作号里。
    const upcoming = all
        .filter(([, group]) => group !== activeEntry?.[1] && group.numbers.some(number => number > activeIndex + 1))
        .sort((a, b) => Math.min(...a[1].numbers) - Math.min(...b[1].numbers))
        .slice(0, 2);
    const visible = activeEntry ? [activeEntry, ...upcoming] : [];
    return <>
        {visible.map(([key, group]) => {
            const active = group.numbers.includes(activeIndex + 1);
            const state = active ? 'active' : 'pending';
            const offset = .18;
            const position: [number, number, number] = [
                group.point[0] + Math.sin(group.rotationY) * offset,
                group.point[1] + .14,
                group.point[2] + Math.cos(group.rotationY) * offset,
            ];
            const label = `${multiDevice ? `${group.deviceId} ` : ''}${group.label}`;
            return <Html key={key} position={position} center wrapperClass="demo-step-marker" zIndexRange={[10, 0]} style={{ pointerEvents: 'none' }}>
                <div className={`demo-step-pin ${state}`} data-demo-step-pin data-step-numbers={group.numbers.join(',')} data-step-device={group.deviceId} title={`动作 ${group.numbers.join('、')} · ${label}${active ? '（当前）' : '（下一步）'}`}>
                    <span className="demo-step-pin-number">{group.numbers.join('·')}</span>
                    <span className="demo-step-pin-label">{label}</span>
                </div>
            </Html>;
        })}
    </>;
}
