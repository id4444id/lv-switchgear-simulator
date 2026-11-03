/**
 * 柜体布局配置类型定义与加载器
 * 从 quadrantLayout.json 读取配置
 */

import layoutConfig from './quadrantLayout.json';

// ============ 类型定义 ============

/** 柜体类型 */
export type CabinetType =
    | 'main'       // 进线柜 (Masterpact MT32 H1 3200A)
    | 'capacitor'  // 电容补偿柜
    | 'chiller'    // 冷冻机动力柜
    | 'tie'        // 联络柜 (可抽出式断路器)
    | 'tie_loto'   // 联络柜带挂牌点
    | 'switch'     // 隔离开关柜 (固定式旋转手柄)
    | 'buspass'    // 母联过渡柜 (铜排过渡，无开关)
    | 'spare'      // 备用馈线柜
    | 'ats'        // ATS自动转换柜
    | 'gen'        // 发电机进线柜
    | 'drawer'     // 抽屉柜 (馈线柜)
    | 'filter'     // 有源滤波柜
    | 'motor';     // 电机控制柜

/** 单个柜体配置 */
export interface CabinetConfig {
    id: string;
    dx: number;           // 相对于象限中心的X偏移
    type: CabinetType;
    label: string;
    rating?: string;      // 额定电流 (如 "3200A")
    rows?: number;        // 抽屉数量 (仅抽屉柜)
    busId?: string;       // 柜体所属母线（显式声明；查询走 getBusForCabinet）
}

/** 象限配置 */
export interface QuadrantConfig {
    cx: number;           // 象限中心X坐标
    cz: number;           // 象限中心Z坐标
    label: string;        // 象限标签
    labelColor: string;   // 标签颜色
    busLabel: string;     // 母线标签
}

/** 联络线配置 */
export interface TieLineConfig {
    id: string;
    label: string;
    breaker1Id: string;
    breaker2Id: string;
    quadrants: [string, string];
    color: string;
}

/** 市电供电线配置 */
export interface MainsSupplyConfig {
    id: string;
    label: string;
    color: string;
    targetBuses: Array<{
        busId: string;
        breakerId: string;
        quadrant: string;
    }>;
}

/** 颜色配置 */
export interface ColorConfig {
    cabinet: string;
    door: string;
    topStrip: string;
    breaker: string;
    floor: string;
    buttonRed: string;
    buttonGreen: string;
    warning: string;
    busbar: string;
}

/** 完整布局配置 */
export interface LayoutConfig {
    colors: ColorConfig;
    quadrants: Record<string, QuadrantConfig>;
    cabinets: Record<string, CabinetConfig[]>;
    tieLines: TieLineConfig[];
    mainsSupply: MainsSupplyConfig[];
}

// ============ 配置加载器 ============

/** 获取完整布局配置 */
export function getLayoutConfig(): LayoutConfig {
    // JSON 导入的数组字段无法表达 tuple 长度约束（例如 tieLines[].quadrants），这里做一次显式断言即可。
    return layoutConfig as unknown as LayoutConfig;
}

/** 获取颜色配置 */
export function getColors(): ColorConfig {
    return layoutConfig.colors as ColorConfig;
}

/** 获取象限配置 */
export function getQuadrants(): Record<string, QuadrantConfig> {
    return layoutConfig.quadrants as Record<string, QuadrantConfig>;
}

/** 获取指定象限的柜体列表 */
export function getCabinets(quadrantId: string): CabinetConfig[] {
    return (layoutConfig.cabinets as Record<string, CabinetConfig[]>)[quadrantId] || [];
}

/** 获取所有柜体（平铺） */
export function getAllCabinets(): CabinetConfig[] {
    const cabinets = layoutConfig.cabinets as Record<string, CabinetConfig[]>;
    return Object.values(cabinets).flat();
}

/**
 * 柜体所属母线：显式 busId 优先，未配置时退回编号首字符并保留兜底语义。
 * 禁止在调用方各自做首字符推断。
 */
export function getBusForCabinet(id: string): string {
    const cab = getCabinetById(id);
    if (cab?.busId) return cab.busId;
    return `BUS${id.charAt(0)}`;
}

/** 根据ID查找柜体 */
export function getCabinetById(id: string): CabinetConfig | undefined {
    return getAllCabinets().find(c => c.id === id);
}

/** 获取联络线配置 */
export function getTieLines(): TieLineConfig[] {
    return layoutConfig.tieLines as TieLineConfig[];
}

/** 获取市电供电线配置 */
export function getMainsSupply(): MainsSupplyConfig[] {
    return layoutConfig.mainsSupply as MainsSupplyConfig[];
}

/** 判断柜体类型是否为可控断路器 */
export function isControllableCabinet(type: CabinetType): boolean {
    return ['main', 'tie', 'tie_loto', 'switch', 'ats', 'gen'].includes(type);
}

/** 获取柜体类型的显示名称 */
export function getCabinetTypeName(type: CabinetType): string {
    const names: Record<CabinetType, string> = {
        main: '进线柜',
        capacitor: '电容补偿柜',
        chiller: '冷冻机柜',
        tie: '联络柜',
        tie_loto: '联络柜(挂牌)',
        switch: '联络柜(固定)',
        buspass: '母联过渡柜',
        spare: '备用柜',
        ats: 'ATS柜',
        gen: '发电机柜',
        drawer: '抽屉柜',
        filter: '滤波柜',
        motor: '电机控制柜',
    };
    return names[type] || type;
}

/** 获取柜体类型的顶条颜色 */
export function getCabinetTopColor(type: CabinetType): string {
    const colors: Record<CabinetType, string> = {
        main: '#1e3a5f',      // 深蓝
        ats: '#059669',       // 绿色
        gen: '#dc2626',       // 红色
        tie: '#0891b2',       // 青色
        tie_loto: '#0891b2',
        switch: '#0891b2',
        capacitor: '#16a34a', // 绿色
        filter: '#a855f7',    // 紫色
        motor: '#f97316',     // 橙色
        chiller: '#0891b2',   // 青色
        drawer: '#475569',    // 灰色
        spare: '#64748b',     // 浅灰
        buspass: '#b87333',   // 铜色
    };
    return colors[type] || '#475569';
}

// ============ 导出常量兼容层（便于渐进式迁移）============

export const COLORS = getColors();
export const QUADRANTS = getQuadrants();
export const T1_CABINETS = getCabinets('T1');
export const T2_CABINETS = getCabinets('T2');
export const T3_CABINETS = getCabinets('T3');
export const T4_CABINETS = getCabinets('T4');
