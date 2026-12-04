import { useEffect, useState } from 'react';
import { op, errorText } from '../lib/bridge';
import { Badge, Empty, Icon, Loading, Modal, Notice, confirmDialog, useToast } from '../components/ui';
import type { Me, Site } from '../lib/types';

export default function Sites({ me }: { me: Me }) {
  const toast = useToast();
  const [rows, setRows] = useState<Site[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [kw, setKw] = useState('');
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ webname: '', path: '', ps: '' });
  const [busy, setBusy] = useState('');
  const canManage = me.permissions.includes('site.manage.own');

  async function load() {
    setLoading(true);
    try {
      const res = await op.run('site.list', { p: 1, limit: 200 });
      if (!res?.ok) {
        setErr(errorText(res, '无法读取网站列表'));
        setRows([]);
      } else {
        setRows(Array.isArray(res.data?.data) ? res.data.data : Array.isArray(res.data) ? res.data : []);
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

  async function act(key: string, params: Record<string, unknown>, okText: string, name: string) {
    setBusy(name);
    try {
      const res = await op.run(key, params);
      if (!res?.ok) toast(errorText(res, '操作失败'), 'err');
      else {
        toast(okText, 'ok');
        await load();
      }
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy('');
    }
  }

  async function create() {
    if (!form.webname.trim()) {
      toast('请填写域名', 'err');
      return;
    }
    setBusy('create');
    try {
      const res = await op.run('site.add', {
        webname: form.webname.trim(),
        path: form.path.trim() || undefined,
        ps: form.ps.trim() || undefined,
        type: 'PHP',
        ftp: 'false',
        sql: 'false',
      });
      if (!res?.ok || res.data?.status === false) {
        toast(errorText(res, '创建失败'), 'err');
      } else {
        toast('已创建', 'ok');
        setCreating(false);
        setForm({ webname: '', path: '', ps: '' });
        await load();
      }
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy('');
    }
  }

  const filtered = rows.filter((r) => !kw || r.name?.includes(kw) || r.ps?.includes(kw));

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <input
          className="input input-sm input-bordered w-56"
          placeholder="搜索"
          value={kw}
          onChange={(e) => setKw(e.target.value)}
        />
        <button className="btn btn-sm btn-ghost btn-square" onClick={load} aria-label="刷新">
          <Icon name="refresh" size={15} />
        </button>
        <span className="badge badge-sm badge-ghost">{rows.length}</span>
        {canManage && (
          <button className="btn btn-sm btn-primary ml-auto" onClick={() => setCreating(true)}>
            <Icon name="plus" size={14} />
            新建
          </button>
        )}
      </div>

      {err && <Notice kind="danger">{err}</Notice>}

      <div className="card bg-base-100 border border-base-300 overflow-hidden">
        {loading ? (
          <Loading />
        ) : filtered.length === 0 ? (
          <Empty text="暂无网站" />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm">
              <thead>
                <tr>
                  <th>站点</th>
                  <th>状态</th>
                  <th>根目录</th>
                  <th>备注</th>
                  <th>PHP</th>
                  <th className="text-right">操作</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((s) => {
                  const running = String(s.status) === '1';
                  return (
                    <tr key={s.name} className="hover">
                      <td>
                        <div className="font-medium">{s.name}</div>
                        {s.domain && s.domain !== s.name && (
                          <div className="font-mono text-xs text-base-content/40">{s.domain}</div>
                        )}
                      </td>
                      <td>
                        {running ? <Badge kind="ok">运行中</Badge> : <Badge kind="gray">已停止</Badge>}
                      </td>
                      <td className="font-mono text-xs text-base-content/50">{s.path || '—'}</td>
                      <td className="text-base-content/60">{s.ps || '—'}</td>
                      <td className="tabular-nums">{s.php || '—'}</td>
                      <td>
                        <div className="flex justify-end gap-1">
                          {canManage && (
                            <button
                              className="btn btn-xs btn-ghost"
                              disabled={busy === s.name}
                              onClick={() =>
                                act(
                                  running ? 'site.stop' : 'site.start',
                                  { name: s.name },
                                  running ? '已停止' : '已启动',
                                  s.name,
                                )
                              }
                            >
                              <Icon name={running ? 'pause' : 'play'} size={12} />
                            </button>
                          )}
                          {canManage && (
                            <button
                              className="btn btn-xs btn-ghost text-error"
                              disabled={busy === s.name}
                              onClick={async () => {
                                if (await confirmDialog(`删除 ${s.name}？`, { danger: true, okText: '删除' })) {
                                  act('site.delete', { id: s.id, webname: s.name, port: 80 }, '已删除', s.name);
                                }
                              }}
                            >
                              <Icon name="trash" size={12} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {creating && (
        <Modal
          title="新建网站"
          onClose={() => setCreating(false)}
          footer={
            <>
              <button className="btn btn-ghost btn-sm" onClick={() => setCreating(false)}>取消</button>
              <button className="btn btn-primary btn-sm" onClick={create} disabled={busy === 'create'}>
                {busy === 'create' ? <span className="loading loading-spinner loading-xs" /> : '创建'}
              </button>
            </>
          }
        >
          <fieldset className="fieldset">
            <legend className="fieldset-legend">域名</legend>
            <input
              className="input w-full font-mono"
              placeholder="app.example.com"
              value={form.webname}
              onChange={(e) => setForm({ ...form, webname: e.target.value })}
            />
          </fieldset>
          <fieldset className="fieldset">
            <legend className="fieldset-legend">根目录</legend>
            <input
              className="input w-full font-mono"
              placeholder={`/www/wwwroot/${form.webname || 'app.example.com'}`}
              value={form.path}
              onChange={(e) => setForm({ ...form, path: e.target.value })}
            />
          </fieldset>
          <fieldset className="fieldset">
            <legend className="fieldset-legend">备注</legend>
            <input className="input w-full" value={form.ps} onChange={(e) => setForm({ ...form, ps: e.target.value })} />
          </fieldset>
        </Modal>
      )}
    </div>
  );
}
