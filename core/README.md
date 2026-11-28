# 215lab PR Core 1.2.0

EspoCRM 10.1.4 / PHP >= 8.3。扩展包：`dist/215lab-pr-core-1.2.0.zip`。

```sh
python3 core/build.py
python3 core/verify.py
```

`build.py` 沿用 Review 的包目录和固定时间戳，产出可复现 ZIP；`verify.py` 校验 JSON（含重复键）、字段与翻译覆盖、关系、筛选器、动态面板及 ZIP 与源码的一致性。有 `php` 时自动执行全部 PHP 文件的 `php -l`。

## 文件清单

- `manifest.json`、`build.py`、`verify.py`：扩展声明、打包和静态验证。
- `scripts/BeforeInstall.php`：检查 3 个现有 PR 实体。
- `scripts/AfterInstall.php`：同步 Custom scopes、等待方选项、筛选器与动态逻辑、双语标签、系统导航；重建；应用布局；仅回填规范化域名为空的 Account。
- `scripts/BeforeUninstall.php`：升级时保持原状；卸载时把核心字段、索引和关系的有效定义保存到 Custom，保留数据及布局，移除核心筛选器注册。
- `files/custom/Espo/Modules/PrCore/Resources/module.json`：模块顺序 10（PrReview 为 20）。
- `Resources/metadata/entityDefs/{Account,Contact,CPrProject,CPrProjectMedia,CPrCoverage}.json`：61 个业务有类型字段（包含 `projectMedia`），以及既有 `cWaitingOn` 的选项补丁。
- `Resources/metadata/scopes/{CPrProject,CPrProjectMedia,CPrCoverage}.json`：开启动态。
- `Resources/metadata/clientDefs/CPrProjectMedia.json`：筛选器、报道关系面板、付费与联盟面板显示条件。
- `Resources/metadata/selectDefs/CPrProjectMedia.json`：7 个 Primary Filter 类映射。
- `Resources/i18n/{zh_CN,en_US}/{Account,Contact,CPrProject,CPrProjectMedia,CPrCoverage}.json`：字段、选项、面板和筛选器双语标签。
- `Hooks/Account/NormalizeDomain.php`、`Tools/DomainNormalizer.php`：官网域名规范化（支持无协议网站；只接受 HTTP/HTTPS；拒绝无效主机与带凭据 URL；有 intl 时处理 IDN）。
- `Hooks/CPrProjectMedia/ProjectMediaGuard.php`：同项目媒体去重、停刊与拒联拦截、合作确认计数与 UTC 时间。
- `Hooks/CPrCoverage/SyncProjectMedia.php`：有链接和发布日期且甲方已通过时，按正常保存流程同步上线状态。
- `Classes/Select/CPrProjectMedia/PrimaryFilters/{MyFollowUps,NeedsAttention,ActiveCooperation,SampleAndPublish,OverdueFollowUp,Reconsideration,ResearchPool}.php`：工作台筛选。
- `Setup/CoreLayout.php`：通过 LayoutManager 合并详情、列表、筛选和关系面板布局。

以上省略目录前缀的模块路径均相对于 `files/custom/Espo/Modules/PrCore/`。

## 数据与 Review 兼容

安装不删除字段或记录，不迁移或重写任何 `cLark*` 数据，不修改 PrReview 文件及审核 Hook。Account 原布局中未明确重排的字段保留在「来源与核验」，仅从详情表单移除 `type`、`industry`、`sicCode`；字段本身保留。

CPrProjectMedia 的「甲方审核」面板逐项保留，`detailSmall` 不被改写。项目资料与其他自定义面板保留；核心字段移到对应执行面板。所有布局操作可重复执行。`cWaitingOn` 先列出规范值，再追加既有选项和数据库中的历史值，不改写旧记录。导航设为需求指定的 11 项。

报道同步调用 `EntityManager->saveEntity`，不跳过 ProjectMediaGuard 或 PrReview 的审核检查。它要求关联记录的甲方结论为「已通过」；PrReview 仍可对其审核凭据进行进一步校验并拒绝推进。

卸载将核心字段定义保留到 Custom，避免失去字段和关系数据；这些保留定义可在后续安装继续使用。本包没有删字段、清表或恢复安装前导航的逻辑。

## 容器安装验收

本地静态验证不能代替 EspoCRM 容器实测。请在已有数据的备份环境执行：

