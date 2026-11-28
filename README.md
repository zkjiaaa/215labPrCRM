# 215lab PR CRM

基于 EspoCRM 10.1.4 的 PR 媒体与网红协作管理系统，包含：
- **PR Core 扩展**（`core/`）：公共媒体库、社媒创作者句柄去重（YouTube / TikTok / Instagram / X / Bilibili / 小红书等）、项目规则、邮件防撞同步、通知中心。
- **PR Review 扩展**（`review/`）：免登录甲方审核门户（快捷拍板 / 付费二次确认 / 8 秒撤销 / 对比表格与抽屉 / 筛选排序 / 复制审核摘要）、权限隔离的仓库寄样工作台（行内回车连填运单 + 快递追踪外链）、CRM 批量送审。
- **AI Agent CLI + MCP + Skill**（`bin/prcrm`、`mcp/`、`.agents/skills/pr-crm-workflow/`）：零依赖命令行工具、11 个 MCP 工具与完整业务作业规范 Skill。

---

## 一、业务同事 / AI Agent 极速安装（仅拉取 CLI + MCP + Skill，约 100KB）

无需拉取 Docker 配置和服务端扩展包，一行命令即可装好 `prcrm` 命令与 `pr-crm-workflow` Skill：

```sh
curl -fsSL https://raw.githubusercontent.com/zkjiaaa/215labPrCRM/main/scripts/install-client.sh | bash
```

或者通过 git 稀疏克隆安装：

```sh
git clone --depth 1 --filter=blob:none --sparse https://github.com/zkjiaaa/215labPrCRM.git ~/.215lab-prcrm \
  && git -C ~/.215lab-prcrm sparse-checkout set bin mcp .agents/skills/pr-crm-workflow scripts/install-client.sh \
  && ~/.215lab-prcrm/scripts/install-client.sh
```

### 配置连接与日常使用

1. 编辑 `~/.config/prcrm/config.env`（安装脚本自动生成，权限 `600`），填入 CRM 地址和管理员分配的 `ESPOCRM_API_KEY`；
2. 验收连接：
   ```sh
   prcrm doctor
   ```
3. 常用命令：
   ```sh
   prcrm projects                        # 查看项目列表
   prcrm digest                          # 1 秒生成项目执行简报
   prcrm list --ready                    # 查看已备齐、待人工批量送审的网红
   prcrm list --decision 需补充资料       # 查看甲方退回需补资料清单
   prcrm onboard-creator --help          # 一键查重风控 + 建档网红 + 入项目
   prcrm prep-review --help              # 一键备齐送审包（含复审补料说明）
   ```
4. **日常一键更新 CLI、MCP 与 Skill**：
   ```sh
   prcrm upgrade
   ```

如需将 MCP Server 接入 Antigravity / Codex / Claude Desktop，详见 [mcp/README.md](mcp/README.md)。

---

## 二、服务端构建与测试（管理员）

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
