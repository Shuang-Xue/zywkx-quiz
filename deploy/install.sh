#!/usr/bin/env bash
# 中医外科学 · 抽题练习 —— 自建服务一键安装脚本（Ubuntu / Debian）
# 用法（在仓库根目录）：
#   sudo bash deploy/install.sh
# 可选环境变量：
#   PORT=8080  COOKIE_SECURE=0  ADMIN_USER=admin  ADMIN_PASS=<留空自动生成随机密码>
#   TRUST_PROXY=0（挂 Nginx/反向代理后设为 1，让登录限速按真实客户端 IP 生效）
# 说明：默认监听 0.0.0.0:PORT（直接走 http://服务器公网IP:PORT/），
#      如需域名 + HTTPS，见 deploy/README.md 的 Nginx 部分。
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "请使用 root 运行：sudo bash deploy/install.sh"
  exit 1
fi

BASE="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${PORT:-8080}"
COOKIE_SECURE="${COOKIE_SECURE:-0}"
TRUST_PROXY="${TRUST_PROXY:-0}"
ADMIN_USER="${ADMIN_USER:-admin}"
ADMIN_PASS="${ADMIN_PASS:-}"
PY="$(command -v python3 || true)"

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
Environment=ZYWKX_TRUST_PROXY=$TRUST_PROXY
Environment=ZYWKX_ADMIN_USER=$ADMIN_USER
Environment=ZYWKX_ADMIN_PASS=$ADMIN_PASS

[Install]
WantedBy=multi-user.target
UNIT

systemctl daemon-reload
systemctl enable --now zywkx

echo "==> 完成"
echo "访问地址：http://<服务器公网IP>:$PORT/"
echo "管理后台：http://<服务器公网IP>:$PORT/admin.html"
if [ -n "$ADMIN_PASS" ] && [ "$ADMIN_PASS" != "admin123" ] && [ "$ADMIN_PASS" != "admin" ] && [ "$ADMIN_PASS" != "123456" ]; then
  echo "管理员账号：$ADMIN_USER（使用环境变量 ADMIN_PASS 指定的初始密码，首次登录后请在后台右上角「改密码」）"
else
  echo "管理员账号：$ADMIN_USER（未指定强密码，服务端已生成一次性随机初始密码）"
  echo "查看初始密码：journalctl -u zywkx -n 50 --no-pager"
fi
echo "数据库文件：$BASE/data/app.db（备份此文件即可）"
echo "记得在阿里云控制台「安全组 / 防火墙」放行 TCP $PORT 端口。"
echo "查看日志：journalctl -u zywkx -n 50 --no-pager"
