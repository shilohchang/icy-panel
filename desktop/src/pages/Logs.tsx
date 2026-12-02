import { useEffect, useState } from 'react';
import { op, errorText } from '../lib/bridge';
import { Card, Empty, Icon, Loading, Notice, fmtTime, useToast } from '../components/ui';
import type { Me } from '../lib/types';

interface LogFile {
  name: string;
  path: string;
  size?: number;
  mtime?: number;
}

export default function Logs({ me }: { me: Me }) {
  const toast = useToast();
  const [files, setFiles] = useState<LogFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [active, setActive] = useState<{ path: string; text: string } | null>(null);
  const [reading, setReading] = useState('');

  async function load() {
    setLoading(true);
    try {
      const res = await op.run('log.list', { p: 1 });
      if (!res?.ok) {
        setErr(errorText(res, '无法读取日志目录'));
        setFiles([]);
      } else {
        setFiles(res.data?.files ?? []);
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

  async function open(f: LogFile) {
    setReading(f.path);
    try {
      const res = await op.run('log.read', { path: f.path });
      if (!res?.ok) {
        toast(errorText(res, '读取失败'), 'err');
        return;
      }
      const text = typeof res.data?.data === 'string' ? res.data.data : String(res.data?.data ?? '');
      setActive({ path: f.path, text: text.split('\n').slice(-200).join('\n') });
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setReading('');
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <button className="btn btn-sm btn-ghost btn-square" onClick={load} aria-label="刷新">
          <Icon name="refresh" size={15} />
        </button>
        <span className="badge badge-sm badge-ghost">{files.length}</span>
      </div>

      {err && <Notice kind="danger">{err}</Notice>}

      <div className={`grid gap-4 items-start ${active ? 'grid-cols-1 xl:grid-cols-[320px_1fr]' : 'grid-cols-1'}`}>
        <div className="card bg-base-100 border border-base-300 overflow-hidden">
          {loading ? (
            <Loading />
          ) : files.length === 0 ? (
            <Empty text="暂无日志" />
          ) : (
            <div className="overflow-x-auto">
              <table className="table table-sm">
                <thead>
                  <tr>
                    <th>文件</th>
                    <th>大小</th>
                    <th>更新</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {files.map((f) => (
                    <tr key={f.path} className={`hover ${active?.path === f.path ? 'bg-base-200' : ''}`}>
                      <td className="max-w-[180px] truncate">{f.name}</td>
                      <td className="tabular-nums text-base-content/50">
                        {f.size != null ? `${(f.size / 1024).toFixed(1)}K` : '—'}
                      </td>
                      <td className="tabular-nums text-base-content/50">{fmtTime((f.mtime ?? 0) * 1000)}</td>
                      <td>
                        <div className="flex justify-end">
                          <button className="btn btn-xs btn-ghost" onClick={() => open(f)} disabled={reading === f.path}>
                            查看
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {active && (
          <Card
            title={active.path.split('/').pop()}
            extra={
              <button className="btn btn-xs btn-ghost btn-square" onClick={() => setActive(null)} aria-label="关闭">
                <Icon name="x" size={14} />
              </button>
            }
          >
            <pre className="max-h-[520px] overflow-auto rounded-box bg-neutral text-neutral-content p-3 font-mono text-xs leading-relaxed">
              {active.text || '（空）'}
            </pre>
          </Card>
        )}
      </div>
    </div>
  );
}
