/**
 * 配电室倒闸仿真系统 - 首页
 */

import { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
    Target,
    Lock,
    BarChart3,
    PlayCircle,
    Gamepad2,
    FileEdit,
    Zap,
    Plug,
    ShieldCheck,
    TrendingUp
} from 'lucide-react';
import { loadPublicScenarioCatalog } from '../bridge/scenarioCatalog';
import type { PublicScenarioCatalog as ScenarioCatalog, PublicScenarioCatalogEntry as ScenarioCatalogEntry } from '../bridge/scenarioCatalog';
import { courseCategories, courseCategory } from '../bridge/courseCategories';
import './pages.css';
import './homeCatalog.css';

export function HomePage() {
    const navigate = useNavigate();
    const [searchParams, setSearchParams] = useSearchParams();
    const [scenarios, setScenarios] = useState<ScenarioCatalogEntry[]>([]);
    const [manifest, setManifest] = useState<ScenarioCatalog | null>(null);

    const [catalogError, setCatalogError] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        let cancelled = false;
        loadPublicScenarioCatalog().then(catalog => {
            if (cancelled) return;
            setScenarios(catalog.scenarios); setManifest(catalog); setCatalogError(null); setLoading(false);
        }).catch((error: unknown) => {
            if (cancelled) return;
            setCatalogError(error instanceof Error ? error.message : '课程目录加载失败'); setLoading(false);
        });
        return () => { cancelled = true; };
    }, []);

    const [variants,setVariants]=useState<Record<string,string>>({});
    const filter = searchParams.get('q') ?? '';
    const requestedCategory = searchParams.get('category');
    const category = requestedCategory === 'all' || courseCategories.some(item => item.id === requestedCategory)
        ? requestedCategory! : 'switching';
    const updateFilter = (value: string) => setSearchParams({ category: 'all', ...(value ? { q: value } : {}) }, { replace: true });
    const selectCategory = (value: string) => setSearchParams({ category: value, ...(filter ? { q: filter } : {}) }, { replace: true });
    const groups=Object.values(scenarios.reduce<Record<string,ScenarioCatalogEntry[]>>((result,entry)=>{const family=entry.family??entry.id;(result[family]??=[]).push(entry);return result;},{}));
    const query = filter.trim().toLowerCase();
    const visibleGroups=groups.filter(group => (category === 'all' || courseCategory(group[0]) === category)
        && group.some(entry => `${entry.name} ${entry.family ?? ''} ${entry.id} ${entry.description}`.toLowerCase().includes(query)));
    const displayed=visibleGroups.map(group=>group.find(entry=>entry.id===variants[group[0].family??group[0].id])??group.find(entry=>entry.id===group[0].family)??group.find(entry=>(entry.courseStepCount??0)>2)??group[0]);
    const selectedCategory = courseCategories.find(item => item.id === category);
    const handleScenarioSelect = (scenarioId: string, mode: 'demo' | 'practice' | 'exam') => {
        const entry=scenarios.find(item=>item.id===scenarioId);
        navigate(`/training/${entry?.publicId??scenarioId}?mode=${mode}`);
    };

    const renderStars = (difficulty: number) => {
        return Array.from({ length: 5 }, (_, i) => (
            <span key={i} className={`star ${i < difficulty ? '' : 'empty'}`}>
                ★
            </span>
        ));
    };

    return (
        <div className="home-page">
            {/* 紧凑标题栏 */}
            <header className="hero-section">
                <div className="hero-content">
                    <span className="hero-mark" aria-hidden="true"><Zap size={20} /></span>
                    <div className="hero-heading">
                        <h1>配电室倒闸仿真系统</h1>
                        <p className="hero-subtitle">10KV / 400V 配电系统仿真培训平台</p>
                    </div>
                </div>
                <div className="hero-features">
                    <div className="feature">
                        <Target className="feature-icon" size={16} />
                        <span>高保真设备模拟</span>
                    </div>
                    <div className="feature">
                        <Lock className="feature-icon" size={16} />
                        <span>安全闭锁规则</span>
                    </div>
                    <div className="feature">
                        <BarChart3 className="feature-icon" size={16} />
                        <span>实时评分反馈</span>
                    </div>
                </div>
            </header>

            {/* 课程目录 */}
            <section className="scenarios-section">
                <div className="catalog-head">
                    <div className="catalog-head-title">
                        <h2>选择训练场景</h2>
                        {!loading && !catalogError && scenarios.length > 0 && (
                            <span className="catalog-counter">{groups.length} 个主题 · {scenarios.length} 个情境</span>
                        )}
                    </div>
                    <details className="catalog-notice"><summary>教学模型与配置说明</summary><p>
                        教学配置提示：本系统设备行为均为教学模型（教学抽出式断路器 / 教学旋转开关 / 教学 ATS），
                        柜号保留现场编号，仪表读数为教学示意值
                        {manifest?.configVersion ? ` · 配置版本 ${manifest.configVersion}` : ''}
                        {manifest?.kernelVersion ? ` · 内核 v${manifest.kernelVersion}` : ''}。
                    </p></details>
                </div>
                {loading && <p role="status">正在加载课程目录…</p>}
                {catalogError && <p role="alert">{catalogError}</p>}
                {!loading && !catalogError && scenarios.length === 0 && <p role="status">暂无可用课程</p>}
                {!loading && !catalogError && scenarios.length > 0 && <>
                    <nav className="course-categories" aria-label="训练类别">
                        {courseCategories.map(item => {
                            const count = groups.filter(group => courseCategory(group[0]) === item.id).length;
                            return count > 0 && <button key={item.id} type="button" aria-pressed={category === item.id} onClick={() => selectCategory(item.id)}><span>{item.label}</span><span className="category-count">{count} 主题</span></button>;
                        })}
                        <button type="button" aria-pressed={category === 'all'} onClick={() => selectCategory('all')}><span>全部课程</span><span className="category-count">{groups.length} 主题</span></button>
                    </nav>
                    <div className="catalog-toolbar">
                        <div className="catalog-toolbar-copy"><h3>{selectedCategory?.label ?? '全部课程'}</h3><p>{selectedCategory?.description ?? '浏览完整课程目录，或输入主题、编号与关键词缩小范围。'}</p></div>
                        <label className="course-filter">查找课程<input type="search" value={filter} onChange={event=>updateFilter(event.target.value)} placeholder="搜索全部课程，如转供、DX04" /></label>
                    </div>
                    <div className="catalog-results" role="status"><span>显示 {visibleGroups.length} 个主题 · {visibleGroups.reduce((count, group) => count + group.length, 0)} 个情境</span>{filter && <button className="btn btn-outline" onClick={() => updateFilter('')}>清除搜索</button>}</div>
                    <div className="catalog-scroll">
                        {visibleGroups.length === 0 && <div className="catalog-empty"><h3>没有找到匹配课程</h3><p>请尝试其他关键词，或切换到全部课程。</p><button className="btn btn-primary" onClick={() => setSearchParams({ category: 'all' }, { replace: true })}>查看全部课程</button></div>}
                        <div className="scenario-grid">
                            {displayed.map((scenario, index) => (
                                <div
                                    key={scenario.id}
                                    className="scenario-card"
                                >
                                    <div className="scenario-meta"><span>{courseCategories.find(item => item.id === courseCategory(scenario))?.label}</span><span>{visibleGroups[index].length} 个情境 · {scenario.courseStepCount ?? 0} 步</span></div>
                                    <div className="scenario-header">
                                        <h3>{scenario.name}</h3>
                                        <div className="difficulty-stars" aria-label={`难度 ${scenario.difficulty} 星，共 5 星`}>
                                            {renderStars(scenario.difficulty)}
                                        </div>
                                    </div>

                                    {(visibleGroups[index]?.length??0)>1 && <label className="scenario-variant">练习情境<select aria-label={`${scenario.family}练习情境`} value={scenario.id} onChange={event=>setVariants(current=>({...current,[scenario.family??scenario.id]:event.target.value}))}>{visibleGroups[index].map((entry,variant)=><option key={entry.id} value={entry.id}>情境 {String(variant+1).padStart(2,'0')} · {(entry.courseStepCount??0)>2?'实际操作':'核对或材料'}</option>)}</select></label>}
                                    <p className="scenario-description">
                                        {scenario.description}
                                        {scenario.objectiveCount > 0 ? ` 目标 ${scenario.objectiveCount} 项` : ''}
                                    </p>

                                    {!!scenario.prerequisites?.length && <p className="scenario-prerequisites">先修课程：{scenario.prerequisites.join('、')}</p>}
                                    <div className="scenario-actions">
                                        <button
                                            className="btn btn-outline"
                                            disabled={!scenario.modeOptions.demo}
                                            onClick={() => handleScenarioSelect(scenario.id, 'demo')}
                                        >
                                            <PlayCircle size={14} style={{ marginRight: 4 }} />演示
                                        </button>
                                        <button
                                            className="btn btn-primary"
                                            disabled={!scenario.modeOptions.practice}
                                            onClick={() => handleScenarioSelect(scenario.id, 'practice')}
                                        >
                                            <Gamepad2 size={14} style={{ marginRight: 4 }} />练习
                                        </button>
                                        <button
                                            className="btn btn-danger"
                                            disabled={!scenario.modeOptions.exam}
                                            onClick={() => handleScenarioSelect(scenario.id, 'exam')}
                                        >
                                            <FileEdit size={14} style={{ marginRight: 4 }} />考核
                                        </button>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                </>}
            </section>

            {/* 紧凑能力说明 */}
            <footer className="home-capabilities">
                <div>
                    <Plug size={15} aria-hidden="true" />
                    <strong>设备模型</strong>
                    <span>施耐德 MT32 H1 · ASCO 7000 ATS</span>
                </div>
                <div>
                    <ShieldCheck size={15} aria-hidden="true" />
                    <strong>安全闭锁</strong>
                    <span>R1–R4 硬闭锁 · LOTO 挂牌 · G1/G2 防双源并列</span>
                </div>
                <div>
                    <TrendingUp size={15} aria-hidden="true" />
                    <strong>评分反馈</strong>
                    <span>百分制评分 · 违规即时扣分 · 操作顺序合规校验</span>
                </div>
            </footer>
        </div>
    );
}
