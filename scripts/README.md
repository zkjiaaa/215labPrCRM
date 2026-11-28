# PR 邮件初始化与 Zoho Mail 接入

适用于 EspoCRM 10.1.4 / PHP 8.3，先安装 `core/dist/215lab-pr-core-1.1.0.zip`。推荐首先运行 `./scripts/setup_zoho_mail.sh` 接入 Zoho，详见下方安全引导。下面命令在仓库根目录执行。脚本固定使用容器内 `/var/www/html/bootstrap.php`，以系统用户通过 ORM 保存，不需要复制整个仓库。

## 接入 Zoho Mail：推荐安全引导

在本地 zsh / bash 终端、仓库根目录直接运行（不要 `source`）：

```sh
./scripts/setup_zoho_mail.sh
```

回车使用默认值：邮箱 `pr@yourdomain.com`（请改为你的实际 Zoho 邮箱）、显示名 `PR Team`、最近 `5` 天 INBOX、IMAP `imappro.zoho.com:993`、SMTP `smtppro.zoho.com:465`。密码 / 应用专用密码隐藏输入，不进入命令历史、脚本文件或命令参数。启用双重验证或租户策略要求时使用应用专用密码。

引导自动复制 PHP 脚本到 `espocrm:/tmp/configure_zoho_mail.php`，以环境变量传入凭据，完成真实 IMAP / SMTP 测试后才保存配置。成功后询问是否立刻抓取一次 INBOX；选择是会用 `--fetch-now` 再次校验、幂等保存并抓取。退出、中断和失败均通过 trap 尝试删除容器临时脚本并 `unset ZOHO_PASSWORD`（若容器不可用，恢复后手动清理临时脚本）。不要开启 shell 调试跟踪；引导入口也会关闭 xtrace。密码在 EspoCRM 内由本站 Crypt 加密保存。

新账户使用所选补抓天数；已有账户默认保留 `fetchSince` 与 `fetchData`，引导不会重设日期。需要修改已有账户的起始日期时，使用下方手工方式，显式传日期或天数并加 `--update-fetch-since`。修改日期不回退已有抓取游标，因此不保证重拉已经越过游标的历史邮件。

### 手工环境变量方式

必填：`ZOHO_EMAIL`、`ZOHO_PASSWORD`、`ZOHO_SENDER_NAME`。下面示例兼容本地 zsh / bash；密码由隐藏输入读取，不要把密码字面量写进命令。先进入子 bash，退出时自动清理密码变量和容器临时文件：

```sh
bash
set +x
trap 'unset ZOHO_PASSWORD; docker compose exec -T espocrm rm -f /tmp/configure_zoho_mail.php >/dev/null 2>&1 || true' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
printf 'Zoho 邮箱: '; IFS= read -r ZOHO_EMAIL
printf '发件显示名: '; IFS= read -r ZOHO_SENDER_NAME
printf '密码 / 应用专用密码（隐藏输入）: '; IFS= read -r -s ZOHO_PASSWORD; printf '\n'
export ZOHO_EMAIL ZOHO_SENDER_NAME ZOHO_PASSWORD
export ZOHO_FETCH_DAYS=5
export ZOHO_IMAP_HOST=imappro.zoho.com:993
export ZOHO_SMTP_HOST=smtppro.zoho.com:465

docker compose cp scripts/configure_zoho_mail.php espocrm:/tmp/configure_zoho_mail.php
docker compose exec -T \
  -e ZOHO_EMAIL -e ZOHO_PASSWORD -e ZOHO_SENDER_NAME \
  -e ZOHO_FETCH_DAYS -e ZOHO_IMAP_HOST -e ZOHO_SMTP_HOST \
  espocrm php /tmp/configure_zoho_mail.php
# 确认上述命令成功后，退出子 shell 并清理：
exit
```

主机格式为 `hostname` 或 `hostname:port`，无 URL scheme，始终使用隐式 TLS（SSL）。不写端口时分别使用 993 / 465；根据实际 Zoho 数据中心及账户套餐调整，例如 `imappro.zoho.eu:993` / `smtppro.zoho.eu:465`。`-e` 后只写变量名，避免把密码放进进程参数。

| 环境变量 | 行为 |
| --- | --- |
| `ZOHO_FETCH_DAYS` | 整数 `0..14`，默认 `5`，按 UTC 日期计算 `gmdate('Y-m-d', strtotime("-{$days} days"))`；0 表示当天。传空值非法。 |
| `ZOHO_FETCH_SINCE` | 显式有效日期 `YYYY-MM-DD`，优先于 DAYS；拒绝未来日期，默认拒绝早于 UTC 当天 30 天前的日期。使用时额外传 `-e ZOHO_FETCH_SINCE`。 |
| `ZOHO_IMAP_HOST` / `ZOHO_SMTP_HOST` | 默认 `imappro.zoho.com:993` / `smtppro.zoho.com:465`。 |

