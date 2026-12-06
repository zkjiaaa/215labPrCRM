(function () {
    'use strict';
    if (window.prCoreAiConnect) return;
    window.prCoreAiConnect = true;

    const SVG_NS = 'http://www.w3.org/2000/svg';
    const PLACEHOLDER_KEY = '<你的API_KEY>';
    const SKILL_CMD = 'npx skills add zkjiaaa/215labPrCRM --skill pr-crm-workflow';
    const CLIENTS = [
        {id: 'antigravity', label: 'Antigravity'},
        {id: 'codex', label: 'Codex CLI'},
        {id: 'claude', label: 'Claude Code'},
        {id: 'cursor', label: 'Cursor'}
    ];
    const USAGE_EXAMPLES = [
        {
            tag: '每日必用',
            title: '看今天待跟进与退回补料',
            text: '用 PR CRM 看看 OMNI X1 Pro 今天有哪些未读回复、到期需要跟进，以及甲方退回「需补充资料」的媒体，按优先级列给我。'
        },
        {
            tag: '拓展入库',
            title: '新网红 / 媒体查重并入库',
            text: '用 PR CRM 查重并入库这个 YouTube 博主：https://www.youtube.com/@xxx（邮箱 xxx@xxx.com），先检查有没有禁发风控，没问题就挂进 OMNI X1 Pro 项目。'
        },
        {
            tag: '发信避雷',
            title: '外联前先做三层风控查重',
            text: '准备建联前，先用 PR CRM 帮我查重一下 https://xxx.com 和邮箱 editor@xxx.com，看看有没有停刊、拒收主动 PR 或同集团冲突。'
        },
        {
            tag: '备料送审',
            title: '补齐送审资料并出待放行表',
            text: '帮我把 PR CRM 里 XXX 媒体的送审资料补齐（合作形式：YouTube 深度评测，报价 800 EUR），推进到「04 登记与审核」，然后给我一份待人工放行汇总表。'
        },
        {
            tag: '寄样推进',
            title: '更新收件信息与沟通动态',
            text: 'XXX 媒体已确认合作，样机 SKU 是 OMNI-EU-01，收件人 Max，地址 …，帮我在 PR CRM 推进到「06 已确认合作」并记一条沟通备注。'
        },
        {
            tag: '成果登记',
            title: '登记已上线报道 / 视频',
            text: 'XXX 媒体的评测已经上线，链接 https://...，发布日期今天，播放量 1.2 万（后台实测），帮我在 PR CRM 登记上线成果。'
        }
    ];

    const state = {
        open: false,
        activeTab: 'setup',
        loading: false,
        busy: false,
        error: '',
        generation: 0,
        hasKey: false,
        rawKey: '',
        maskedKey: '',
        userName: '',
        roleName: 'PR Agent',
        keyVisible: false,
        pendingAction: null,
        copiedSetup: false,
        manualOpen: false,
        activeClient: 'antigravity',
        copyTimer: null,
        urlCopyTimer: null,
        codeCopyTimer: null,
        exampleTimers: []
    };

    let backdrop, modal, triggerBtn, closeBtn;
    let tabSetupBtn, tabUsageBtn, paneSetup, paneUsage, afterCopyNudge;
    let ownerLabel, statusPill, errorBar, loadingBox;
    let viewNone, generateBtn, viewActive, keyDisplay, keyMeta, revealBtn;
    let askRotateBtn, askRevokeBtn, confirmBar, confirmText, confirmCancelBtn, confirmOkBtn;
    let promptBadge, promptBox, copyPromptBtn, copyPromptLabel;
    let manualToggleBtn, manualChevron, manualPanel, urlCode, copyUrlBtn;
    let manualCode, copyCodeBtn, tabButtons = {};

    function isActive() {
        return !!document.querySelector('.notifications-button') && !!(window.Espo && window.Espo.Ajax);
    }

    function mcpUrl() {
        const origin = window.location && window.location.origin;
        if (origin && /^https?:\/\//i.test(origin)) {
            return origin.replace(/\/+$/, '') + '/mcp';
        }
        return 'https://pr.215lab.com/mcp';
    }

    function shellSingleQuote(value) {
        return "'" + String(value).replace(/'/g, "'\\''") + "'";
    }

    function displayPromptKey() {
        if (!state.hasKey) return '<请先生成你的专属 API Key>';
        if (state.rawKey) return state.rawKey;
        return (state.maskedKey || '••••••••••••') + '（点下方按钮自动填入完整密钥）';
    }

    function buildPrompt(keyStr) {
        const url = mcpUrl();
        const key = keyStr || PLACEHOLDER_KEY;
        return (
            '帮我接入 215lab PR CRM 的远程 MCP 服务：传输协议 Streamable HTTP，地址 ' +
            url +
            '，服务名 pr-agent，请求头 Authorization: Bearer ' +
            key +
            '；同时运行 ' +
            SKILL_CMD +
            ' 安装业务规范 Skill。配置完成后，请调用 list_projects 工具帮我验证连接是否成功并回报结果。'
        );
    }

    function buildManualSnippet(clientId, keyStr) {
        const url = mcpUrl();
        const key = keyStr || (state.rawKey || (state.hasKey ? state.maskedKey : PLACEHOLDER_KEY));
        if (clientId === 'antigravity') {
            return JSON.stringify({
                mcpServers: {
                    'pr-agent': {
                        serverUrl: url,
                        headers: {Authorization: 'Bearer ' + key}
                    }
                }
            }, null, 2);
        }
        if (clientId === 'codex') {
            return (
                '# ~/.codex/config.toml（先在终端 export ESPOCRM_API_KEY=' + shellSingleQuote(key) + '）\n' +
                '[mcp_servers.pr-agent]\n' +
                'url = "' + url + '"\n' +
                'bearer_token_env_var = "ESPOCRM_API_KEY"'
            );
        }
        if (clientId === 'claude') {
            return (
                'claude mcp add --transport http pr-agent ' + url + ' \\\n' +
                '  --header ' + shellSingleQuote('Authorization: Bearer ' + key)
            );
        }
        return JSON.stringify({
            mcpServers: {
                'pr-agent': {
                    type: 'streamable-http',
                    url: url,
                    headers: {Authorization: 'Bearer ' + key}
                }
            }
        }, null, 2);
    }

    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined && text !== null) node.textContent = String(text);
        return node;
    }

    function svgIcon(paths, size) {
        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('width', String(size || 15));
        svg.setAttribute('height', String(size || 15));
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '2');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        svg.setAttribute('aria-hidden', 'true');
        paths.forEach(function (spec) {
            const shape = document.createElementNS(SVG_NS, spec[0]);
            const attrs = spec[1];
            Object.keys(attrs).forEach(function (k) { shape.setAttribute(k, attrs[k]); });
            svg.appendChild(shape);
        });
        return svg;
    }

    function copyText(text, onSuccess, onFailure) {
        const gen = state.generation;
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            navigator.clipboard.writeText(text).then(function () {
                if (gen === state.generation && state.open && onSuccess) onSuccess();
            }).catch(function () {
                if (gen !== state.generation || !state.open) return;
                fallbackCopy(text, onSuccess, onFailure);
            });
            return;
        }
        fallbackCopy(text, onSuccess, onFailure);
    }

    function fallbackCopy(text, onSuccess, onFailure) {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', 'readonly');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        ta.style.pointerEvents = 'none';
        document.body.appendChild(ta);
        ta.select();
        let ok = false;
        try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
        document.body.removeChild(ta);
        if (ok) {
            if (onSuccess) onSuccess();
        } else if (onFailure) {
            onFailure();
        }
    }

    function clearTimers() {
        ['copyTimer', 'urlCopyTimer', 'codeCopyTimer'].forEach(function (k) {
            if (state[k]) {
                window.clearTimeout(state[k]);
                state[k] = null;
            }
        });
        state.exampleTimers.forEach(function (id) {
            if (id) window.clearTimeout(id);
        });
        state.exampleTimers = [];
    }

    function flashLabel(node, text, originalFn, timerKey) {
        if (state[timerKey]) window.clearTimeout(state[timerKey]);
        node.textContent = text;
        state[timerKey] = window.setTimeout(function () {
            state[timerKey] = null;
            if (node) node.textContent = typeof originalFn === 'function' ? originalFn() : originalFn;
        }, 2200);
    }

    function mainCopyButtonText() {
        if (state.loading) return '正在读取密钥状态…';
        if (state.busy) return '处理中…';
        if (!state.hasKey) return '一键生成密钥并复制发给 AI';
        if (state.rawKey) return '一键复制发给 AI';
        return '一键填入密钥并复制发给 AI';
    }

    function switchMainTab(tabId) {
        state.activeTab = tabId === 'usage' ? 'usage' : 'setup';
        renderModal();
    }

    function renderModal() {
        if (!modal) return;
        const isSetup = state.activeTab === 'setup';
        paneSetup.hidden = !isSetup;
        paneUsage.hidden = isSetup;
        tabSetupBtn.setAttribute('aria-selected', isSetup ? 'true' : 'false');
        tabUsageBtn.setAttribute('aria-selected', !isSetup ? 'true' : 'false');
        tabSetupBtn.className = isSetup ? 'pr-ai-main-tab is-active' : 'pr-ai-main-tab';
        tabUsageBtn.className = !isSetup ? 'pr-ai-main-tab is-active' : 'pr-ai-main-tab';
        afterCopyNudge.hidden = !state.copiedSetup;

        ownerLabel.textContent = state.userName ? ('绑定账号：' + state.userName) : '绑定当前登录账号';
        errorBar.hidden = !state.error;
        errorBar.textContent = state.error;

        loadingBox.hidden = !state.loading;
        viewNone.hidden = state.loading || state.hasKey;
        viewActive.hidden = state.loading || !state.hasKey;

        const disabled = state.loading || state.busy;
        generateBtn.disabled = disabled;
        revealBtn.disabled = disabled;
        askRotateBtn.disabled = disabled;
        askRevokeBtn.disabled = disabled;
        confirmCancelBtn.disabled = disabled;
        confirmOkBtn.disabled = disabled;
        copyPromptBtn.disabled = disabled;

        if (state.loading) {
            statusPill.textContent = '读取中…';
            statusPill.className = 'pr-ai-status-pill';
        } else if (!state.hasKey) {
            statusPill.textContent = '未生成';
            statusPill.className = 'pr-ai-status-pill';
            keyDisplay.textContent = '';
            keyMeta.textContent = '';
        } else {
            statusPill.textContent = '已启用 ✓';
            statusPill.className = 'pr-ai-status-pill is-active';
            keyDisplay.textContent = (state.rawKey && state.keyVisible) ? state.rawKey : (state.maskedKey || '••••••••••••');
            keyMeta.textContent = state.rawKey
                ? '本次已就绪，可直接一键复制完整接入指令'
                : '安全脱敏显示；点击「一键复制」或「填入当前密钥」时按需获取';
            revealBtn.textContent = state.rawKey ? (state.keyVisible ? '隐藏明文' : '查看明文') : '填入当前密钥';
        }

        confirmBar.hidden = !state.pendingAction;
        if (state.pendingAction === 'rotate') {
            confirmText.textContent = '确认重新生成？旧密钥会立即失效，已连接的 AI 需更新。';
        } else if (state.pendingAction === 'revoke') {
            confirmText.textContent = '确认停用？停用后你的 AI 助手将立即失去访问权限。';
        }

        if (!state.hasKey) {
            promptBadge.textContent = '点击生成后自动填入你的专属 Key';
            promptBadge.className = 'pr-ai-badge';
        } else if (state.rawKey) {
            promptBadge.textContent = '已自动填好你的专属 Key ✓';
            promptBadge.className = 'pr-ai-badge is-ready';
        } else {
            promptBadge.textContent = '点击下方按钮自动填入并复制 ✓';
            promptBadge.className = 'pr-ai-badge is-ready';
        }

        if (!state.copyTimer) {
            copyPromptLabel.textContent = mainCopyButtonText();
        }
        promptBox.textContent = buildPrompt(displayPromptKey());
        urlCode.textContent = mcpUrl();
        manualCode.textContent = buildManualSnippet(state.activeClient);

        CLIENTS.forEach(function (c) {
            const btn = tabButtons[c.id];
            if (!btn) return;
            const selected = c.id === state.activeClient;
            btn.setAttribute('aria-selected', selected ? 'true' : 'false');
            btn.className = selected ? 'pr-ai-tab is-active' : 'pr-ai-tab';
        });
    }

    async function loadStatus() {
        if (!isActive()) return;
        const gen = ++state.generation;
        state.loading = true;
        state.error = '';
        renderModal();
        try {
            const res = await window.Espo.Ajax.getRequest('PrAiConnect/status');
            if (gen !== state.generation || !state.open) return;
            state.hasKey = !!(res && res.hasKey);
            state.maskedKey = (res && res.maskedKey) ? String(res.maskedKey) : '';
            state.userName = (res && res.userName) ? String(res.userName) : '';
            state.roleName = (res && res.roleName) ? String(res.roleName) : 'PR Agent';
            state.rawKey = '';
            state.keyVisible = false;
            state.pendingAction = null;
        } catch (err) {
            if (gen !== state.generation || !state.open) return;
            state.error = '读取密钥状态失败，请刷新页面或稍后重试。';
        } finally {
            if (gen === state.generation) {
                state.loading = false;
                renderModal();
            }
        }
    }

    async function mutateKey(action) {
        if (!isActive() || state.busy) return null;
        const gen = state.generation;
        state.busy = true;
        state.error = '';
        renderModal();
        try {
            const res = await window.Espo.Ajax.postRequest('PrAiConnect/key', {action: action});
            if (gen !== state.generation || !state.open) return null;
            state.hasKey = !!(res && res.hasKey);
            state.maskedKey = (res && res.maskedKey) ? String(res.maskedKey) : '';
            state.userName = (res && res.userName) ? String(res.userName) : state.userName;
            state.roleName = (res && res.roleName) ? String(res.roleName) : state.roleName;
            state.rawKey = (res && res.apiKey) ? String(res.apiKey) : '';
            if (action === 'revoke') {
                state.keyVisible = false;
                state.copiedSetup = false;
            }
            state.pendingAction = null;
            return res;
        } catch (err) {
            if (gen !== state.generation || !state.open) return null;
            state.error = action === 'revoke'
                ? '停用密钥失败，请稍后重试。'
                : '生成或获取 API Key 失败，请确认当前账号处于激活状态后重试。';
            return null;
        } finally {
            if (gen === state.generation) {
                state.busy = false;
                renderModal();
            }
        }
    }

    async function ensureRawKeyAndCopyPrompt() {
        if (!state.rawKey) {
            const res = await mutateKey('issue');
            if (!res || !state.rawKey) return;
        }
        copyText(
            buildPrompt(state.rawKey),
            function () {
                state.copiedSetup = true;
                afterCopyNudge.hidden = false;
                flashLabel(copyPromptLabel, '已复制 ✓，直接粘贴发给你的 AI 助手', mainCopyButtonText, 'copyTimer');
            },
            function () {
                flashLabel(copyPromptLabel, '复制受限，请点上方文案手动复制', mainCopyButtonText, 'copyTimer');
            }
        );
    }

    function buildUsagePane() {
        const pane = el('div', 'pr-ai-pane');
        pane.id = 'pr-ai-pane-usage';
        pane.hidden = true;

        // Trigger tip banner
        const tipBox = el('div', 'pr-ai-tip-box');
        const tipHead = el('div', 'pr-ai-tip-head');
        tipHead.append(el('span', 'pr-ai-tip-icon', '!'), el('span', null, '怎么触发 AI 调用 PR CRM？'));
        const tipBody = el('p', 'pr-ai-tip-body');
        tipBody.append(
            document.createTextNode('日常直接用中文说 PR 业务（如查重、网红入库、待跟进、备料送审、登记上线）就会自动触发。如果 AI 偶尔没调工具，只要在句首加上 '),
            el('code', 'pr-ai-tip-code', '用 PR CRM 帮我…'),
            document.createTextNode(' 就能 100% 触发。')
        );
        tipBox.append(tipHead, tipBody);

        // Examples list
        const listWrap = el('div', 'pr-ai-examples-wrap');
        const listHead = el('div', 'pr-ai-card-head');
        listHead.append(
            el('span', 'pr-ai-section-label', '高频场景示例（点击即可复制发给 AI）'),
            el('span', 'pr-ai-hint', '支持中英文自然表达')
        );
        const list = el('div', 'pr-ai-examples');
        USAGE_EXAMPLES.forEach(function (item, idx) {
            const card = el('div', 'pr-ai-example-card');
            const left = el('div', 'pr-ai-example-left');
            const head = el('div', 'pr-ai-example-head');
            head.append(el('span', 'pr-ai-example-tag', item.tag), el('span', 'pr-ai-example-title', item.title));
            const text = el('p', 'pr-ai-example-text', item.text);
            left.append(head, text);

            const btn = el('button', 'pr-ai-btn-sm pr-ai-example-copy', '复制话术');
            btn.type = 'button';
            btn.setAttribute('data-example-index', String(idx));
            btn.addEventListener('click', function () {
                copyText(
                    item.text,
                    function () {
                        if (state.exampleTimers[idx]) window.clearTimeout(state.exampleTimers[idx]);
                        btn.textContent = '已复制 ✓';
                        state.exampleTimers[idx] = window.setTimeout(function () {
                            state.exampleTimers[idx] = null;
                            if (btn) btn.textContent = '复制话术';
                        }, 1800);
                    },
                    function () {
                        if (state.exampleTimers[idx]) window.clearTimeout(state.exampleTimers[idx]);
                        btn.textContent = '请手动复制';
                        state.exampleTimers[idx] = window.setTimeout(function () {
                            state.exampleTimers[idx] = null;
                            if (btn) btn.textContent = '复制话术';
                        }, 2000);
                    }
                );
            });
            card.append(left, btn);
            list.appendChild(card);
        });
        listWrap.append(listHead, list);

        // Guardrails summary
        const guardrails = el('div', 'pr-ai-guardrails');
        const canBox = el('div', 'pr-ai-guardrail');
        canBox.append(
            el('div', 'pr-ai-guardrail-title is-allow', '✓ AI 可以帮你做'),
            el('p', 'pr-ai-hint', '查重避雷、网红/媒体建档入库、查每日待跟进与资料缺口、准备送审包、更新寄样、登记上线成果。')
        );
        const cantBox = el('div', 'pr-ai-guardrail');
        cantBox.append(
            el('div', 'pr-ai-guardrail-title is-warn', '✗ 人工把关（AI 不会越权）'),
            el('p', 'pr-ai-hint', '不会替你对外发邮件、不会删除任何记录、不会绕过人工直接提交甲方审核或修改审核结论。')
        );
        guardrails.append(canBox, cantBox);

        pane.append(tipBox, listWrap, guardrails);
        return pane;
    }

    function buildModal() {
        backdrop = el('div', 'pr-ai-backdrop');
        backdrop.id = 'pr-ai-connect-backdrop';
        backdrop.hidden = true;
        backdrop.addEventListener('click', function (event) {
            if (event.target === backdrop) closeModal();
        });

        modal = el('div', 'pr-ai-modal');
        modal.id = 'pr-ai-connect-modal';
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.setAttribute('aria-labelledby', 'pr-ai-connect-title');

        // Header + top dual tabs
        const headerWrap = el('div', 'pr-ai-header-wrap');
        const header = el('div', 'pr-ai-header');
        const headText = el('div', 'pr-ai-header-text');
        const titleRow = el('div', 'pr-ai-title-row');
        const title = el('h2', 'pr-ai-title', '接入 AI 助手');
        title.id = 'pr-ai-connect-title';
        const pill = el('span', 'pr-ai-pill', '远程 MCP · 个人专属密钥');
        titleRow.append(title, pill);
        const subtitle = el('p', 'pr-ai-subtitle', '一键生成个人密钥并接入你的 AI，装完即可直接用中文自然对话操作 PR CRM。');
        headText.append(titleRow, subtitle);

        closeBtn = el('button', 'pr-ai-close');
        closeBtn.type = 'button';
        closeBtn.setAttribute('aria-label', '关闭弹窗');
        closeBtn.appendChild(svgIcon([
            ['line', {x1: '18', y1: '6', x2: '6', y2: '18'}],
            ['line', {x1: '6', y1: '6', x2: '18', y2: '18'}]
        ], 18));
        closeBtn.addEventListener('click', closeModal);
        header.append(headText, closeBtn);

        const mainTabs = el('div', 'pr-ai-main-tabs');
        mainTabs.setAttribute('role', 'tablist');
        tabSetupBtn = el('button', 'pr-ai-main-tab is-active', '1. 一键接入');
        tabSetupBtn.id = 'pr-ai-tab-setup';
        tabSetupBtn.type = 'button';
        tabSetupBtn.setAttribute('role', 'tab');
        tabSetupBtn.setAttribute('aria-controls', 'pr-ai-pane-setup');
        tabSetupBtn.addEventListener('click', function () { switchMainTab('setup'); });

        tabUsageBtn = el('button', 'pr-ai-main-tab', '2. 怎么跟 AI 说（常用话术）');
        tabUsageBtn.id = 'pr-ai-tab-usage';
        tabUsageBtn.type = 'button';
        tabUsageBtn.setAttribute('role', 'tab');
        tabUsageBtn.setAttribute('aria-controls', 'pr-ai-pane-usage');
        tabUsageBtn.addEventListener('click', function () { switchMainTab('usage'); });
        mainTabs.append(tabSetupBtn, tabUsageBtn);
        headerWrap.append(header, mainTabs);

        // Scrollable body containing the two panes
        const body = el('div', 'pr-ai-body');

        // Pane 1: Setup
        paneSetup = el('div', 'pr-ai-pane');
        paneSetup.id = 'pr-ai-pane-setup';

        errorBar = el('div', 'pr-ai-error');
        errorBar.hidden = true;

        // Card 1: Personal API Key self-service card
        const keyCard = el('div', 'pr-ai-card');
        const keyCardHead = el('div', 'pr-ai-card-head');
        const keyTitleWrap = el('div', 'pr-ai-key-title-wrap');
        keyTitleWrap.appendChild(el('span', 'pr-ai-section-label', '我的专属 AI 密钥'));
        ownerLabel = el('span', 'pr-ai-owner', '绑定当前登录账号');
        keyTitleWrap.appendChild(ownerLabel);
        statusPill = el('span', 'pr-ai-status-pill', '读取中…');
        keyCardHead.append(keyTitleWrap, statusPill);

        loadingBox = el('p', 'pr-ai-hint', '正在检查当前账号的专属 AI 密钥状态…');

        viewNone = el('div', 'pr-ai-view-none');
        viewNone.hidden = true;
        viewNone.appendChild(el(
            'p',
            'pr-ai-hint',
            '系统会为你当前账号生成一条专属的受限 API Key（仅含 PR Agent 业务权限，不能删除记录或越权修改审核结论；账号停用时自动失效）。'
        ));
        generateBtn = el('button', 'pr-ai-btn-primary');
        generateBtn.id = 'pr-ai-generate-btn';
        generateBtn.type = 'button';
        generateBtn.appendChild(svgIcon([
            ['path', {d: 'M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4'}]
        ], 14));
        generateBtn.appendChild(el('span', null, '一键生成我的 API Key'));
        generateBtn.addEventListener('click', function () { mutateKey('issue'); });
        viewNone.appendChild(generateBtn);

        viewActive = el('div', 'pr-ai-view-active');
        viewActive.hidden = true;
        const keyDisplayRow = el('div', 'pr-ai-key-display-row');
        const keyDisplayText = el('div', 'pr-ai-key-display-text');
        keyDisplay = el('div', 'pr-ai-key-value');
        keyMeta = el('div', 'pr-ai-key-meta');
        keyDisplayText.append(keyDisplay, keyMeta);
        revealBtn = el('button', 'pr-ai-btn-sm', '填入当前密钥');
        revealBtn.id = 'pr-ai-reveal-btn';
        revealBtn.type = 'button';
        revealBtn.addEventListener('click', async function () {
            if (!state.rawKey) {
                const res = await mutateKey('issue');
                if (res && state.rawKey) {
                    state.keyVisible = true;
                    renderModal();
                }
            } else {
                state.keyVisible = !state.keyVisible;
                renderModal();
            }
        });
        keyDisplayRow.append(keyDisplayText, revealBtn);

        const manageRow = el('div', 'pr-ai-manage-row');
        manageRow.appendChild(el('span', 'pr-ai-hint', '权限范围：PR Agent（受限业务权限）'));
        const manageLinks = el('div', 'pr-ai-manage-links');
        askRotateBtn = el('button', 'pr-ai-link-btn', '重新生成');
        askRotateBtn.id = 'pr-ai-rotate-btn';
        askRotateBtn.type = 'button';
        askRotateBtn.addEventListener('click', function () {
            state.pendingAction = 'rotate';
            renderModal();
        });
        askRevokeBtn = el('button', 'pr-ai-link-btn is-danger', '停用密钥');
        askRevokeBtn.id = 'pr-ai-revoke-btn';
        askRevokeBtn.type = 'button';
        askRevokeBtn.addEventListener('click', function () {
            state.pendingAction = 'revoke';
            renderModal();
        });
        manageLinks.append(askRotateBtn, el('span', 'pr-ai-sep', '|'), askRevokeBtn);
        manageRow.appendChild(manageLinks);

        confirmBar = el('div', 'pr-ai-confirm');
        confirmBar.hidden = true;
        confirmText = el('span', 'pr-ai-confirm-text');
        const confirmBtns = el('div', 'pr-ai-confirm-btns');
        confirmCancelBtn = el('button', 'pr-ai-btn-ghost-sm', '取消');
        confirmCancelBtn.type = 'button';
        confirmCancelBtn.addEventListener('click', function () {
            state.pendingAction = null;
            renderModal();
        });
        confirmOkBtn = el('button', 'pr-ai-btn-confirm', '确认');
        confirmOkBtn.id = 'pr-ai-confirm-ok';
        confirmOkBtn.type = 'button';
        confirmOkBtn.addEventListener('click', function () {
            const action = state.pendingAction;
            if (action === 'rotate' || action === 'revoke') {
                mutateKey(action);
            }
        });
        confirmBtns.append(confirmCancelBtn, confirmOkBtn);
        confirmBar.append(confirmText, confirmBtns);

        viewActive.append(keyDisplayRow, manageRow, confirmBar);
        keyCard.append(keyCardHead, loadingBox, viewNone, viewActive);

        // Card 2: One-sentence prompt
        const promptCard = el('div', 'pr-ai-prompt-card');
        const promptHead = el('div', 'pr-ai-prompt-head');
        promptHead.appendChild(el('span', 'pr-ai-section-label', '发给 AI 助手的一句话'));
        promptBadge = el('span', 'pr-ai-badge');
        promptHead.appendChild(promptBadge);

        promptBox = el('div', 'pr-ai-prompt-box');
        promptBox.setAttribute('tabindex', '0');

        const actionRow = el('div', 'pr-ai-actions');
        copyPromptBtn = el('button', 'pr-ai-btn-primary');
        copyPromptBtn.id = 'pr-ai-copy-prompt-btn';
        copyPromptBtn.type = 'button';
        copyPromptBtn.appendChild(svgIcon([
            ['rect', {x: '9', y: '9', width: '13', height: '13', rx: '2', ry: '2'}],
            ['path', {d: 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1'}]
        ], 15));
        copyPromptLabel = el('span', null, '一键复制发给 AI');
        copyPromptBtn.appendChild(copyPromptLabel);
        copyPromptBtn.addEventListener('click', function () {
            ensureRawKeyAndCopyPrompt();
        });
        const clientsHint = el('span', 'pr-ai-clients', '支持 Antigravity · Codex · Claude Code · Cursor');
        actionRow.append(copyPromptBtn, clientsHint);

        afterCopyNudge = el('div', 'pr-ai-nudge');
        afterCopyNudge.id = 'pr-ai-after-copy-nudge';
        afterCopyNudge.hidden = true;
        afterCopyNudge.appendChild(el('span', null, '已复制！发给 AI 验证连通后，不知道怎么开口？'));
        const goUsageBtn = el('button', 'pr-ai-link-btn', '看常用话术 →');
        goUsageBtn.id = 'pr-ai-go-usage-btn';
        goUsageBtn.type = 'button';
        goUsageBtn.addEventListener('click', function () { switchMainTab('usage'); });
        afterCopyNudge.appendChild(goUsageBtn);

        promptCard.append(promptHead, promptBox, actionRow, afterCopyNudge);

        // Collapsible manual config drawer
        const manualSection = el('div', 'pr-ai-manual');
        manualToggleBtn = el('button', 'pr-ai-manual-toggle');
        manualToggleBtn.type = 'button';
        manualToggleBtn.setAttribute('aria-expanded', 'false');
        manualToggleBtn.appendChild(el('span', null, '查看手动配置（给开发者 / 受限环境）'));
        manualChevron = svgIcon([['polyline', {points: '6 9 12 15 18 9'}]], 16);
        manualChevron.setAttribute('class', 'pr-ai-chevron');
        manualToggleBtn.appendChild(manualChevron);
        manualToggleBtn.addEventListener('click', function () {
            state.manualOpen = !state.manualOpen;
            manualPanel.hidden = !state.manualOpen;
            manualToggleBtn.setAttribute('aria-expanded', state.manualOpen ? 'true' : 'false');
            manualChevron.classList.toggle('is-open', state.manualOpen);
        });

        manualPanel = el('div', 'pr-ai-manual-panel');
        manualPanel.hidden = true;

        const urlRow = el('div', 'pr-ai-url-row');
        const urlLeft = el('div', 'pr-ai-url-left');
        urlLeft.appendChild(el('span', 'pr-ai-url-label', 'MCP 地址'));
        urlCode = el('code', 'pr-ai-code-inline');
        urlLeft.appendChild(urlCode);
        copyUrlBtn = el('button', 'pr-ai-btn-sm', '复制地址');
        copyUrlBtn.type = 'button';
        copyUrlBtn.addEventListener('click', function () {
            copyText(
                mcpUrl(),
                function () { flashLabel(copyUrlBtn, '已复制 ✓', '复制地址', 'urlCopyTimer'); },
                function () { flashLabel(copyUrlBtn, '请手动复制', '复制地址', 'urlCopyTimer'); }
            );
        });
        urlRow.append(urlLeft, copyUrlBtn);

        const tabBar = el('div', 'pr-ai-tabs');
        tabBar.setAttribute('role', 'tablist');
        CLIENTS.forEach(function (client) {
            const btn = el('button', 'pr-ai-tab', client.label);
            btn.type = 'button';
            btn.setAttribute('role', 'tab');
            btn.setAttribute('data-client', client.id);
            btn.addEventListener('click', function () {
                state.activeClient = client.id;
                renderModal();
            });
            tabButtons[client.id] = btn;
            tabBar.appendChild(btn);
        });

        const codeWrap = el('div', 'pr-ai-code-wrap');
        manualCode = el('pre', 'pr-ai-code');
        copyCodeBtn = el('button', 'pr-ai-btn-sm pr-ai-code-copy', '复制配置');
        copyCodeBtn.type = 'button';
        copyCodeBtn.addEventListener('click', async function () {
            if (state.hasKey && !state.rawKey) {
                const res = await mutateKey('issue');
                if (!res) return;
            }
            copyText(
                buildManualSnippet(state.activeClient, state.rawKey || PLACEHOLDER_KEY),
                function () { flashLabel(copyCodeBtn, '已复制 ✓', '复制配置', 'codeCopyTimer'); },
                function () { flashLabel(copyCodeBtn, '请手动复制', '复制配置', 'codeCopyTimer'); }
            );
        });
        codeWrap.append(manualCode, copyCodeBtn);

        manualPanel.append(urlRow, tabBar, codeWrap);
        manualSection.append(manualToggleBtn, manualPanel);

        paneSetup.append(errorBar, keyCard, promptCard, manualSection);

        // Pane 2: Usage examples & trigger guide
        paneUsage = buildUsagePane();

        body.append(paneSetup, paneUsage);
        modal.append(headerWrap, body);
        backdrop.appendChild(modal);
        document.body.appendChild(backdrop);
        renderModal();
    }

    function openModal() {
        if (!isActive()) return;
        if (!modal) buildModal();
        state.open = true;
        state.activeTab = 'setup';
        state.rawKey = '';
        state.keyVisible = false;
        state.pendingAction = null;
        state.copiedSetup = false;
        backdrop.hidden = false;
        if (triggerBtn) triggerBtn.setAttribute('aria-expanded', 'true');
        closeBtn.focus();
        loadStatus();
    }

    function closeModal() {
        if (!state.open || !backdrop) return;
        state.generation += 1;
        state.open = false;
        state.loading = false;
        state.busy = false;
        state.rawKey = '';
        state.keyVisible = false;
        state.pendingAction = null;
        state.copiedSetup = false;
        clearTimers();
        if (promptBox) promptBox.textContent = '';
        if (manualCode) manualCode.textContent = '';
        if (keyDisplay) keyDisplay.textContent = '';
        backdrop.hidden = true;
        if (triggerBtn) {
            triggerBtn.setAttribute('aria-expanded', 'false');
            triggerBtn.focus();
        }
    }

    function mountNavbarButton() {
        if (!isActive()) {
            unmount();
            return;
        }
        const bell = document.querySelector('.notifications-button');
        const bellLi = bell && bell.closest('li');
        const navRight = bellLi && bellLi.parentElement;
        if (!navRight) return;
        if (navRight.querySelector('#pr-ai-connect-trigger')) return;

        const li = el('li', 'pr-ai-connect-nav-item');
        li.setAttribute('data-item', 'prAiConnect');
        triggerBtn = el('button', 'pr-ai-connect-trigger');
        triggerBtn.id = 'pr-ai-connect-trigger';
        triggerBtn.type = 'button';
        triggerBtn.setAttribute('aria-haspopup', 'dialog');
        triggerBtn.setAttribute('aria-expanded', 'false');
        triggerBtn.setAttribute('title', '接入 AI 助手（MCP）');
        triggerBtn.appendChild(svgIcon([
            ['path', {d: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z'}],
            ['path', {d: 'M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15z'}]
        ], 14));
        triggerBtn.appendChild(el('span', 'pr-ai-connect-trigger-label', '接入 AI'));
        triggerBtn.addEventListener('click', function (event) {
            event.preventDefault();
            event.stopPropagation();
            if (state.open) closeModal();
            else openModal();
        });

        li.appendChild(triggerBtn);
        navRight.insertBefore(li, bellLi);
    }

    function unmount() {
        state.generation += 1;
        state.open = false;
        state.activeTab = 'setup';
        state.loading = false;
        state.busy = false;
        state.hasKey = false;
        state.rawKey = '';
        state.maskedKey = '';
        state.userName = '';
        state.keyVisible = false;
        state.pendingAction = null;
        state.copiedSetup = false;
        state.manualOpen = false;
        state.error = '';
        clearTimers();
        if (promptBox) promptBox.textContent = '';
        if (manualCode) manualCode.textContent = '';
        if (keyDisplay) keyDisplay.textContent = '';
        if (backdrop && backdrop.parentElement) {
            backdrop.parentElement.removeChild(backdrop);
        }
        backdrop = modal = closeBtn = null;
        tabSetupBtn = tabUsageBtn = paneSetup = paneUsage = afterCopyNudge = null;
        ownerLabel = statusPill = errorBar = loadingBox = null;
        viewNone = generateBtn = viewActive = keyDisplay = keyMeta = revealBtn = null;
        askRotateBtn = askRevokeBtn = confirmBar = confirmText = confirmCancelBtn = confirmOkBtn = null;
        promptBadge = promptBox = copyPromptBtn = copyPromptLabel = null;
        manualToggleBtn = manualChevron = manualPanel = urlCode = copyUrlBtn = null;
        manualCode = copyCodeBtn = null;
        tabButtons = {};
        const existing = document.querySelector('.pr-ai-connect-nav-item');
        if (existing && existing.parentElement) existing.parentElement.removeChild(existing);
        triggerBtn = null;
    }

    document.addEventListener('keydown', function (event) {
        if (event.key === 'Escape' && state.open) {
            event.preventDefault();
            closeModal();
        }
    });

    function init() {
        mountNavbarButton();
        new MutationObserver(mountNavbarButton).observe(document.body, {childList: true, subtree: true});
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, {once: true});
    else init();
}());
