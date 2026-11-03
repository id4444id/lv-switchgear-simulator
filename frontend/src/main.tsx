import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './styles/index.css'
import App from './App.tsx'

// Gamepad API polyfill - 解决 drei 库的兼容性问题
// Note: drei 的某些组件可能使用 Gamepad API，在不支持的环境会报错
// 这个 polyfill 确保 getGamepads 始终返回有效的数组格式
if (typeof navigator !== 'undefined') {
  if (!navigator.getGamepads) {
    // 如果不支持 Gamepad API，提供一个空实现
    (navigator as unknown as { getGamepads: () => never[] }).getGamepads = () => [];
  }
}



createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
)