以下参数加在 `php /tmp/configure_zoho_mail.php` 后：

| 参数 | 行为 |
| --- | --- |
| 无参数 | 写入前真实测试 IMAP 与 SMTP；失败时拒绝落库。 |
| `--test-only` | 仅测试连通性并打印 INBOX 核对及非 INBOX 排除结果，不写账户、团队或系统配置，不抓取。 |
| `--skip-test` | 仅用于测试/离线环境，跳过网络握手与目录核对，仍保存配置。不能证明凭据有效。 |
| `--fetch-now` | 测通、保存后调用原生 `GroupAccount\Service::fetch($id)`，输出本轮该账户关联 Email 净增数量。不发测试邮件。 |
| `--update-fetch-since` | 只有显式设置 DAYS 或 SINCE 时才更新已有账户日期；不清空或重置 `fetchData`。单独传此参数不会改日期。 |
| `--allow-older` | 放宽显式 SINCE 的 30 天限制，不放宽 DAYS 范围或未来日期限制。 |

`--test-only` 不可与 `--skip-test`、`--fetch-now` 组合；`--skip-test` 不可与 `--fetch-now` 组合。未知参数报错退出。缺少必填变量、天数/日期不合法时，在加载 EspoCRM 前非零退出。异常只显示固定阶段或 SMTP 数字错误码，不输出原始异常、服务器回复或认证信息。

例如，在同一已导出变量且尚未退出的手工子 shell 中，仅测试：

```sh
docker compose exec -T \
  -e ZOHO_EMAIL -e ZOHO_PASSWORD -e ZOHO_SENDER_NAME \
  -e ZOHO_IMAP_HOST -e ZOHO_SMTP_HOST \
  espocrm php /tmp/configure_zoho_mail.php --test-only
```

修改已有账户为最近 7 天并立即抓取，将主命令中的 `ZOHO_FETCH_DAYS` 设为 `7`，追加 `--update-fetch-since --fetch-now`。若指定日期，则导出 `ZOHO_FETCH_SINCE=2026-11-20`（替换为实际日期），额外传 `-e ZOHO_FETCH_SINCE` 与 `--update-fetch-since`；超过 30 天还需 `--allow-older`。即使两变量同时存在，DAYS 也必须合法。

### 连通性、团队权限与幂等行为

IMAP 使用 EspoCRM 原生 `GroupAccount\Service::testConnection()` 和 `getFolderList()`，确认存在 `INBOX`。输出非 INBOX 文件夹排除数量与最多 8 个名称示例（可能包含历史归档、Outbox、Drafts，具体以服务器实际目录为准）。`--test-only` 显示计划监控范围；实际保存成功后显示「已监控：INBOX」。SMTP 通过验证服务器证书的 TLS 连接依次执行 `EHLO`、`AUTH LOGIN`（必须返回 `235`）、`QUIT`，不执行 `MAIL FROM`、`RCPT TO` 或 `DATA`，不发送任何真实测试邮件。

按邮箱地址幂等创建/更新 **Group Email Account（InboundEmail）**，同时更新全站 SMTP 与默认发件人。所有运行均将监控范围收敛为 `['INBOX']`，排除历史目录；新账户同时强制保持抓取邮件未读、不保存发件到 Sent、不创建工单、不自动回复。已有账户保留名称、抓取游标及其他路由/行为设置，日期只按上述显式规则更新。更换邮箱地址会新建账户，不自动停用旧邮箱。请勿并发运行配置脚本。

幂等创建或复用名称精确匹配的 **PR 团队**，关联 `admin` 用户，将邮箱的 `teamId` 与 `teams` 关系绑定到该团队，设置 `addAllTeamUsers = true`、`smtpIsShared = true`，系统配置设置 `outboundEmailIsShared = true`。要给其他同事开放收件箱与共享发件能力，将其加入 PR 团队，并确认其角色具备 Email 的读取/创建/发送权限；角色显式禁止的操作不会由脚本绕过。已有其他团队关系不移除。

数据库账户、团队关系和系统配置文件不是跨存储原子事务。网络测试失败发生于所有保存之前；保存阶段异常可能留下部分配置，修正后重跑收敛。抓取失败也可能已导入部分邮件，脚本不会清空游标或自动重试。抓取计数是该账户关联 Email 在同步调用前后的净增数，复用已有 Email 不计为新记录；同一账户的并发定时抓取会影响计数，应避开调度重叠。脚本根据安装的 ORM 元数据确定账户邮件关系，无法确定时在保存前拒绝 `--fetch-now`。

### 历史目录排除验证

