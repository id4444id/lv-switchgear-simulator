/**
 * State Change Alert Component
 * 状态变化提示组件 - 持久显示设备状态变化，完成后自动变绿色
 */

import { useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
    CheckCircle,
    Zap,
    ZapOff,
    CircleDot,
    Circle,
    Plug,
    AlertTriangle,
    RefreshCw
} from 'lucide-react';
import './StateChangeAlert.css';

export interface StateChange {
    id: string;
    deviceId: string;
    changeType: 'breaker' | 'bus' | 'source' | 'ats';
    description: string;
    isPositive: boolean;  // true = 得电/合闸, false = 失压/分闸
    timestamp: number;
    completed?: boolean; // 是否已完成（自动变绿）
}

interface StateChangeAlertProps {
    changes: StateChange[];
    onDismiss: (id: string) => void;
    onComplete?: (id: string) => void; // 标记为已完成
    autoCompleteDelay?: number; // 自动完成延迟（毫秒），默认2000
}

// 获取状态变化图标
const getChangeIcon = (change: StateChange) => {
    if (change.completed) {
        return <CheckCircle size={18} />;
    }
    switch (change.changeType) {
        case 'bus':
            return change.isPositive ? <Zap size={18} /> : <ZapOff size={18} />;
        case 'breaker':
            return change.isPositive ? <Circle size={18} /> : <CircleDot size={18} />;
        case 'source':
            return change.isPositive ? <Plug size={18} /> : <AlertTriangle size={18} />;
        case 'ats':
            return <RefreshCw size={18} />;
        default:
            return <CircleDot size={18} />;
    }
};

export function StateChangeAlert({
    changes,
    onDismiss,
    onComplete,
    autoCompleteDelay = 2000
}: StateChangeAlertProps) {

    // 自动将新状态变化标记为已完成（变绿）
    useEffect(() => {
        if (!onComplete) return;

        const uncompleted = changes.filter(c => !c.completed);
        if (uncompleted.length === 0) return;

        const timers = uncompleted.map(change => {
            const elapsed = Date.now() - change.timestamp;
            const remaining = Math.max(0, autoCompleteDelay - elapsed);

            return setTimeout(() => {
                onComplete(change.id);
            }, remaining);
        });

        return () => timers.forEach(t => clearTimeout(t));
    }, [changes, onComplete, autoCompleteDelay]);

    return (
        <div className="state-change-container">
            <AnimatePresence>
                {changes.map((change, index) => (
                    <motion.div
                        key={change.id}
                        className={`state-change-alert ${change.isPositive ? 'positive' : 'negative'} ${change.completed ? 'completed' : ''}`}
                        initial={{ opacity: 0, x: 100, scale: 0.8 }}
                        animate={{ opacity: 1, x: 0, scale: 1 }}
                        exit={{ opacity: 0, x: 100, scale: 0.8 }}
                        transition={{ delay: index * 0.05, duration: 0.3 }}
                    >
                        <div className="alert-icon">
                            {getChangeIcon(change)}
                        </div>
                        <div className="alert-content">
                            <span className="alert-device">{change.deviceId}</span>
                            <span className="alert-desc">{change.description}</span>
                        </div>
                        <div className="alert-close" onClick={() => onDismiss(change.id)}>×</div>
                    </motion.div>
                ))}
            </AnimatePresence>
        </div>
    );
}

export default StateChangeAlert;
