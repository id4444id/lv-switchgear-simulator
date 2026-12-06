/** Lightweight home catalog: no simulation engine or WebGL import. */
export type TrainingMode = 'demo' | 'practice' | 'exam';
export interface ScenarioCatalogEntry {
    publicId?:string;family?:string;courseStepCount?:number;prerequisites?:string[];
    id: string; aliases: string[]; file: string; name: string; difficulty: number; description: string;
    version: string; objectiveCount: number; source: string; modeOptions: Record<TrainingMode, boolean>;
}
export interface ScenarioCatalog {
    kernelVersion: string; configVersion: string;
    files: Array<{ file: string; sha256: string }>;
    scenarios: ScenarioCatalogEntry[];
}
export type PublicScenarioCatalogEntry=Omit<ScenarioCatalogEntry,'file'|'aliases'>;
export interface PublicScenarioCatalog {kind:'PUBLIC_COURSE_CATALOG';schemaVersion:1;kernelVersion:string;configVersion:string;scenarios:PublicScenarioCatalogEntry[]}
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
export async function fetchJson(url: string): Promise<unknown> {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`配置加载失败 ${url}（HTTP ${response.status ?? 'unknown'}）`);
    try { return await response.json(); }
    catch { throw new Error(`配置JSON损坏 ${url}`); }
}
function validateCatalog(value: unknown): asserts value is ScenarioCatalog {
    if (!object(value) || !text(value.kernelVersion) || !text(value.configVersion) || !Array.isArray(value.files) || !Array.isArray(value.scenarios)) throw new Error('manifest.json 配置目录结构无效');
    const files = new Set<string>();
    for (const entry of value.files) {
        if (!object(entry) || !text(entry.file) || !/^[\w.-]+\.json$/.test(entry.file) || !text(entry.sha256) || !/^[a-f0-9]{12,64}$/i.test(entry.sha256) || files.has(entry.file)) throw new Error('manifest.json.files 非法或重复目录项');
        files.add(entry.file);
    }
    const ids = new Set<string>();
    for (const scenario of value.scenarios) {
        if (!object(scenario) || !text(scenario.id) || ids.has(scenario.id)) throw new Error('manifest.json.scenarios.id 缺失或重复');
        ids.add(scenario.id);
    }
    for (const [index, scenario] of value.scenarios.entries()) {
        if (!object(scenario) || !text(scenario.file) || !files.has(scenario.file) || !scenario.file.startsWith('scenario_') || !text(scenario.name) || !text(scenario.description) || !text(scenario.source) || typeof scenario.version !== 'string' || !Number.isInteger(scenario.objectiveCount) || Number(scenario.objectiveCount) < 0 || !Number.isInteger(scenario.difficulty) || Number(scenario.difficulty) < 1 || Number(scenario.difficulty) > 5 || !object(scenario.modeOptions) || ['demo','practice','exam'].some(mode => typeof (scenario.modeOptions as Record<string, unknown>)[mode] !== 'boolean') || !Array.isArray(scenario.aliases)) throw new Error(`manifest.json.scenarios[${index}] 课程目录字段无效`);
        for (const alias of scenario.aliases) {
            if (!text(alias) || ids.has(alias)) throw new Error(`manifest.json.scenarios[${index}].aliases 别名重复`);
            ids.add(alias);
        }
    }
}
export async function loadScenarioCatalog(): Promise<ScenarioCatalog> {
    const value = await fetchJson('/data/manifest.json');
    validateCatalog(value);
    return value;
}

/** Home only fetches symptoms and public navigation IDs; runtime configuration loads after entry. */
export async function loadPublicScenarioCatalog():Promise<PublicScenarioCatalog>{
    const value=await fetchJson('/data/course-catalog.json');
    if(!object(value)||value.kind!=='PUBLIC_COURSE_CATALOG'||value.schemaVersion!==1||!text(value.kernelVersion)||!text(value.configVersion)||!Array.isArray(value.scenarios))throw new Error('公开课程目录结构无效');
    const ids=new Set<string>();
    for(const entry of value.scenarios){
        if(!object(entry)||!text(entry.id)||ids.has(entry.id)||!text(entry.name)||!text(entry.description)||!text(entry.source)||typeof entry.version!=='string'||!Number.isInteger(entry.difficulty)||Number(entry.difficulty)<1||Number(entry.difficulty)>5||!Number.isInteger(entry.objectiveCount)||Number(entry.objectiveCount)<0||!object(entry.modeOptions)||['demo','practice','exam'].some(mode=>typeof (entry.modeOptions as Record<string,unknown>)[mode]!=='boolean')||!Array.isArray(entry.prerequisites)||!entry.prerequisites.every(text)||['file','aliases','deviceIds','diagnosisRules','initState','initialState'].some(key=>key in entry))throw new Error('公开课程目录含非法字段或重复课程');
        if(/^(DX|CA)/.test(String(entry.family))&&(!/^course-[a-f0-9]{12}$/.test(entry.id)||entry.publicId!==entry.id))throw new Error('诊断课程缺少公开导航标识');
        ids.add(entry.id);
    }
    return value as unknown as PublicScenarioCatalog;
}

