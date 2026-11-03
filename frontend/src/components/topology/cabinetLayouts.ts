/**
 * 配电柜布局常量
 * 从 SubstationScene3D.tsx 提取，用于 3D 场景渲染
 */

// ============ 真实配色 ============
export const COLORS = {
    cabinet: '#e8e4dc',
    door: '#d8d4cc',
    topStrip: '#1e3a5f',
    breaker: '#2d3748',
    floor: '#228b22',
    buttonRed: '#dc2626',
    buttonGreen: '#16a34a',
    warning: '#fbbf24',
    busbar: '#b87333',
};

// ============ 柜体类型定义 ============
export type CabinetType =
    | 'main'      // 进线柜 (Masterpact MT32 H1 3200A)
    | 'capacitor' // 电容补偿柜
    | 'chiller'   // 冷冻机动力柜
    | 'tie'       // 联络柜 (可抽出式断路器)
    | 'tie_loto'  // 联络柜带挂牌点
    | 'switch'    // 隔离开关柜 (固定式旋转手柄)
    | 'buspass'   // 母联过渡柜 (铜排过渡，无开关)
    | 'spare'     // 备用馈线柜
    | 'ats'       // ATS自动转换柜
    | 'gen'       // 发电机进线柜
    | 'drawer'    // 抽屉柜 (馈线柜)
    | 'filter'    // 有源滤波柜
    | 'motor';    // 电机控制柜

export interface CabinetConfig {
    id: string;
    dx: number;
    type: CabinetType;
    label: string;
    rating?: string;
    rows?: number;
}

// ============ 四象限布局 (根据CAD平面图) ============
// 左侧区域: T1(上排) + T2(下排)
// 右侧区域: T4(上排) + T3(下排)
// 市电I(蓝色)供给1#/3#，市电II(橙色)供给2#/4#
export const QUADRANTS = {
    T1: { cx: -12, cz: -8, label: '1# 变压器区', labelColor: '#3b82f6', busLabel: 'BUS1' },   // 左上 - 市电I
    T2: { cx: -12, cz: 8, label: '2# 变压器区', labelColor: '#f97316', busLabel: 'BUS2' },    // 左下 - 市电II
    T4: { cx: 12, cz: -8, label: '4# 变压器区', labelColor: '#f97316', busLabel: 'BUS4' },   // 右上 - 市电II
    T3: { cx: 12, cz: 8, label: '3# 变压器区', labelColor: '#3b82f6', busLabel: 'BUS3' },    // 右下 - 市电I
};

export type QuadrantKey = keyof typeof QUADRANTS;

// ============ 1# 变压器组 (T1) - 左上区, 共12台 ============
// 布局：变压器在右侧(最大dx)，低压柜向左延伸(编号1→大)
export const T1_CABINETS: CabinetConfig[] = [
    { id: '1AA12', dx: -5.5, type: 'drawer', label: '应急照明', rows: 8 },
    { id: '1AA11', dx: -4.5, type: 'drawer', label: '消控/弱电(主)', rows: 9 },
    { id: '1AA10', dx: -3.5, type: 'drawer', label: '冷水机组/空调', rows: 6 },
    { id: '1AA8', dx: -2.5, type: 'drawer', label: 'AV/排烟/电梯', rows: 9 },
    { id: '1AA7', dx: -1.5, type: 'drawer', label: '馈电柜', rows: 10 },
    { id: '1AA6', dx: -0.5, type: 'motor', label: '冷却塔1(主)', rows: 1 },
    { id: '1AA5', dx: 0.5, type: 'tie', label: '母联柜', rating: '3200A' },
    { id: '1AA4', dx: 1.5, type: 'drawer', label: '冷水机组/备用', rows: 2 },
    { id: '1AA3', dx: 2.5, type: 'filter', label: '有源滤波柜', rows: 0 },
    { id: '1AA2', dx: 3.5, type: 'capacitor', label: '无功补偿柜#2', rows: 0 },
    { id: '1AA1', dx: 4.5, type: 'capacitor', label: '无功补偿柜#1', rows: 0 },
    { id: '1AA0', dx: 5.5, type: 'main', label: 'T1进线柜', rating: '3200A' },
];

// ============ 2# 变压器组 (T2) - 左下区, 共12台 ============
// 布局：变压器在右侧(最大dx)，低压柜向左延伸(编号1→大)
export const T2_CABINETS: CabinetConfig[] = [
    { id: '2AA12', dx: -5.5, type: 'drawer', label: '裙房照明', rows: 7 },
    { id: '2AA11', dx: -4.5, type: 'drawer', label: '宴会厅照明', rows: 7 },
    { id: '2AA10', dx: -3.5, type: 'drawer', label: 'SPA/排烟/电梯', rows: 8 },
    { id: '2AA9', dx: -2.5, type: 'drawer', label: '泳池/SPA/洗衣', rows: 8 },
    { id: '2AA8', dx: -1.5, type: 'drawer', label: '厨房动力', rows: 5 },
    { id: '2AA7', dx: -0.5, type: 'drawer', label: '宴会厅动力', rows: 8 },
    { id: '2AA5', dx: 0.5, type: 'switch', label: '母联柜(旋转)', rating: '3200A' },
    { id: '2AA6', dx: 1.5, type: 'motor', label: '冷却泵3(备)', rows: 1 },
    { id: '2AA4', dx: 2.5, type: 'drawer', label: '冷水机组/锅炉', rows: 2 },
    { id: '2AA3', dx: 3.5, type: 'filter', label: '有源滤波柜', rows: 0 },
    { id: '2AA2', dx: 4.5, type: 'capacitor', label: '无功补偿柜#2', rows: 0 },
    { id: '2AA1', dx: 5.5, type: 'capacitor', label: '无功补偿柜#1', rows: 0 },
    { id: '2AA0', dx: 6.5, type: 'main', label: 'T2进线柜', rating: '3200A' },
];

