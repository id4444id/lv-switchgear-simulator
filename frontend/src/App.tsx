/**
 * 配电室倒闸仿真系统 - App 入口
 */

import { lazy, Suspense } from 'react';
import { Routes, Route } from 'react-router-dom';
import { HomePage } from './pages/HomePage';
const TrainingPage = lazy(() => import('./pages/TrainingPage').then(m => ({ default: m.TrainingPage })));
import { ToastContainer } from './components/common';
import './styles/index.css';
import './components/common/common.css';

export default function App() {
  return (
    <>
      <Suspense fallback={<p role="status">正在加载训练界面…</p>}>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/training/:scenarioId" element={<TrainingPage />} />
      </Routes>
      </Suspense>
      <ToastContainer />
    </>
  );
}
