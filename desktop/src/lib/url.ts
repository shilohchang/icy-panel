/** 手机不可能打开的地址：回环与裸 IP（WebAuthn 也不允许用 IP 当 rpId） */
export function unreachableForPhone(url: string): string {
  try {
    const host = new URL(url).hostname;
    if (['localhost', '127.0.0.1', '::1', '[::1]'].includes(host)) return host;
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return host;
    return '';
  } catch {
    return url;
  }
}
