---
name: pr-crm-workflow
description: >-
  215lab PR CRM（EspoCRM / pr-agent MCP）端到端 PR 作业规范与工具流。当用户提到 PR CRM、
  网红/博主/KOL/媒体查重与建档入库、外联风控避雷、建联跟进、每日未读与待跟进巡检、PR 日报、
  备料送审与待人工放行清单、甲方审核结果与需补充资料复审、样机寄送与物流信息、或登记已上线
  报道/评测成果时使用。Also use when onboarding influencers/creators/media, running
  deduplication and outreach risk checks, logging outreach progress, preparing
  client-review packages, checking client approval results or revision requests,
  generating daily PR digests, updating sample shipping details, or recording
  published coverage in the 215lab EspoCRM PR system.
---

# 215lab PR CRM 标准作业 Skill

本 Skill 沉淀 215lab PR 团队「**AI 备料与跟进 90% + 人工关键拍板 10%**」的标准化工作流，适用于任何支持 MCP 或终端命令的 AI Agent。

## 一、工具路由（远程 MCP 优先，纯文档零依赖）

1. **默认使用远程 `pr-agent` MCP 工具**（团队零安装接入点：`https://pr.215lab.com/mcp`，支持 Antigravity / Codex / Claude Code / Cursor）：
   `list_projects`、`get_project_rulebook`、`dedupe_media`、`upsert_media_and_contact`、`add_media_to_project`、`update_project_media`、`submit_for_review`、`record_brand_decision`、`list_project_media`、`list_data_gaps`、`list_due_followups`、`record_coverage`、`post_stream_note`。
   - 本 Skill 仅通过上述 13 个 MCP 工具即可跑通完整 6 步工作流，**无需在本地安装任何脚本或克隆仓库**。
2. **备选：若当前会话未挂载 MCP、且本地装有 `prcrm` CLI**，可退回 CLI：
   ```sh
   prcrm <subcommand> [--json]
   # 若未安装到 PATH，可在仓库根目录使用 ./bin/prcrm
   ```
   - 首次执行前可运行 `prcrm doctor` 检查连接与 API Key（支持 `ESPOCRM_API_KEY` 环境变量、`.local/prcrm.env` 或 `~/.config/prcrm/config.env`）；日常更新运行 `prcrm upgrade`。
   - 完整枚举字典、社媒链接规范与 CLI 备选参数见 [references/cli-and-fields.md](./references/cli-and-fields.md)。

---

## 二、6 条铁律（不可违反）

1. **先查重与风控，再写入**：新建/更新任何网红或媒体前，必须先跑 `dedupe_media`（或 `bin/prcrm onboard-creator` 内置查重）。若 `outreach_blocked=true`（停刊、明确拒收主动 PR、联系人禁联/退订/硬退信），**立即停止并向人汇报，绝不强行建联或入库**；仅命中 `name_fuzzy`/`alias_fuzzy` 模糊候选时先请人工确认。
2. **外部抓取信息先核实再使用**：通过爬虫/外部渠道扒取的媒体指标、邮箱、编辑职位或擅长领域（Beats），在用于正式外联发信或送审前，**必须提醒并确认信息准确无误**，严禁将未核实的抓取结果当成已验证事实发给甲方。
3. **社媒网红必须填「频道主页」**：YouTube / TikTok / Instagram / X / Bilibili / 小红书等纯社媒创作者，必须传频道/账号主页链接（如 `https://www.youtube.com/@handle`、`https://www.tiktok.com/@handle`），**严禁传裸平台域名或单视频链接（如 `watch?v=...`）**。
4. **送审必填 3 件套 + 商业条款完整**：准备给甲方审核前，必须填齐 `review_materials_url`（可访问 HTTP/HTTPS 链接）、`review_format`（具体交付形式）、`review_brief`（推荐理由与沟通意向）。付费或混合合作必须同时补齐 `cooperation_mode`、`quoted_fee`、`fee_currency` 和 `deliverables`。若项目付费政策为 `优先免费（付费可人工复核谈免）`，遇到对方报价应优先提示人工评估能否谈成免费。
5. **送审与审核结论必须走正式留痕工具**：提交甲方审核统一使用 `submit_for_review`（自动创建正式送审批次并同步至甲方审核门户）；将线下/飞书/邮件已确认的甲方审核结论回写 CRM 时，统一使用 `record_brand_decision` 并写清 `reason`（说明确认来源/依据）与 `decided_by`，严禁在无甲方确认依据时自行编造通过结论。
6. **复审补料必须写清对照说明**：处理甲方退回的「需补充资料」时，补完字段的同时必须填写 `review_revision_note`（本次补料/修订说明），方便甲方在门户复审卡片上直接对照核验。

---

## 三、标准 6 步工作流 SOP

