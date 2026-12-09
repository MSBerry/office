import { createRoot } from 'react-dom/client';
import { App } from './shell/App.tsx';
import { ErrorBoundary } from './shell/ErrorBoundary.tsx';
import './styles.css';

// 设计 §8：不可预期的异常不吞掉，写进日志文件
window.addEventListener('error', (e) => window.kaijuan.log.write(`未捕获异常 ${e.message}`));
window.addEventListener('unhandledrejection', (e) =>
  window.kaijuan.log.write(`未处理的 Promise 拒绝 ${String(e.reason)}`),
);

const root = document.getElementById('root');
if (root === null) throw new Error('找不到 #root：index.html 被改坏了');
createRoot(root).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);
