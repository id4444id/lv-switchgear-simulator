import type { CabinetFocus } from '../../config/cabinetMotion';

/**
 * 示范镜头的子动作取景。
 *
 * 步骤标题只说明“做什么”，镜头和示范动作必须落到同一个部件上：
 * 分合闸看按钮，拔插钥匙看钥匙座，摇出摇入看摇架，储能看储能手柄，挂牌看锁牌。
 * 点位沿用柜内模型的局部坐标（x/y/z），由场景按柜体朝向转换到世界坐标。
 */
export type DemoFocusKind = CabinetFocus | 'switch' | 'ats';

export interface DemoStepInstruction {
    id: string;
    /** 在当前步骤内的 0 基序号；悬浮编号显示 index+1，和顶部“动作 x/y”一致。 */
    index: number;
    action?: string | null;
    deviceId?: string | null;
}

export interface DemoFocus {
    kind: DemoFocusKind;
    /** 柜内局部坐标；y 为绝对高度。 */
    point: [number, number, number];
    distance: number;
    side?: number;
    /** 画面上的部件名称。 */
    label: string;
    /** 动作名称，用于 HUD 与无障碍文本。 */
    actionLabel: string;
}

const FOCUS: Record<DemoFocusKind, Omit<DemoFocus, 'kind' | 'actionLabel'>> = {
    body: { point: [0, 1.08, .24], distance: 2.6, side: .45, label: '断路器本体与分合按钮' },
    whole: { point: [0, 1.06, .18], distance: 2.9, side: .25, label: '柜前全貌' },
    key: { point: [-.215, 1.435, .33], distance: 1.2, side: .08, label: '钥匙联锁与钥匙座' },
    rack: { point: [0, .5, .4], distance: 1.75, side: .12, label: '摇架与摇柄机构' },
    spring: { point: [-.055, 1.675, .29], distance: 1.35, side: .12, label: '储能手柄与弹簧指示' },
    lock: { point: [.13, 1.08, .4], distance: 1.45, side: .18, label: '锁牌与挂牌位置' },
    reset: { point: [-.45, 1.53, .3], distance: 1.15, side: .16, label: '机械复位按钮' },
    meter: { point: [-.385, 1.12, .3], distance: 1.15, side: .12, label: 'Micrologic 仪表' },
    switch: { point: [0, 1.1, .34], distance: 1.7, side: .18, label: '固定式旋转手柄' },
    ats: { point: [0, 1.1, .4], distance: 1.9, side: .2, label: 'ATS 控制器与旁路手柄' },
    contacts: { point: [.15, .60, .36], distance: .62, side: .05, label: '位置触点 CE/CT/CD' },
    ready: { point: [.17, 1.23, .33], distance: .58, side: .05, label: '就绪指示与原因' },
    trip: { point: [-.37, 1.58, .33], distance: .62, side: .08, label: '脱扣与复位' },
};

const ACTION_FOCUS: Record<string, { kind: DemoFocusKind; actionLabel: string }> = {
    OPEN: { kind: 'body', actionLabel: '分闸' },
    CLOSE: { kind: 'body', actionLabel: '合闸' },
    BREAKER_OPEN: { kind: 'body', actionLabel: '分闸' },
    BREAKER_CLOSE: { kind: 'body', actionLabel: '合闸' },
    BREAKER_TRIP: { kind: 'trip', actionLabel: '保护脱扣' },
    CHARGE: { kind: 'spring', actionLabel: '手动储能' },
    BREAKER_CHARGE: { kind: 'spring', actionLabel: '手动储能' },
    RACK_IN: { kind: 'rack', actionLabel: '摇入一档' },
    RACK_OUT: { kind: 'rack', actionLabel: '摇出一档' },
    BREAKER_RACK_IN: { kind: 'rack', actionLabel: '摇入一档' },
    BREAKER_RACK_OUT: { kind: 'rack', actionLabel: '摇出一档' },
    KEY_INSERT: { kind: 'key', actionLabel: '插入钥匙' },
    KEY_REMOVE: { kind: 'key', actionLabel: '拔出钥匙' },
    LOTO_ATTACH: { kind: 'lock', actionLabel: '悬挂锁牌' },
    LOTO_REMOVE: { kind: 'lock', actionLabel: '摘除锁牌' },
    LOTO_TAG_ON: { kind: 'lock', actionLabel: '悬挂锁牌' },
    LOTO_TAG_OFF: { kind: 'lock', actionLabel: '摘除锁牌' },
    RESET_TRIP: { kind: 'trip', actionLabel: '机械复位' },
    BREAKER_RESET: { kind: 'reset', actionLabel: '机械复位' },
    RESET_PROTECTION: { kind: 'trip', actionLabel: '保护指示复位' },
    SWITCH_CLOSE: { kind: 'switch', actionLabel: '旋转开关闭合' },
    SWITCH_OPEN: { kind: 'switch', actionLabel: '旋转开关断开' },
    SWITCH_ON: { kind: 'switch', actionLabel: '旋转开关闭合' },
    SWITCH_OFF: { kind: 'switch', actionLabel: '旋转开关断开' },
    ATS_SET_SOURCE: { kind: 'ats', actionLabel: 'ATS 选择电源' },
    ATS_CLOSE_OUTPUT: { kind: 'ats', actionLabel: 'ATS 输出闭合' },
    ATS_OPEN_OUTPUT: { kind: 'ats', actionLabel: 'ATS 输出断开' },
};

/** 没有实体动作（独立检查、物业服务等）时，回到柜前全貌，避免镜头停在上一个部件。 */
export function demoFocusForAction(action?: string | null): DemoFocus {
    const selected = action ? ACTION_FOCUS[action] : undefined;
    if (!selected) {
        const base = FOCUS.whole;
        return { kind: 'whole', actionLabel: action ? '核对当前状态' : '观察与检查', ...base };
    }
    return { kind: selected.kind, actionLabel: selected.actionLabel, ...FOCUS[selected.kind] };
}

/** 局部点位转世界坐标；与柜体 rotationY 使用同一套旋转约定。 */
export function worldFocusPoint(position: [number, number, number], rotationY: number, point: [number, number, number]): [number, number, number] {
    const cos = Math.cos(rotationY), sin = Math.sin(rotationY);
    return [
        position[0] + point[0] * cos + point[2] * sin,
        point[1],
        position[2] - point[0] * sin + point[2] * cos,
    ];
}
