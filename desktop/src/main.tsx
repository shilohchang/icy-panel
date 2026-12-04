import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import PasskeyDialog, { type PasskeyWindowData } from './pages/PasskeyDialog';
import './styles.css';

declare global {
  interface Window {
    /** Rust 侧打开通行密钥对话框时注入（initialization_script） */
    __ICYPANEL_PASSKEY__?: PasskeyWindowData;
  }
}

const passkey: PasskeyWindowData | undefined = window.__ICYPANEL_PASSKEY__;

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {passkey ? <PasskeyDialog data={passkey} /> : <App />}
  </React.StrictMode>,
);
