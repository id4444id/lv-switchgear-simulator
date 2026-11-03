/**
 * UI State Store - Zustand
 * 管理 UI 相关状态（模态框、Toast、抽屉等）
 */

import { useMemo } from 'react';
import { create } from 'zustand';

export type ToastType = 'info' | 'success' | 'warning' | 'error';

interface Toast {
    id: string;
    type: ToastType;
    message: string;
    title?: string;
    duration?: number;
}

interface UIStoreState {
    // Toast 通知
    toasts: Toast[];
    addToast: (toast: Omit<Toast, 'id'>) => void;
    removeToast: (id: string) => void;
    clearToasts: () => void;

    // 模态框
    isModalOpen: boolean;
    modalContent: React.ReactNode | null;
    modalTitle: string;
    openModal: (title: string, content: React.ReactNode) => void;
    closeModal: () => void;

    // 侧边栏抽屉
    isDrawerOpen: boolean;
    toggleDrawer: () => void;
    setDrawerOpen: (open: boolean) => void;

    // 设备详情面板
    isDevicePanelOpen: boolean;
    setDevicePanelOpen: (open: boolean) => void;

    // 主题
    isDarkMode: boolean;
    toggleDarkMode: () => void;

    // 音效
    isSoundEnabled: boolean;
    toggleSound: () => void;
}

let toastId = 0;

export const useUIStore = create<UIStoreState>((set) => ({
    // Toast 通知
    toasts: [],

    addToast: (toast) => {
        const id = `toast-${++toastId}`;
        const duration = toast.duration ?? 5000;

        set((state) => ({
            toasts: [...state.toasts, { ...toast, id }],
        }));

        // 自动移除
        if (duration > 0) {
            setTimeout(() => {
                set((state) => ({
                    toasts: state.toasts.filter((t) => t.id !== id),
                }));
            }, duration);
        }
    },

    removeToast: (id) =>
        set((state) => ({
            toasts: state.toasts.filter((t) => t.id !== id),
        })),

    clearToasts: () => set({ toasts: [] }),

    // 模态框
    isModalOpen: false,
    modalContent: null,
    modalTitle: '',

    openModal: (title, content) =>
        set({
            isModalOpen: true,
            modalTitle: title,
            modalContent: content,
        }),

    closeModal: () =>
        set({
            isModalOpen: false,
            modalContent: null,
            modalTitle: '',
        }),

    // 侧边栏
    isDrawerOpen: true,

    toggleDrawer: () => set((state) => ({ isDrawerOpen: !state.isDrawerOpen })),

    setDrawerOpen: (open) => set({ isDrawerOpen: open }),

    // 设备详情面板
    isDevicePanelOpen: false,

    setDevicePanelOpen: (open) => set({ isDevicePanelOpen: open }),

    // 主题
    isDarkMode: true,

    toggleDarkMode: () =>
        set((state) => ({ isDarkMode: !state.isDarkMode })),

    // 音效
    isSoundEnabled: true,

    toggleSound: () =>
        set((state) => ({ isSoundEnabled: !state.isSoundEnabled })),
}));

// ============ Helper Hooks ============
export const useToast = () => {
    const addToast = useUIStore((state) => state.addToast);

    return useMemo(() => ({
        info: (message: string, title?: string) =>
            addToast({ type: 'info', message, title }),
        success: (message: string, title?: string) =>
            addToast({ type: 'success', message, title }),
        warning: (message: string, title?: string) =>
            addToast({ type: 'warning', message, title }),
        error: (message: string, title?: string) =>
            addToast({ type: 'error', message, title, duration: 8000 }),
    }), [addToast]);
};
