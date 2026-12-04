import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

/* ---------------- 图标 ---------------- */
const PATHS: Record<string, React.ReactNode> = {
  gauge: <><path d="M3 12a9 9 0 1 1 18 0" /><path d="M12 12l4-3" /><path d="M3 12h2M19 12h2M12 21h0" /></>,
  globe: <><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.4 2.3 3.6 5.2 3.6 8.5S14.4 18.2 12 20.5C9.6 18.2 8.4 15.3 8.4 12S9.6 5.8 12 3.5z" /></>,
  database: <><ellipse cx="12" cy="6" rx="7.5" ry="3" /><path d="M4.5 6v6c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3V6" /><path d="M4.5 12v6c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3v-6" /></>,
  folder: <path d="M3.5 7.5A2 2 0 0 1 5.5 5.5h3.2c.5 0 1 .2 1.4.6l1.1 1.1h6.3a2 2 0 0 1 2 2v6.7a2 2 0 0 1-2 2H5.5a2 2 0 0 1-2-2z" />,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 1.8" /></>,
  scroll: <><path d="M6 3.5h9.5a2 2 0 0 1 2 2V17a2.5 2.5 0 0 0 2.5 2.5H8A2.5 2.5 0 0 1 5.5 17V5" /><path d="M8.5 7.5h6M8.5 11h6" /></>,
  users: <><circle cx="9" cy="8" r="3.2" /><path d="M3.5 19.5c.6-3 2.9-4.8 5.5-4.8s4.9 1.8 5.5 4.8" /><path d="M16 5.4a3 3 0 0 1 0 5.6M17.5 14.9c2 .5 3.3 2.1 3.7 4.6" /></>,
  shield: <><path d="M12 3.5l7 2.6v5.3c0 4-2.8 7-7 9.1-4.2-2.1-7-5.1-7-9.1V6.1z" /><path d="M9 12l2.2 2.2L15.5 10" /></>,
  sliders: <><path d="M4 7h9M17 7h3M4 17h3M11 17h9" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></>,
  logout: <><path d="M15 4.5h3.5a1.5 1.5 0 0 1 1.5 1.5v12a1.5 1.5 0 0 1-1.5 1.5H15" /><path d="M10 8l-4 4 4 4M6 12h9" /></>,
  refresh: <><path d="M20 12a8 8 0 1 1-2.4-5.7" /><path d="M20 4v4h-4" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  trash: <><path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l.8 12a1.7 1.7 0 0 0 1.7 1.5h6a1.7 1.7 0 0 0 1.7-1.5L17.5 7" /></>,
  play: <path d="M8 5.5l10 6.5-10 6.5z" />,
  pause: <><path d="M9 5.5v13M15 5.5v13" /></>,
  file: <><path d="M13 3.5H7a1.8 1.8 0 0 0-1.8 1.8v13.4A1.8 1.8 0 0 0 7 20.5h10a1.8 1.8 0 0 0 1.8-1.8V9z" /><path d="M13 3.5V9h5.8" /></>,
  chevron: <path d="M9 6l6 6-6 6" />,
  check: <path d="M5 12.5l4.5 4.5L19 7" />,
  x: <path d="M6 6l12 12M18 6L6 18" />,
  alert: <><path d="M12 4.5l8.5 15h-17z" /><path d="M12 10v4M12 17h0" /></>,
  server: <><rect x="3.5" y="4.5" width="17" height="6" rx="1.6" /><rect x="3.5" y="13.5" width="17" height="6" rx="1.6" /><path d="M7 7.5h0M7 16.5h0" /></>,
  key: <><circle cx="8" cy="14" r="3.5" /><path d="M10.5 11.5L19 3M16 3h3v3" /></>,
  copy: <><rect x="8.5" y="8.5" width="11" height="11" rx="2" /><path d="M6 15.5H5.5A1.5 1.5 0 0 1 4 14V5.5A1.5 1.5 0 0 1 5.5 4H14a1.5 1.5 0 0 1 1.5 1.5V6" /></>,
  down: <path d="M6 9l6 6 6-6" />,
  back: <path d="M15 6l-6 6 6 6" />,
  cpu: <><rect x="6.5" y="6.5" width="11" height="11" rx="2" /><path d="M10 3.5v3M14 3.5v3M10 17.5v3M14 17.5v3M3.5 10h3M3.5 14h3M17.5 10h3M17.5 14h3" /></>,
  scan: <><path d="M4 8.5V6.5A2.5 2.5 0 0 1 6.5 4h2M15.5 4h2A2.5 2.5 0 0 1 20 6.5v2M20 15.5v2a2.5 2.5 0 0 1-2.5 2.5h-2M8.5 20h-2A2.5 2.5 0 0 1 4 17.5v-2" /><path d="M4 12h16" /></>,
  user: <><circle cx="12" cy="8.5" r="3.8" /><path d="M4.5 20c.8-3.6 3.8-5.6 7.5-5.6s6.7 2 7.5 5.6" /></>,
};

