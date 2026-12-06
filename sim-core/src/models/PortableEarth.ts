import type { FivePreventionConfig, PortableEarthState, SafetyAction, SafetyEvaluationContext } from '../types';
import { safetyRequire } from '../engine/safetyErrors';
export function planPortableEarth(action: Extract<SafetyAction, {
    kitId: string;
}>, fact: PortableEarthState, definition: FivePreventionConfig, context: SafetyEvaluationContext): void {
    const kit = definition.portableEarths.find(item => item.id === fact.id);
    safetyRequire(kit, 'UNKNOWN_EARTH_KIT', '地线套件未配置。');
    safetyRequire(!fact.ownerId || fact.ownerId === context.actorId, 'EARTH_KIT_IN_USE', '该地线由其他操作者占用。');
    if ('workId' in action)
        safetyRequire(!fact.workId || fact.workId === action.workId, 'EARTH_WORK_MISMATCH', '该地线已属于其他作业。');
    if ('earthingPointId' in action) {
        const point = definition.earthingPoints.find(item => item.id === action.earthingPointId);
        safetyRequire(point && kit.earthingPointIds.includes(point.id) && kit.voltageDomainIds.includes(point.voltageDomainId), 'WRONG_EARTHING_POINT', '接地点不在此套件的适用范围。');
        safetyRequire(Object.values(fact.conductors).every(connection => connection?.state !== 'CONNECTED' || connection.regionId === point.regionId), 'EARTH_KIT_REGION_MISMATCH', '同套地线不能混接不同作业区域。');
        if (fact.groundEnd === 'CONNECTED')
            safetyRequire(definition.earthingPoints.some(target => target.id === fact.groundPointId && target.regionId === point.regionId), 'EARTH_KIT_REGION_MISMATCH', '接地端与导体端必须属于同一作业区域。');
        if ('phase' in action)
            safetyRequire(kit.phases.includes(action.phase) && point.phases.includes(action.phase), 'WRONG_EARTH_PHASE', '接地点或套件不支持该相别。');
    }
    const before = JSON.stringify(fact);
    switch (action.type) {
        case 'PORTABLE_EARTH_GROUND_CONNECT':
            safetyRequire(fact.groundEnd !== 'UNKNOWN', 'GROUND_END_UNKNOWN', '接地端状态未知。');
            safetyRequire(fact.groundEnd !== 'CONNECTED' || fact.groundPointId === action.earthingPointId, 'GROUND_END_ALREADY_CONNECTED', '接地端已连接至其他接地点。');
            fact.groundEnd = 'CONNECTED';
            fact.groundPointId = action.earthingPointId;
            fact.ownerId = context.actorId;
            fact.workId = action.workId;
            break;
        case 'PORTABLE_EARTH_PHASE_CONNECT': {
            const point = definition.earthingPoints.find(item => item.id === action.earthingPointId)!;
            safetyRequire(fact.conductors[action.phase] && fact.conductors[action.phase]?.state !== 'UNKNOWN', 'EARTH_PHASE_UNKNOWN', '导体端位置未知。');
            const existing = fact.conductors[action.phase];
            safetyRequire(existing?.state !== 'CONNECTED' || existing.earthingPointId === point.id, 'EARTH_PHASE_ALREADY_CONNECTED', '该导体端已连接到其他区域。');
            fact.conductors[action.phase] = { state: 'CONNECTED', earthingPointId: point.id, regionId: point.regionId };
            fact.ownerId = context.actorId;
            fact.workId = action.workId;
            break;
        }
        case 'PORTABLE_EARTH_PHASE_DISCONNECT':
            safetyRequire(kit.phases.includes(action.phase) && fact.conductors[action.phase] && fact.conductors[action.phase]?.state !== 'UNKNOWN', 'EARTH_PHASE_UNKNOWN', '导体端位置未知或相别不适用。');
            fact.conductors[action.phase] = { state: 'DISCONNECTED' };
            break;
        case 'PORTABLE_EARTH_GROUND_DISCONNECT':
            safetyRequire(!kit.conductorsFirstOnRemoval || kit.phases.every(phase => fact.conductors[phase]?.state === 'DISCONNECTED'), 'REMOVE_CONDUCTORS_FIRST', '按教学配置先拆全部导体端，再拆接地端。');
            safetyRequire(fact.groundEnd !== 'UNKNOWN', 'GROUND_END_UNKNOWN', '接地端状态未知。');
            fact.groundEnd = 'DISCONNECTED';
            delete fact.groundPointId;
            break;
    }
    if (fact.groundEnd === 'DISCONNECTED' && kit.phases.every(phase => fact.conductors[phase]?.state === 'DISCONNECTED')) {
        fact.ownerId = null;
        fact.workId = null;
    }
    if (before !== JSON.stringify(fact))
        fact.revision++;
}
