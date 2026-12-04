import { useCallback, useEffect, useMemo, useState } from 'react';
import { bridge, isDesktop } from './lib/bridge';
import { ConfirmHost, Icon, ToastProvider } from './components/ui';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Sites from './pages/Sites';
import Databases from './pages/Databases';
import Files from './pages/Files';
import Cron from './pages/Cron';
import Logs from './pages/Logs';
import Users from './pages/Users';
import Audit from './pages/Audit';
import Advanced from './pages/Advanced';
import Settings from './pages/Settings';
import type { Me } from './lib/types';

const TITLES: Record<string, string> = {
  dashboard: '概览',
  sites: '网站',
  databases: '数据库',
  files: '文件',
  cron: '计划任务',
  logs: '日志',
  users: '用户与设备',
  audit: '审计日志',
  advanced: '安全与系统',
  settings: '设置',
};

/** 屏蔽 WebView 自带的右键菜单与拖拽导航（输入框保留原生菜单，便于复制/粘贴） */
function useNativeUiGuard() {
  useEffect(() => {
    const onContextMenu = (e: MouseEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && el.closest('input, textarea, [contenteditable="true"]')) return;
      e.preventDefault();
    };
    const stopDrag = (e: DragEvent) => {
      // 避免把文件拖进窗口时 WebView 直接跳转到本地文件
      e.preventDefault();
    };
    document.addEventListener('contextmenu', onContextMenu);
    document.addEventListener('dragover', stopDrag);
    document.addEventListener('drop', stopDrag);
    return () => {
      document.removeEventListener('contextmenu', onContextMenu);
      document.removeEventListener('dragover', stopDrag);
      document.removeEventListener('drop', stopDrag);
    };
  }, []);
}

function Shell() {
  useNativeUiGuard();

  const [me, setMe] = useState<Me | null>(null);
  const [booted, setBooted] = useState(false);
  const [page, setPage] = useState('dashboard');
  const [filesPath, setFilesPath] = useState('/www/wwwroot');

  const loadMe = useCallback(async () => {
    try {
      const res = await bridge.api<any>('GET', '/api/me');
      if (res?.ok && res.user) {
        setMe(res as Me);
        const menus = res.menus as string[];
        if (menus.length && !menus.includes(page)) setPage(menus[0]);
        return true;
      }
    } catch {
      /* 未登录 */
    }
    setMe(null);
    return false;
  }, [page]);

  useEffect(() => {
    (async () => {
      await loadMe();
      setBooted(true);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 进入控制台后切换到横版大窗
  useEffect(() => {
    if (me) bridge.setWindowMode('app');
  }, [me]);

  async function logout() {
    await bridge.logout();
    setMe(null);
    setPage('dashboard');
  }

  const menus = useMemo(() => {
    if (!me) return [];
    const order = me.menuCatalog.map((m) => m.key);
    return [...me.menus].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  }, [me]);

  if (!booted) {
    return (
      <div className="min-h-full grid place-items-center bg-base-200">
        <span className="loading loading-spinner loading-md text-primary" />
      </div>
    );
  }

  if (!me) {
    return <Login onLogin={async () => { await loadMe(); }} />;
  }

  return (
    <div className="app-shell flex bg-base-200 text-base-content">
      <aside className="w-56 shrink-0 bg-base-100 border-r border-base-300 flex flex-col">
        <div className="h-14 shrink-0 flex items-center gap-2.5 px-4 border-b border-base-300">
          <div className="w-7 h-7 rounded-lg bg-primary text-primary-content grid place-items-center text-sm font-bold">
            I
          </div>
          <span className="font-semibold text-sm tracking-tight">IcyPanel</span>
        </div>

        <ul className="menu menu-sm w-full gap-0.5 p-2 flex-1 overflow-y-auto">
          {menus.map((key) => {
            const item = me.menuCatalog.find((m) => m.key === key);
            if (!item) return null;
            return (
              <li key={key}>
                <button className={page === key ? 'menu-active' : ''} onClick={() => setPage(key)}>
                  <Icon name={item.icon} size={16} />
                  {item.label}
                </button>
              </li>
            );
          })}
        </ul>

        <div className="border-t border-base-300 p-2">
          <ul className="menu menu-sm w-full gap-0.5 p-0">
            <li>
              <button className={page === 'settings' ? 'menu-active' : ''} onClick={() => setPage('settings')}>
                <Icon name="sliders" size={16} />
                设置
              </button>
            </li>
          </ul>
          <div className="flex items-center gap-2 px-2 pt-2">
            <div className="avatar avatar-placeholder">
              <div className="w-8 rounded-lg bg-primary text-primary-content">
                <span className="text-xs font-semibold">{me.user.displayName.slice(0, 1)}</span>
              </div>
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium truncate leading-tight">{me.user.displayName}</div>
              <div className="text-xs text-base-content/40 leading-tight">{me.user.roleLabel}</div>
            </div>
            <button className="btn btn-ghost btn-xs btn-square" onClick={logout} aria-label="退出">
              <Icon name="logout" size={14} />
            </button>
          </div>
        </div>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-14 shrink-0 flex items-center gap-3 px-5 bg-base-100 border-b border-base-300">
          <h1 className="text-sm font-semibold">{TITLES[page] ?? '概览'}</h1>
          <div className="ml-auto flex items-center gap-2">
            {!isDesktop && <span className="badge badge-sm badge-warning badge-soft">演示</span>}
            <span className="badge badge-sm badge-ghost font-mono">
              {me.device ? me.device.fingerprint.slice(0, 8) : '无证书'}
            </span>
            <button className="btn btn-ghost btn-sm btn-square" onClick={loadMe} aria-label="刷新">
              <Icon name="refresh" size={15} />
            </button>
          </div>
        </header>

        <main className="flex-1 overflow-auto p-5">
          <div className="max-w-6xl mx-auto">
            {page === 'dashboard' && <Dashboard me={me} />}
            {page === 'sites' && (
              <Sites
                me={me}
                onOpenDirectory={(path) => {
                  setFilesPath(path);
                  setPage('files');
                }}
              />
            )}
            {page === 'databases' && <Databases me={me} />}
            {page === 'files' && <Files me={me} initialPath={filesPath} />}
            {page === 'cron' && <Cron me={me} />}
            {page === 'logs' && <Logs me={me} />}
            {page === 'users' && <Users me={me} />}
            {page === 'audit' && <Audit me={me} />}
            {page === 'advanced' && <Advanced me={me} />}
            {page === 'settings' && <Settings me={me} onLogout={logout} />}
          </div>
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <Shell />
      <ConfirmHost />
    </ToastProvider>
  );
}
