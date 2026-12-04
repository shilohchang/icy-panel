import { useEffect, useState } from 'react';
import { op, errorText } from '../lib/bridge';
import { Badge, Empty, Icon, Loading, Modal, Notice, confirmDialog, useToast } from '../components/ui';
import type { CronItem, Me } from '../lib/types';

const TYPE_LABEL: Record<string, string> = {
  day: '每天',
  hour: '每小时',
  minute: '每 N 分钟',
  week: '每周',
  month: '每月',
};

const BTYPE_LABEL: Record<string, string> = {
  toShell: 'Shell',
  toUrl: 'URL',
  toBackup: '备份',
};

export default function Cron({ me }: { me: Me }) {
  const toast = useToast();
  const [rows, setRows] = useState<CronItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState('');
  const [form, setForm] = useState({ name: '', type: 'day', where1: '3', sType: 'toShell', sBody: '' });
  const canManage = me.permissions.includes('cron.manage');

  async function load() {
    setLoading(true);
    try {
      const res = await op.run('cron.list', { p: 1, limit: 100 });
      if (!res?.ok) {
        setErr(errorText(res, '无法读取计划任务'));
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

  async function create() {
    if (!form.name.trim() || !form.sBody.trim()) {
      toast('请填写名称与内容', 'err');
      return;
    }
    setBusy('create');
    try {
      const res = await op.run('cron.add', {
        name: form.name.trim(),
        type: form.type,
        where1: Number(form.where1) || 0,
        sType: form.sType,
        sBody: form.sBody,
        save: 0,
      });
      if (!res?.ok || res.data?.status === false) toast(errorText(res, '创建失败'), 'err');
      else {
        toast('已创建', 'ok');
        setCreating(false);
        setForm({ name: '', type: 'day', where1: '3', sType: 'toShell', sBody: '' });
        await load();
      }
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy('');
    }
  }

  async function remove(row: CronItem) {
    if (!(await confirmDialog(`删除「${row.name}」？`, { danger: true, okText: '删除' }))) return;
    setBusy(String(row.id));
    try {
      const res = await op.run('cron.delete', { id: row.id });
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
          <Empty text="暂无计划任务" />
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm">
              <thead>
                <tr>
                  <th>名称</th>
                  <th>周期</th>
                  <th>类型</th>
                  <th>执行内容</th>
                  <th>状态</th>
                  <th className="text-right">操作</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="hover">
                    <td className="font-medium">{r.name}</td>
                    <td className="text-base-content/60">
                      {TYPE_LABEL[r.type ?? ''] ?? r.type}
                      {r.where1 && r.type === 'day' ? ` ${r.where1}:00` : ''}
                    </td>
                    <td>
                      <Badge kind="brand">{BTYPE_LABEL[r.sType ?? ''] ?? r.sType}</Badge>
                    </td>
                    <td className="font-mono text-xs text-base-content/50 max-w-[320px] truncate">{r.sBody || '—'}</td>
                    <td>{String(r.status) === '1' ? <Badge kind="ok">启用</Badge> : <Badge kind="gray">停用</Badge>}</td>
                    <td>
                      <div className="flex justify-end">
                        {canManage && (
                          <button className="btn btn-xs btn-ghost text-error" disabled={busy === String(r.id)} onClick={() => remove(r)}>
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
          title="新建计划任务"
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
            <legend className="fieldset-legend">名称</legend>
            <input className="input w-full" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </fieldset>
          <div className="grid grid-cols-2 gap-3">
            <fieldset className="fieldset">
              <legend className="fieldset-legend">周期</legend>
              <select className="select w-full" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
                {Object.entries(TYPE_LABEL).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </fieldset>
            <fieldset className="fieldset">
              <legend className="fieldset-legend">执行小时</legend>
              <input
                className="input w-full"
                type="number"
                min={0}
                max={23}
                value={form.where1}
                onChange={(e) => setForm({ ...form, where1: e.target.value })}
              />
            </fieldset>
          </div>
          <fieldset className="fieldset">
            <legend className="fieldset-legend">类型</legend>
            <select className="select w-full" value={form.sType} onChange={(e) => setForm({ ...form, sType: e.target.value })}>
              {Object.entries(BTYPE_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </fieldset>
          <fieldset className="fieldset">
            <legend className="fieldset-legend">执行内容</legend>
            <textarea
              className="textarea w-full h-24 font-mono text-xs"
              value={form.sBody}
              onChange={(e) => setForm({ ...form, sBody: e.target.value })}
            />
          </fieldset>
        </Modal>
      )}
    </div>
  );
}
