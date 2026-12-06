import type { EdgePowerView } from 'lv-switchgear-sim-core';
/** Pure visual adapter: never recompute electrical connectivity in a component. */
export function pathIsEnergized(edge: EdgePowerView | undefined): boolean {
    return edge?.energized === true;
}
export function edgePowerLabel(edge: EdgePowerView): string {
    const state = edge.conflict ? `多源冲突 ${edge.sources.join(' + ')}` : edge.energized ? `有压 · ${edge.source}` : '失电';
    const direction = edge.direction === 'FORWARD' ? ' →' : edge.direction === 'REVERSE' ? ' ←' : '';
    return `${state} · ${edge.conductive ? '导通' : '断开'}${direction}`;
}
