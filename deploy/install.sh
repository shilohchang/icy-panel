#!/usr/bin/env bash
# ============================================================
# IcyPanel 网关一键安装（Linux，需 root）
#   curl -fsSL ... | bash   或   sudo ./deploy/install.sh
# 安装目录：/opt/icypanel
# ============================================================
set -euo pipefail

# 从 Windows 拷过来的脚本可能是 CRLF，shebang 会变成 "bash\r" 导致无法执行。
# 若已被 bash 显式拉起，这里自动修正自身再继续。
if grep -q $'\r' "$0" 2>/dev/null; then
  echo "  检测到 CRLF 换行，正在转换为 LF"
  sed -i 's/\r$//' "$0"
  exec bash "$0" "$@"
fi

APP_DIR="${APP_DIR:-/opt/icypanel}"
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
NODE_BIN="$(command -v node || true)"

say() { printf '\n\033[1;34m▸ %s\033[0m\n' "$*"; }
die() { printf '\n\033[1;31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "请使用 root 运行"

say "检查依赖"
[ -n "$NODE_BIN" ] || die "未找到 node，请先安装 Node.js 24（推荐 NodeSource 或 nvm）"
# 网关用内置 node:sqlite 存库：Node 20 完全没有，Node 22.13 起才可用。
# 直接探测能力比比对版本号可靠。
if ! "$NODE_BIN" -e "require('node:sqlite')" >/dev/null 2>&1; then
  die "当前 Node $($NODE_BIN -v) 不支持内置模块 node:sqlite，请升级到 Node 24 LTS（或 22.13+）后重试：
      curl -fsSL https://deb.nodesource.com/setup_24.x | bash - && apt-get install -y nodejs"
fi
command -v openssl >/dev/null || die "未找到 openssl"
echo "  node $($NODE_BIN -v) / openssl $(openssl version | awk '{print $2}')"

say "部署到 $APP_DIR"
mkdir -p "$APP_DIR"
if command -v rsync >/dev/null 2>&1; then
  for d in gateway desktop deploy docs; do
    if [ -d "$SRC_DIR/$d" ]; then
      rsync -a --exclude node_modules --exclude dist --exclude target "$SRC_DIR/$d" "$APP_DIR/"
    fi
  done
else
  echo "  未安装 rsync，改用 cp 复制"
  for d in gateway desktop deploy docs; do
    if [ -d "$SRC_DIR/$d" ]; then
      rm -rf "${APP_DIR:?}/$d"
      cp -a "$SRC_DIR/$d" "$APP_DIR/"
      rm -rf "${APP_DIR:?}/$d/node_modules" "${APP_DIR:?}/$d/dist"
    fi
  done
fi
mkdir -p "$APP_DIR/data" "$APP_DIR/pki"

# 源码从 Windows 拷来时可能是 CRLF，统一转成 LF（systemd / nginx / .env 都会被影响）
find "$APP_DIR" -maxdepth 3 -type f \
  \( -name '*.sh' -o -name '*.conf' -o -name '*.service' -o -name '.env*' \) \
  -exec sed -i 's/\r$//' {} + 2>/dev/null || true

say "安装网关依赖并编译"
cd "$APP_DIR/gateway"
# 先装全量依赖编译，再裁掉 devDependencies
npm ci --no-audit --no-fund
npm run build
npm prune --omit=dev --no-audit --no-fund

if [ ! -f .env ]; then
  say "生成配置"
  cp .env.example .env
  read -rp "  网关域名（WebAuthn rpId，例如 panel.example.com）: " DOMAIN
  read -rp "  网关端口 [8443]: " PORT; PORT=${PORT:-8443}
  read -rp "  宝塔面板地址（含端口与安全入口，如 http://127.0.0.1:12345/a1b2c3d4）: " BTURL
  BTURL=${BTURL:-http://127.0.0.1:8888}
  read -rsp "  宝塔接口密钥（面板 → 设置 → API 接口）: " BTSK; echo
  sed -i "s|^ICYPANEL_RP_ID=.*|ICYPANEL_RP_ID=${DOMAIN}|" .env
  sed -i "s|^ICYPANEL_ORIGIN=.*|ICYPANEL_ORIGIN=https://${DOMAIN}:${PORT}|" .env
  sed -i "s|^ICYPANEL_PORT=.*|ICYPANEL_PORT=${PORT}|" .env
  sed -i "s|^BT_URL=.*|BT_URL=${BTURL}|" .env
  sed -i "s|^BT_API_SK=.*|BT_API_SK=${BTSK}|" .env
  chmod 600 .env
fi

say "初始化证书体系"
[ -f "$APP_DIR/pki/ca/client-ca.crt" ] || "$NODE_BIN" dist/cli.js init "$(grep '^ICYPANEL_RP_ID=' .env | cut -d= -f2 | tr -d '\r')"

say "安装 systemd 服务"
# 用实际找到的 node 路径，避免 nvm / NodeSource 安装位置不同导致服务启动失败
sed "s|^ExecStart=.*|ExecStart=${NODE_BIN} dist/index.js|" \
  "$APP_DIR/deploy/icypanel-gateway.service" > /etc/systemd/system/icypanel-gateway.service
case "$NODE_BIN" in
  /root/*|/home/*)
    echo "  ! node 位于 $NODE_BIN，unit 里的 ProtectHome=true 会挡住它；建议改用 NodeSource 安装系统级 node"
    ;;
esac
systemctl daemon-reload
systemctl enable --now icypanel-gateway
sleep 1
systemctl --no-pager --lines=6 status icypanel-gateway || true

cat <<EOF

  ─────────────────────────────────────────────
  安装完成。接下来：

  1) 为网关配置正式域名证书（浏览器访问通行密钥页需要信任）：
       编辑 $APP_DIR/gateway/.env 的 ICYPANEL_TLS_CERT / ICYPANEL_TLS_KEY
       可用宝塔申请的站点证书，或 acme.sh 签发

  2) 创建管理员并生成一次性邀请码：
       cd $APP_DIR/gateway && npm run cli -- user:add admin admin

  3) 放行端口 ${PORT}，并确保面板 8888 仅监听 127.0.0.1

  4) 查看日志：journalctl -u icypanel-gateway -f
  ─────────────────────────────────────────────
EOF
