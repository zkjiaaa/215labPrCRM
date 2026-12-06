#!/usr/bin/env bash
set -euo pipefail

# One-line client installer for 215lab PR CRM CLI (prcrm) + pr-crm-workflow Skill.
# Works both when run from an existing checkout or via:
#   curl -fsSL https://raw.githubusercontent.com/<OWNER>/<REPO>/main/scripts/install-client.sh | bash

REPO_URL="${PRCRM_REPO_URL:-https://github.com/zkjiaaa/215labPrCRM.git}"
INSTALL_DIR="${PRCRM_HOME:-$HOME/.215lab-prcrm}"
BIN_DIR="${PRCRM_BIN_DIR:-$HOME/.local/bin}"
SKILLS_DIR="${PRCRM_SKILLS_DIR:-$HOME/.agents/skills}"
CONFIG_DIR="$HOME/.config/prcrm"
CONFIG_FILE="$CONFIG_DIR/config.env"

SCRIPT_SOURCE="${BASH_SOURCE[0]:-}"
if [[ -n "$SCRIPT_SOURCE" && -f "$SCRIPT_SOURCE" ]]; then
    LOCAL_REPO="$(cd "$(dirname "$SCRIPT_SOURCE")/.." && pwd)"
    if [[ -f "$LOCAL_REPO/bin/prcrm" && -f "$LOCAL_REPO/mcp/server.py" ]]; then
        INSTALL_DIR="$LOCAL_REPO"
    fi
fi

if [[ ! -f "$INSTALL_DIR/bin/prcrm" ]]; then
    echo ">>> 正在精简拉取 215lab PR CRM 客户端（仅 CLI / MCP / Skill）到 ${INSTALL_DIR} ..."
    git clone --depth 1 --filter=blob:none --sparse "$REPO_URL" "$INSTALL_DIR"
    git -C "$INSTALL_DIR" sparse-checkout set bin mcp .agents/skills/pr-crm-workflow scripts
else
    echo ">>> 检测到已有目录：${INSTALL_DIR}"
    if [[ -d "$INSTALL_DIR/.git" ]]; then
        git -C "$INSTALL_DIR" pull --ff-only || true
    fi
fi

chmod +x "$INSTALL_DIR/bin/prcrm"
mkdir -p "$BIN_DIR" "$SKILLS_DIR" "$CONFIG_DIR"

ln -sfn "$INSTALL_DIR/bin/prcrm" "$BIN_DIR/prcrm"
ln -sfn "$INSTALL_DIR/.agents/skills/pr-crm-workflow" "$SKILLS_DIR/pr-crm-workflow"

echo "[OK] CLI 已安装：${BIN_DIR}/prcrm -> ${INSTALL_DIR}/bin/prcrm"
echo "[OK] Skill 已安装：${SKILLS_DIR}/pr-crm-workflow"

if [[ ":$PATH:" != *":$BIN_DIR:"* ]]; then
    echo ""
    echo "[提示] ${BIN_DIR} 尚未在 PATH 中，请将下面一行加入 ~/.zshrc 或 ~/.bashrc："
    echo "  export PATH=\"${BIN_DIR}:\$PATH\""
fi

if [[ ! -f "$CONFIG_FILE" ]]; then
    cat > "$CONFIG_FILE" <<'EOF'
# 215lab PR CRM 客户端配置（仅本机保存，请勿上传）
ESPOCRM_URL=http://127.0.0.1:8090
ESPOCRM_API_KEY=REPLACE_WITH_YOUR_PR_AGENT_API_KEY
EOF
    chmod 600 "$CONFIG_FILE"
    echo ""
    echo "[下一步] 已生成配置模板：${CONFIG_FILE}（权限 600）"
    echo "  请将 ESPOCRM_URL 改为团队 CRM 地址、ESPOCRM_API_KEY 改为管理员分配的密钥，"
    echo "  然后运行：prcrm doctor"
else
    echo "[OK] 保留已有配置：${CONFIG_FILE}"
    "$BIN_DIR/prcrm" doctor || true
fi

echo ""
echo "日常更新只需运行：prcrm upgrade"
