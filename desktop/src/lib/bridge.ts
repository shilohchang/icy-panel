import { invoke } from '@tauri-apps/api/core';
import { demoBridge } from './demo';

export const isDesktop = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

import type { AppConfig } from './types';
export type { AppConfig };

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return (await invoke(cmd, args)) as T;
  } catch (err) {
    throw new Error(typeof err === 'string' ? err : (err as Error)?.message ?? '调用失败');
  }
}

export const bridge = {
  isDesktop,

  configGet(): Promise<AppConfig> {
    return isDesktop ? call<AppConfig>('config_get') : demoBridge.configGet();
  },
  configSet(baseUrl: string, insecureTls: boolean): Promise<unknown> {
    return isDesktop ? call('config_set', { baseUrl, insecureTls }) : demoBridge.configSet();
  },
  deviceStatus(): Promise<any> {
    return isDesktop ? call('device_status') : demoBridge.deviceStatus();
  },
  /** 电脑路径：激活码 → 设备证书 → 本机浏览器创建通行密钥 */
  enroll(code: string, label?: string): Promise<any> {
    return isDesktop ? call('enroll', { code, label }) : demoBridge.enroll();
  },
  /** 扫码路径：用激活码换一张待批准的票据，二维码由客户端渲染 */
  activateStart(code: string, label?: string): Promise<any> {
    return isDesktop ? call('activate_start', { code, label }) : demoBridge.activateStart(code);
  },
  /** 新设备自助扫码绑定：无需激活码，返回 { ticket, claimSecret, qrUrl } */
  scanStart(label?: string): Promise<any> {
    return isDesktop ? call('scan_start', { label }) : demoBridge.activateStart('demo');
  },
  activatePoll(ticket: string, claimSecret: string): Promise<any> {
    return isDesktop ? call('activate_poll', { ticket, claimSecret }) : demoBridge.activatePoll();
  },
  deviceReset(): Promise<unknown> {
    return isDesktop ? call('device_reset') : Promise.resolve({ ok: true });
  },
  beginLogin(openBrowser = true): Promise<any> {
    return isDesktop ? call('begin_login', { openBrowser }) : demoBridge.beginLogin();
  },
  /** 登录票据：二维码内容由网关给出，客户端只负责展示 */
  passkeyTicket(): Promise<any> {
    return isDesktop ? call('passkey_ticket') : demoBridge.beginLogin();
  },
  /** 弹出独立的系统对话框窗口展示 passkey 二维码 */
  passkeyDialog(ticket: string, url: string, expiresIn = 180): Promise<unknown> {
    return isDesktop ? call('passkey_dialog', { ticket, url, expiresIn }) : Promise.resolve({ ok: true });
  },
  /** 对话框完成（或取消）后关闭自己并通知主窗口 */
  passkeyFinish(approved: boolean): Promise<unknown> {
    return isDesktop ? call('passkey_finish', { approved }) : Promise.resolve({ ok: true });
  },
  pollLogin(ticket: string): Promise<any> {
    return isDesktop ? call('poll_login', { ticket }) : demoBridge.pollLogin();
  },
  logout(): Promise<unknown> {
    if (isDesktop) return call('logout');
    demoBridge.setSession(false);
    return Promise.resolve({ ok: true });
  },
  sessionAlive(): Promise<boolean> {
    return isDesktop ? call<boolean>('session_alive') : Promise.resolve(true);
  },
  /** 登录态用竖版小窗，控制台用横版大窗 */
  setWindowMode(mode: 'login' | 'app'): Promise<unknown> {
    return isDesktop ? call('set_window_mode', { mode }) : Promise.resolve({ ok: true });
  },
  closeWindow(): Promise<unknown> {
    return isDesktop ? call('close_window') : Promise.resolve({ ok: true });
  },
  openExternal(url: string): Promise<unknown> {
    return isDesktop ? call('open_external', { url }) : Promise.resolve(window.open(url, '_blank'));
  },
  api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
    return isDesktop ? call<T>('api', { method, path, body: body ?? null }) : demoBridge.api(method, path, body);
  },
};

/** 便捷封装：业务操作统一走 /api/op/:key */
export const op = {
  run<T = any>(key: string, params: Record<string, unknown> = {}) {
    return bridge.api<T>('POST', `/api/op/${key}`, params);
  },
};

/**
 * 监听系统登录对话框的结果。
 * 对话框在窗口销毁时通过 Rust 侧 emit 回传 approved（用户取消时为 false）。
 */
export function listenPasskeyResult(handler: (approved: boolean) => void): Promise<() => void> {
  if (!isDesktop) return Promise.resolve(() => {});
  return import('@tauri-apps/api/event').then(({ listen }) =>
    listen<{ approved: boolean }>('passkey:result', (e) => handler(e.payload?.approved === true)),
  );
}

export function errorText(res: any, fallback = '操作失败'): string {
  if (!res) return fallback;
  if (res.error?.message) return res.error.message;
  if (res.data?.msg) return String(res.data.msg);
  if (typeof res.raw === 'string') return res.raw.slice(0, 120);
  return fallback;
}

export { demoBridge };
