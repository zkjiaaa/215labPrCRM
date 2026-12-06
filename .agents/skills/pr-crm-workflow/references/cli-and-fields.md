# `bin/prcrm` 命令速查与 CRM 字段字典

## 一、连接与凭据配置

`bin/prcrm` 按以下优先级读取 `ESPOCRM_URL` 和 `ESPOCRM_API_KEY`（绝不提交明文凭据到仓库）：
1. 命令行参数 `--crm-url` / `--api-key`
2. 当前环境变量 `ESPOCRM_URL` / `ESPOCRM_API_KEY`
3. 仓库本地私有文件 `.local/prcrm.env`（已在 `.gitignore` 中忽略）
4. 本机全局私有文件 `~/.config/prcrm/config.env`

配置文件示例（`chmod 600`）：
```sh
ESPOCRM_URL=http://127.0.0.1:8090
ESPOCRM_API_KEY=<pr-agent-api-key>
```

检查是否就绪：
```sh
bin/prcrm doctor
```

---

## 二、常用命令速查

| 场景 | 命令 |
| :--- | :--- |
| 查看全部项目 | `bin/prcrm projects` |
| 查看项目门槛与规则 | `bin/prcrm rulebook <PROJECT_ID>` |
| 查重与三层风控 | `bin/prcrm dedupe --website "https://youtube.com/@handle" --email a@b.com --project <PID>` |
| 一键入库新网红 | `bin/prcrm onboard-creator --project <PID> --name "..." --website "https://youtube.com/@handle" --email "..." --platform YouTube --followers 50000` |
| 预演入库（不写库） | `bin/prcrm onboard-creator ... --dry-run` |
| 备齐送审包（首次/复审） | `bin/prcrm prep-review <PM_ID> --url "https://..." --format "..." --brief "..." [--mode 付费合作 --fee 1000 --currency EUR] [--revision-note "..."]` |
| 查待人工放行送审名单 | `bin/prcrm list --project <PID> --ready` |
| 查甲方退回需补资料 | `bin/prcrm list --project <PID> --decision 需补充资料` |
| 查甲方已通过名单 | `bin/prcrm list --project <PID> --decision 已通过` |
| 一键项目执行简报 | `bin/prcrm digest --project <PID>` |
| 查未读回复与超期跟进 | `bin/prcrm followups --project <PID>` |
| 查资料缺口 | `bin/prcrm gaps --project <PID>` |
| 更新收件地址与阶段 | `bin/prcrm update <PM_ID> --stage "06 已确认合作" --sample-sku "OMNI X1" --recipient "..." --address "..."` |
| 登记上线报道 | `bin/prcrm coverage <PM_ID> --name "标题" --url "https://..." --date 2026-11-28 --views 15000 --data-nature 后台实测` |
| 记录动态备注 | `bin/prcrm note CPrProjectMedia <PM_ID> --text "..." --source "IG DM 沟通"` |

所有命令均支持附加 `--json` 输出机器可解析 JSON。

---

## 三、社媒创作者链接规范（`normalized_domain`）

| 平台 | 推荐填写格式 | 规范键结果 |
| :--- | :--- | :--- |
| YouTube | `https://www.youtube.com/@handle` 或 `/channel/UC...` | `youtube.com/@handle` |
| Instagram | `https://www.instagram.com/username/` | `instagram.com/username` |
| TikTok | `https://www.tiktok.com/@handle` | `tiktok.com/@handle` |
| X / Twitter | `https://x.com/handle` | `x.com/handle` |
| Twitch | `https://www.twitch.tv/channel` | `twitch.tv/channel` |
| Facebook | `https://www.facebook.com/pagename` | `facebook.com/pagename` |
| Bilibili | `https://space.bilibili.com/12345678` | `space.bilibili.com/12345678` |
| 小红书 | `https://www.xiaohongshu.com/user/profile/<id>` | `xiaohongshu.com/user/profile/<id>` |
| LinkedIn | `https://www.linkedin.com/in/<slug>` | `linkedin.com/in/<slug>` |
| Spotify / Apple Podcast | `/show/<id>` / `.../id123456` | `open.spotify.com/show/<id>` / `podcasts.apple.com/id123456` |
| 编辑媒体 / 独立博客 | `https://www.example.com/` | `example.com` |

> 禁止传入裸平台域名（`https://youtube.com`）或单条内容链接（`https://www.youtube.com/watch?v=...`、`instagram.com/reel/...`）。

---

## 四、核心枚举字段速查

- **项目媒体阶段 (`current_stage`)**：`01 候选媒体`、`02 等待回复`、`03 沟通中`、`04 登记与审核`、`05 合作条件确认`、`06 已确认合作`、`07 寄样运输中`、`08 测评与待发布`、`09 已上线`、`10 暂缓／结束`
- **合作模式 (`cooperation_mode`)**：`免费独立测评`、`样机置换`、`付费合作`、`联盟分销`、`混合模式`
- **主平台 (`primary_platform`)**：`Website`、`YouTube`、`Instagram`、`TikTok`、`Podcast`、`Multi-platform`
- **实体类型 (`entity_type`)**：`编辑网站`、`社媒创作者`、`混合媒体`、`出版集团或MCN代理`
- **媒体定位 (`media_scope_type`)**：`综合型媒体`、`垂类专业媒体`、`评测与导购媒体`、`商业与行业媒体`、`个人/社媒创作者`
- **覆盖垂类 (`vertical_categories`)**：`智能家居`、`3C/消费电子`、`家居装修`、`园艺户外`、`厨电家电`、`游戏电竞`、`生活方式`、`储能/新能源`、`数码摄影`、`科技新闻`、`母婴/宠物`、`其他`
- **媒体量级 (`media_tier`)**：`Tier 1A`、`Tier 1B`、`Tier 2`、`Tier 2B`、`Tier 2C`、`Tier 3`、`待评估`
- **联系人类型 (`contact_type`)**：`个人编辑/记者`、`编辑部门/公共入口`
- **联系人职位 (`editorial_role`)**：`Editor`、`Senior Editor`、`Editor-in-Chief`、`Managing Editor`、`Freelancer`、`Staff Writer / Reporter`、`Reviewer / Tester`、`Contributing Editor`、`Editorial Desk`、`Creator / Host`、`PR / Partnerships`、`Other`
- **擅长领域 (`beats`)**：`Smart Home（智能家居）`、`Home Improvement（家居装修）`、`Gardening & Outdoor（园艺户外）`、`Gaming（游戏）`、`3C / Consumer Tech（消费电子）`、`Home Appliances（家电厨电）`、`Reviews & Testing（产品评测）`、`Buying Guides & Deals（导购/折扣）`、`Energy & Sustainability（能源环保）`、`Lifestyle（生活方式）`、`Tech News（科技资讯）`、`AI & Software（AI与软件）`、`Other`
- **付费政策 (`paid_policy`)**：`严禁付费`、`优先免费（付费可人工复核谈免）`、`仅评估报价`、`允许预算内付费`
- **币种 (`fee_currency`)**：`EUR`、`USD`、`GBP`、`CNY`
- **甲方结论 (`brand_decision`，只读)**：`待审核`、`已通过`、`需补充资料`、`待定`、`未通过`
- **资料缺口 (`data_gaps`)**：`缺流量口径`、`缺受众画像`、`缺Media Kit`、`缺收件地址`、`缺SKU确认`、`缺报价或权益`、`缺上线链接`
- **留样规则 (`sample_retention`)**：`永久留样`、`需退回`、`不涉及样机`
- **数据口径 (`data_nature`)**：`媒体自报`、`后台实测`、`第三方估算`、`未注明`
