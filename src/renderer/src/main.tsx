import { createRoot } from 'react-dom/client';
import { App } from './shell/App.tsx';
import './styles.css';

const root = document.getElementById('root');
if (root === null) throw new Error('找不到 #root：index.html 被改坏了');
createRoot(root).render(<App />);
