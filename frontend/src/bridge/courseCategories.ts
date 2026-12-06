import type { PublicScenarioCatalogEntry } from './scenarioCatalog';

/** Classification uses public curriculum identifiers only, never fault/answer data. */
export const courseCategories = [
    { id: 'switching', label: '倒闸操作', description: '从转供、检修到失电处置，练习完整倒闸流程。建议初次使用从这里开始。' },
    { id: 'interlocks', label: '五防联锁', description: '练习授权隔离、验电接地、联锁检查与复电。' },
    { id: 'diagnosis', label: '基础寻障', description: '从供电范围、设备状态和现场反馈入手，逐步定位异常。' },
    { id: 'measurements', label: '测量与趋势', description: '结合电压、三相状态与温度趋势，练习证据判断。' },
    { id: 'cases', label: '资料研判', description: '阅读试验、保护、巡检等资料，判断证据支持的处置范围。' },
    { id: 'lab', label: '模型实验室', description: '探索虚拟测量模型，理解读数与模型的适用边界。' },
    { id: 'other', label: '其他课程', description: '尚未归类的课程。' },
] as const;

export type CourseCategory = typeof courseCategories[number]['id'];

export function courseCategory(entry: PublicScenarioCatalogEntry): CourseCategory {
    const key = entry.family ?? entry.id;
    if (key === 'DX_MODEL_LAB') return 'lab';
    if (/^S\d+[A-Z]?_/.test(key)) return 'switching';
    if (/^WF\d+(?:_|$)/.test(key)) return 'interlocks';
    if (/^CA\d+$/.test(key)) return 'cases';
    if (/^DX0[1-8]$/.test(key)) return 'diagnosis';
    if (/^DX(?:09|1[0-4])$/.test(key)) return 'measurements';
    return 'other';
}
