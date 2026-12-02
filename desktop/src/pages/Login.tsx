import { useEffect, useRef, useState } from 'react';
import { bridge, isDesktop } from '../lib/bridge';
import { demoBridge } from '../lib/demo';
import { Icon, Modal } from '../components/ui';
import { QrImage } from '../components/QrCode';
import type { AppConfig, DeviceStatus } from '../lib/types';

type QrSession =
  | {
      kind: 'activate';
      ticket: string;
      claimSecret: string;
      url: string;
      username?: string;
      displayName?: string;
      hasPasskey?: boolean;
    }
  | { kind: 'login'; ticket: string; url: string };

interface LastUser {
  username: string;
  displayName: string;
}

const LAST_USER_KEY = 'icypanel.lastUser';

function readLastUser(): LastUser | null {
  try {
    const raw = localStorage.getItem(LAST_USER_KEY);
    return raw ? (JSON.parse(raw) as LastUser) : null;
  } catch {
    return null;
  }
}

function saveLastUser(u: LastUser) {
  localStorage.setItem(LAST_USER_KEY, JSON.stringify(u));
}

/** 手机不可能打开的地址：回环与裸 IP（WebAuthn 也不允许用 IP 当 rpId） */
function unreachableForPhone(url: string): string {
  try {
    const host = new URL(url).hostname;
    if (['localhost', '127.0.0.1', '::1', '[::1]'].includes(host)) return host;
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return host;
    return '';
  } catch {
    return url;
  }
}