export function Icon({ name, size = 16, className }: { name: string; size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      {PATHS[name] ?? PATHS.file}
    </svg>
  );
}

/* ---------------- 卡片 ---------------- */
export function Card({
  title,
  extra,
  children,
  className = '',
  bodyClass = '',
  noPad,
}: {
  title?: React.ReactNode;
  extra?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClass?: string;
  noPad?: boolean;
}) {
  return (
    <section className={`card bg-base-100 border border-base-300 ${className}`}>
      {(title || extra) && (
        <header className="flex items-center justify-between gap-3 px-4 py-3 border-b border-base-300">
          <div className="font-semibold text-sm">{title}</div>
          {extra}
        </header>
      )}
      {noPad ? children : <div className={`card-body p-4 ${bodyClass}`}>{children}</div>}
    </section>
  );
}

/* ---------------- 统计 ---------------- */
export function Stat({
  label,
  value,
  unit,
  icon,
  bar,
  foot,
}: {
  label: string;
  value: React.ReactNode;
  unit?: string;
  icon?: string;
  bar?: number | null;
  foot?: React.ReactNode;
}) {
  const tone = bar == null ? '' : bar > 88 ? 'progress-error' : bar > 70 ? 'progress-warning' : 'progress-primary';
  return (
    <div className="stat px-4 py-3">
      <div className="stat-title flex items-center gap-1.5 text-xs">
        {icon && <Icon name={icon} size={13} />}
        {label}
      </div>
      <div className="stat-value text-2xl font-semibold tracking-tight">
        {value}
        {unit && <span className="text-xs font-normal text-base-content/50 ml-1">{unit}</span>}
      </div>
      {bar != null && <progress className={`progress ${tone} mt-2 h-1.5`} value={bar} max={100} />}
      {foot && <div className="stat-desc text-xs mt-1">{foot}</div>}
    </div>
  );
}

/* ---------------- 其他 ---------------- */
type BadgeKind = 'gray' | 'ok' | 'warn' | 'danger' | 'brand';
const BADGE: Record<BadgeKind, string> = {
  gray: 'badge-neutral badge-soft',
  ok: 'badge-success badge-soft',
  warn: 'badge-warning badge-soft',
  danger: 'badge-error badge-soft',
  brand: 'badge-primary badge-soft',
};

export function Badge({ kind = 'gray', children }: { kind?: BadgeKind; children: React.ReactNode }) {
  return <span className={`badge badge-sm ${BADGE[kind]} gap-1 whitespace-nowrap`}>{children}</span>;
}

export function Loading({ text }: { text?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-12 text-sm text-base-content/50">
      <span className="loading loading-spinner loading-sm" />
      {text}
    </div>
  );
}