### 步骤 1：找网红 / 媒体与编辑 → 查重入库并挂进项目
1. 先用 `list_projects` + `get_project_rulebook` 核对项目起止时间、竞品对标资料（`competitor_brands`、`competitor_products`）、众筹链接（`crowdfunding_url`）以及目标市场/付费/留样政策；**项目中的 AI 约束门槛字段可能留空，留空即代表无硬性限制**。
2. 匹配编辑时注意区分联系人类型（个人编辑 vs 编辑部门名称）、职位角色（`editorial_role`，如 `Editor` / `Freelancer`）与擅长领域（`beats`），并注意编辑可能在多家媒体供稿。
2. 对每位候选网红执行入库（CLI 一步完成，MCP 按 `dedupe_media` → `upsert_media_and_contact` → `add_media_to_project`）：
   ```sh
   bin/prcrm onboard-creator \
     --project <PROJECT_ID> \
     --name "<网红名>" \
     --website "https://www.youtube.com/@handle" \
     --email "creator@example.com" \
     --platform YouTube --followers 120000 --avg-views 25000 \
     --market DE --languages 德语 --audience "科技与家庭评测受众"
   ```
   - 如有模糊重复风险，CLI 返回退出码 `3` 并列出候选，先与人工确认再决定是否传 `--force-fuzzy`。

### 步骤 2：邮件建联与沟通沉淀
- 通过已接入 CRM 的 Zoho 邮箱发信与收信时，系统会自动把邮件挂到对应项目媒体并推进 `01 候选媒体 → 02 等待回复 → 03 沟通中`。
- 若通过外部渠道（私信/其他邮箱）沟通，使用 `update_project_media` 更新 `current_stage`、`next_follow_up`、`next_action`，并用 `post_stream_note` 记下沟通摘要与来源。

### 步骤 3：聊出合作意向 → 备齐「送审包」
将筛选出可提交甲方审核的网红一次性写齐送审资料并推进到 `04 登记与审核`：
```sh
bin/prcrm prep-review <PROJECT_MEDIA_ID> \
  --url "https://www.youtube.com/@handle" \
  --format "YouTube 1 条 8-10 分钟深度开箱评测 + 描述栏挂链" \
  --brief "德语区头部科技博主，近 5 条同类产品均播 3.2 万，已确认愿意配合 12 月发布窗口。" \
  --mode "付费合作" --fee 1200 --currency EUR --deliverables "1 条长视频 + 置顶评论"
```

### 步骤 4：提交甲方审核 & 同步已确认结论
- 备齐送审包后，可直接调用 `submit_for_review(project_media_ids=[...])` 批量提交甲方审核（自动创建正式送审批次并置为 `审核中`，立即出现在甲方审核门户），或先输出汇总表给用户过目再提交。
- 若甲方已在飞书/邮件/外部意向表给出明确结论，可直接调用 `record_brand_decision(project_media_id=..., decision="已通过|需补充资料|待定|未通过", reason="注明来源与依据", decided_by=...)` 同步入库；标记 `已通过` 后即可继续调用 `update_project_media` 推进至 `06 已确认合作` / 寄样 / 上线。

### 步骤 5：巡检甲方审核结论 & 处理「需补充资料」
随时运行 `bin/prcrm digest --project <PROJECT_ID>`（或组合调用 `list_project_media`）汇报今日关键队列：
- **甲方退回 `需补充资料`**：按 `review_decision_reason` 补齐资料后，再次运行 `bin/prcrm prep-review <ID> ... --revision-note "已补充…"`，提示用户在 CRM 重新提交。
- **甲方 `已通过`**：进入 `05 合作条件确认`，跟网红核实样机 SKU、收件人、收件地址与发布窗口。

### 步骤 6：寄样推进与上线成果登记
1. 拿到收件信息后，用 `bin/prcrm update <ID> --stage "06 已确认合作" --sample-sku "..." --recipient "..." --address "..."` 写入，提醒用户从项目页「复制发仓库话术」发给仓库（仓库使用权限隔离的专用链接回填运单号）。
2. 内容上线且阶段推进到 `09 已上线` / `已发布` 后，用 `bin/prcrm coverage <ID> --name "..." --url "..." --date YYYY-MM-DD --views ... --data-nature 后台实测` 登记成果，甲方门户会自动展示。

---

## 四、标准输出模板（汇报给人工过目）

完成备料或巡检后，优先按以下简洁结构输出：

```markdown
### 本批已备齐、待你批量送审（共 N 家）
| 项目媒体 ID | 网红 / 媒体 | 平台与体量 | 合作模式 & 报价 | 拟定合作形式 | 推荐要点 |
| --- | --- | --- | --- | --- | --- |
| ... | ... | ... | ... | ... | ... |

下一步：在 EspoCRM「项目媒体」筛选 `04 登记与审核` → 勾选上述记录 →「操作 → 批量提交甲方审核」，再从项目页「复制发甲方话术」发给甲方。
```