1. 安装前后比对 Account 1,096 条、Contact 1,147 条、CPrProject 1 条，以及全部 `cLark*` 字段与数据；确认仍可打开 Review 审核链接、提交和处理甲方审核。
2. 连续运行安装同步两次，比较 Custom 元数据及布局，确认面板、字段、筛选器、导航没有重复；「甲方审核」面板保持原样。
3. 验证已有官网域名回填，空官网与无效 URL 不产生域名；修改官网后保存更新域名。
4. 验证同一项目和媒体的重复记录被拒绝，自身更新通过，已删除记录不阻挡；停刊与拒联媒体只允许存入「10 暂缓／结束」。
5. 使用有效审核通过记录进入「06 已确认合作」，检查计数和 UTC 确认时间；重复保存不覆盖已有确认时间。未获审核通过时仍由 Review 拒绝。
6. 对已通过审核的项目媒体新增完整报道，检查推进到「09 已上线 / 已发布」；缺 URL、缺发布日期、未通过审核均不自动推进。
7. 分别切换免费、付费、联盟和混合模式，检查付费/联盟面板；用两个用户验证「我的跟进」，并检查其余 6 个筛选器及 UTC 超期边界。
8. 检查 3 个 PR 实体的动态、项目媒体的报道关系面板，以及 Account 的原生所属集团/MCN字段。

## 1.1.0 邮件同步

新增 `Hooks/Email/PrOutreachSync.php`：隔离异常的 AfterSave Hook，识别退信、同步 Sent、过滤自动回复并生成收信防撞提醒。通过联系人全部邮箱地址、Account 关联或规范化域名定位媒体，公共邮箱域名不用于域名兜底。只更新 01–08 阶段，保留正常 Core / Review 保存校验。

`Email.cPrOutreachSyncState` 是第 62 个有类型字段（内部 JSON 状态），按 Email、事件和项目媒体记录去重。项目更新、Note / Notification 与去重标记在事务内一起提交，固定先锁 Email 再锁项目媒体；升级不重置状态。首次发信不计跟进次数，后续独立邮件才加一；重复保存不会再次触发已处理的收信提醒。重新导入为不同 Email 记录的邮件需由导入端去重。

收信提醒要求负责人核查并暂停预约，不自动撤销待发任务。退信缺少标准 DSN 收件人头时使用正文与收件人中的精确 Contact 邮箱，需人工核实。默认自有域名为 `skylinkbranding.com`；其他域名可在 Hook 的 `OWN_DOMAINS` 扩充。无主题标识的旧邮件需通过 IMAP 文件夹和抓取起始时间排除。

仓库根目录的 [`scripts/README.md`](../scripts/README.md) 提供 5 套模板初始化、Zoho 接入命令、历史目录排除和容器验收步骤。独立初始化脚本不包含在 Core 扩展 ZIP 内。

## 1.2.0 通知中心

`Tools/NotificationNoiseFilter` 统一识别自动回复/回执、系统安全邮件、无回复发件人、延迟投递和历史迁移标识；硬退信优先保留。Notification AfterSave 仅删除新建的噪音或重复 EmailReceived，不删除 Email。邮件业务通知在活跃项目媒体上创建，并为硬退信增加负责人提醒；前后两种生成顺序均清理同用户、同 emailId 的底层通知。旧邮件同步状态保持不变。

`GET PrNotification/list` 支持 unread/all、offset、maxSize（最多 100），返回通知、总数、未读数、下一页标记；读取绝不改已读。`POST PrNotification/markRead` 接受 `{id}`、`{relatedType, relatedId}` 或 `{all: true}`，返回未读数。两个入口拒绝 Portal/无身份请求，所有通知查询与更新绑定当前用户、未删除记录；Email 联动按解码后的 emailId 精确匹配。深链只允许预定义实体和 1–36 位字母数字、下划线、连字符 ID。

客户端由 `Resources/metadata/app/client.json` 注册 JS/CSS，接管铃铛点击，提供未读/全部 Tab、单条和全部已读、分页、详情阅读联动及 15 秒/前台恢复红点同步。全部文本通过 DOM textContent 渲染，支持键盘焦点、Escape、窄屏与减少动画偏好。操作失败保留未读状态并提示重试。

安装脚本不清理任何通知，也不重置同步标记。当前首轮历史通知的一次性清理由外部部署单独处理。本地 `verify.py` 执行无浏览器依赖的 Node 客户端行为测试（不随扩展包安装），同时验证客户端资产边界、路由、JS 语法、DOM 文本安全和 ZIP 字节一致性。容器中仍需检查 PHP 8.3 语法、实际 ORM/API/IMAP 链路、双用户隔离、Portal 拒绝和通知先后生成顺序。
