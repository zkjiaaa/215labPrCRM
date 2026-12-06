# PR Agent MCP

适用于本项目 EspoCRM 10.1.4 / PHP 8.3。服务端只使用 Python 3.9+ 标准库，无需 pip。所有新增代码位于 `mcp/`。

## 配置 API 用户

从仓库根目录执行（在目标容器内运行 PHP，脚本不需要安装成 Espo 扩展）：

```sh
docker compose cp mcp/provision_agent_user.php espocrm:/tmp/provision_agent_user.php
docker compose exec -T --user www-data espocrm php /tmp/provision_agent_user.php
# 需要换钥时再执行；旧钥将失效：
docker compose exec -T --user www-data espocrm php /tmp/provision_agent_user.php --rotate
```

默认安装根目录为 `/var/www/html`，其他安装使用 `ESPOCRM_ROOT` 指定。必须在 EspoCRM 已安装、迁移及 PrCore/PrReview 扩展已就绪后运行。成功时 stdout 只有一行 JSON：`userId`、`userName`、`roleId`、`apiKey`。错误写 stderr，退出码非零。将输出中的 Key 放入本机环境变量/客户端私有配置，不要提交或粘贴到共享日志。脚本不会写凭据文件。

重复执行会更新 `PR Agent` Role 并复用 `pr-agent` API 用户和已有 Key；首次或 `--rotate` 时使用 `random_bytes(32)` 生成 64 字符 hex Key。这个账户专供 Agent 使用：脚本会移除其其他角色和团队，避免叠加权限，关闭管理员标志并清理缓存。已有同名 Role 会被更新，请勿将它用于其他业务账户。

| Scope | create | read | edit | delete | stream |
|---|---|---|---|---|---|
| CPrProject | no | all | no | no | all |
| Account | yes | all | all | no | all |
| Contact | yes | all | all | no | no |
| CPrProjectMedia | yes | all | all | no | all |
| CPrCoverage | yes | all | all | no | all |
| Email | yes | all | own | no | no |
| Note | yes | all | own | no | no |
| CPrReviewSubmission | no | all | no | no | no |

其他已注册 ACL Scope 显式禁用。分配、用户访问、导出、批量更新等角色权限设为 `no`。项目媒体的 `cBrandDecision`、`cReviewStatus`、`cReviewSubmissionId`、`cReviewDecisionReason`、`cReviewDecisionAt`、`cReviewSubmittedAt` 禁止直接裸改，统一经由 `submit_for_review`（正式批量送审）和 `record_brand_decision`（记录已确认的甲方结论并同步 `CPrReviewSubmission` 留痕）操作。Email 权限供其他获授权集成使用，这 13 个工具没有发邮件功能。

## 启动与客户端配置

### 方式一：远程 Streamable HTTP MCP（推荐，团队零安装）

服务实现位于 `mcp/http_server.py`（同样仅用 Python 3.9+ 标准库，已纳入 `compose.yaml` 的 `mcp` 容器：容器内监听 `0.0.0.0:8091`，宿主机仅发布到 `127.0.0.1:8091`）：
- **无状态透传鉴权**：MCP 容器内不保存任何共享密钥，每次请求必须通过 `Authorization: Bearer <ESPOCRM_API_KEY>` 或 `X-Api-Key: <ESPOCRM_API_KEY>` 传入调用方密钥，并实时向 EspoCRM `GET /api/v1/App/user` 校验有效性与权限（密钥轮换或停用立即生效）。
- **协议与安全边界**：支持 `POST /mcp`（支持 `Content-Length` 与 `Transfer-Encoding: chunked`，通知返回 `202`，`GET/DELETE /mcp` 返回 `405`），内置 `Origin` 白名单校验（防 DNS Rebinding）与 8 MiB 包体上限；内部健康检查 `GET /mcp/health` 仅监听本机回环，不通过 Nginx 对公网暴露。
- **线上入口**：`https://pr.215lab.com/mcp`（Nginx 精确匹配 `location = /mcp` 与 `location = /mcp/` 并关闭 `proxy_buffering`）。