export default function Login({ onLogin }: { onLogin: () => void }) {
  const [cfg, setCfg] = useState<AppConfig | null>(null);
  const [dev, setDev] = useState<DeviceStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [view, setView] = useState<'login' | 'activate'>('login');
  const [code, setCode] = useState('');
  const [lastUser, setLastUser] = useState<LastUser | null>(() => readLastUser());
  const [qr, setQr] = useState<QrSession | null>(null);
  const [blocked, setBlocked] = useState<'activate' | 'login' | null>(null);
  const [qrStatus, setQrStatus] = useState<'pending' | 'expired'>('pending');
  const [left, setLeft] = useState(180);
  const [showCfg, setShowCfg] = useState(false);
  const [cfgUrl, setCfgUrl] = useState('');
  const [cfgInsecure, setCfgInsecure] = useState(true);
  const poll = useRef<number | null>(null);
  const tick = useRef<number | null>(null);

  function stopTimers() {
    if (poll.current) window.clearInterval(poll.current);
    if (tick.current) window.clearInterval(tick.current);
    poll.current = null;
    tick.current = null;
  }

  useEffect(() => {
    bridge.setWindowMode('login');
    (async () => {
      try {
        const c = await bridge.configGet();
        setCfg(c);
        setCfgUrl(c.baseUrl);
        setCfgInsecure(c.insecureTls);
        const d = await bridge.deviceStatus();
        setDev(d);
        if (d?.user?.username) {
          const u = { username: d.user.username, displayName: d.user.displayName || d.user.username };
          setLastUser(u);
          saveLastUser(u);
        }
      } catch (e) {
        setErr((e as Error).message);
      } finally {
        setLoading(false);
      }
    })();
    return stopTimers;
  }, []);

  async function refreshDevice() {
    try {
      const d = await bridge.deviceStatus();
      setDev(d);
      if (d?.user?.username) {
        const u = { username: d.user.username, displayName: d.user.displayName || d.user.username };
        setLastUser(u);
        saveLastUser(u);
      }
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  async function saveConfig() {
    setErr('');
    try {
      await bridge.configSet(cfgUrl.trim(), cfgInsecure);
      setCfg({ baseUrl: cfgUrl.trim(), insecureTls: cfgInsecure });
      setShowCfg(false);
      await refreshDevice();
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  function startQrPolling(session: QrSession) {
    setQr(session);
    setQrStatus('pending');
    setLeft(180);
    stopTimers();

    tick.current = window.setInterval(() => {
      setLeft((n) => {
        if (n <= 1) {
          stopTimers();
          setQrStatus('expired');
          return 0;
        }
        return n - 1;
      });
    }, 1000);

    poll.current = window.setInterval(async () => {
      try {
        const done =
          session.kind === 'activate'
            ? await bridge.activatePoll(session.ticket, session.claimSecret)
            : await bridge.pollLogin(session.ticket);
        if (done?.status === 'approved') {
          stopTimers();
          setQr(null);
          await refreshDevice();
          onLogin();
        } else if (done?.status === 'expired') {
          stopTimers();
          setQrStatus('expired');
        }
      } catch {
        /* 网络抖动时继续轮询 */
      }
    }, 2000);
  }

  function closeQr() {
    stopTimers();
    setQr(null);
    setQrStatus('pending');
  }

  async function activateByQr() {
    setErr('');
    if (code.trim().length < 8) {
      setErr('请输入激活码');
      return;
    }
    if (!isDesktop) {
      const r = await demoBridge.activateStart(code.trim());
      startQrPolling({
        kind: 'activate',
        ticket: r.ticket,
        claimSecret: r.claimSecret,
        url: r.qrUrl,
        username: r.username,
        displayName: r.displayName,
        hasPasskey: r.hasPasskey,
      });
      return;
    }
    setBusy('qr');
    try {
      const r = await bridge.activateStart(code.trim(), 'IcyPanel 客户端');
      if (r?.ok !== true) {
        setErr(r?.error?.message ?? '激活码无效');
        return;
      }
      if (unreachableForPhone(r.qrUrl)) {
        setBlocked('activate');
        return;
      }
      startQrPolling({
        kind: 'activate',
        ticket: r.ticket,
        claimSecret: r.claimSecret,
        url: r.qrUrl,
        username: r.username,
        displayName: r.displayName,
        hasPasskey: r.hasPasskey,
      });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy('');
    }
  }

  async function activateOnPc() {
    setErr('');
    if (code.trim().length < 8) {
      setErr('请输入激活码');
      return;
    }
    if (!isDesktop) {
      demoBridge.setSession(true);
      demoBridge.setBound(true);
      onLogin();
      return;
    }
    setBusy('pc');
    try {
      const r = await bridge.enroll(code.trim(), 'IcyPanel 客户端');
      if (r?.ok !== true) {
        setErr(r?.error?.message ?? '激活失败');
        return;
      }
      await bridge.openExternal(r.regUrl);
      await refreshDevice();
      setView('login');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy('');
    }
  }

  async function loginWithPc() {
    setErr('');
    if (!isDesktop) {
      demoBridge.setSession(true);
      demoBridge.setBound(true);
      onLogin();
      return;
    }
    setBusy('pc-login');
    try {
      const r = await bridge.beginLogin(true);
      if (r?.ok !== true) {
        setErr(r?.error?.message ?? '无法发起登录');
        return;
      }
      startQrPolling({ kind: 'login', ticket: r.ticket, url: r.url });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy('');
    }
  }

  async function loginWithPhone() {
    setErr('');
    if (!isDesktop) {
      demoBridge.setSession(true);
      onLogin();
      return;
    }
    setBusy('qr-login');
    try {
      const r = await bridge.beginLogin(false);
      if (r?.ok !== true) {
        setErr(r?.error?.message ?? '无法生成二维码');
        return;
      }
      if (unreachableForPhone(r.url)) {
        setBlocked('login');
        return;
      }
      startQrPolling({ kind: 'login', ticket: r.ticket, url: r.url });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy('');
    }
  }

  async function switchAccount() {
    if (!window.confirm('解绑当前设备并切换账号？')) return;
    await bridge.deviceReset();
    localStorage.removeItem(LAST_USER_KEY);
    setLastUser(null);
    setDev({ ok: true, authorized: false });
    setCode('');
    setView('activate');
  }

  const bound = dev?.authorized === true;
  const displayName = lastUser?.displayName || lastUser?.username || 'ICY-Panel管理';

  if (loading) {
    return (
      <div className="h-screen grid place-items-center bg-base-100">
        <span className="loading loading-spinner loading-md text-primary" />
      </div>
    );
  }

  return (
    <div className="h-screen flex flex-col bg-base-100 select-none overflow-hidden">
      {/* 设置入口（窗口的最小化/关闭交给系统标题栏，不自绘） */}
      <div className="h-12 shrink-0 flex items-center justify-end px-3">
        <button className="btn btn-ghost btn-sm btn-square" onClick={() => setShowCfg(true)} aria-label="设置">
          <Icon name="sliders" size={16} />
        </button>
      </div>

      <div className="flex-1 flex flex-col items-center px-7 pb-7">
        {view === 'login' ? (
          <>
            <div className="pt-8">
              {bound && lastUser ? (
                <div className="avatar avatar-placeholder">
                  <div className="w-32 rounded-2xl bg-primary text-primary-content">
                    <span className="text-4xl font-medium">{displayName.slice(0, 1)}</span>
                  </div>
                </div>
              ) : (
                <div className="avatar avatar-placeholder">
                  <div className="w-32 rounded-2xl bg-base-200 text-base-content/25">
                    <Icon name="user" size={44} />
                  </div>
                </div>
              )}
            </div>

            <h1 className="mt-12 text-xl font-medium truncate max-w-full">{bound && lastUser ? displayName : 'ICY-Panel管理'}</h1>

            <div className="flex-1" />

            <button
              className="btn btn-primary btn-block h-14 min-h-14 text-base rounded-xl"
              disabled={busy !== ''}
              onClick={bound ? loginWithPc : () => setView('activate')}
            >
              {busy === 'pc-login' ? <span className="loading loading-spinner loading-sm" /> : '登录'}
            </button>

            <div className="flex items-center justify-center h-10 mt-3 text-base">
              {bound ? (
                <>
                  <button className="btn btn-ghost btn-sm font-normal text-base-content/70 px-1" onClick={switchAccount}>
                    切换账号
                  </button>
                  <span className="mx-3 h-4 w-px bg-base-300" />
                  <button className="btn btn-ghost btn-sm font-normal text-base-content/70 px-1" onClick={loginWithPhone}>
                    扫码登录
                  </button>
                  <span className="mx-3 h-4 w-px bg-base-300" />
                  <button className="btn btn-ghost btn-sm font-normal text-base-content/70 px-1" onClick={() => setView('activate')}>
                    激活新账号
                  </button>
                </>
              ) : (
                <button className="btn btn-ghost btn-sm font-normal text-base-content/70 px-1" onClick={() => setView('activate')}>
                  激活新账号
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="pt-8">
              <div className="avatar avatar-placeholder">
                <div className="w-32 rounded-2xl bg-base-200 text-base-content/25">
                  <Icon name="scan" size={44} />
                </div>
              </div>
            </div>

            <input
              className="input input-bordered w-full mt-12 text-center font-mono"
              placeholder="激活码"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              autoFocus
            />

            <div className="flex-1" />

            <button className="btn btn-primary btn-block h-12 min-h-12 rounded-xl" disabled={busy !== ''} onClick={activateByQr}>
              {busy === 'qr' ? <span className="loading loading-spinner loading-sm" /> : '手机扫码激活'}
            </button>

            <div className="flex items-center justify-center h-10 mt-2">
              <button className="btn btn-ghost btn-sm font-normal text-base-content/70 px-1" disabled={busy !== ''} onClick={activateOnPc}>
                {busy === 'pc' ? <span className="loading loading-spinner loading-sm" /> : '在电脑上激活'}
              </button>
              <span className="mx-3 h-4 w-px bg-base-300" />
              <button
                className="btn btn-ghost btn-sm font-normal text-base-content/70 px-1"
                onClick={() => {
                  setErr('');
                  setView('login');
                }}
              >
                返回
              </button>
            </div>
          </>
        )}

        {err && (
          <div className="alert alert-error alert-soft text-xs py-2 px-3 mt-2 w-full">
            <span className="truncate">{err}</span>
          </div>
        )}

        {!isDesktop && (
          <div className="flex items-center gap-1 mt-2">
            {(['admin', 'ops', 'user'] as const).map((r) => (
              <button
                key={r}
                className={`btn btn-xs btn-ghost ${demoBridge.getRole() === r ? 'text-primary' : 'text-base-content/30'}`}
                onClick={() => {
                  demoBridge.setRole(r);
                  demoBridge.setSession(true);
                  demoBridge.setBound(true);
                  onLogin();
                }}
              >
                {r === 'admin' ? '管理员' : r === 'ops' ? '运维' : '用户'}
              </button>
            ))}
          </div>
        )}
      </div>

      {blocked && (
        <Modal
          title="手机打不开这个地址"
          onClose={() => setBlocked(null)}
          footer={
            <>
              <button className="btn btn-ghost btn-sm" onClick={() => setBlocked(null)}>
                取消
              </button>
              <button
                className="btn btn-primary btn-sm"
                onClick={() => {
                  const kind = blocked;
                  setBlocked(null);
                  if (kind === 'activate') activateOnPc();
                  else loginWithPc();
                }}
              >
                改用电脑
              </button>
            </>
          }
        >
          <p className="text-sm text-base-content/70">二维码里的地址是 {cfg?.baseUrl ?? 'localhost'}，手机访问不到它。</p>
          <p className="text-xs text-base-content/50">要用扫码，需把网关配置成手机可访问的 https 域名。</p>
        </Modal>
      )}

      {qr && (
        <Modal
          title={qr.kind === 'activate' ? '扫码激活' : '扫码登录'}
          onClose={closeQr}
          footer={
            <>
              <button className="btn btn-ghost btn-sm" onClick={closeQr}>
                取消
              </button>
              <button
                className="btn btn-sm"
                onClick={() => {
                  closeQr();
                  if (qr.kind === 'activate') activateOnPc();
                  else loginWithPc();
                }}
              >
                改用电脑
              </button>
            </>
          }
        >
          <div className="flex flex-col items-center gap-3">
            <div className="relative p-3 bg-base-100 rounded-box border border-base-300">
              <QrImage text={qr.url} size={180} />
              {qrStatus === 'expired' && (
                <div className="absolute inset-0 rounded-box bg-base-100/95 grid place-items-center content-center gap-2">
                  <span className="text-xs">已过期</span>
                  <button
                    className="btn btn-xs"
                    onClick={() => {
                      closeQr();
                      if (qr.kind === 'activate') activateByQr();
                      else loginWithPhone();
                    }}
                  >
                    重新生成
                  </button>
                </div>
              )}
            </div>
            <span className="text-xs text-base-content/50">
              {left > 0 ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : '已失效'}
            </span>
          </div>
        </Modal>
      )}

      {showCfg && (
        <Modal
          title="网关"
          onClose={() => setShowCfg(false)}
          footer={
            <>
              <button className="btn btn-ghost btn-sm" onClick={() => setShowCfg(false)}>
                取消
              </button>
              <button className="btn btn-primary btn-sm" onClick={saveConfig}>
                保存
              </button>
            </>
          }
        >
          <input
            className="input input-bordered w-full font-mono text-xs"
            value={cfgUrl}
            onChange={(e) => setCfgUrl(e.target.value)}
            placeholder="https://panel.example.com:8443"
          />
          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input type="checkbox" className="checkbox checkbox-sm" checked={cfgInsecure} onChange={(e) => setCfgInsecure(e.target.checked)} />
            允许自签名证书
          </label>
        </Modal>
      )}
    </div>
  );
}
