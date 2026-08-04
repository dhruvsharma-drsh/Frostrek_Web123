#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════════════════
# Frosty-Saas — First-time setup on a FRESH Ubuntu EC2 instance
# Domain: frostyagent.com
# ═══════════════════════════════════════════════════════════════════════════════
#
# Usage:
#   chmod +x scripts/setup-server.sh
#   sudo ./scripts/setup-server.sh
#
# Prerequisites:
#   - Fresh Ubuntu 22.04/24.04 EC2 instance
#   - SSH access as ubuntu user
#   - Elastic IP attached
#   - Security group allows ports: 22, 80, 443
#   - DNS A record for frostyagent.com → Elastic IP (do this BEFORE running)
#
set -euo pipefail

echo "═══════════════════════════════════════════════════════════════"
echo "  Frosty-Saas · Fresh EC2 Setup (frostyagent.com)"
echo "═══════════════════════════════════════════════════════════════"

# ── 1. System updates ──
echo ""
echo "▸ Step 1/6: System update..."
apt-get update -y
apt-get upgrade -y

# ── 2. Install Docker ──
echo ""
echo "▸ Step 2/6: Installing Docker..."
if ! command -v docker &>/dev/null; then
  apt-get install -y ca-certificates curl gnupg lsb-release
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg | gpg --dearmor -o /etc/apt/keyrings/docker.gpg
  chmod a+r /etc/apt/keyrings/docker.gpg
  echo \
    "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu \
    $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | tee /etc/apt/sources.list.d/docker.list > /dev/null
  apt-get update -y
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  usermod -aG docker ubuntu
  echo "  Docker installed: $(docker --version)"
else
  echo "  Docker already installed: $(docker --version)"
fi

# ── 3. Install Nginx ──
echo ""
echo "▸ Step 3/6: Installing Nginx..."
if ! command -v nginx &>/dev/null; then
  apt-get install -y nginx
  systemctl enable nginx
  systemctl start nginx
  echo "  Nginx installed: $(nginx -v 2>&1)"
else
  echo "  Nginx already installed: $(nginx -v 2>&1)"
fi

# ── 4. Install Certbot ──
echo ""
echo "▸ Step 4/6: Installing Certbot..."
if ! command -v certbot &>/dev/null; then
  apt-get install -y certbot python3-certbot-nginx
  echo "  Certbot installed: $(certbot --version 2>&1)"
else
  echo "  Certbot already installed: $(certbot --version 2>&1)"
fi

# ── 5. Install Git ──
echo ""
echo "▸ Step 5/6: Installing Git..."
if ! command -v git &>/dev/null; then
  apt-get install -y git
fi
echo "  Git: $(git --version)"

# ── 6. Create project directory ──
echo ""
echo "▸ Step 6/6: Creating project directory..."
PROJECT_DIR="/home/ubuntu/Frosty-Saas"
if [ ! -d "$PROJECT_DIR" ]; then
  echo "  → Clone your repo:"
  echo "    cd /home/ubuntu"
  echo "    git clone https://github.com/frostrek/Frosty-Saas.git"
  echo "    cd Frosty-Saas && git checkout production"
else
  echo "  Project directory exists: $PROJECT_DIR"
fi

echo ""
echo "═══════════════════════════════════════════════════════════════"
echo "  ✅ Server setup complete!"
echo ""
echo "  Next steps:"
echo "  1. Clone repo:  git clone <repo-url> ~/Frosty-Saas"
echo "  2. Checkout:    cd ~/Frosty-Saas && git checkout production"
echo "  3. Create .env: Copy .env files to backend/, frosty-langgraph/, frontend/"
echo "  4. Build:       docker compose up --build -d"
echo "  5. SSL:         sudo certbot --nginx -d frostyagent.com"
echo "  6. Deploy:      bash scripts/fix-production.sh"
echo "═══════════════════════════════════════════════════════════════"
