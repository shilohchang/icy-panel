/* IcyPanel 通行密钥页（零依赖，全部本地脚本）
 * 三种模式，均由 URL 参数决定，页面上没有任何需要手动填写的字段：
 *   ?reg=<enrollToken>   电脑上为已签发证书的设备创建通行密钥
 *   ?ticket=<ticket>     电脑浏览器登录（身份由设备证书决定）
 *   ?activate=<ticket>   手机扫码激活：确认身份后给发起方电脑签发设备证书
 */
(function () {
  'use strict';

  var qs = new URLSearchParams(location.search);
  var reg = qs.get('reg');
  var ticket = qs.get('ticket');
  var activate = qs.get('activate');
  /** auto=1：客户端点「使用 Windows Hello 登录」时带上，省掉这次点击，直接唤起系统弹窗 */
  var auto = qs.get('auto') === '1';

  var $ = function (id) { return document.getElementById(id); };
  var msgBox = $('msg');

  function showMsg(text, kind) {
    msgBox.className = 'msg ' + (kind || 'err');
    msgBox.textContent = text;
  }
  function clearMsg() { msgBox.className = 'msg'; msgBox.textContent = ''; }

  function b64uToBuf(s) {
    var pad = '='.repeat((4 - (s.length % 4)) % 4);
    var raw = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
    var bytes = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return bytes.buffer;
  }
  function bufToB64u(buf) {
    var bytes = new Uint8Array(buf);
    var str = '';
    for (var i = 0; i < bytes.length; i++) str += String.fromCharCode(bytes[i]);
    return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  async function post(path, body, token) {
    var res = await fetch(path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: Object.assign(
        { 'Content-Type': 'application/json' },
        token ? { Authorization: 'Bearer ' + token } : {}
      ),
      body: JSON.stringify(body || {}),
    });
    var data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok || !data || data.ok === false) {
      var m = (data && data.error && data.error.message) || ('请求失败 HTTP ' + res.status);
      throw new Error(m);
    }
    return data;
  }

  function who(displayName, username) {
    if (!username) return;
    $('whoBox').style.display = 'flex';
    $('whoAvatar').textContent = (displayName || username).slice(0, 1).toUpperCase();
    $('whoName').textContent = displayName || username;
    $('whoUser').textContent = username;
  }

  function setHead(title, lead, hint) {
    $('title').textContent = title;
    $('lead').textContent = lead;
    if (hint) $('hint').textContent = hint;
  }

  function addButton(label, onclick, opts) {
    var b = document.createElement('button');
    b.id = 'primaryBtn';
    b.textContent = label;
    if (opts && opts.ghost) b.className = 'ghost';
    b.onclick = onclick;
    $('actions').appendChild(b);
    return b;
  }

  function clearButtons() { $('actions').innerHTML = ''; }

  function done(title, lead, steps) {
    $('formArea').style.display = 'none';
    $('doneArea').classList.add('show');
    $('doneTitle').textContent = title;
    $('doneLead').textContent = lead;
    var ul = $('doneSteps');
    ul.innerHTML = '';
    (steps || []).forEach(function (s) {
      var li = document.createElement('li');
      li.textContent = s;
      ul.appendChild(li);
    });
    document.title = 'IcyPanel · 已完成';
  }

  function prettyError(err) {
    var name = (err && err.name) || '';
    if (name === 'NotAllowedError') {
      return '已取消或超时。若系统没有弹出 Windows Hello，请先在「设置 → 账户 → 登录选项」里添加 PIN 或指纹，再回到本页重试';
    }
    if (name === 'InvalidStateError') return '这个账号在本机已经有通行密钥了，直接点「登录」即可；要重建请先在设置里删掉旧的那把';
    if (name === 'SecurityError') return '当前页面不是安全来源（证书不受信任 / 域名不匹配），通行密钥不可用';
    if (name === 'NotSupportedError') return '当前设备或浏览器不支持所需的通行密钥类型，请改用「手机扫码」';
    if (name === 'AbortError') return '操作被浏览器中断，请重试';
    return (name ? name + '：' : '') + ((err && err.message) || '未知错误');
  }

  function busy(btn, text) {
    btn.disabled = true;
    btn.textContent = text;
  }
  function idle(btn, text) {
    btn.disabled = false;
    btn.textContent = text;
  }

  /* ---------------- 注册（电脑路径） ---------------- */
  async function runRegister(btn, container) {
    var begin = await post('/auth/register/begin', {
      enrollToken: container,
    });
    var options = begin.options;
    var publicKey = Object.assign({}, options, {
      challenge: b64uToBuf(options.challenge),
      user: Object.assign({}, options.user, { id: b64uToBuf(options.user.id) }),
      excludeCredentials: (options.excludeCredentials || []).map(function (c) {
        return Object.assign({}, c, { id: b64uToBuf(c.id) });
      }),
    });
    var cred = await navigator.credentials.create({ publicKey: publicKey });
    await post('/auth/register/complete', {
      flowId: begin.flowId,
      response: {
        id: cred.id,
        rawId: bufToB64u(cred.rawId),
        type: cred.type,
        clientExtensionResults: cred.getClientExtensionResults(),
        authenticatorAttachment: cred.authenticatorAttachment || undefined,
        response: {
          clientDataJSON: bufToB64u(cred.response.clientDataJSON),
          attestationObject: bufToB64u(cred.response.attestationObject),
          transports: cred.response.getTransports ? cred.response.getTransports() : undefined,
        },
      },
    });
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function fmtTime(ts) {
    var d = new Date(ts);
    if (!ts || isNaN(d.getTime())) return '未知';
    function p(n) {
      return (n < 10 ? '0' : '') + n;
    }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  /* ---------------- 断言（登录 / 确认） ---------------- */
  async function getAssertionFrom(begin) {
    var options = begin.options;
    var publicKey = Object.assign({}, options, {
      challenge: b64uToBuf(options.challenge),
      allowCredentials: (options.allowCredentials || []).map(function (c) {
        return Object.assign({}, c, { id: b64uToBuf(c.id) });
      }),
    });
    var a = await navigator.credentials.get({ publicKey: publicKey });
    return {
      flowId: begin.flowId,
      response: {
        id: a.id,
        rawId: bufToB64u(a.rawId),
        type: a.type,
        clientExtensionResults: a.getClientExtensionResults(),
        authenticatorAttachment: a.authenticatorAttachment || undefined,
        response: {
          clientDataJSON: bufToB64u(a.response.clientDataJSON),
          authenticatorData: bufToB64u(a.response.authenticatorData),
          signature: bufToB64u(a.response.signature),
          userHandle: a.response.userHandle ? bufToB64u(a.response.userHandle) : undefined,
        },
      },
    };
  }

  async function getAssertion(beginPath, extra) {
    return getAssertionFrom(await post(beginPath, extra));
  }

  /* ---------------- 模式 1：电脑上注册通行密钥 ---------------- */
  async function modeRegister() {
    var payload = {};
    try {
      payload = JSON.parse(atob(reg.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    } catch (e) { /* ignore */ }

    who(payload.username, payload.username);
    setHead(
      '为这台电脑创建通行密钥',
      '通行密钥创建后，这台电脑即可用 Windows Hello / Touch ID 登录 IcyPanel。',
      '推荐使用 Windows Hello。通行密钥只保存在本机，服务器仅保存公钥。'
    );

    addButton('创建通行密钥', async function () {
      clearMsg();
      busy(this, '请在系统弹窗中确认…');
      var btn = this;
      try {
        await runRegister(btn, reg);
        done('通行密钥已创建', '请回到 IcyPanel 客户端继续。', [
          '该通行密钥只存在于这台电脑',
          '登录时需要同时提供设备证书和通行密钥',
        ]);
      } catch (e) {
        showMsg(prettyError(e), 'err');
        idle(btn, '重新创建通行密钥');
      }
    });
  }

  /* ---------------- 模式 2：电脑浏览器登录 ---------------- */
  async function modeLogin() {
    var info;
    try {
      info = await post('/auth/ticket/info', { ticket: ticket });
    } catch (e) {
      setHead('这个二维码已失效', prettyError(e), '');
      return;
    }
    who(info.displayName, info.username);
    setHead('确认身份并登录', 'IcyPanel 客户端正在等待授权，完成后会自动进入。', '');

    if (!info.hasPasskey) {
      setHead('这台电脑还没有可用的通行密钥', '该账号尚未绑定通行密钥，请在客户端改用「手机扫码登录」。', '');
      showMsg('若你刚在手机上激活过，说明通行密钥保存在手机上，用手机扫码即可登录。', 'err');
      return;
    }

    async function doLogin(btn) {
      clearMsg();
      if (btn) busy(btn, '请在系统弹窗中确认…');
      try {
        var r = await getAssertion('/auth/login/begin', { username: info.username });
        var res = await post('/auth/login/complete', r);
        await post('/auth/desktop/complete', { ticket: ticket }, res.token);
        done('登录成功', 'IcyPanel 客户端已收到授权，可以关闭此页面。', [
          '本次会话与当前设备证书绑定',
          '若客户端没有反应，请返回客户端点击「我已完成」',
        ]);
      } catch (e) {
        if (!btn && e && e.name === 'NotAllowedError') {
          // 自动唤起被浏览器拦下（需要一次用户手势），退回手动按钮
          setHead('确认身份并登录', 'IcyPanel 客户端正在等待授权，完成后会自动进入。', '');
          showMsg('浏览器要求先点一下按钮才能唤起通行密钥，请点下方按钮', 'err');
          return;
        }
        showMsg(prettyError(e), 'err');
        if (btn) idle(btn, '使用通行密钥登录');
      }
    }

    addButton('使用通行密钥登录', function () {
      return doLogin(this);
    });

    if (auto) {
      // 客户端点「使用 Windows Hello 登录」直接打开本页，这里自动唤起系统弹窗
      setHead('正在唤起系统弹窗', '请在 Windows Hello 弹窗中确认身份。', '');
      setTimeout(function () {
        doLogin(null);
      }, 150);
    }
  }

  /* ---------------- 模式 3：手机扫码激活设备 ---------------- */
  async function modeActivate() {
    var info;
    try {
      info = await post('/activate/info', { ticket: activate });
    } catch (e) {
      setHead('这个二维码已失效', prettyError(e), '');
      return;
    }
    if (info.userless) {
      modeScanBind();
      return;
    }

    who(info.displayName, info.username);

    if (info.hasPasskey) {
      setHead(
        '确认激活这台电脑',
        '你的账号已绑定通行密钥。确认后将为发起请求的电脑签发设备证书。',
        '只有持有激活码并完成通行密钥确认的人才能激活设备。'
      );
      addButton('使用通行密钥确认', async function () {
        clearMsg();
        var btn = this;
        busy(btn, '请在设备上确认…');
        try {
          var r = await getAssertion('/activate/confirm/begin', { ticket: activate });
          await post('/activate/confirm/complete', { ticket: activate, flowId: r.flowId, response: r.response });
          finished();
        } catch (e) {
          showMsg(prettyError(e), 'err');
          idle(btn, '重试');
        }
      }, { ghost: false });
      addButton('改用其他账号的通行密钥？', function () {
        showMsg('这台设备需要一个"新"的通行密钥；若要用别的手机，请让管理员为对应账号生成激活码。', 'err');
      }, { ghost: true });
    } else {
      setHead(
        '在手机上创建通行密钥',
        '这台手机将保存一把通行密钥，之后可用它扫码确认登录与设备激活。',
        '也可以让管理员给电脑单独发一次激活码，在电脑上用 Windows Hello 创建。'
      );
      addButton('创建通行密钥并激活', async function () {
        clearMsg();
        var btn = this;
        busy(btn, '请在系统弹窗中确认…');
        try {
          var begin = await post('/activate/passkey/begin', { ticket: activate });
          var options = begin.options;
          var publicKey = Object.assign({}, options, {
            challenge: b64uToBuf(options.challenge),
            user: Object.assign({}, options.user, { id: b64uToBuf(options.user.id) }),
            excludeCredentials: (options.excludeCredentials || []).map(function (c) {
              return Object.assign({}, c, { id: b64uToBuf(c.id) });
            }),
          });
          var cred = await navigator.credentials.create({ publicKey: publicKey });
          await post('/activate/passkey/complete', {
            ticket: activate,
            flowId: begin.flowId,
            response: {
              id: cred.id,
              rawId: bufToB64u(cred.rawId),
              type: cred.type,
              clientExtensionResults: cred.getClientExtensionResults(),
              authenticatorAttachment: cred.authenticatorAttachment || undefined,
              response: {
                clientDataJSON: bufToB64u(cred.response.clientDataJSON),
                attestationObject: bufToB64u(cred.response.attestationObject),
                transports: cred.response.getTransports ? cred.response.getTransports() : undefined,
              },
            },
          });
          finished();
        } catch (e) {
          showMsg(prettyError(e), 'err');
          idle(btn, '重试');
        }
      });
    }

    function finished() {
      done('设备已激活', '请回到电脑上的 IcyPanel 客户端，它会自动登录。', [
        '设备证书已签发到发起请求的那台电脑',
        '此后该设备可用扫码或本机通行密钥登录',
        '如需在电脑上直接用 Windows Hello，可在设置中再添加一把',
      ]);
    }
  }

  /* 模式 3b：新设备自助扫码绑定（票里没有账号，先输入用户名） */
  function modeScanBind() {
    setHead(
      '绑定这台电脑',
      '输入要登录的账号，然后用手机上已有的通行密钥确认。',
      '绑定成功后，发起请求的电脑会自动登录。'
    );

    var field = document.createElement('div');
    field.className = 'field';
    var input = document.createElement('input');
    input.type = 'text';
    input.id = 'usernameInput';
    input.placeholder = '账号（例如 admin）';
    input.autocomplete = 'username';
    input.spellcheck = false;
    field.appendChild(input);
    $('extra').appendChild(field);

    addButton('下一步', async function () {
      var btn = this;
      clearMsg();
      var username = input.value.trim();
      if (!username) {
        showMsg('请输入账号', 'err');
        return;
      }
      busy(btn, '查询中…');
      try {
        var begin = await post('/activate/confirm/begin', { ticket: activate, username: username });
        idle(btn, '下一步');
        field.style.display = 'none';
        $('actions').innerHTML = '';
        renderBindConfirm(begin, username);
      } catch (e) {
        showMsg(prettyError(e), 'err');
        idle(btn, '下一步');
      }
    });
  }

  function renderBindConfirm(begin, username) {
    who(begin.displayName, begin.username);
    var devices = begin.devices || [];

    if (devices.length) {
      var box = document.createElement('div');
      box.className = 'warn';
      var rows = devices
        .slice(0, 3)
        .map(function (d) {
          return '<div class="row">' + esc(d.label || '未命名设备') + ' · 绑定时间 ' + fmtTime(d.boundAt) + ' · IP ' + esc(d.ip || '未知') + '</div>';
        })
        .join('');
      box.innerHTML =
        '当前账号已与其他设备绑定：' +
        rows +
        '<div class="row" style="margin-top:8px">若将账号与当前设备绑定，上面这些设备会被自动解绑。</div>';
      $('extra').appendChild(box);
    }

    setHead(
      '确认绑定这台电脑',
      '用手机上已有的通行密钥确认身份，随后会为发起请求的电脑签发设备证书。',
      ''
    );

    addButton('使用通行密钥确认', async function () {
      var btn = this;
      clearMsg();
      busy(btn, '请在手机上确认…');
      try {
        var r = await getAssertionFrom(begin);
        await post('/activate/confirm/complete', {
          ticket: activate,
          username: username,
          flowId: r.flowId,
          response: r.response,
        });
        done('设备已绑定', '请回到电脑上的 IcyPanel 客户端，它会自动登录。', [
          '已为发起请求的电脑签发设备证书',
          devices.length ? '该账号原有的设备已自动解绑' : '此后可用手机扫码或本机通行密钥登录',
        ]);
      } catch (e) {
        showMsg(prettyError(e), 'err');
        idle(btn, '重新确认');
      }
    });

    addButton(
      '换个账号',
      function () {
        window.location.reload();
      },
      { ghost: true }
    );
  }

  /* ---------------- 入口 ---------------- */
  if (!window.PublicKeyCredential) {
    setHead('当前浏览器不支持通行密钥', '请使用 Chrome / Edge / Safari 最新版本，或换一台手机扫码。', '');
    showMsg('WebAuthn 不可用', 'err');
    return;
  }

  if (reg) modeRegister();
  else if (activate) modeActivate();
  else if (ticket) modeLogin();
  else {
    setHead('缺少参数', '请回到 IcyPanel 客户端重新发起操作。', '');
  }
})();
