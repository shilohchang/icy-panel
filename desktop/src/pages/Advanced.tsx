import { useEffect, useState } from 'react';
import { bridge, op, errorText } from '../lib/bridge';
import { Badge, Card, Empty, Loading, Notice } from '../components/ui';
import type { Me } from '../lib/types';

export default function Advanced({ me }: { me: Me }) {
  const [firewall, setFirewall] = useState<any[]>([]);
  const [ssh, setSsh] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const [fw, sshRes] = await Promise.all([
          op.run('security.firewall.list', { p: 1, limit: 100 }),
          bridge.api('GET', '/api/ssh-summary'),
        ]);
        if (fw?.ok) setFirewall(Array.isArray(fw.data?.data) ? fw.data.data : []);
        else setErr(errorText(fw, '无法读取防火墙规则'));
        if (sshRes?.ok) setSsh(sshRes.data);
      } catch (e) {
        setErr((e as Error).message);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  if (loading) return <Loading />;

  return (
    <div className="space-y-4">
      {err && <Notice kind="warn">{err}</Notice>}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        <Card title="SSH">
          {ssh ? (
            <dl className="space-y-2.5 text-sm">
              <div className="flex items-center justify-between">
                <dt className="text-base-content/60">端口</dt>
                <dd className="font-mono">{ssh.port}</dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-base-content/60">Root 登录</dt>
                <dd>
                  <Badge kind={ssh.permitRootLogin === 'no' ? 'ok' : 'warn'}>{ssh.permitRootLogin}</Badge>
                </dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-base-content/60">密码登录</dt>
                <dd>
                  <Badge kind={ssh.passwordAuth === 'no' ? 'ok' : 'danger'}>{ssh.passwordAuth}</Badge>
                </dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-base-content/60">公钥登录</dt>
                <dd>
                  <Badge kind={ssh.pubkeyAuth === 'yes' ? 'ok' : 'warn'}>{ssh.pubkeyAuth}</Badge>
                </dd>
              </div>
            </dl>
          ) : (
            <Empty text="读取失败" />
          )}
        </Card>

        <Card title="应急通道">
          <dl className="space-y-2.5 text-sm">
            <div className="flex items-center justify-between">
              <dt className="text-base-content/60">端口</dt>
              <dd className="font-mono">8899</dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-base-content/60">证书</dt>
              <dd className="font-mono text-xs text-base-content/50">emergency-ca</dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-base-content/60">签发</dt>
              <dd className="font-mono text-xs text-base-content/50">cert:emergency</dd>
            </div>
          </dl>
        </Card>
      </div>

      <Card title="防火墙" noPad>
        {firewall.length === 0 ? (
          <Empty text="暂无规则" />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm">
              <thead>
                <tr>
                  <th>端口</th>
                  <th>说明</th>
                  <th>策略</th>
                  <th>来源</th>
                </tr>
              </thead>
              <tbody>
                {firewall.map((r, i) => (
                  <tr key={r.id ?? i} className="hover">
                    <td className="font-mono font-medium">{r.port}</td>
                    <td>{r.ps || '—'}</td>
                    <td>
                      <Badge kind={r.types === 'accept' ? 'ok' : 'danger'}>
                        {r.types === 'accept' ? '放行' : '拒绝'}
                      </Badge>
                    </td>
                    <td className="font-mono text-xs text-base-content/50">{r.address || 'all'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
