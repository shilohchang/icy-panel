import { useEffect, useState } from 'react';
import { op, errorText } from '../lib/bridge';
import { Badge, Empty, Icon, Loading, Modal, Notice, fmtTime, useToast } from '../components/ui';
import type { Me } from '../lib/types';

interface Entry {
  name: string;
  path: string;
  size?: number;
  mtime?: number;
}

export default function Files({ me, initialPath }: { me: Me; initialPath?: string }) {
  const toast = useToast();
  const [path, setPath] = useState(initialPath || '/www/wwwroot');
  const [dirs, setDirs] = useState<Entry[]>([]);
  const [files, setFiles] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [editing, setEditing] = useState<{ path: string; content: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const canWrite = me.permissions.includes('files.own');

  async function load(target: string) {
    setLoading(true);
    try {
      const res = await op.run('file.list', { path: target, p: 1, size: 200 });
      if (!res?.ok) {
        setErr(errorText(res, '无法读取目录'));
        setDirs([]);
        setFiles([]);
      } else {
        setDirs(res.data?.dirs ?? []);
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
    if (initialPath && initialPath !== path) setPath(initialPath);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialPath]);

  useEffect(() => {
    load(path);
  }, [path]);

  async function open(entry: Entry) {
    setSaving(true);
    try {
      const res = await op.run('file.read', { path: entry.path });
      if (!res?.ok) {
        toast(errorText(res, '读取失败'), 'err');
        return;
      }
      const content = typeof res.data?.data === 'string' ? res.data.data : String(res.data?.data ?? '');
      setEditing({ path: entry.path, content });
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setSaving(false);
    }
  }

  async function save() {
    if (!editing) return;
    setSaving(true);
    try {
      const res = await op.run('file.save', { path: editing.path, data: editing.content, encoding: 'utf-8' });
      if (!res?.ok || res.data?.status === false) toast(errorText(res, '保存失败'), 'err');
      else {
        toast('已保存', 'ok');
        setEditing(null);
      }
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setSaving(false);
    }
  }

  const parts = path.split('/').filter(Boolean);

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <button className="btn btn-sm btn-ghost btn-square" onClick={() => setPath('/' + parts.slice(0, -1).join('/'))} disabled={parts.length === 0}>
          <Icon name="back" size={15} />
        </button>
        <input
          className="input input-sm input-bordered flex-1 font-mono"
          value={path}
          onChange={(e) => setPath(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') load(path);
          }}
        />
        <button className="btn btn-sm btn-ghost btn-square" onClick={() => load(path)} aria-label="刷新">
          <Icon name="refresh" size={15} />
        </button>
      </div>

      {err && <Notice kind="danger">{err}</Notice>}

      <div className="card bg-base-100 border border-base-300 overflow-hidden">
        {loading ? (
          <Loading />
        ) : dirs.length === 0 && files.length === 0 ? (
          <Empty text="空目录" />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm">
              <thead>
                <tr>
                  <th>名称</th>
                  <th>大小</th>
                  <th>修改时间</th>
                  <th className="text-right">操作</th>
                </tr>
              </thead>
              <tbody>
                {dirs.map((d) => (
                  <tr key={d.path} className="hover cursor-pointer" onClick={() => setPath(d.path)}>
                    <td>
                      <span className="inline-flex items-center gap-2">
                        <Icon name="folder" size={14} />
                        {d.name}
                      </span>
                    </td>
                    <td className="tabular-nums text-base-content/50">—</td>
                    <td className="tabular-nums text-base-content/50">{fmtTime((d.mtime ?? 0) * 1000)}</td>
                    <td className="text-right">
                      <Badge kind="gray">目录</Badge>
                    </td>
                  </tr>
                ))}
                {files.map((f) => (
                  <tr key={f.path} className="hover">
                    <td>
                      <span className="inline-flex items-center gap-2">
                        <Icon name="file" size={14} />
                        {f.name}
                      </span>
                    </td>
                    <td className="tabular-nums text-base-content/50">
                      {f.size != null ? `${(f.size / 1024).toFixed(1)} KB` : '—'}
                    </td>
                    <td className="tabular-nums text-base-content/50">{fmtTime((f.mtime ?? 0) * 1000)}</td>
                    <td>
                      <div className="flex justify-end">
                        <button className="btn btn-xs btn-ghost" onClick={() => open(f)}>
                          编辑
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

      {editing && (
        <Modal
          wide
          title={editing.path.split('/').pop() || '文件'}
          onClose={() => setEditing(null)}
          footer={
            <>
              <button className="btn btn-ghost btn-sm" onClick={() => setEditing(null)}>关闭</button>
              {canWrite && (
                <button className="btn btn-primary btn-sm" onClick={save} disabled={saving}>
                  {saving ? <span className="loading loading-spinner loading-xs" /> : '保存'}
                </button>
              )}
            </>
          }
        >
          <textarea
            className="textarea w-full h-[380px] font-mono text-xs leading-relaxed"
            value={editing.content}
            onChange={(e) => setEditing({ ...editing, content: e.target.value })}
            readOnly={!canWrite}
            spellCheck={false}
          />
        </Modal>
      )}
    </div>
  );
}