各 AI 客户端配置示例见根目录 [README.md](../README.md#一业务同事--ai-agent-零安装接入推荐远程-mcp--纯文档-skill)。

### 方式二：本地 stdio 模式（开发 / 离线备选）

```sh
export ESPOCRM_URL='http://127.0.0.1:8090'
# 交互式输入，避免在 shell history 中留下真实 Key：
read -r -s ESPOCRM_API_KEY
export ESPOCRM_API_KEY
python3 -B /path/to/215labPrCRM/mcp/server.py
```

stdio 服务会等待客户端输入，不能把它当作 HTTP 端口访问。`ESPOCRM_URL` 默认 `http://127.0.0.1:8090`，可以带 Espo 安装子路径，末尾不带 `/api/v1`；服务自动追加。`ESPOCRM_API_KEY` 必填（初始化、工具列表和 ping 无需 Key）。远程部署使用 HTTPS。服务不跟随重定向，单次 HTTP 超时 30 秒。

Codex CLI 可使用本地 `codex mcp add --help` 已核实的形式注册（只写客户端配置，不在仓库写入 Key）：

```sh
codex mcp add pr-agent --env ESPOCRM_URL=http://127.0.0.1:8090 -- python3 -B /path/to/215labPrCRM/mcp/server.py
```

对应 `~/.codex/config.toml` 示例，Key 由启动 Codex 的父进程环境传入：

```toml
[mcp_servers.pr-agent]
command = "python3"
args = ["-B", "/path/to/215labPrCRM/mcp/server.py"]
env_vars = ["ESPOCRM_API_KEY"]

[mcp_servers.pr-agent.env]
ESPOCRM_URL = "http://127.0.0.1:8090"
```

Antigravity：在 MCP Servers 管理界面打开原始配置，将以下对象合并到用户的 `mcp_config.json`（常见位置 `~/.gemini/antigravity/mcp_config.json`）。Claude Desktop：合并到 macOS 的 `~/Library/Application Support/Claude/claude_desktop_config.json`。重启/刷新 MCP 连接后应出现 11 个工具。GUI 进程通常不继承终端环境，下面的占位值须在本机私有配置中替换，JSON 不会展开 `${ESPOCRM_API_KEY}`：

```json
{
  "mcpServers": {
    "pr-agent": {
      "command": "/usr/bin/python3",
      "args": ["-B", "/path/to/215labPrCRM/mcp/server.py"],
      "env": {
        "ESPOCRM_URL": "http://127.0.0.1:8090",
        "ESPOCRM_API_KEY": "REPLACE_LOCALLY_WITH_PROVISIONED_KEY"
      }
    }
  }
}
```

使用你本机 Python 3.9+ 的绝对路径。配置文件存放位置和管理菜单可能随客户端版本变化；本次环境无法启动 ego lite，未在线核验 GUI 路径或 Codex TOML 配置。参考入口：[Codex MCP](https://developers.openai.com/codex/mcp/)、[Claude Desktop MCP](https://modelcontextprotocol.io/quickstart/user)、[Antigravity MCP](https://antigravity.google/docs/mcp)。

## 协议与通用参数

支持 JSON-RPC 2.0：`initialize`、`notifications/initialized`、`ping`、`tools/list`、`tools/call`。默认协商 `2024-11-05`，亦接受 `2025-03-26`、`2025-06-18`、`2025-11-25`。未实现其他 MCP 能力；服务只声明 tools。

兼容换行分隔 JSON（NDJSON）及 `Content-Length: <UTF-8 字节数>\r\n\r\n<body>`，逐消息按请求格式回复；通知不回复。单消息最多 8 MiB，损坏的帧会在 stderr 说明原因并退出，客户端需重启连接。stdout 只写 MCP；业务错误返回 `isError=true` 的文本内容，协议错误使用 JSON-RPC error。

所有输入字段采用 **snake_case 语义名**，未知字段、原始 `cLark*`/`c*` 名、审核只读字段均拒绝。`tools/list` 返回完整参数 Schema，嵌套对象禁止额外属性；枚举沿用 CRM 中文或英文选项原值。数字禁止负值（指标/金额）和 NaN；bool 必须是真正的 JSON boolean。ID 只允许字母、数字、下划线和连字符。

日期用 `YYYY-MM-DD`；datetime 用 ISO 8601（建议带时区）或 Espo UTC `YYYY-MM-DD HH:MM:SS`，写入时转换为 UTC。无时区的 datetime 按 UTC。返回 datetime 保留 CRM 的 UTC 表示。只输出已知语义字段，隐藏迁移快照及未知历史字段。

例如：

```json
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"update_project_media","arguments":{"project_media_id":"RECORD_ID","fields":{"waiting_on":"媒体回复","next_action":"确认 SKU","next_follow_up":"2026-11-26T09:00:00+08:00","data_gaps":["缺SKU确认"]}}}}
```

## 全部 13 个工具

`?` 表示可选；未列为可选的参数必填。输出为 MCP text 内容内的 JSON。

| 工具 | 参数 | 结果/行为 |
|---|---|---|
| `list_projects` | 无 | 全部项目：`id/name/status/brand/target_markets/target_count/description/rulebook_summary` 以及已设置规则字段 |
| `get_project_rulebook` | `project_id` | 项目完整规则，见下文 |
| `dedupe_media` | `domain?`, `website?`, `name?`, `emails?: string[]`, `project_id?` | 至少一个有效识别线索；返回 `normalized_domain/matches/groups/contacts/risks/outreach_blocked/existing_project_media` |
| `upsert_media_and_contact` | `media: object`, `contact?: object` | 按规范化域名/社媒创作者句柄创建或更新 Account；联系人按邮箱去重，返回 `media/contact` |
| `add_media_to_project` | `project_id`, `media_id`, `fields?: object` | 创建 CPrProjectMedia，自动设置关系及缺省名称；保留后端重复/禁发门禁 |
| `update_project_media` | `project_media_id`, `fields: object` | 更新非空的项目媒体字段（含送审资料与复审补料说明），不允许裸改审核结果字段 |
| `submit_for_review` | `project_media_ids: string[]` | 批量将已备齐资料的项目媒体正式提交甲方审核（生成送审批次并同步至甲方审核门户） |
| `record_brand_decision` | `project_media_id`, `decision`, `reason?`, `decided_by?` | 记录已确认的甲方审核结论（`已通过/需补充资料/待定/未通过`），同步送审历史并推进阶段 |
| `list_project_media` | `project_id?`, `current_stage?`, `stages?`, `brand_decision?`, `review_status?`, `cooperation_mode?`, `ready_for_review?`, `search?`, `limit?` | 按阶段、甲方审核结论、送审准备度或关键词查询项目媒体，附媒体主页与体量指标 |
| `list_data_gaps` | `project_id?` | 资料缺口非空记录，含 `data_gaps/current_stage/media_website/next_action` |
| `list_due_followups` | `project_id?`, `due_before?: datetime` | 默认截止当前 UTC；包括所有未读回复，未读优先，然后按跟进时间升序 |
| `record_coverage` | `project_media_id`, `coverage: object` | 校验已上线，自动设置 project/media/project_media 关联；每次调用新建成果 |
| `post_stream_note` | `entity_type`, `entity_id`, `text`, `source` | 类型仅 `CPrProject/CPrProjectMedia/Account`；创建 Note Post，附 `[PR Agent \| source: …]` 来源说明 |

### 项目规则输出

`status/brand/target_markets/target_count` 对应既有项目字段；`allowed_channels/blocked_channels/min_monthly_visits/min_followers/min_avg_views/paid_policy/default_sample_policy/sender_email/sender_name/product_sku_catalog/fact_sheet_url/rulebook_summary` 对应执行规则。未设置或被 ACL 隐藏的字段可能不出现在返回值，不能据此推断无限制；需人工补齐规则。

### 去重和三层风控

域名归一化移除协议、路径、端口、尾点和单个 `www.`，转小写及 IDNA；保留子域，拒绝凭据、非 HTTP(S)、空格和无效主机。对 YouTube / Instagram / TikTok / X(Twitter) / Twitch / Facebook / Bilibili / 小红书 / LinkedIn / Medium / Linktree / Spotify / Apple Podcasts / Reddit 等创作者平台，会提取并保留创作者频道/账号路径（如 `youtube.com/@handle`、`instagram.com/username`、`tiktok.com/@handle`、`x.com/handle`），避免同平台不同网红碰撞；仅提供裸平台域名或单视频链接会被拒绝。`domain` 与 `website` 同时给定时必须指向同一规范键。

全量分页扫描可见 Account/Contact/项目媒体，域名精确命中 `normalized_domain`；别名用包含匹配，名称用包含或相似度 >= 0.75。`matches[].reasons` 标明 `exact_domain/alias_fuzzy/name_fuzzy/contact_account`。模糊命中只作候选，不会自动合并。邮箱大小写不敏感，检查主邮箱和 `emailAddressData` 中的附加邮箱；若列表未携带附加邮箱数据，会逐条读取联系人详情再判断；也检查候选媒体/集团的关联联系人。

沿 `parent_id` 遍历集团/MCN，检测循环。`risks[].layer` 区分 `media/group/contact`：媒体和集团的 `停刊` / `明确拒收主动PR`、联系人 `do_not_contact`、退订拒联、硬退信和入口无效均标记风险。任一风险使 `outreach_blocked=true`。`仅限合作邀请` 等需结合项目规则判断。禁止对模糊候选自行发信。

这是检查工具；加入项目和更新执行状态始终调用后端 API，不绕过 PrCore Hooks。当前后端门禁直接检查媒体本身；集团/联系人层风险由 Agent 在推进前执行 `dedupe_media` 并遵守。扫描任何一页失败会整体报错，不返回“未发现重复”的不完整结论。

### media 可写字段

`media.name` 必填，并且 `website` 或 `normalized_domain` 至少一个必填。`parent_id` 关联现有集团 Account。网站可以为裸域名或 HTTP(S) URL。

| 分类 | 字段（类型） |
|---|---|
| 基础资料 | `name/website/description/parent_id/normalized_domain/alias_domains/entity_type/outreach_policy/media_status/profile_status`（string） |
| 画像 | `market/languages/media_types`（string[]），`content_focus/audience`（string） |
| 流量 | `monthly_visits`（number），`traffic_metric_type/traffic_scope/traffic_period/traffic_source_type`（string） |
| 社媒 | `primary_platform`（string），`follower_count/avg_views`（integer），`last_active_date`（date） |
| 来源 | `source_notes`（string），`last_verified_at`（datetime） |

默认只修改传入的字段。`normalized_domain` 会重新归一化，必须与网站一致。已有多个相同规范域名或多个同邮箱联系人时停止写入并提示修复。未为 Account 增加数据库唯一约束，因此跨 MCP 进程并发首次创建仍可能竞争；同域名写入应串行，并在重试前去重。媒体保存后联系人保存失败会明确提示已保存的媒体 ID，重试会复用它。

### contact 可写字段

`contact.email` 必填，创建时缺少 `last_name` 会以邮箱作后备姓名。支持 `first_name/last_name/editorial_beat/description/social_media/contact_preferences/preferred_channel/relationship_temperature/phone/source_email_notes/profile_url`（string）、`last_verified_at`（datetime）、`contact_reachability`（enum）、`do_not_contact`（boolean）。关联当前媒体的 `account_id` 由服务自动写入。已有联系人主所属媒体不同会停止，避免静默转移联系人。返回的 `email_addresses` 使用 `email/primary/opted_out/invalid` 语义键。

### 项目媒体 fields 可写字段

`add_media_to_project` 与 `update_project_media` 共用下面的完整白名单。具体枚举和长度约束见 `tools/list`。

| 分类 | 字段 |
|---|---|
| 文本/阶段 | `name/description/current_stage/waiting_on/next_action/sample_status/publication_status`（string） |
| 外联 | `next_follow_up`（datetime 或 null，可清除），`first_contact_date/last_contact_date`（datetime），`follow_up_count`（integer），`delivery_issue`（enum），`has_unread_reply`（boolean） |
| 缺口与复议 | `data_gaps`（string[]，空数组清除），`reconsideration_status`（enum），`project_exclusion_reason`（string） |
| 合作计数 | `cooperation_mode`（enum），`confirmed_at`（datetime），`count_in_cooperation`（boolean）；进入确认合作阶段时后端还会自动计数 |
| 选媒 | `competitor_coverage/legacy_media_tier`（string），`reference_cooperation_modes`（string[]） |
| 样机/物流 | `sample_sku/sample_retention/shipping_recipient/shipping_address/shipping_carrier/tracking_numbers/expected_publish_window`（string），`shipped_at/delivered_at/embargo_date`（date） |
| 付费 | `quoted_fee/approved_budget`（number），`fee_currency/deliverables/usage_rights/exclusivity_terms/payment_status`（string） |
| 联盟 | `affiliate_platform/affiliate_account_id/commission_rate/promo_code/tracking_url`（string），`promo_code_expires_at`（date） |
| 审核准备资料 | `review_materials_url/review_format/review_brief/review_revision_note`（string）；只写送审与复审补料资料，不产生审核结论 |

只读结果为 `brand_decision/review_status/review_submission_id/review_decision_reason/review_decision_at/review_submitted_at`，任何写入都拒绝。修改复议状态不会自动发起正式审核。

### coverage 可写字段

`coverage.name`、`coverage.coverage_url`、`coverage.published_on` 必填；发布时间可为 date（UTC 零点）或 datetime。项目媒体必须为 `current_stage="09 已上线"` 或 `publication_status="已发布"`，且存在项目/媒体关系。

可选 `description/content_type/sentiment/data_nature/metric_period/notes/data_source`（string）、`cooperation_types/pitch_angles`（string[]）、`estimated_views/actual_reads/actual_views/engagement/referral_visits/quality_score/actual_cost/conversions`（非负 number）、`contains_product_link/brand_in_title/contains_key_messages`（boolean）。数据口径使用 `data_nature`（媒体自报/后台实测/第三方估算/未注明）并用 `data_source/metric_period` 记录来源和周期。

成果创建和审计备注是追加操作；网络断线后应先核对 CRM 是否已保存，避免直接重试造成重复。

## 验证

从仓库根目录运行：

```sh
python3 -m unittest discover -s mcp -p "test_*.py" -v
```

测试使用 unittest、进程内 mock HTTP handler 和 urllib 的实际请求构造，不连接 Docker、不依赖外网。覆盖字段映射、Schema 校验、域名归一化、分页、三层禁发、幂等更新、后端门禁错误、自动关系、两种传输、Unicode 字节长度、初始化/通知/工具全流程、子进程纯协议 stdout 及边界错误。PHP 脚本需外部在目标 EspoCRM 容器内验证，再执行真实 REST 联调。
