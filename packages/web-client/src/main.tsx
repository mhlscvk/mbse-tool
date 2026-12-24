import React from 'react';
import ReactDOM from 'react-dom/client';
import './i18n/index.js';
import App from './App.js';
import { reloadOnPreloadError } from './utils/preload-error.js';

window.addEventListener('vite:preloadError', reloadOnPreloadError());

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
