import { useCallback, useEffect, useRef, useState } from 'react';
import type { Action, ActionResult, BreakerState, NodeState, GlobalState } from '../types';
import type { OperationRecord, StateChange } from '../components/hmi';
import { getSimBridge } from '../bridge';
import { useSimStore, useToast } from '../store';

/** Presentation feedback only. Commands and final facts stay in SimBridge/the core. */
export function useTrainingFeedback(breakers: Record<string, BreakerState>, nodes: Record<string, NodeState>, isLoading: boolean) {
    const toast = useToast();
    const addViolation = useSimStore(state => state.addViolation);
    const setScore = useSimStore(state => state.setScore);
    const [lastAction, setLastAction] = useState<{ deviceId: string; type: string; time: number; recent: boolean } | null>(null);
    const [operationHistory, setOperationHistory] = useState<OperationRecord[]>([]);
    const [stateChanges, setStateChanges] = useState<StateChange[]>([]);
    const lastActionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const operationIdRef = useRef(0);
    const prevBreakersRef = useRef<typeof breakers>({});
    const prevNodesRef = useRef<typeof nodes>({});
    useEffect(() => () => { if (lastActionTimerRef.current) clearTimeout(lastActionTimerRef.current); }, []);
    // 获取操作描述文本
    const getActionText = (type: string): string => {
        const texts: Record<string, string> = {
            'SUBMIT_CHECK': '检查确认',
            'KEY_INSERT': '插入钥匙',
            'KEY_REMOVE': '拔出钥匙',
            'CHARGE': '储能',
            'RESET_TRIP': '机械复位',
            'RESET_PROTECTION': '保护指示复位',
            'OPEN': '分闸',
            'CLOSE': '合闸',
            'RACK_IN': '摇入一档',
            'RACK_OUT': '摇出一档',
            'LOTO_TAG_ON': '挂牌',
            'LOTO_TAG_OFF': '摘牌',
            'SWITCH_ON': '开关闭合',
            'SWITCH_OFF': '开关断开',
            'ATS_SET_SOURCE': 'ATS 选择电源',
            'ATS_CLOSE_OUTPUT': 'ATS 输出闭合',
            'ATS_OPEN_OUTPUT': 'ATS 输出断开',
        };
        return texts[type] || type;
    };

    /**
     * 处理设备操作 —— 全页面唯一的命令入口。
     * 各组件（3D 面板/柜内操作/ATS）都通过 onAction 调到这里，由 bridge.dispatch
     * 提交一次；返回执行结果供调用方（动画编排器）使用，避免双重派发。
     * options.fromDemo: 演示模式自动执行的操作不再触发步骤推进（推进由演示引擎负责）。
     */
    const handleAction = useCallback((action: Action, options?: { fromDemo?: boolean }): ActionResult => {
        const bridge = getSimBridge();
        const result = bridge.dispatch({ type: action.type, deviceId: action.deviceId, payload: action.payload }, options?.fromDemo ? 'SCRIPT' : 'TRAINEE');

        // 记录最后操作用于高亮显示
        if (lastActionTimerRef.current) clearTimeout(lastActionTimerRef.current);
        setLastAction({ deviceId: action.deviceId, type: action.type, time: Date.now(), recent: true });
        lastActionTimerRef.current = setTimeout(() => {
            setLastAction(prev => (prev ? { ...prev, recent: false } : prev));
        }, 3000);

        // 无变化（重复合闸等）不算有效操作：记入历史但不提示成功
        if (result.noChange) {
            operationIdRef.current += 1;
            setOperationHistory(prev => [...prev, {
                id: `op-${operationIdRef.current}`,
                deviceId: action.deviceId,
                actionType: action.type,
            requestedSource: action.payload?.source as string | undefined,
                timestamp: Date.now(),
                success: false,
                message: '状态无变化（重复操作）',
            }].slice(-100));
            return result;
        }

        // 记录操作历史
        operationIdRef.current += 1;
        const opRecord: OperationRecord = {
            id: `op-${operationIdRef.current}`,
            deviceId: action.deviceId,
            actionType: action.type,
            requestedSource: action.payload?.source as string | undefined,
            timestamp: Date.now(),
            success: result.success && !result.blocked,
            message: result.blocked || result.errorCode ? result.message : undefined,
        };
        setOperationHistory(prev => [...prev, opRecord].slice(-100));

        if (result.blocked) {
            // 规则阻断 - 红色警告；只有带 ruleId 的拒绝才是安全违规（机械/钥匙拒绝按内核口径计分）
            toast.error(result.message || '操作被安全规则阻止', result.ruleId ? `规则违规: ${result.ruleId}` : undefined);
            if (result.ruleId) {
                addViolation({
                    ruleId: result.ruleId,
                    severity: 'BLOCK',
                    message: result.message || '',
                    timestamp: Date.now(),
                    deviceId: action.deviceId,
                });
            }
        } else if (result.success) {
            if (result.errorCode) {
                toast.error(result.message || '操作无效');
            } else {
                if (!options?.fromDemo) toast.success(`${action.deviceId} ${getActionText(action.type)}`);
            }

        }

        // 内核分数回填（与 CLI 同口径）
        if (typeof result.score === 'number') {
            setScore(result.score);
        }
        return result;
    }, [toast, addViolation, setScore]);

    // 状态变化检测器 - 关闭/删除变化记录
    const handleDismissChange = useCallback((id: string) => {
        setStateChanges(prev => prev.filter(c => c.id !== id));
    }, []);

    // 标记状态变化为已完成 - 自动变绿色
    const handleCompleteChange = useCallback((id: string) => {
        setStateChanges(prev => prev.map(c =>
            c.id === id ? { ...c, completed: true } : c
        ));
    }, []);

    // 状态变化ID计数器
    const stateChangeIdRef = useRef(0);

    // 前序状态追踪 (用于状态变化检测)


    // 检测状态变化并触发 StateChangeAlert
    useEffect(() => {
        if (isLoading) {
            prevBreakersRef.current = { ...breakers };
            prevNodesRef.current = { ...nodes };
            return;
        }
        const changes: StateChange[] = [];

        // 检测断路器状态变化
        Object.entries(breakers).forEach(([id, state]) => {
            const prev = prevBreakersRef.current[id];
            if (prev) {
                if (prev.contact !== state.contact) {
                    stateChangeIdRef.current += 1;
                    const isOn = state.contact === 'CLOSED';
                    changes.push({
                        id: `sc-${stateChangeIdRef.current}`,
                        deviceId: id,
                        changeType: 'breaker',
                        description: isOn ? '合闸' : '分闸',
                        isPositive: isOn,
                        timestamp: Date.now(),
                    });
                }
                if (prev.pos !== state.pos) {
                    stateChangeIdRef.current += 1;
                    const isIn = state.pos === 'CONNECTED';
                    changes.push({
                        id: `sc-${stateChangeIdRef.current}`,
                        deviceId: id,
                        changeType: 'breaker',
                        description: state.pos === 'CONNECTED' ? '到达工作位' : state.pos === 'TEST' ? '到达试验位' : '到达分离位',
                        isPositive: isIn,
                        timestamp: Date.now(),
                    });
                }
                for (const [field, label, positive, negative] of [
                    ['spring_energy', '合闸弹簧', 'CHARGED', '未储能'],
                    ['trip_state', '机械脱扣', 'NOT_TRIPPED', '待机械复位'],
                    ['protection_indication', '保护指示', 'NORMAL', '脱扣指示保留'],
                ] as const) {
                    if (prev[field] !== state[field]) {
                        stateChangeIdRef.current += 1;
                        changes.push({ id: `sc-${stateChangeIdRef.current}`, deviceId: id, changeType: 'breaker',
                            description: `${label}：${state[field] === positive ? (field === 'spring_energy' ? '已储能' : '已复位/正常') : negative}`,
                            isPositive: state[field] === positive, timestamp: Date.now() });
                    }
                }

            }
        });

        // 检测节点带电状态变化
        Object.entries(nodes).forEach(([id, state]) => {
            const prev = prevNodesRef.current[id];
            if (prev && prev.energized !== state.energized) {
                stateChangeIdRef.current += 1;
                changes.push({
                    id: `sc-${stateChangeIdRef.current}`,
                    deviceId: id,
                    changeType: 'bus',
                    description: state.energized ? '得电' : '失压',
                    isPositive: state.energized,
                    timestamp: Date.now(),
                });
            }
        });

        // 更新前序状态
        prevBreakersRef.current = { ...breakers };
        prevNodesRef.current = { ...nodes };

        // 添加变化到显示列表 - 保留更多历史记录（延后到微任务，避免 effect 内同步 setState）
        if (changes.length > 0) {
            queueMicrotask(() => setStateChanges(prev => [...prev, ...changes].slice(-30)));
        }
    }, [breakers, nodes, isLoading]);


    const resetFeedback = useCallback((state?: Pick<GlobalState, 'breakers' | 'nodes'>) => {
        if (lastActionTimerRef.current) clearTimeout(lastActionTimerRef.current);
        operationIdRef.current = 0; setOperationHistory([]); setStateChanges([]); setLastAction(null);
        prevBreakersRef.current = state?.breakers ?? {}; prevNodesRef.current = state?.nodes ?? {};
    }, []);
    return { lastAction, operationHistory, stateChanges, handleAction, handleDismissChange, handleCompleteChange, resetFeedback, getActionText };
}
