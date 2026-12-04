#!/www/server/panel/pyenv/bin/python
# -*- coding: utf-8 -*-
"""IcyPanel -> 宝塔面板 本地桥接

宝塔 9.x / 11.x 的 HTTP API 前面有一层登录门禁（common.check_login →
public.redirect_to_login），它把「回环地址 / 非浏览器 UA」判为陌生 IP，
直接返回伪装成 nginx 的空 404，接口密钥方式在这类环境里根本走不通。

网关与面板同机部署时，绕开 HTTP 直接调用面板自身的 Python 接口最稳：
不经过 nginx、不需要接口密钥、不受 IP / UA / 会话门禁影响。

用法（stdin 传一行 JSON，stdout 返回 JSON）：

    echo '{"module":"/system","action":"GetSystemTotal","params":{}}' \
        | /www/server/panel/pyenv/bin/python /opt/icypanel/deploy/bt-bridge.py

模块与面板路由一一对应，见 BTPanel/__init__.py 的 @app.route。
"""
import json
import os
import sys

PANEL_DIR = os.environ.get('BT_PANEL_DIR', '/www/server/panel')

# 路径 -> (python 模块名, 类名)，与面板路由保持一致
MODULES = {
    '/system': ('system', 'system'),
    '/site': ('panelSite', 'panelSite'),
    '/files': ('files', 'files'),
    '/database': ('database', 'database'),
    '/crontab': ('crontab', 'crontab'),
    '/firewall': ('firewalls', 'firewalls'),
    '/data': ('data', 'data'),
    '/config': ('config', 'config'),
    '/ajax': ('ajax', 'ajax'),
}


def emit(payload):
    sys.stdout.write(json.dumps(payload, ensure_ascii=False, default=str))
    sys.stdout.flush()
    return 0


def fail(msg, code='bridge_error'):
    return emit({'status': False, 'msg': str(msg), '__code': code})


def panel_version():
    """面板把版本号写在 class/common.py 里（g.version = '11.8.1'）"""
    try:
        import re
        with open(os.path.join(PANEL_DIR, 'class', 'common.py'), 'r', encoding='utf-8', errors='ignore') as fh:
            m = re.search(r"g\.version\s*=\s*['\"]([0-9.]+)['\"]", fh.read())
        if m:
            return m.group(1)
    except Exception:
        pass
    return '0'


def main():
    try:
        raw = sys.stdin.read()
        req = json.loads(raw) if raw.strip() else {}
    except Exception as exc:  # noqa: BLE001
        return fail('桥接输入不是合法 JSON：%s' % exc, 'bad_input')

    module_key = str(req.get('module') or '').strip()
    action = str(req.get('action') or '').strip()
    params = req.get('params') or {}
    if not module_key or not action:
        return fail('缺少 module 或 action', 'bad_input')

    target = MODULES.get(module_key)
    if not target:
        return fail('桥接不支持的模块：%s' % module_key, 'unsupported_module')
    if not isinstance(params, dict):
        return fail('params 必须是对象', 'bad_input')

    sys.path.insert(0, PANEL_DIR)
    sys.path.insert(0, os.path.join(PANEL_DIR, 'class'))

    # 11.x 的 data.py 已经没有 setData()，但改站点备注只需要写一行字段。
    # 严格白名单：只允许改 sites/databases 的 ps 字段，避免变成通用 SQL 接口。
    if module_key == '/data' and action == 'setData':
        table = str(params.get('table') or '')
        field = str(params.get('field') or '')
        try:
            row_id = int(params.get('id') or 0)
        except (TypeError, ValueError):
            row_id = 0
        value = str(params.get('value') or '')
        if table not in ('sites', 'databases') or field != 'ps' or row_id <= 0:
            return fail('非法的 setData 参数', 'bad_input')
        try:
            os.chdir(PANEL_DIR)
            import public as _public

            _public.M(table).where('id=?', (row_id,)).save(field, value)
        except Exception as exc:  # noqa: BLE001
            return fail('保存备注失败：%s' % exc, 'panel_call_failed')
        return emit({'status': True})

    try:
        os.chdir(PANEL_DIR)  # 面板代码大量使用相对路径（data/、class/）
    except Exception:
        pass

    try:
        import importlib

        from BTPanel import app, session  # 面板 Flask 应用，仅用于提供请求上下文
        import public
    except Exception as exc:  # noqa: BLE001
        return fail('无法加载面板模块：%s' % exc, 'panel_import_failed')

    try:
        py_module = importlib.import_module(target[0])
        instance = getattr(py_module, target[1])()
    except Exception as exc:  # noqa: BLE001
        return fail('加载面板模块 %s 失败：%s' % (target[0], exc), 'panel_module_failed')

    if not hasattr(instance, action):
        return fail('面板模块 %s 没有方法 %s' % (module_key, action), 'unsupported_action')

    try:
        # 面板方法普遍依赖 session['version'] / session['login'] 与 g.version，
        # 用 test_request_context 提供一个最小可用的请求上下文；
        # data=params 让少数直接读 request.form 的方法也能拿到参数。
        from flask import g

        with app.test_request_context(module_key, method='POST', data=params):
            version = panel_version()
            session['version'] = version
            session['login'] = True
            session['uid'] = 1
            g.version = version
            g.is_aes = False
            g.firebase = ''
            g.task = ''
            args = public.dict_obj()
            for key, value in params.items():
                setattr(args, key, value)
            setattr(args, 'action', action)
            result = getattr(instance, action)(args)
    except Exception as exc:  # noqa: BLE001
        return fail('调用 %s/%s 失败：%s' % (module_key, action, exc), 'panel_call_failed')

    if isinstance(result, (dict, list)):
        return emit(result)
    return emit({'status': True, 'data': result})


if __name__ == '__main__':
    sys.exit(main())
