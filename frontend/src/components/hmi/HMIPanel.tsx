/**
 * 实时仿真数据面板 - 显示线路变化和物理逻辑
 */

import { useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
    Zap,
    Plug,
    Battery,
    BarChart3,
    Wrench,
    Lock,
    FileText
} from 'lucide-react';
import type { BreakerState, SwitchState, ATSState, NodeState } from '../../types';
import './HMIPanel.css';

interface HMIPanelProps {
    nodes: Record<string, NodeState>;
    breakers: Record<string, BreakerState>;
    switches: Record<string, SwitchState>;
    ats: Record<string, ATSState>;
    sources: { utilityA_ok: boolean; utilityB_ok: boolean };
    gen: { running: boolean; ready: boolean };
    horizontal?: boolean;
}

// 电气参数（示意值）计算
interface ElectricalParams {
    voltage: number;
    current: number;
    power: number;
    frequency: number;
}

// 确定性伪随机（FNV 哈希）：示意值在会话内稳定，不随渲染抖动；数值并非电气计算结果
const stableJitter = (salt: number, span: number): number => {
    let x = 2166136261 ^ salt;
    const key = `hmi:${salt}`;
    for (let i = 0; i < key.length; i++) { x ^= key.charCodeAt(i); x = Math.imul(x, 16777619); }
    return (((x >>> 0) % 200) / 100 - 1) * span;
};

const getElectricalParams = (energized: boolean, loadFactor: number = 1): ElectricalParams => {
    if (!energized) {
        return { voltage: 0, current: 0, power: 0, frequency: 0 };
    }
    // 模拟真实电气参数（400V 系统，教学示意值）
    const baseVoltage = 400 + stableJitter(1, 2); // 400V ± 2V
    const baseCurrent = 800 * loadFactor + stableJitter(2, 10); // 负荷电流
    const basePower = (baseVoltage * baseCurrent * 1.732) / 1000; // 三相功率 kW
    const baseFreq = 50 + stableJitter(3, 0.05); // 50Hz ± 0.05Hz

    return {
        voltage: Math.round(baseVoltage * 10) / 10,
        current: Math.round(baseCurrent * 10) / 10,
        power: Math.round(basePower * 10) / 10,
        frequency: Math.round(baseFreq * 100) / 100,
    };
};


// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function HMIPanel({ nodes, breakers, switches: _switches, ats: _ats, sources, gen, horizontal = false }: HMIPanelProps) {
    // 计算各母线电气参数
    const busParams = useMemo(() => {
        return {
            BUS1: getElectricalParams(nodes['BUS1']?.energized ?? false, 0.65),
            BUS2: getElectricalParams(nodes['BUS2']?.energized ?? false, 0.72),
            BUS3: getElectricalParams(nodes['BUS3']?.energized ?? false, 0.58),
            BUS4: getElectricalParams(nodes['BUS4']?.energized ?? false, 0.81),
        };
    }, [nodes]);

    // 水平布局模式 - 简化显示
    if (horizontal) {
        return (
            <div className="hmi-panel horizontal">
                {/* 电源状态 */}
                <div className="hmi-compact-section">
                    <span className="section-label">电源:</span>
                    <span className={`compact-status ${sources.utilityA_ok ? 'ok' : 'lost'}`}>
                        A{sources.utilityA_ok ? '✔' : '✖'}
                    </span>
                    <span className={`compact-status ${sources.utilityB_ok ? 'ok' : 'lost'}`}>
                        B{sources.utilityB_ok ? '✔' : '✖'}
                    </span>
                    <span className={`compact-status ${gen.running ? 'running' : 'standby'}`}>
                        发电{gen.running ? (gen.ready ? '✔' : '...') : '待命'}
                    </span>
                </div>

                {/* 母线状态 */}
                <div className="hmi-compact-section">
                    <span className="section-label">母线:</span>
                    {['BUS1', 'BUS2', 'BUS3', 'BUS4'].map((busId) => {
                        const isEnergized = nodes[busId]?.energized ?? false;
                        return (
                            <span key={busId} className={`compact-bus ${isEnergized ? 'on' : 'off'}`}>
                                {busId.replace('BUS', '')}{isEnergized ? <Zap size={12} style={{ marginLeft: 2 }} /> : '○'}
                            </span>
                        );
                    })}
                </div>

                {/* 关键断路器 */}
                <div className="hmi-compact-section">
                    <span className="section-label">断路器:</span>
                    {['1AA0', '2AA0', '3AA0', '4AA0', '1AA5'].map((id) => {
                        const breaker = breakers[id];
                        const isClosed = breaker?.contact === 'CLOSED';
                        return (
                            <span key={id} className={`compact-breaker ${isClosed ? 'closed' : 'open'}`}>
                                {id}{isClosed ? '●' : '○'}
                            </span>
                        );
                    })}
                </div>
            </div>
        );
    }

    return (
        <div className="hmi-panel">
            {/* 电源状态 */}
            <div className="hmi-section">
                <h3><Zap size={16} style={{ marginRight: 6, verticalAlign: 'middle' }} />电源状态</h3>
                <div className="power-source-grid">
                    <div className={`power-source ${sources.utilityA_ok ? 'ok' : 'lost'}`}>
                        <div className="source-icon"><Plug size={20} /></div>
                        <div className="source-info">
                            <span className="source-name">市电 A 路</span>
                            <span className="source-status">{sources.utilityA_ok ? '正常' : '失电'}</span>
                        </div>
                        <div className={`status-dot ${sources.utilityA_ok ? 'on' : 'off'}`} />
                    </div>
                    <div className={`power-source ${sources.utilityB_ok ? 'ok' : 'lost'}`}>
                        <div className="source-icon"><Plug size={20} /></div>
                        <div className="source-info">
                            <span className="source-name">市电 B 路</span>
                            <span className="source-status">{sources.utilityB_ok ? '正常' : '失电'}</span>
                        </div>
                        <div className={`status-dot ${sources.utilityB_ok ? 'on' : 'off'}`} />
                    </div>
                    <div className={`power-source ${gen.running ? 'running' : 'standby'}`}>
                        <div className="source-icon"><Battery size={20} /></div>
                        <div className="source-info">
                            <span className="source-name">柴油发电机</span>
                            <span className="source-status">
                                {gen.running ? (gen.ready ? '运行中' : '启动中...') : '备用'}
                            </span>
                        </div>
                        <div className={`status-dot ${gen.running ? (gen.ready ? 'on' : 'warming') : 'off'}`} />
                    </div>
                </div>
            </div>

            {/* 母线实时数据 */}
            <div className="hmi-section">
                <h3><BarChart3 size={16} style={{ marginRight: 6, verticalAlign: 'middle' }} />母线实时数据<span style={{ fontSize: 11, color: '#64748b', fontWeight: 400, marginLeft: 8 }}>（教学示意值，非实时计算）</span></h3>
                <div className="bus-data-grid">
                    {['BUS1', 'BUS2', 'BUS3', 'BUS4'].map((busId) => {
                        const node = nodes[busId];
                        const params = busParams[busId as keyof typeof busParams];
                        const isEnergized = node?.energized ?? false;

                        return (
                            <motion.div
                                key={busId}
                                className={`bus-data-card ${isEnergized ? 'energized' : 'off'}`}
                                animate={{
                                    borderColor: isEnergized ? 'var(--color-success)' : 'var(--color-border)',
                                }}
                            >
                                <div className="bus-data-header">
                                    <span className="bus-data-id">{busId}</span>
                                    <span className={`bus-data-status ${isEnergized ? 'on' : 'off'}`}>
                                        {isEnergized ? '● 有压' : '○ 失压'}
                                    </span>
                                </div>

                                <AnimatePresence>
                                    {isEnergized ? (
                                        <motion.div
                                            className="bus-data-values"
                                            initial={{ opacity: 0 }}
                                            animate={{ opacity: 1 }}
                                            exit={{ opacity: 0 }}
                                        >
                                            <div className="data-row">
                                                <span className="data-label">电压</span>
                                                <span className="data-value">{params.voltage} V</span>
                                            </div>
                                            <div className="data-row">
                                                <span className="data-label">电流</span>
                                                <span className="data-value">{params.current} A</span>
                                            </div>
                                            <div className="data-row">
                                                <span className="data-label">功率</span>
                                                <span className="data-value">{params.power} kW</span>
                                            </div>
                                            <div className="data-row">
                                                <span className="data-label">频率</span>
                                                <span className="data-value">{params.frequency} Hz</span>
                                            </div>
                                            <div className="data-row source-row">
                                                <span className="data-label">电源</span>
                                                <span className="data-value source-tag">{node?.source ?? '-'}</span>
                                            </div>
                                        </motion.div>
                                    ) : (
                                        <motion.div
                                            className="bus-data-offline"
                                            initial={{ opacity: 0 }}
                                            animate={{ opacity: 1 }}
                                            exit={{ opacity: 0 }}
                                        >
                                            <span>无数据</span>
                                        </motion.div>
                                    )}
                                </AnimatePresence>
                            </motion.div>
                        );
                    })}
                </div>
            </div>

            {/* 断路器状态矩阵 */}
            <div className="hmi-section">
                <h3><Wrench size={16} style={{ marginRight: 6, verticalAlign: 'middle' }} />断路器状态</h3>
                <div className="breaker-matrix">
                    {['1AA0', '2AA0', '1AA5', '3AA0', '4AA0', '3AA6'].map((id) => {
                        const breaker = breakers[id];
                        const isClosed = breaker?.contact === 'CLOSED';
                        const isConnected = breaker?.pos === 'CONNECTED';
                        const hasLOTO = breaker?.tag_LOTO === 'ON';

                        return (
                            <div key={id} className={`breaker-status-item ${isClosed ? 'closed' : 'open'}`}>
                                <div className="breaker-id">{id}</div>
                                <div className="breaker-visual">
                                    <div className={`circuit-line top ${isConnected && isClosed ? 'energized' : ''}`} />
                                    <motion.div
                                        className="breaker-symbol"
                                        animate={{
                                            backgroundColor: isClosed ? 'var(--color-success)' : 'var(--color-error)',
                                            scale: isClosed ? 1.1 : 1,
                                        }}
                                    >
                                        {isClosed ? 'ON' : 'OFF'}
                                    </motion.div>
                                    <div className={`circuit-line bottom ${isConnected && isClosed ? 'energized' : ''}`} />
                                </div>
                                <div className="breaker-detail">
                                    <span className={`pos-badge ${breaker?.pos?.toLowerCase()}`}>
                                        {breaker?.pos === 'CONNECTED' ? 'C' : breaker?.pos === 'TEST' ? 'T' : 'D'}
                                    </span>
                                    {hasLOTO && <span className="loto-badge"><Lock size={12} /></span>}
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>

            {/* 操作日志 */}
            <div className="hmi-section">
                <h3><FileText size={16} style={{ marginRight: 6, verticalAlign: 'middle' }} />潮流计算说明</h3>
                <div className="flow-explanation">
                    <p>
                        当断路器<strong>合闸</strong>且处于<strong>工作位(C)</strong>时，
                        电流可以从电源侧流向负荷侧。
                    </p>
                    <p>
                        母线带电状态通过 <strong>BFS 算法</strong>从电源节点传播，
                        只有通过闭合开关路径连接到电源的母线才会带电。
                    </p>
                    <div className="flow-legend">
                        <div className="legend-item">
                            <span className="legend-dot energized" /> 有压
                        </div>
                        <div className="legend-item">
                            <span className="legend-dot" /> 失压
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}
