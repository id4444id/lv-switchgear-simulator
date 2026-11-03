/**
 * 配电室倒闸仿真系统 - 首页
 */

import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
    Target,
    Lock,
    BarChart3,
    PlayCircle,
    Gamepad2,
    FileEdit,
    Plug,
    Zap,
    TrendingUp
} from 'lucide-react';
import { getSimBridge } from '../bridge';
import './pages.css';

interface ScenarioInfo {
    id: string;
    name: string;
    difficulty: number;
}

interface ManifestMeta {
    kernelVersion?: string;
    configVersion?: string;
    scenarios?: { id: string; name?: string; version?: string; objectiveCount?: number }[];
}

export function HomePage() {
    const navigate = useNavigate();
    const [scenarios, setScenarios] = useState<ScenarioInfo[]>([]);
    const [manifest, setManifest] = useState<ManifestMeta | null>(null);

    useEffect(() => {
        const bridge = getSimBridge();
        queueMicrotask(() => setScenarios(bridge.getAvailableScenarios()));
        // 场景目录元数据来自构建生成的 manifest（与内核加载器同一份场景数据）
        fetch('/data/manifest.json')
            .then(r => (r.ok ? r.json() : null))
            .then((m: ManifestMeta | null) => { if (m) setManifest(m); })
            .catch(() => { /* manifest 缺失时保持基础目录 */ });
    }, []);

    const handleScenarioSelect = (scenarioId: string, mode: 'demo' | 'practice' | 'exam') => {
        navigate(`/training/${scenarioId}?mode=${mode}`);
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
            {/* Hero Section */}
            <section className="hero-section">
                <motion.div
                    className="hero-content"
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.5 }}
                >
                    <h1>配电室倒闸仿真系统</h1>
                    <p className="hero-subtitle">
                        杭州远洋凯宾斯基酒店 10KV / 400V 配电系统仿真培训平台
                    </p>
                    <div className="hero-features">
                        <div className="feature">
                            <Target className="feature-icon" size={20} />
                            <span>高保真设备模拟</span>
                        </div>
                        <div className="feature">
                            <Lock className="feature-icon" size={20} />
                            <span>安全闭锁规则</span>
                        </div>
                        <div className="feature">
                            <BarChart3 className="feature-icon" size={20} />
                            <span>实时评分反馈</span>
                        </div>
                    </div>
                </motion.div>
            </section>

            {/* Scenario Selection */}
            <section className="scenarios-section">
                <h2>选择训练场景</h2>
                <p style={{ color: '#64748b', fontSize: 13, margin: '4px 0 12px' }}>
                    教学配置提示：本系统设备行为均为教学模型（教学抽出式断路器 / 教学旋转开关 / 教学 ATS），
                    柜号保留现场编号，仪表读数为教学示意值
                    {manifest?.configVersion ? ` · 配置版本 ${manifest.configVersion}` : ''}
                    {manifest?.kernelVersion ? ` · 内核 v${manifest.kernelVersion}` : ''}。
                </p>
                <div className="scenario-grid">
                    {scenarios.map((scenario, index) => (
                        <motion.div
                            key={scenario.id}
                            className="scenario-card"
                            initial={{ opacity: 0, y: 20 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ duration: 0.3, delay: index * 0.1 }}
                        >
                            <div className="scenario-header">
                                <h3>{scenario.name}</h3>
                                <div className="difficulty-stars">
                                    {renderStars(scenario.difficulty)}
                                </div>
                            </div>

                            <p className="scenario-description">
                                {scenario.id === 'S1_T1_MAINT_TO_T2' &&
                                    '模拟 T1 变压器计划检修场景，学习断路器隔离、联络投入和母线转供及恢复操作流程。'}
                                {scenario.id === 'S2_T4_MAINT_TO_T3' &&
                                    '模拟 T4 变压器检修场景，包含 LOTO 挂牌/摘牌操作和南侧母联转供。'}
                                {(scenario.id === 'S3_ATS_BACKFEED_BUS3' || scenario.id === 'S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3') &&
                                    '高难度场景：双路市电失压后，通过柴油发电机 ATS 反送恢复 BUS3 供电，市电恢复后回切。'}
                                {scenario.id === 'S4_UTILITY1_LOSS' &&
                                    '市电 I 停电处理：隔离并挂牌进线，经南北联络恢复 BUS1/BUS3 供电。'}
                                {scenario.id === 'S5_UTILITY2_LOSS' &&
                                    '市电 II 停电处理：隔离并挂牌进线，经联络恢复 BUS2/BUS4 供电。'}
                                {(() => {
                                    const meta = manifest?.scenarios?.find(m => m.id === scenario.id);
                                    return meta?.objectiveCount ? `目标 ${meta.objectiveCount} 项 · 配置 v${meta.version ?? '1.0'}` : '';
                                })()}
                            </p>

                            <div className="scenario-actions">
                                <button
                                    className="btn btn-outline"
                                    onClick={() => handleScenarioSelect(scenario.id, 'demo')}
                                >
                                    <PlayCircle size={14} style={{ marginRight: 4 }} />演示
                                </button>
                                <button
                                    className="btn btn-primary"
                                    onClick={() => handleScenarioSelect(scenario.id, 'practice')}
                                >
                                    <Gamepad2 size={14} style={{ marginRight: 4 }} />练习
                                </button>
                                <button
                                    className="btn btn-danger"
                                    onClick={() => handleScenarioSelect(scenario.id, 'exam')}
                                >
                                    <FileEdit size={14} style={{ marginRight: 4 }} />考核
                                </button>
                            </div>
                        </motion.div>
                    ))}
                </div>
            </section>

            {/* Info Section */}
            <section className="info-section">
                <div className="info-grid">
                    <div className="info-card">
                        <h3><Plug size={16} style={{ marginRight: 6, verticalAlign: 'middle' }} />设备模型</h3>
                        <ul>
                            <li>施耐德 Masterpact MT32 H1 框架断路器</li>
                            <li>抽出式 / 固定式开关差异化建模</li>
                            <li>ASCO 7000 系列 ATS 控制器</li>
                            <li>钥匙联锁与 LOTO 挂牌机制</li>
                        </ul>
                    </div>
                    <div className="info-card">
                        <h3><Zap size={16} style={{ marginRight: 6, verticalAlign: 'middle' }} />安全规则</h3>
                        <ul>
                            <li>R1: ATS 反送前 3AA0 必须隔离</li>
                            <li>R3: ATS 反送期间禁止合母联</li>
                            <li>R4: LOTO 挂牌闭锁保护</li>
                            <li>G1/G2: 防止双源并列</li>
                        </ul>
                    </div>
                    <div className="info-card">
                        <h3><TrendingUp size={16} style={{ marginRight: 6, verticalAlign: 'middle' }} />评分系统</h3>
                        <ul>
                            <li>初始分值 100 分</li>
                            <li>违规操作即时扣分</li>
                            <li>目标完成度检查</li>
                            <li>操作顺序合规性验证</li>
                        </ul>
                    </div>
                </div>
            </section>
        </div>
    );
}
