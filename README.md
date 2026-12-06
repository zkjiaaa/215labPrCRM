# 215lab PR CRM

基于 EspoCRM 10.1.4 的 PR 媒体与网红协作管理系统，包含：
- **PR Core 扩展**（`core/`）：公共媒体库、社媒创作者句柄去重（YouTube / TikTok / Instagram / X / Bilibili / 小红书等）、项目规则、邮件防撞同步、通知中心。
- **PR Review 扩展**（`review/`）：免登录甲方审核门户（快捷拍板 / 付费二次确认 / 8 秒撤销 / 对比表格与抽屉 / 筛选排序 / 复制审核摘要）、权限隔离的仓库寄样工作台（行内回车连填运单 + 快递追踪外链）、CRM 批量送审。
- **AI Agent CLI + MCP + Skill**（`bin/prcrm`、`mcp/`、`.agents/skills/pr-crm-workflow/`）：零依赖命令行工具、11 个 MCP 工具与完整业务作业规范 Skill。

---

## 一、业务同事 / AI Agent 零安装接入（推荐：一句话让 AI 自动安装）

服务端已内置无状态 **Streamable HTTP MCP**（`mcp/http_server.py`），线上地址为 `https://pr.215lab.com/mcp`。业务同事**无需克隆仓库、无需装 Git/Python、无需找管理员要 Key**——登录 CRM 后点击顶栏右上角 **「接入 AI」→「一键生成我的 API Key」→「一键复制发给 AI」**，把自动拼好的这句话粘贴发给 AI 助手即可：

> 帮我接入 215lab PR CRM 的远程 MCP 服务：传输协议 Streamable HTTP，地址 `https://pr.215lab.com/mcp`，服务名 `pr-agent`，请求头 `Authorization: Bearer <你的API_KEY>`；同时运行 `npx skills add zkjiaaa/215labPrCRM --skill pr-crm-workflow` 安装业务规范 Skill。配置完成后，请调用 `list_projects` 工具帮我验证连接是否成功并回报结果。

### 手动配置参考（开发者 / 受限环境）

- **Antigravity**（`~/.gemini/antigravity/mcp_config.json`）：
  ```json
  {
    "mcpServers": {
      "pr-agent": {
        "serverUrl": "https://pr.215lab.com/mcp",
        "headers": {
          "Authorization": "Bearer REPLACE_WITH_YOUR_PR_AGENT_API_KEY"
        }
      }
    }
  }
  ```
- **Codex CLI**（`~/.codex/config.toml`，Key 通过本机环境变量 `ESPOCRM_API_KEY` 传入）：
  ```toml
  [mcp_servers.pr-agent]
  url = "https://pr.215lab.com/mcp"
  bearer_token_env_var = "ESPOCRM_API_KEY"
  ```
- **Claude Code**：
  ```sh
  claude mcp add --transport http pr-agent https://pr.215lab.com/mcp \
    --header "Authorization: Bearer REPLACE_WITH_YOUR_PR_AGENT_API_KEY"
  ```
- **Cursor**（`~/.cursor/mcp.json`）：
  ```json
  {
    "mcpServers": {
      "pr-agent": {
        "type": "streamable-http",
        "url": "https://pr.215lab.com/mcp",
        "headers": {
          "Authorization": "Bearer REPLACE_WITH_YOUR_PR_AGENT_API_KEY"
        }
      }
    }
  }
  ```

### 2. 安装纯文档 Skill（教 AI 按 215lab PR SOP 作业）

```sh
npx skills add zkjiaaa/215labPrCRM --skill pr-crm-workflow
```

> 即使尚未安装本地 Skill，连接远程 MCP 时的 `initialize` 握手也会自动下发 215lab PR 核心护栏规则；安装 `pr-crm-workflow` Skill 后可获得完整 6 步 SOP 与待人工放行汇报模板。

---

## 二、可选：本地 `prcrm` 命令行工具（终端批处理 / 日报）

如果需要在终端直接运行 `prcrm digest` 等离线命令，可使用精简客户端安装脚本：

```sh
curl -fsSL https://raw.githubusercontent.com/zkjiaaa/215labPrCRM/main/scripts/install-client.sh | bash
```

或者通过 git 稀疏克隆安装：

```sh
git clone --depth 1 --filter=blob:none --sparse https://github.com/zkjiaaa/215labPrCRM.git ~/.215lab-prcrm \
  && git -C ~/.215lab-prcrm sparse-checkout set bin mcp .agents/skills/pr-crm-workflow scripts \
  && ~/.215lab-prcrm/scripts/install-client.sh
```

配置 `~/.config/prcrm/config.env`（`ESPOCRM_URL=https://pr.215lab.com` 与 `ESPOCRM_API_KEY`）后，运行 `prcrm doctor` 验收；日常更新运行 `prcrm upgrade`。详细 MCP 协议与本地 stdio 备选方案见 [mcp/README.md](mcp/README.md)。

---

## 三、服务端构建与测试（管理员）

```sh
# 1. 运行全部离线测试
python3 -m unittest discover -s mcp -p "test_*.py" -v
node --test review/tests/portal.test.cjs
node --test core/tests/*.test.cjs

# 2. 打包与校验 EspoCRM 扩展
python3 core/build.py && python3 core/verify.py
python3 review/build.py
```

详细文档：
- PR Core 扩展说明：[core/README.md](core/README.md)
- PR Agent MCP 接入说明：[mcp/README.md](mcp/README.md)
- 邮件配置说明：[scripts/README.md](scripts/README.md)
- 业务术语表：[GLOSSARY.md](GLOSSARY.md)
