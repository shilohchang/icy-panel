# IcyPanel

面向宝塔面板的**增强型安全运维客户端**：Windows 桌面端 + 服务端安全网关。

解决的问题很具体：宝塔的 API 密钥等于面板超级管理员，一旦下发给客户端就等于把整台服务器交出去。
IcyPanel 把密钥留在服务器侧，客户端只拿到「经过授权的最小能力」——而且是**由服务端强制执行**的。

```
┌──────────────┐   ① 双向 TLS（每用户设备证书）   ┌────────────────┐   ④ 本地回环    ┌─────────────┐
│ IcyPanel.exe │ ──────────────────────────────► │  IcyPanel 网关 │ ─────────────► │  宝塔面板    │
│  Tauri 2     │   ② Passkey 登录（人因子）      │  Node + TS     │  面板 API 密钥  │ 127.0.0.1:8888│
│  React UI    │   ③ Bearer 会话（绑定证书指纹）  │  RBAC / 审计   │  仅在服务端     └─────────────┘
└──────────────┘                                 └────────────────┘
```

## 核心特性

| 能力 | 实现方式 |
| --- | --- |
| 双向证书加密访问 | 网关强制 `requestCert`，客户端证书由自建 CA 逐用户签发，证书指纹与设备记录绑定 |
| Passkey 登录 | WebAuthn（Windows Hello / 指纹 / 手机），公钥保存于服务端，私钥不出设备 |
| 一码通行 | 用户名只在管理员建号时确定，**客户端没有任何用户名字段**；用户凭一次性激活码扫码或本机完成激活 |
| 多用户与分级权限 | 三种内置角色 + 细粒度权限点，**服务端强制鉴权**，客户端菜单只是渲染结果 |
| 菜单裁剪 | 普通用户只看到：概览、网站（仅自己）、数据库（仅自己）、文件（仅站点目录）、日志 |
| 高危能力隔离 | SSH 修改、防火墙调整、计划任务、面板配置默认不对普通用户开放，接口层面直接 403 |
| 资源归属 | 站点 / 数据库归属到用户，列表自动过滤，删除他人资源在网关层拒绝 |
| 全量审计 | 登录、授权、变更、**被拒绝的越权尝试**全部落库 |
| 应急直连通道 | 独立 CA（仅签发 admin）+ nginx 强制客户端证书，网关故障时的恢复入口 |

## 目录结构

```
icypanel/
├── gateway/              服务端网关（Node 24+ / TypeScript / Fastify，SQLite 用内置 node:sqlite）
│   ├── src/
│   │   ├── index.ts      入口：mTLS 强制、路由挂载、错误处理
│   │   ├── config.ts     配置（.env）
│   │   ├── db.ts         SQLite 表结构（node:sqlite，零原生依赖）
│   │   ├── permissions.ts 权限点 / 角色 / 菜单定义
│   │   ├── store.ts      数据访问
│   │   ├── pki/          CA 初始化与客户端证书签发（openssl）
│   │   ├── auth/         WebAuthn、会话令牌、mTLS 指纹
│   │   ├── bt/           宝塔 API 客户端（双重 MD5 签名）+ 操作注册表
│   │   └── routes/       auth（登录/注册/设备）与 api（业务/管理）
│   ├── web/              通行密钥页面（WebAuthn 必须运行在合法 origin）
│   ├── scripts/          面板模拟器、冒烟测试
│   └── cli.ts            初始化 / 建用户 / 发激活码 / 发证书 / 接口探测
├── desktop/              Windows 客户端（Tauri 2 + React + TS + Tailwind/daisyUI）
│   ├── src-tauri/        Rust：mTLS 网络层、令牌保管、通行密钥登录对话框、系统浏览器唤起
│   └── src/              React 界面：Tailwind 4 + daisyUI 组件（按权限渲染）
├── deploy/               systemd 单元、应急 nginx、一键安装脚本
└── docs/                 架构、权限矩阵、部署手册、宝塔接口对照
```

## 快速开始（本地联调）

不需要真实宝塔，仓库里带了一个模拟面板（校验签名，行为与真面板一致）。

```bash
# 终端 1：模拟宝塔面板（8888）
cd gateway
npm install
node scripts/mock-panel.mjs

# 终端 2：网关（8443）
cd gateway
cp .env.example .env          # BT_API_SK 填 test-api-key，BT_URL 保持 http://127.0.0.1:8888
npm run cli -- init localhost # 生成 CA + 本地自签名服务端证书
npm run dev

# 终端 3：开测试账号（打印激活码）
cd gateway
npm run seed
```

`npm run seed` 会建三个账号并各发一个一次性激活码：

| 账号 | 角色 | 能看到 |
| --- | --- | --- |
| `admin` | 超级管理员 | 全部（含用户管理、审计、防火墙） |
| `ops1` | 运维 | 全部站点与数据库，无 SSH / 防火墙 / 用户管理 |
| `demo1` | 站点用户 | 只有 `blog.example.com` 和 `docs.example.com` |

```bash
# 终端 4：客户端（开发模式）
cd desktop
npm install
npm run tauri dev
```

首次打开是竖版登录窗，粘贴 `demo1` 的激活码 →「手机扫码激活」（弹二维码用手机扫）或「在电脑上激活」（本机浏览器 + Windows Hello）。

**常用命令**

```bash
npm run cli -- invite demo1     # 补发激活码（激活码一次性，重复激活需要新的）
npm run cli -- user:list        # 看账号
npm run cli -- assign site blog.example.com demo1
rm data/icypanel.db             # 重置全部账号与设备（pki/ 保留，不用重新初始化 CA）
```

```bash
# 只调界面时不必编译 Rust：浏览器演示模式
cd desktop && npm run dev       # 打开 http://localhost:5173，可切换三种角色看菜单裁剪
```

## 上线前必读

1. **为网关配置正式域名证书**。通行密钥页面由浏览器打开，自签名证书会让 WebAuthn 无法使用。
2. 面板 `8888` 只监听 `127.0.0.1`，不要直接暴露公网。
3. `gateway/.env` 权限设为 `600`，`BT_API_SK` 绝不进入客户端或仓库。
4. 部署流程见 [docs/部署手册.md](docs/部署手册.md)，安全边界见 [docs/威胁模型.md](docs/威胁模型.md)。

## 验证

```bash
cd gateway
npm run cli -- bt:test                 # 面板连通性 + 签名验证
npm run cli -- probe                   # 逐个探测接口，定位面板版本差异
node scripts/smoke.mjs zhangsan ..     # 端到端：设备证书、权限隔离、越权拦截
```
