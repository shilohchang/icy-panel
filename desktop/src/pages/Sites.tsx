import { useEffect, useState } from 'react';
import { op, errorText } from '../lib/bridge';
import { Badge, Empty, Icon, Loading, Modal, Notice, confirmDialog, useToast } from '../components/ui';
import type { Me, Site } from '../lib/types';

export default function Sites({ me, onOpenDirectory }: { me: Me; onOpenDirectory: (path: string) => void }) {
  const toast = useToast();
  const [rows, setRows] = useState<Site[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [kw, setKw] = useState('');
  const [creating, setCreating] = useState(false);
  const [configuring, setConfiguring] = useState<Site | null>(null);
  const [configForm, setConfigForm] = useState({ ps: '', path: '', runPath: '' });
  const [form, setForm] = useState({ webname: '', path: '', ps: '', type_id: '', port: '' });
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
        type_id: form.type_id ? Number(form.type_id) : undefined,
        port: form.port ? Number(form.port) : undefined,
        ftp: 'false',
        sql: 'false',
      });
      if (!res?.ok || res.data?.status === false) {
        toast(errorText(res, '创建失败'), 'err');
      } else {
        toast('已创建', 'ok');
        setCreating(false);
        setForm({ webname: '', path: '', ps: '', type_id: '', port: '' });
        await load();
      }
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy('');
    }
  }

  function openConfig(s: Site) {
    setConfiguring(s);
    setConfigForm({ ps: s.ps ?? '', path: s.path ?? '', runPath: '' });
  }

  async function saveConfig() {
    const s = configuring;
    if (!s) return;
    setBusy(`config:${s.name}`);
    try {
      const steps: { key: string; params: Record<string, unknown>; label: string }[] = [
        {
          key: 'site.setps',
          params: { webname: s.name, table: 'sites', id: Number(s.id), field: 'ps', value: configForm.ps.trim() },
          label: '备注',
        },
      ];
      const path = configForm.path.trim();
      if (path && path !== s.path) {
        steps.push({ key: 'site.setpath', params: { id: Number(s.id), webname: s.name, path }, label: '根目录' });
      }
      const runPath = configForm.runPath.trim();
      if (runPath) {
        steps.push({
          key: 'site.setrunpath',
          params: { id: Number(s.id), webname: s.name, runPath },
          label: '运行目录',
        });
      }

      const failed: string[] = [];
      for (const step of steps) {
        const res = await op.run(step.key, step.params);
        if (!res?.ok || res.data?.status === false) failed.push(`${step.label}：${errorText(res, '保存失败')}`);
      }

      if (failed.length) {
        toast(failed.join('；'), 'err');
      } else {
        toast('配置已保存', 'ok');
        setConfiguring(null);
      }
      await load();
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
                              title="管理网站目录"
                              disabled={!s.path}
                              onClick={() => onOpenDirectory(s.path || '/www/wwwroot')}
                            >
                              <Icon name="folder" size={12} />
                            </button>
                          )}
                          {canManage && (
                            <button
                              className="btn btn-xs btn-ghost"
                              title="网站配置"
                              disabled={busy === `config:${s.name}`}
                              onClick={() => openConfig(s)}
                            >
                              <Icon name="sliders" size={12} />
                            </button>
                          )}
                          {canManage && (
                            <button
                              className="btn btn-xs btn-ghost"
                              title={running ? '停用' : '启用'}
                              disabled={busy === s.name}
                              onClick={() =>
                                act(
                                  running ? 'site.stop' : 'site.start',
                                  { name: s.name, webname: s.name, id: Number(s.id) || undefined },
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
                              title="删除"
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
            <legend className="fieldset-legend">PHP 版本 ID（留空用面板默认）</legend>
            <input
              className="input w-full"
              placeholder="例如 8"
              value={form.type_id}
              onChange={(e) => setForm({ ...form, type_id: e.target.value })}
            />
          </fieldset>
          <fieldset className="fieldset">
            <legend className="fieldset-legend">端口（留空用面板默认）</legend>
            <input
              className="input w-full"
              placeholder="80"
              value={form.port}
              onChange={(e) => setForm({ ...form, port: e.target.value })}
            />
          </fieldset>
          <fieldset className="fieldset">
            <legend className="fieldset-legend">备注</legend>
            <input className="input w-full" value={form.ps} onChange={(e) => setForm({ ...form, ps: e.target.value })} />
          </fieldset>
        </Modal>
      )}

      {configuring && (
        <Modal
          title={`网站配置 · ${configuring.name}`}
          onClose={() => setConfiguring(null)}
          footer={
            <>
              <button className="btn btn-ghost btn-sm" onClick={() => setConfiguring(null)}>取消</button>
              <button
                className="btn btn-primary btn-sm"
                onClick={saveConfig}
                disabled={busy === `config:${configuring.name}`}
              >
                {busy === `config:${configuring.name}` ? <span className="loading loading-spinner loading-xs" /> : '保存'}
              </button>
            </>
          }
        >
          <fieldset className="fieldset">
            <legend className="fieldset-legend">备注</legend>
            <input
              className="input w-full"
              value={configForm.ps}
              onChange={(e) => setConfigForm({ ...configForm, ps: e.target.value })}
            />
          </fieldset>
          <fieldset className="fieldset">
            <legend className="fieldset-legend">网站根目录</legend>
            <input
              className="input w-full font-mono"
              value={configForm.path}
              onChange={(e) => setConfigForm({ ...configForm, path: e.target.value })}
            />
          </fieldset>
          <fieldset className="fieldset">
            <legend className="fieldset-legend">运行目录（留空不改）</legend>
            <input
              className="input w-full font-mono"
              placeholder="/public"
              value={configForm.runPath}
              onChange={(e) => setConfigForm({ ...configForm, runPath: e.target.value })}
            />
            <p className="text-xs text-base-content/50">必须以 / 开头，面板会直接拼到站点根目录后面。</p>
          </fieldset>
          <p className="text-xs text-base-content/50">PHP 版本请在创建网站时选择；如需后续修改请提供面板对应方法名。</p>
        </Modal>
      )}
    </div>
  );
}
