/**
 * Toast 通知组件
 */

import { motion, AnimatePresence } from 'framer-motion';
import { useUIStore } from '../../store';
import './common.css';

export function ToastContainer() {
    const toasts = useUIStore((state) => state.toasts);
    const removeToast = useUIStore((state) => state.removeToast);

    return (
        <div className="toast-container">
            <AnimatePresence>
                {toasts.map((toast) => (
                    <motion.div
                        key={toast.id}
                        className={`toast ${toast.type}`}
                        initial={{ opacity: 0, x: 100, scale: 0.8 }}
                        animate={{ opacity: 1, x: 0, scale: 1 }}
                        exit={{ opacity: 0, x: 100, scale: 0.8 }}
                        transition={{ duration: 0.3 }}
                    >
                        <div className="toast-header">
                            <span className="toast-icon">
                                {toast.type === 'success' && '✓'}
                                {toast.type === 'error' && '✕'}
                                {toast.type === 'warning' && '⚠'}
                                {toast.type === 'info' && 'ℹ'}
                            </span>
                            {toast.title && <span className="toast-title">{toast.title}</span>}
                            <button
                                className="toast-close"
                                onClick={() => removeToast(toast.id)}
                            >
                                ×
                            </button>
                        </div>
                        <div className="toast-message">{toast.message}</div>
                    </motion.div>
                ))}
            </AnimatePresence>
        </div>
    );
}
