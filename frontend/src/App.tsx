/**
 * 配电室倒闸仿真系统 - App 入口
 */

import { useEffect } from 'react';
import { Routes, Route } from 'react-router-dom';
import { HomePage, TrainingPage } from './pages';
import { ToastContainer } from './components/common';
import { preloadSounds } from './animation';
import './styles/index.css';
import './components/common/common.css';

export default function App() {
  // 应用启动时预加载音效
  useEffect(() => {
    preloadSounds().catch(err => {
      console.warn('[App] 音效预加载失败 (非致命):', err);
    });
  }, []);

  return (
    <>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/training/:scenarioId" element={<TrainingPage />} />
      </Routes>
      <ToastContainer />
    </>
  );
}