// ============ 3# 变压器组 (T3) - 右下区 (应急核心), 共13台 ============
// 布局：变压器在左侧(最小dx)，低压柜向右延伸(编号1→大)
export const T3_CABINETS: CabinetConfig[] = [
    { id: '3AA0', dx: -6.0, type: 'main', label: 'T3进线柜', rating: '3200A' },
    { id: '3AA1', dx: -5.0, type: 'capacitor', label: '无功补偿柜#1', rows: 0 },
    { id: '3AA2', dx: -4.0, type: 'capacitor', label: '无功补偿柜#2', rows: 0 },
    { id: '3AA3', dx: -3.0, type: 'filter', label: '有源滤波柜', rows: 0 },
    { id: '3AA4', dx: -2.0, type: 'drawer', label: '南侧客房照明干线', rows: 2 },
    { id: '3AA5', dx: -1.0, type: 'drawer', label: '北侧客房/德国餐厅', rows: 9 },
    { id: '3AA6', dx: 0.0, type: 'tie_loto', label: '母联柜', rating: '3200A' },
    { id: '3AA7', dx: 1.0, type: 'ats', label: '油机切换柜', rating: '1600A' },
    { id: '3AA8', dx: 2.0, type: 'gen', label: '发电机进线', rating: '1600A' },
    { id: '3AA9', dx: 3.0, type: 'drawer', label: '生活泵/锅炉/空调', rows: 10 },
    { id: '3AA10', dx: 4.0, type: 'drawer', label: '安防/弱电/照明', rows: 10 },
    { id: '3AA11', dx: 5.0, type: 'drawer', label: '消防变配电/泵房', rows: 9 },
    { id: '3AA12', dx: 6.0, type: 'drawer', label: '消控/应急照明', rows: 9 },
];

// ============ 4# 变压器组 (T4) - 右上区, 共11台 ============
// 布局：变压器在左侧(最小dx)，低压柜向右延伸(编号1→大)
export const T4_CABINETS: CabinetConfig[] = [
    { id: '4AA0', dx: -5.0, type: 'main', label: 'T4进线柜', rating: '3200A' },
    { id: '4AA1', dx: -4.0, type: 'capacitor', label: '无功补偿柜#1', rows: 0 },
    { id: '4AA2', dx: -3.0, type: 'capacitor', label: '无功补偿柜#2', rows: 0 },
    { id: '4AA3', dx: -2.0, type: 'filter', label: '有源滤波柜', rows: 0 },
    { id: '4AA4', dx: -1.0, type: 'tie', label: 'ATS常用源馈出', rating: '1000A' },
    { id: '4AA5', dx: 0.0, type: 'drawer', label: '厨房/洗衣/充电桩', rows: 8 },
    { id: '4AA6', dx: 1.0, type: 'switch', label: '母联柜(旋转)', rating: '2500A' },
    { id: '4AA7', dx: 2.0, type: 'drawer', label: '生活泵/锅炉/冷库', rows: 10 },
    { id: '4AA8', dx: 3.0, type: 'drawer', label: '安防/IT/照明', rows: 10 },
    { id: '4AA9', dx: 4.0, type: 'drawer', label: '变配电所/消防泵', rows: 9 },
    { id: '4AA10', dx: 5.0, type: 'drawer', label: '消控/应急照明', rows: 9 },
];

// ============ 所有柜体配置 ============
export const ALL_CABINETS = [...T1_CABINETS, ...T2_CABINETS, ...T3_CABINETS, ...T4_CABINETS];

// ============ 获取设备位置 ============
export function getDevicePosition(deviceId: string): [number, number, number] | null {
    const quadrantMappings = [
        { q: QUADRANTS.T1, cabs: T1_CABINETS },
        { q: QUADRANTS.T2, cabs: T2_CABINETS },
        { q: QUADRANTS.T3, cabs: T3_CABINETS },
        { q: QUADRANTS.T4, cabs: T4_CABINETS },
    ];
    for (const { q, cabs } of quadrantMappings) {
        const c = cabs.find(x => x.id === deviceId);
        if (c) return [q.cx + c.dx, 0, q.cz];
    }
    return null;
}

// ============ 查找柜体配置 ============
export function findCabinetConfig(deviceId: string): CabinetConfig | undefined {
    return ALL_CABINETS.find(c => c.id === deviceId);
}

// ============ 柜体类型判断辅助函数 ============
export function isMasterpactCabinet(type: CabinetType): boolean {
    return ['main', 'tie', 'tie_loto', 'switch', 'ats', 'gen'].includes(type);
}

export function canOpenPanel(type: CabinetType): boolean {
    return ['main', 'tie', 'tie_loto'].includes(type);
}
