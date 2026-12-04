import { useCallback, useEffect, useRef, useState } from 'react';
import { bridge } from '../lib/bridge';
import { Icon } from '../components/ui';
import { QrImage } from '../components/QrCode';
import { unreachableForPhone } from '../lib/url';

/**
 * 系统对话框窗口：点击「登录」后由 Rust 侧打开，展示 passkey 二维码。
 * 手机扫码 → 手机上用指纹/面容确认；或点「使用本机通行密钥」→ 浏览器 Windows Hello。
 * 完成后把会话令牌写入 Rust 内存，并通过窗口销毁事件通知主窗口。
 */
export interface PasskeyWindowData {
  ticket: string;
  url: string;
  expiresIn: number;
}

type Phase = 'waiting' | 'approved' | 'expired';

function mmss(total: number) {
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export default function PasskeyDialog({ data }: { data: PasskeyWindowData }) {
  const [ticket, setTicket] = useState(data.ticket);
  const [url, setUrl] = useState(data.url);
  const [left, setLeft] = useState(Math.max(1, data.expiresIn || 180));
  const [phase, setPhase] = useState<Phase>('waiting');
  const [notice, setNotice] = useState('');
  const [err, setErr] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const ended = useRef(false);

  const phoneHost = unreachableForPhone(url);

  const finish = useCallback((approved: boolean) => {
    if (ended.current) return;
    ended.current = true;
    void bridge.passkeyFinish(approved);
  }, []);

  const approve = useCallback(() => {
    setPhase('approved');
    window.setTimeout(() => finish(true), 800);
  }, [finish]);

  // 轮询票据：手机或浏览器完成确认后立刻收尾
  useEffect(() => {
    let alive = true;
    const timer = window.setInterval(async () => {
      try {
        const r = await bridge.pollLogin(ticket);
        if (!alive) return;
        if (r?.status === 'approved') {
          window.clearInterval(timer);
          approve();
        } else if (r?.status === 'expired') {
          window.clearInterval(timer);
          setPhase('expired');
        }
      } catch {
        /* 网络抖动时继续轮询 */
      }
    }, 2000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [ticket, approve]);

  // 倒计时
  useEffect(() => {
    if (phase !== 'waiting') return;
    const timer = window.setInterval(() => setLeft((n) => Math.max(0, n - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [phase, ticket]);

  useEffect(() => {
    if (phase === 'waiting' && left === 0) setPhase('expired');
  }, [left, phase]);

  async function refresh() {
    setRefreshing(true);
    setErr('');
    setNotice('');
    try {
      const r = await bridge.passkeyTicket();
      if (r?.ok !== true) {
        setErr(r?.error?.message ?? '无法生成二维码');
        return;
      }
      setTicket(r.ticket);
      setUrl(r.url);
      setLeft(Math.max(1, r.expiresIn ?? 180));
      setPhase('waiting');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setRefreshing(false);
    }
  }

  async function checkNow() {
    setNotice('');
    try {
      const r = await bridge.pollLogin(ticket);
      if (r?.status === 'approved') approve();
      else if (r?.status === 'expired') setPhase('expired');
      else setNotice('还没有收到确认，请完成扫码或本机验证后再试。');
    } catch {
      setNotice('网络异常，请稍后再试。');
    }
  }

  async function useLocalKey() {
    setNotice('');
    setErr('');
    try {
      await bridge.openExternal(url);
      setNotice('已在浏览器中打开确认页，请在系统弹窗中完成 Windows Hello / Touch ID。');
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  const busy = phase === 'approved';

  return (
    <div className="h-screen flex flex-col bg-base-100 select-none overflow-hidden">
      <header className="shrink-0 flex items-center gap-3 px-5 py-4 border-b border-base-300">
        <div className="w-9 h-9 rounded-xl bg-primary text-primary-content grid place-items-center text-sm font-bold shrink-0">
          I
        </div>
        <div className="min-w-0">
          <div className="text-sm font-semibold leading-tight">通行密钥登录</div>
          <div className="text-xs text-base-content/50 leading-tight truncate">扫码或本机确认，无需输入密码</div>
        </div>
        <button
          className="btn btn-ghost btn-sm btn-square ml-auto"
          onClick={() => finish(false)}
          aria-label="取消登录"
        >
          <Icon name="x" size={16} />
        </button>
      </header>

      <div className="flex-1 min-h-0 flex flex-col items-center justify-center px-6">
        {phase === 'approved' ? (
          <div className="flex flex-col items-center gap-3 py-8">
            <div className="w-14 h-14 rounded-full bg-success/10 text-success grid place-items-center">
              <Icon name="check" size={26} />
            </div>
            <div className="text-sm font-medium">身份已确认</div>
            <div className="text-xs text-base-content/50">正在进入控制台…</div>
          </div>
        ) : (
          <>
            <div className="relative p-3 bg-white rounded-2xl border border-base-300">
              <QrImage text={url} size={188} />
              {phase === 'expired' && (
                <div className="absolute inset-0 rounded-2xl bg-base-100/95 grid place-items-center content-center gap-2">
                  <span className="text-xs text-base-content/60">二维码已过期</span>
                  <button className="btn btn-xs" onClick={refresh} disabled={refreshing}>
                    {refreshing ? <span className="loading loading-spinner loading-xs" /> : '重新生成'}
                  </button>
                </div>
              )}
            </div>

            <div className="mt-3 text-xs text-base-content/50 tabular-nums">
              {phase === 'waiting' ? `二维码 ${mmss(left)} 后失效` : '已失效，请刷新二维码'}
            </div>

            <ul className="mt-4 w-full space-y-2 text-xs text-base-content/60">
              <li className="flex gap-2">
                <Icon name="scan" size={14} className="mt-0.5 shrink-0" />
                用手机相机扫描二维码，在手机上用指纹 / 面容确认
              </li>
              <li className="flex gap-2">
                <Icon name="key" size={14} className="mt-0.5 shrink-0" />
                或在这台电脑上使用 Windows Hello / Touch ID 确认
              </li>
            </ul>

            {phoneHost && (
              <div className="alert alert-warning alert-soft text-xs py-2 px-3 mt-3 w-full">
                <span>二维码地址是 {phoneHost}，手机访问不到；请改用下方的本机确认。</span>
              </div>
            )}

            {notice && (
              <div className="alert alert-info alert-soft text-xs py-2 px-3 mt-2 w-full">
                <span className="truncate">{notice}</span>
              </div>
            )}

            {err && (
              <div className="alert alert-error alert-soft text-xs py-2 px-3 mt-2 w-full">
                <span className="truncate">{err}</span>
              </div>
            )}
          </>
        )}
      </div>

      <footer className="shrink-0 px-5 py-4 border-t border-base-300 space-y-2">
        <button
          className="btn btn-primary btn-block h-11 min-h-11 rounded-xl"
          onClick={useLocalKey}
          disabled={busy || phase === 'expired'}
        >
          <Icon name="key" size={16} />
          使用本机通行密钥
        </button>
        <div className="flex gap-2">
          <button className="btn btn-ghost btn-sm flex-1" onClick={refresh} disabled={busy || refreshing}>
            {refreshing ? <span className="loading loading-spinner loading-xs" /> : '刷新二维码'}
          </button>
          <button className="btn btn-ghost btn-sm flex-1" onClick={checkNow} disabled={busy}>
            我已完成
          </button>
          <button className="btn btn-ghost btn-sm flex-1" onClick={() => finish(false)} disabled={busy}>
            取消
          </button>
        </div>
      </footer>
    </div>
  );
}
