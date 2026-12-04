import { useEffect, useMemo, useState } from 'react';
import { bridge, errorText, op } from '../lib/bridge';
import { Badge, Empty, Icon, Loading, Modal, Notice, confirmDialog, fmtAgo, fmtTime, shortFp, useToast } from '../components/ui';
import type { Me, UserItem } from '../lib/types';

type Tab = 'users' | 'devices' | 'ownership' | 'matrix';

const ROLE_LABEL: Record<string, string> = { admin: '管理员', ops: '运维', user: '用户' };

export default function Users({ me }: { me: Me }) {
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('users');
  const [users, setUsers] = useState<UserItem[]>([]);
  const [catalog, setCatalog] = useState<Record<string, string>>({});
  const [devices, setDevices] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [creating, setCreating] = useState(false);
  const [invite, setInvite] = useState<{ username: string; code: string } | null>(null);
  const [form, setForm] = useState({ username: '', displayName: '', role: 'user' });
  const [busy, setBusy] = useState('');
  const [assets, setAssets] = useState<{ kind: 'site' | 'database'; name: string; note: string; path: string }[]>([]);
  const [owners, setOwners] = useState<Record<string, string>>({});

  async function load() {
    setLoading(true);
    try {
      const [u, d] = await Promise.all([bridge.api('GET', '/api/users'), bridge.api('GET', '/api/devices')]);
      if (!u?.ok) setErr(errorText(u, '无法读取用户列表'));
      else {
        setUsers(u.users ?? []);
        setCatalog(u.permissionCatalog ?? {});
        setErr('');
      }
      if (d?.ok) setDevices(d.devices ?? []);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function loadOwnership() {
    setBusy('own');
    try {
      const [sites, dbs, own] = await Promise.all([
        op.run('site.list', { p: 1, limit: 500 }),
        op.run('database.list', { p: 1, limit: 500 }),
        bridge.api('GET', '/api/ownership'),
      ]);
      const siteRows = (Array.isArray(sites?.data?.data) ? sites.data.data : []).map((x: any) => ({
        kind: 'site' as const,
        name: x.name,
        note: x.ps || '',
        path: x.path || '',
      }));
      const dbRows = (Array.isArray(dbs?.data?.data) ? dbs.data.data : []).map((x: any) => ({
        kind: 'database' as const,
        name: x.name,
        note: x.ps || '',
        path: x.type || '',
      }));
      setAssets([...siteRows, ...dbRows]);
      const map: Record<string, string> = {};
      for (const s of own?.sites ?? []) map[`site:${s.name}`] = s.userId;
      for (const d of own?.databases ?? []) map[`database:${d.name}`] = d.userId;
      setOwners(map);
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy('');
    }
  }

  useEffect(() => {
    if (tab === 'ownership') loadOwnership();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  async function assign(kind: 'site' | 'database', name: string, userId: string) {
    const res = await bridge.api('POST', '/api/ownership', { kind, name, userId: userId || '__none__' });
    if (!res?.ok) {
      toast(errorText(res, '分配失败'), 'err');
      return;
    }
    setOwners((prev) => ({ ...prev, [`${kind}:${name}`]: userId }));
  }

  async function autoMatch() {
    const byName = new Map(users.map((u) => [u.username.toLowerCase(), u.id]));
    let n = 0;
    for (const a of assets) {
      const key = `${a.kind}:${a.name}`;
      if (owners[key]) continue;
      const tokens = a.note
        .split(/[,，;；\s]+/)
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean);
      const hit = tokens.map((t) => byName.get(t)).find(Boolean);
      if (hit) {
        await assign(a.kind, a.name, hit);
        n++;
      }
    }
    toast(n ? `已匹配 ${n} 项` : '没有可自动匹配的备注', n ? 'ok' : 'err');
  }

  async function createUser() {
    if (!form.username.trim()) {
      toast('请填写用户名', 'err');
      return;
    }
    setBusy('create');
    try {
      const res = await bridge.api('POST', '/api/users', {
        username: form.username.trim(),
        displayName: form.displayName.trim() || form.username.trim(),
        role: form.role,
        withInvite: true,
      });
      if (!res?.ok) toast(errorText(res, '创建失败'), 'err');
      else {
        setInvite({ username: form.username.trim(), code: res.invite });
        setCreating(false);
        setForm({ username: '', displayName: '', role: 'user' });
        await load();
      }
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy('');
    }
  }

  async function patch(u: UserItem, body: Record<string, unknown>, text: string) {
    setBusy(u.id);
    try {
      const res = await bridge.api('PATCH', `/api/users/${u.id}`, body);
      if (!res?.ok) toast(errorText(res, '修改失败'), 'err');
      else {
        toast(text, 'ok');
        await load();
      }
    } finally {
      setBusy('');
    }
  }

  async function revokeDevice(d: any) {
    if (!(await confirmDialog(`吊销「${d.label}」？`, { danger: true, okText: '吊销' }))) return;
    const res = await bridge.api('DELETE', `/api/devices/${d.id}`);
    if (!res?.ok) toast(errorText(res, '吊销失败'), 'err');
    else {
      toast('已吊销', 'ok');
      await load();
    }
  }

  const roleUsers = useMemo(
    () => ({
      admin: users.filter((u) => u.role === 'admin'),
      ops: users.filter((u) => u.role === 'ops'),
      user: users.filter((u) => u.role === 'user'),
    }),
    [users],
  );

  if (loading) return <Loading />;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <div role="tablist" className="tabs tabs-box tabs-sm">
          {(
            [
              ['users', '用户'],
              ['devices', '设备'],
              ['ownership', '归属'],
              ['matrix', '权限'],
            ] as [Tab, string][]
          ).map(([k, label]) => (
            <button key={k} role="tab" className={`tab ${tab === k ? 'tab-active' : ''}`} onClick={() => setTab(k)}>
              {label}
            </button>
          ))}
        </div>
        <button className="btn btn-sm btn-ghost btn-square" onClick={load} aria-label="刷新">
          <Icon name="refresh" size={15} />
        </button>
        {tab === 'users' && (
          <button className="btn btn-sm btn-primary ml-auto" onClick={() => setCreating(true)}>
            <Icon name="plus" size={14} />
            新建
          </button>
        )}
      </div>

      {err && <Notice kind="danger">{err}</Notice>}

      {invite && (
        <div className="alert alert-info alert-soft py-2.5 px-3">
          <span className="text-sm">
            {invite.username} <span className="font-mono font-semibold">{invite.code}</span>
          </span>
          <div className="ml-auto flex gap-1">
            <button
              className="btn btn-xs"
              onClick={() => {
                navigator.clipboard?.writeText(invite.code);
                toast('已复制', 'ok');
              }}
            >
              <Icon name="copy" size={12} />
              复制
            </button>
            <button className="btn btn-xs btn-ghost" onClick={() => setInvite(null)}>
              关闭
            </button>
          </div>
        </div>
      )}

      {tab === 'users' && (
        <div className="card bg-base-100 border border-base-300 overflow-hidden">
          {users.length === 0 ? (
            <Empty text="暂无用户" />
          ) : (
            <div className="overflow-x-auto">
              <table className="table table-sm">
                <thead>
                  <tr>
                    <th>用户</th>
                    <th>角色</th>
                    <th>状态</th>
                    <th>密钥</th>
                    <th>设备</th>
                    <th>站点</th>
                    <th>最近登录</th>
                    <th className="text-right">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id} className="hover">
                      <td>
                        <div className="font-medium">{u.username}</div>
                        {u.displayName && u.displayName !== u.username && (
                          <div className="text-xs text-base-content/40">{u.displayName}</div>
                        )}
                      </td>
                      <td>
                        <select
                          className="select select-xs select-bordered w-24"
                          value={u.role}
                          disabled={u.id === me.user.id || busy === u.id}
                          onChange={(e) => patch(u, { role: e.target.value }, '角色已更新')}
                        >
                          <option value="admin">管理员</option>
                          <option value="ops">运维</option>
                          <option value="user">用户</option>
                        </select>
                      </td>
                      <td>{u.status === 'active' ? <Badge kind="ok">正常</Badge> : <Badge kind="danger">停用</Badge>}</td>
                      <td className="tabular-nums">{u.passkeys}</td>
                      <td className="tabular-nums">{u.devices}</td>
                      <td className="tabular-nums text-base-content/50">{u.sites.length}</td>
                      <td className="text-base-content/50">{u.lastLoginAt ? fmtAgo(u.lastLoginAt) : '—'}</td>
                      <td>
                        <div className="flex justify-end gap-1">
                          <button
                            className="btn btn-xs btn-ghost"
                            disabled={u.id === me.user.id}
                            onClick={() =>
                              patch(u, { status: u.status === 'active' ? 'disabled' : 'active' }, '已更新')
                            }
                          >
                            {u.status === 'active' ? '停用' : '启用'}
                          </button>
                          <button
                            className="btn btn-xs btn-ghost text-error"
                            disabled={u.id === me.user.id}
                            onClick={async () => {
                              if (!(await confirmDialog(`删除 ${u.username}？`, { danger: true, okText: '删除' }))) return;
                              const res = await bridge.api('DELETE', `/api/users/${u.id}`);
                              if (!res?.ok) toast(errorText(res, '删除失败'), 'err');
                              else {
                                toast('已删除', 'ok');
                                await load();
                              }
                            }}
                          >
                            <Icon name="trash" size={12} />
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
      )}

      {tab === 'devices' && (
        <div className="card bg-base-100 border border-base-300 overflow-hidden">
          {devices.length === 0 ? (
            <Empty text="暂无设备" />
          ) : (
            <div className="overflow-x-auto">
              <table className="table table-sm">
                <thead>
                  <tr>
                    <th>设备</th>
                    <th>用户</th>
                    <th>指纹</th>
                    <th>有效期</th>
                    <th>最近使用</th>
                    <th>状态</th>
                    <th className="text-right">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {devices.map((d) => {
                    const expired = d.expiresAt && d.expiresAt < Date.now();
                    return (
                      <tr key={d.id} className="hover">
                        <td className="font-medium">{d.label || '未命名'}</td>
                        <td>{d.username}</td>
                        <td className="font-mono text-xs text-base-content/50">{shortFp(d.fingerprint)}</td>
                        <td className="tabular-nums text-base-content/50">{fmtTime(d.expiresAt)}</td>
                        <td className="text-base-content/50">{d.lastSeenAt ? fmtAgo(d.lastSeenAt) : '—'}</td>
                        <td>
                          {d.revoked ? (
                            <Badge kind="danger">已吊销</Badge>
                          ) : expired ? (
                            <Badge kind="warn">已过期</Badge>
                          ) : (
                            <Badge kind="ok">有效</Badge>
                          )}
                        </td>
                        <td>
                          <div className="flex justify-end">
                            {!d.revoked && (
                              <button className="btn btn-xs btn-ghost text-error" onClick={() => revokeDevice(d)}>
                                吊销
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
      )}

      {tab === 'ownership' && (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <span className="text-xs text-base-content/50">{assets.length} 项资源</span>
            <button className="btn btn-xs btn-ghost ml-auto" onClick={autoMatch} disabled={busy === 'own'}>
              按备注自动匹配
            </button>
          </div>
          <div className="card bg-base-100 border border-base-300 overflow-hidden">
            {busy === 'own' ? (
              <Loading />
            ) : assets.length === 0 ? (
              <Empty text="暂无资源" />
            ) : (
              <div className="overflow-x-auto">
                <table className="table table-sm">
                  <thead>
                    <tr>
                      <th>资源</th>
                      <th>类型</th>
                      <th>备注</th>
                      <th className="w-40">归属</th>
                    </tr>
                  </thead>
                  <tbody>
                    {assets.map((a) => {
                      const key = `${a.kind}:${a.name}`;
                      return (
                        <tr key={key} className="hover">
                          <td>
                            <div className="font-medium">{a.name}</div>
                            <div className="font-mono text-xs text-base-content/40 truncate max-w-[260px]">{a.path}</div>
                          </td>
                          <td>
                            <Badge kind={a.kind === 'site' ? 'brand' : 'gray'}>{a.kind === 'site' ? '网站' : '数据库'}</Badge>
                          </td>
                          <td className="text-base-content/60">{a.note || '—'}</td>
                          <td>
                            <select
                              className="select select-xs select-bordered w-full"
                              value={owners[key] ?? ''}
                              onChange={(e) => assign(a.kind, a.name, e.target.value)}
                            >
                              <option value="">未分配</option>
                              {users.map((u) => (
                                <option key={u.id} value={u.id}>
                                  {u.displayName || u.username}
                                </option>
                              ))}
                            </select>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'matrix' && (
        <div className="card bg-base-100 border border-base-300 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="table table-sm">
              <thead>
                <tr>
                  <th>权限</th>
                  <th className="text-center">管理员</th>
                  <th className="text-center">运维</th>
                  <th className="text-center">用户</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(catalog).map(([perm, label]) => {
                  const check = (role: string) => {
                    const list = roleUsers[role as keyof typeof roleUsers][0]?.permissions ?? [];
                    return list.includes(perm) || (perm.endsWith('.own') && list.includes(perm.replace(/\.own$/, '.all')));
                  };
                  return (
                    <tr key={perm} className="hover">
                      <td>{label}</td>
                      <td className="text-center">{check('admin') ? <Icon name="check" size={14} className="inline text-success" /> : null}</td>
                      <td className="text-center">{check('ops') ? <Icon name="check" size={14} className="inline text-success" /> : null}</td>
                      <td className="text-center">{check('user') ? <Icon name="check" size={14} className="inline text-success" /> : null}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {creating && (
        <Modal
          title="新建用户"
          onClose={() => setCreating(false)}
          footer={
            <>
              <button className="btn btn-ghost btn-sm" onClick={() => setCreating(false)}>取消</button>
              <button className="btn btn-primary btn-sm" onClick={createUser} disabled={busy === 'create'}>
                {busy === 'create' ? <span className="loading loading-spinner loading-xs" /> : '创建'}
              </button>
            </>
          }
        >
          <fieldset className="fieldset">
            <legend className="fieldset-legend">用户名</legend>
            <input
              className="input w-full font-mono"
              value={form.username}
              onChange={(e) => setForm({ ...form, username: e.target.value })}
            />
          </fieldset>
          <fieldset className="fieldset">
            <legend className="fieldset-legend">显示名</legend>
            <input
              className="input w-full"
              value={form.displayName}
              onChange={(e) => setForm({ ...form, displayName: e.target.value })}
            />
          </fieldset>
          <fieldset className="fieldset">
            <legend className="fieldset-legend">角色</legend>
            <select className="select w-full" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
              <option value="user">用户</option>
              <option value="ops">运维</option>
              <option value="admin">管理员</option>
            </select>
          </fieldset>
        </Modal>
      )}
    </div>
  );
}