1. 先运行 `--test-only`，确认 IMAP / SMTP 成功、计划监控 INBOX，以及非 INBOX 排除数量与名称示例；目录名称按 JSON 转义输出，避免控制字符污染终端。
2. 配置成功后在管理后台核对 Group Email Account 的 Monitored Folders 只有 `INBOX`，Fetch Since 是预期 UTC 日期，PR 团队与共享发件设置正确。已有账户的游标应保持不变。
3. 确认历史迁移 / OMNI 归档 / All Mail / Sent / Outbox / Drafts 均未被监控，历史迁移邮件没有被移回 INBOX；仅排除目录并不能过滤 INBOX 内的历史邮件。
4. 如需首轮抓取，选择引导中的确认项或使用 `--fetch-now`，核对输出的新邮件数，并以团队普通用户检查收件箱可见性与发件身份可选性。日常轮询依赖 Check Group Email Accounts 定时任务及系统 cron；引导不会创建或修改 cron。

## 初始化 5 套邮件模板

```sh
docker compose cp scripts/seed_email_templates.php espocrm:/tmp/seed_email_templates.php
docker compose exec -T espocrm php /tmp/seed_email_templates.php
```

按完整名称查找未删除的 `EmailTemplate`，存在则跳过，不覆盖已编辑内容。可重复运行；请勿并发运行初始化脚本。模板设为 Active，可复用，包含德语/意大利语首次独立测评邀约、英语媒体包索取、付费转免费独立测评邀请、美国创作者/联盟合作邀请。

发送前替换所有 `[方括号]` 内容，核实产品事实、个性化文章、链接、签名、样机和合作条件。`{Account.name}`、`{Contact.name}` 是 EspoCRM 合并占位符，应在选择关联媒体和联系人后预览，确认实际值。模板不会承诺费用、佣金、留样或正面报道；尚未确认的条件需要人工补齐。

## 历史迁移与邮件同步边界

- **不要监控历史迁移、OMNI 归档、全部邮件或历史 Sent 文件夹**。脚本将新建和已有账户都限制为 INBOX；默认新账户补抓最近 5 天，已有账户日期和游标按上述规则保留。补抓前务必核对 INBOX 中的数据范围。
- `OMNI-历史确认邮件` 等带「历史确认邮件」「历史迁移」「迁移归档」或英文 migration archive 标识的主题会被 Hook 忽略。普通旧邮件不一定有标识，不能只依赖主题过滤；移动历史邮件回 INBOX 仍可能触发同步。
- 发信只在新增 Sent 或状态转入 Sent 时同步。首次发信设置首次联系时间，后续独立邮件递增跟进数。收信（Archived / isInbound）过滤自动回复后，提醒负责人核查并暂停预约或冷跟进；**Hook 写入提醒，不会自动取消待发邮件或预约任务**。
- 退信优先使用 DSN 的 Final-Recipient / Original-Recipient / X-Failed-Recipients 地址，缺失时从正文及收件人查找 Contact；硬失败标记应由负责人核实。普通联系人通过全部邮箱地址精确匹配；域名兜底排除公共邮箱提供商和我方域名。
- 我方域名列表在 `PrOutreachSync::OWN_DOMAINS`，默认 `skylinkbranding.com`（含子域名）；增加其他自有域名时应扩充该列表并重新构建包。公共邮箱联系人仍可通过精确邮箱匹配，不按 gmail / zoho / outlook 等公共域名泛匹配媒体。
- 仅影响阶段编号 01–08 的项目媒体；09 已上线、10 暂缓／结束和已删除记录不更新。每封 Email 的私有 `cPrOutreachSyncState` 按事件与项目媒体记录保存去重状态，升级安装不清空。相同 Message-ID 若被导成多个不同 Email 记录，仍应在导入端去重。

## 外部容器验收建议

1. 连续安装 1.1.0 两次，确认布局、选项和去重状态不变；原 Core / Review 校验仍工作。
2. Draft、历史标识邮件不更新业务记录；首次 Sent 推进 01→02，后续新邮件增加跟进数，同封邮件重复保存及 Sent→其他→Sent 不重复计数。
3. 测试 Contact 次邮箱、直接关联 Account、规范化域名匹配，以及自有/公共域名排除。
4. 新来信推进 02→03，设置未读与我方跟进，Stream 与负责人 Message 各生成一次；重复保存不恢复人工已清除的未读状态。自动回复和我方发件域名的 Archived 邮件不触发。
5. 测试 DSN 硬退信与普通投递失败主题，Contact、活跃项目媒体及 Stream 正确标记；09 / 10 不变。
6. 模拟关联记录校验失败、通知保存异常，确认 Email 本身仍可保存；检查隔离异常日志及事务回滚。
7. 模板初始化和 Zoho 配置各重跑两次；核对不重复建记录、既有模板不被覆盖、邮箱抓取游标不重置。Zoho 缺任一必填变量应非零退出且不打印密码。
