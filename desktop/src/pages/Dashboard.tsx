import { useEffect, useState } from 'react';
import { bridge } from '../lib/bridge';
import { Card, Loading, Notice, Stat, fmtAgo, fmtBytes } from '../components/ui';
import type { Me, Overview } from '../lib/types';

export default function Dashboard({ me }: { me: Me }) {
  const [data, setData] = useState<Overview | null>(null);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(true);

  async function load() {
    setLoading(true);
    try {
      const res = await bridge.api<Overview>('GET', '/api/overview');
      if (!res?.ok) setErr((res as any)?.error?.message ?? '无法读取服务器状态');
      else {
        setData(res);
        setErr('');
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    const t = window.setInterval(load, 15000);
    return () => window.clearInterval(t);
  }, []);

  if (loading && !data) return <Loading />;

  const bt = me.gateway.bt;
  const btOk = !!bt.lastOkAt && !bt.lastError;

  return (
    <div className="space-y-4">
      {err && <Notice kind="danger">{err}</Notice>}

      <div className="stats stats-vertical lg:stats-horizontal w-full bg-base-100 border border-base-300">
        <Stat
          label="CPU"
          icon="cpu"
          value={data?.system.cpuUsage ?? 0}
          unit="%"
          bar={data?.system.cpuUsage ?? 0}
          foot={`${data?.system.cpuCores ?? '—'} 核 · ${data?.system.load?.map((n) => n.toFixed(2)).join(' / ') ?? '—'}`}
        />
        <Stat
          label="内存"
          icon="server"
          value={data?.system.memUsage ?? 0}
          unit="%"
          bar={data?.system.memUsage ?? 0}
          foot={`${fmtBytes(data?.system.memUsed ?? 0)} / ${fmtBytes(data?.system.memTotal ?? 0)}`}
        />
        <Stat
          label="磁盘"
          icon="database"
          value={data?.disk.usage ?? 0}
          unit="%"
          bar={data?.disk.usage ?? 0}
          foot={`${fmtBytes((data?.disk.used ?? 0) * 1024)} / ${fmtBytes((data?.disk.total ?? 0) * 1024)}`}
        />
        <Stat label={me.scopes.site === 'all' ? '网站' : '我的网站'} icon="globe" value={data?.siteCount ?? 0} unit="个" />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card title="网络流量">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <div className="text-xs text-base-content/50">下行</div>
              <div className="text-xl font-semibold tabular-nums">
                {data?.network.down?.toFixed(2) ?? '0.00'}
                <span className="text-xs font-normal text-base-content/50 ml-1">KB/s</span>
              </div>
              <div className="text-xs text-base-content/40 mt-1">{data?.network.downTotal?.toFixed(1) ?? '0'} MB</div>
            </div>
            <div>
              <div className="text-xs text-base-content/50">上行</div>
              <div className="text-xl font-semibold tabular-nums">
                {data?.network.up?.toFixed(2) ?? '0.00'}
                <span className="text-xs font-normal text-base-content/50 ml-1">KB/s</span>
              </div>
              <div className="text-xs text-base-content/40 mt-1">{data?.network.upTotal?.toFixed(1) ?? '0'} MB</div>
            </div>
          </div>
        </Card>

        <Card title="链路状态">
          <div className="space-y-3 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-base-content/60">宝塔面板</span>
              {btOk ? (
                <span className="badge badge-sm badge-success badge-soft">{fmtAgo(bt.lastOkAt)}</span>
              ) : (
                <span className="badge badge-sm badge-error badge-soft">{bt.lastError ? '异常' : '未连接'}</span>
              )}
            </div>
            <div className="flex items-center justify-between">
              <span className="text-base-content/60">网关</span>
              <span className="badge badge-sm badge-primary badge-soft">{me.gateway.name}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-base-content/60">设备证书</span>
              <span className={`badge badge-sm ${me.device ? 'badge-success' : 'badge-warning'} badge-soft`}>
                {me.device ? '有效' : '未绑定'}
              </span>
            </div>
            <div className="pt-2 border-t border-base-300 font-mono text-xs text-base-content/40 truncate">{bt.baseUrl}</div>
          </div>
        </Card>
      </div>
    </div>
  );
}
