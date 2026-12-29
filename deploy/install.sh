#!/usr/bin/env bash
# 中医外科学 · 抽题练习 —— 自建服务一键安装脚本（Ubuntu / Debian）
# 用法（在仓库根目录）：
#   sudo bash deploy/install.sh
# 可选环境变量：
#   PORT=8080  COOKIE_SECURE=0  ADMIN_USER=admin  ADMIN_PASS=<自定义密码>
# 说明：不提供默认管理员密码。不传 ADMIN_PASS 时由 server.py 首次启动随机生成，
#      只在 journalctl 日志里打印一次（与 server.py 拒绝 admin123 这类弱默认值的行为一致）。
#      如需域名 + HTTPS，见 deploy/README.md 的 Nginx 部分。
#      默认监听 0.0.0.0:PORT（直接走 http://服务器公网IP:PORT/）。
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "请使用 root 运行：sudo bash deploy/install.sh"
  exit 1
fi

BASE="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${PORT:-8080}"
COOKIE_SECURE="${COOKIE_SECURE:-0}"
ADMIN_USER="${ADMIN_USER:-admin}"
ADMIN_PASS="${ADMIN_PASS:-}"
PY="$(command -v python3 || true)"

if [ -n "$ADMIN_PASS" ]; then
  case "$ADMIN_PASS" in
    admin123|123456|12345678|password|admin)
      echo "拒绝使用弱默认密码：$ADMIN_PASS。请换一个更强的密码，或直接不传 ADMIN_PASS 让服务端随机生成。"
      exit 1
      ;;
  esac
fi

if [ -z "$PY" ]; then
  echo "正在安装 python3 …"
  apt-get update -y
  apt-get install -y python3
  PY="$(command -v python3)"
fi

echo "==> 构建前端静态文件"
"$PY" "$BASE/app/build.py"

mkdir -p "$BASE/data"

echo "==> 写入 systemd 服务"
ADMIN_ENV=""
if [ -n "$ADMIN_PASS" ]; then
  ADMIN_ENV="Environment=ZYWKX_ADMIN_PASS=$ADMIN_PASS"
fi
cat > /etc/systemd/system/zywkx.service <<UNIT
[Unit]
Description=zywkx quiz (self-hosted account/password version)
After=network.target

[Service]
Type=simple
WorkingDirectory=$BASE
ExecStart=$PY $BASE/server.py --host 0.0.0.0 --port $PORT --db $BASE/data/app.db --site $BASE/site
Restart=on-failure
RestartSec=3
Environment=ZYWKX_COOKIE_SECURE=$COOKIE_SECURE
Environment=ZYWKX_ADMIN_USER=$ADMIN_USER
$ADMIN_ENV

[Install]
WantedBy=multi-user.target
UNIT

systemctl daemon-reload
systemctl enable --now zywkx

echo "==> 完成"
echo "访问地址：http://<服务器公网IP>:$PORT/"
echo "管理后台：http://<服务器公网IP>:$PORT/admin.html"
echo "默认管理员：$ADMIN_USER"
if [ -n "$ADMIN_PASS" ]; then
  echo "  初始密码：$ADMIN_PASS（首次登录后请在后台右上角「改密码」）"
else
  echo "  初始密码：未指定，由服务端首次启动随机生成，只在日志里打印一次"
  echo "  查看：journalctl -u zywkx -n 80 --no-pager | grep -i -e 密码 -e password"
fi
echo "数据库文件：$BASE/data/app.db（备份此文件即可）"
echo "记得在阿里云控制台「安全组 / 防火墙」放行 TCP $PORT 端口。"
echo "查看日志：journalctl -u zywkx -n 50 --no-pager"
