import { useEffect, useState } from 'react';
import { op, errorText } from '../lib/bridge';
import { Badge, Empty, Icon, Loading, Modal, Notice, confirmDialog, useToast } from '../components/ui';
import type { DatabaseItem, Me } from '../lib/types';

export default function Databases({ me }: { me: Me }) {
  const toast = useToast();
  const [rows, setRows] = useState<DatabaseItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState('');
  const [form, setForm] = useState({ name: '', db_user: '', password: '', ps: '' });
  const canManage = me.permissions.includes('database.manage.own');

  async function load() {
    setLoading(true);
    try {
      const res = await op.run('database.list', { p: 1, limit: 200 });
      if (!res?.ok) {
        setErr(errorText(res, '无法读取数据库列表'));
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

  function genPassword() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#%^&*';
    let out = '';
    const buf = new Uint32Array(20);
    crypto.getRandomValues(buf);
    for (let i = 0; i < 20; i++) out += chars[buf[i] % chars.length];
    setForm((f) => ({ ...f, password: out }));
  }

  async function create() {
    if (!form.name.trim() || !form.db_user.trim() || form.password.length < 8) {
      toast('请填写完整信息', 'err');
      return;
    }
    setBusy('create');
    try {
      const res = await op.run('database.add', {
        name: form.name.trim(),
        db_user: form.db_user.trim(),
        password: form.password,
        type: 'MySQL',
        ps: form.ps.trim() || undefined,
      });
      if (!res?.ok || res.data?.status === false) toast(errorText(res, '创建失败'), 'err');
      else {
        toast('已创建', 'ok');
        setCreating(false);
        setForm({ name: '', db_user: '', password: '', ps: '' });
        await load();
      }
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy('');
    }
  }

  async function remove(db: DatabaseItem) {
    if (!(await confirmDialog(`删除 ${db.name}？`, { danger: true, okText: '删除' }))) return;
    setBusy(db.name);
    try {
      const res = await op.run('database.delete', { name: db.name, id: db.id });
      if (!res?.ok) toast(errorText(res, '删除失败'), 'err');
      else {
        toast('已删除', 'ok');
        await load();
      }
    } finally {
      setBusy('');
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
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
        ) : rows.length === 0 ? (
          <Empty text="暂无数据库" />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm">
              <thead>
                <tr>
                  <th>库名</th>
                  <th>用户名</th>
                  <th>类型</th>
                  <th>备注</th>
                  <th className="text-right">操作</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((d) => (
                  <tr key={d.name} className="hover">
                    <td className="font-medium">{d.name}</td>
                    <td className="font-mono text-xs text-base-content/50">{d.username || '—'}</td>
                    <td>
                      <Badge kind="brand">{d.type || 'MySQL'}</Badge>
                    </td>
                    <td className="text-base-content/60">{d.ps || '—'}</td>
                    <td>
                      <div className="flex justify-end">
                        {canManage && (
                          <button className="btn btn-xs btn-ghost text-error" disabled={busy === d.name} onClick={() => remove(d)}>
                            <Icon name="trash" size={12} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {creating && (
        <Modal
          title="新建数据库"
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
            <legend className="fieldset-legend">库名</legend>
            <input
              className="input w-full font-mono"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </fieldset>
          <fieldset className="fieldset">
            <legend className="fieldset-legend">用户名</legend>
            <input
              className="input w-full font-mono"
              value={form.db_user}
              onChange={(e) => setForm({ ...form, db_user: e.target.value })}
            />
          </fieldset>
          <fieldset className="fieldset">
            <legend className="fieldset-legend">密码</legend>
            <div className="flex gap-2">
              <input
                className="input w-full font-mono"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
              />
              <button className="btn btn-sm btn-ghost" onClick={genPassword} type="button">
                生成
              </button>
            </div>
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
