import { useEffect, useState } from 'react';
import { bridge, errorText } from '../lib/bridge';
import { Badge, Empty, Icon, Loading, Notice, fmtTime } from '../components/ui';
import type { AuditRow, Me } from '../lib/types';

export default function Audit({ me }: { me: Me }) {
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [onlyFail, setOnlyFail] = useState(false);
  const [kw, setKw] = useState('');

  async function load() {
    setLoading(true);
    try {
      const res = await bridge.api('GET', '/api/audit?limit=200');
      if (!res?.ok) {
        setErr(errorText(res, '无法读取审计日志'));
        setRows([]);
      } else {
        setRows(res.rows ?? []);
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
  }, []);

  const filtered = rows.filter((r) => {
    if (onlyFail && r.ok) return false;
    if (!kw) return true;
    return `${r.username} ${r.op} ${r.target} ${r.ip} ${r.detail}`.toLowerCase().includes(kw.toLowerCase());
  });

  const fails = rows.filter((r) => !r.ok).length;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <input className="input input-sm input-bordered w-56" placeholder="搜索" value={kw} onChange={(e) => setKw(e.target.value)} />
        <button className={`btn btn-sm ${onlyFail ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setOnlyFail(!onlyFail)}>
          失败 {fails > 0 && `(${fails})`}
        </button>
        <button className="btn btn-sm btn-ghost btn-square" onClick={load} aria-label="刷新">
          <Icon name="refresh" size={15} />
        </button>
        <span className="badge badge-sm badge-ghost ml-auto">{rows.length}</span>
      </div>

      {err && <Notice kind="danger">{err}</Notice>}

      <div className="card bg-base-100 border border-base-300 overflow-hidden">
        {loading ? (
          <Loading />
        ) : filtered.length === 0 ? (
          <Empty text="暂无记录" />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>用户</th>
                  <th>操作</th>
                  <th>目标</th>
                  <th>IP</th>
                  <th>结果</th>
                  <th>耗时</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((r) => (
                  <tr key={r.id} className="hover">
                    <td className="tabular-nums text-base-content/50 whitespace-nowrap">{fmtTime(r.ts)}</td>
                    <td>
                      <div className="font-medium">{r.username || '—'}</div>
                      <div className="text-xs text-base-content/40">{r.role}</div>
                    </td>
                    <td className="font-mono text-xs">{r.op}</td>
                    <td className="max-w-[220px] truncate text-base-content/50">{r.target || '—'}</td>
                    <td className="font-mono text-xs text-base-content/50">{r.ip || '—'}</td>
                    <td>
                      {r.ok ? <Badge kind="ok">成功</Badge> : <Badge kind="danger">拒绝</Badge>}
                    </td>
                    <td className="tabular-nums text-base-content/40">{r.ms}ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
