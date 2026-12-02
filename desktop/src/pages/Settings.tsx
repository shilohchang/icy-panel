import { useEffect, useState } from 'react';
import { bridge, isDesktop } from '../lib/bridge';
import { demoBridge } from '../lib/demo';
import { Badge, Card, Icon, fmtTime, useToast } from '../components/ui';
import type { AppConfig, Me } from '../lib/types';

export default function Settings({ me, onLogout }: { me: Me; onLogout: () => void }) {
  const toast = useToast();
  const [cfg, setCfg] = useState<AppConfig | null>(null);

  useEffect(() => {
    bridge.configGet().then(setCfg).catch(() => {});
  }, []);

  const days = me.device ? Math.max(0, Math.floor((me.device.expiresAt - Date.now()) / 86400000)) : 0;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        <Card title="账号">
          <dl className="space-y-2.5 text-sm">
            <div className="flex items-center justify-between">
              <dt className="text-base-content/60">用户名</dt>
              <dd className="font-mono">{me.user.username}</dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-base-content/60">显示名</dt>
              <dd>{me.user.displayName}</dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-base-content/60">角色</dt>
              <dd>
                <Badge kind="brand">{me.user.roleLabel}</Badge>
              </dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-base-content/60">会话</dt>
              <dd className="tabular-nums">{me.gateway.sessionMinutes} 分钟</dd>
            </div>
          </dl>
          <button className="btn btn-error btn-outline btn-sm w-full mt-4" onClick={onLogout}>
            <Icon name="logout" size={14} />
            退出登录
          </button>
        </Card>

        <Card
          title="设备证书"
          extra={
            me.device && (
              <button
                className="btn btn-xs btn-ghost"
                onClick={() => {
                  navigator.clipboard?.writeText(me.device!.fingerprint);
                  toast('已复制', 'ok');
                }}
              >
                <Icon name="copy" size={12} />
              </button>
            )
          }
        >
          {me.device ? (
            <dl className="space-y-2.5 text-sm">
              <div className="flex items-center justify-between">
                <dt className="text-base-content/60">备注</dt>
                <dd>{me.device.label || '—'}</dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-base-content/60">有效期</dt>
                <dd className="tabular-nums">{fmtTime(me.device.expiresAt)}</dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-base-content/60">剩余</dt>
                <dd>
                  <Badge kind={days > 30 ? 'ok' : 'warn'}>{days} 天</Badge>
                </dd>
              </div>
              <div className="pt-2 border-t border-base-300">
                <div className="text-base-content/60 mb-1">指纹</div>
                <div className="font-mono text-xs break-all text-base-content/50">{me.device.fingerprint}</div>
              </div>
            </dl>
          ) : (
            <div className="text-sm text-base-content/40 py-6 text-center">未绑定</div>
          )}
        </Card>
      </div>

      <Card title="连接">
        <dl className="space-y-2.5 text-sm">
          <div className="flex items-center justify-between gap-4">
            <dt className="text-base-content/60 shrink-0">网关</dt>
            <dd className="font-mono text-xs truncate">{cfg?.baseUrl ?? me.gateway.origin}</dd>
          </div>
          <div className="flex items-center justify-between gap-4">
            <dt className="text-base-content/60 shrink-0">面板</dt>
            <dd className="font-mono text-xs truncate">{me.gateway.bt.baseUrl}</dd>
          </div>
          <div className="flex items-center justify-between">
            <dt className="text-base-content/60">面板状态</dt>
            <dd>
              {me.gateway.bt.lastError ? (
                <Badge kind="danger">{me.gateway.bt.lastError}</Badge>
              ) : (
                <Badge kind="ok">正常</Badge>
              )}
            </dd>
          </div>
          <div className="flex items-center justify-between">
            <dt className="text-base-content/60">服务端证书</dt>
            <dd>{cfg?.insecureTls ? <Badge kind="warn">跳过校验</Badge> : <Badge kind="ok">系统信任</Badge>}</dd>
          </div>
        </dl>
      </Card>

      {!isDesktop && (
        <Card title="演示角色">
          <div role="tablist" className="tabs tabs-box tabs-sm w-fit">
            {(['admin', 'ops', 'user'] as const).map((r) => (
              <button
                key={r}
                role="tab"
                className={`tab ${demoBridge.getRole() === r ? 'tab-active' : ''}`}
                onClick={() => {
                  demoBridge.setRole(r);
                  window.location.reload();
                }}
              >
                {r === 'admin' ? '管理员' : r === 'ops' ? '运维' : '用户'}
              </button>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