export function Empty({ text, action }: { text: string; action?: React.ReactNode }) {
  return (
    <div className="py-12 text-center text-sm text-base-content/40">
      <div>{text}</div>
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

export function Notice({ kind = 'info', children }: { kind?: 'info' | 'warn' | 'danger'; children: React.ReactNode }) {
  const cls = kind === 'danger' ? 'alert-error' : kind === 'warn' ? 'alert-warning' : 'alert-info';
  return (
    <div className={`alert ${cls} alert-soft text-sm py-2.5 px-3`}>
      <Icon name={kind === 'info' ? 'shield' : 'alert'} size={15} />
      <div>{children}</div>
    </div>
  );
}

export function Modal({
  title,
  children,
  footer,
  onClose,
  wide,
}: {
  title: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  return (
    <div className="modal modal-open modal-middle">
      <div className={`modal-box ${wide ? 'max-w-2xl' : 'max-w-md'}`}>
        <h3 className="font-semibold text-base">{title}</h3>
        <div className="py-4 space-y-3">{children}</div>
        <div className="modal-action">{footer}</div>
      </div>
      <button className="modal-backdrop" onClick={onClose} aria-label="关闭" />
    </div>
  );
}

/* ---------------- 二次确认（替代 window.confirm 这类 WebView 自带弹窗） ---------------- */
export interface ConfirmOptions {
  title?: string;
  okText?: string;
  /** 危险操作：确认按钮用红色 */
  danger?: boolean;
}

type ConfirmRequest = ConfirmOptions & { text: string };

let confirmSink: ((req: ConfirmRequest | null) => void) | null = null;
let confirmResolve: ((ok: boolean) => void) | null = null;

/** 用应用内的弹层做二次确认，避免 WebView 的原生 confirm 对话框 */
export function confirmDialog(text: string, opts: ConfirmOptions = {}): Promise<boolean> {
  if (!confirmSink) return Promise.resolve(window.confirm(text));
  return new Promise<boolean>((resolve) => {
    confirmResolve = resolve;
    confirmSink?.({ text, ...opts });
  });
}

/** 挂在应用根部，全局只需要一个 */
export function ConfirmHost() {
  const [req, setReq] = useState<ConfirmRequest | null>(null);

  useEffect(() => {
    confirmSink = setReq;
    return () => {
      confirmSink = null;
    };
  }, []);

  const close = (ok: boolean) => {
    const fn = confirmResolve;
    confirmResolve = null;
    setReq(null);
    fn?.(ok);
  };

  if (!req) return null;
  return (
    <Modal
      title={req.title ?? '请确认'}
      onClose={() => close(false)}
      footer={
        <>
          <button className="btn btn-ghost btn-sm" onClick={() => close(false)}>
            取消
          </button>
          <button
            className={`btn btn-sm ${req.danger ? 'btn-error' : 'btn-primary'}`}
            onClick={() => close(true)}
            autoFocus
          >
            {req.okText ?? '确定'}
          </button>
        </>
      }
    >
      <p className="text-sm text-base-content/80 whitespace-pre-wrap leading-relaxed">{req.text}</p>
    </Modal>
  );
}

/* ---------------- 轻提示 ---------------- */
type ToastKind = 'ok' | 'err' | 'info';
interface ToastItem {
  id: number;
  text: string;
  kind: ToastKind;
}

const ToastCtx = createContext<(text: string, kind?: ToastKind) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const push = useCallback((text: string, kind: ToastKind = 'info') => {
    const id = Date.now() + Math.random();
    setItems((prev) => [...prev, { id, text, kind }]);
    setTimeout(() => setItems((prev) => prev.filter((t) => t.id !== id)), 3200);
  }, []);
  const value = useMemo(() => push, [push]);
  return (
    <ToastCtx.Provider value={value}>
      {children}
      <div className="toast toast-end toast-bottom z-[90]">
        {items.map((t) => (
          <div
            key={t.id}
            className={`alert ${t.kind === 'err' ? 'alert-error' : t.kind === 'ok' ? 'alert-success' : 'alert-info'} py-2 px-3 text-sm shadow-lg`}
          >
            <span>{t.text}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/* ---------------- 工具 ---------------- */
export function fmtBytes(mb: number) {
  if (!mb && mb !== 0) return '—';
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
  return `${Math.round(mb)} MB`;
}

export function fmtTime(ts?: number | null) {
  if (!ts) return '—';
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fmtAgo(ts?: number | null) {
  if (!ts) return '—';
  const diff = Date.now() - ts;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return `${Math.floor(diff / 86_400_000)} 天前`;
}

export function shortFp(fp?: string | null) {
  if (!fp) return '—';
  return `${fp.slice(0, 8)}…${fp.slice(-6)}`;
}
