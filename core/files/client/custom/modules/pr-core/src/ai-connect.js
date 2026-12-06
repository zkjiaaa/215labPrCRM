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

    const state = {
        open: false,
        manualOpen: false,
        activeClient: 'antigravity',
        keyVisible: false,
        copyTimer: null,
        urlCopyTimer: null,
        codeCopyTimer: null
    };

    let backdrop, modal, triggerBtn, closeBtn, keyInput, toggleKeyBtn, clearKeyBtn;
    let keyBadge, promptBox, copyPromptBtn, copyPromptLabel;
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

    function currentKey() {
        const val = keyInput ? keyInput.value.trim() : '';
        return val || PLACEHOLDER_KEY;
    }

    function buildPrompt() {
        const url = mcpUrl();
        const key = currentKey();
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

    function shellSingleQuote(value) {
        return "'" + String(value).replace(/'/g, "'\\''") + "'";
    }

    function buildManualSnippet(clientId) {
        const url = mcpUrl();
        const key = currentKey();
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
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            navigator.clipboard.writeText(text).then(onSuccess).catch(function () {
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

    function flashLabel(node, text, original, timerKey) {
        if (state[timerKey]) window.clearTimeout(state[timerKey]);
        node.textContent = text;
        state[timerKey] = window.setTimeout(function () {
            node.textContent = original;
            state[timerKey] = null;
        }, 2200);
    }

    function renderModal() {
        if (!modal) return;
        const hasKey = !!(keyInput && keyInput.value.trim());
        clearKeyBtn.hidden = !hasKey;
        if (hasKey) {
            keyBadge.textContent = '已本地拼入 API Key，可直接发给 AI ✓';
            keyBadge.className = 'pr-ai-badge is-ready';
        } else {
            keyBadge.textContent = '使用占位符（复制后补上 Key）';
            keyBadge.className = 'pr-ai-badge';
        }
        promptBox.textContent = buildPrompt();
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

        // Header
        const header = el('div', 'pr-ai-header');
        const headText = el('div', 'pr-ai-header-text');
        const titleRow = el('div', 'pr-ai-title-row');
        const title = el('h2', 'pr-ai-title', '接入 AI 助手');
        title.id = 'pr-ai-connect-title';
        const pill = el('span', 'pr-ai-pill', '远程 MCP · 免安装客户端');
        titleRow.append(title, pill);
        const subtitle = el('p', 'pr-ai-subtitle', '把下面一句话发给你的 AI 助手，它会自动完成接入、装好业务规范并自检连通性。');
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

        // Body
        const body = el('div', 'pr-ai-body');

        // Optional local API key input
        const keyGroup = el('div', 'pr-ai-field');
        const keyLabel = el('label', 'pr-ai-label', 'API Key（选填，留空则保留占位符）');
        keyLabel.setAttribute('for', 'pr-ai-key-input');
        const keyRow = el('div', 'pr-ai-key-row');
        const keyWrap = el('div', 'pr-ai-key-wrap');
        keyInput = el('input', 'pr-ai-input');
        keyInput.id = 'pr-ai-key-input';
        keyInput.type = 'password';
        keyInput.setAttribute('autocomplete', 'off');
        keyInput.setAttribute('spellcheck', 'false');
        keyInput.setAttribute('placeholder', '粘贴管理员发给你的 pr-agent API Key...');
        keyInput.addEventListener('input', renderModal);

        toggleKeyBtn = el('button', 'pr-ai-key-toggle', '显示');
        toggleKeyBtn.type = 'button';
        toggleKeyBtn.addEventListener('click', function () {
            state.keyVisible = !state.keyVisible;
            keyInput.type = state.keyVisible ? 'text' : 'password';
            toggleKeyBtn.textContent = state.keyVisible ? '隐藏' : '显示';
        });
        keyWrap.append(keyInput, toggleKeyBtn);

        clearKeyBtn = el('button', 'pr-ai-btn-ghost', '清空');
        clearKeyBtn.type = 'button';
        clearKeyBtn.hidden = true;
        clearKeyBtn.addEventListener('click', function () {
            keyInput.value = '';
            renderModal();
            keyInput.focus();
        });
        keyRow.append(keyWrap, clearKeyBtn);
        const keyHint = el('p', 'pr-ai-hint', '仅在当前浏览器本地拼接提示词，不会保存或上传到服务器。');
        keyGroup.append(keyLabel, keyRow, keyHint);

        // Primary hero card: one-sentence prompt
        const promptCard = el('div', 'pr-ai-prompt-card');
        const promptHead = el('div', 'pr-ai-prompt-head');
        promptHead.appendChild(el('span', 'pr-ai-section-label', '发给 AI 助手的一句话'));
        keyBadge = el('span', 'pr-ai-badge');
        promptHead.appendChild(keyBadge);

        promptBox = el('div', 'pr-ai-prompt-box');
        promptBox.setAttribute('tabindex', '0');

        const actionRow = el('div', 'pr-ai-actions');
        copyPromptBtn = el('button', 'pr-ai-btn-primary');
        copyPromptBtn.type = 'button';
        copyPromptBtn.appendChild(svgIcon([
            ['rect', {x: '9', y: '9', width: '13', height: '13', rx: '2', ry: '2'}],
            ['path', {d: 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1'}]
        ], 15));
        copyPromptLabel = el('span', null, '一键复制发给 AI');
        copyPromptBtn.appendChild(copyPromptLabel);
        copyPromptBtn.addEventListener('click', function () {
            copyText(
                buildPrompt(),
                function () {
                    flashLabel(copyPromptLabel, '已复制 ✓，直接粘贴发给你的 AI 助手', '一键复制发给 AI', 'copyTimer');
                },
                function () {
                    flashLabel(copyPromptLabel, '复制受限，请点上方文案手动复制', '一键复制发给 AI', 'copyTimer');
                }
            );
        });
        const clientsHint = el('span', 'pr-ai-clients', '支持 Antigravity · Codex · Claude Code · Cursor');
        actionRow.append(copyPromptBtn, clientsHint);
        promptCard.append(promptHead, promptBox, actionRow);

        // 3-step summary strip
        const steps = el('div', 'pr-ai-steps');
        [
            ['1. 复制一句话', '点上方按钮'],
            ['2. 粘贴发给 AI', 'AI 自动改配置'],
            ['3. 自动验收', '返回项目列表即通']
        ].forEach(function (pair) {
            const item = el('div', 'pr-ai-step');
            item.append(el('div', 'pr-ai-step-title', pair[0]), el('div', 'pr-ai-step-desc', pair[1]));
            steps.appendChild(item);
        });

        // Collapsible manual config drawer
        const manualSection = el('div', 'pr-ai-manual');
        manualToggleBtn = el('button', 'pr-ai-manual-toggle');
        manualToggleBtn.type = 'button';
        manualToggleBtn.setAttribute('aria-expanded', 'false');
        manualToggleBtn.appendChild(el('span', null, '查看手动配置与常见问题（给开发者 / 受限环境）'));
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
        copyCodeBtn.addEventListener('click', function () {
            copyText(
                buildManualSnippet(state.activeClient),
                function () { flashLabel(copyCodeBtn, '已复制 ✓', '复制配置', 'codeCopyTimer'); },
                function () { flashLabel(copyCodeBtn, '请手动复制', '复制配置', 'codeCopyTimer'); }
            );
        });
        codeWrap.append(manualCode, copyCodeBtn);

        const faq = el('p', 'pr-ai-hint', '还没有 API Key？请联系 CRM 管理员获取 pr-agent 专属密钥；此入口仅对已登录的内部成员可见，甲方审核门户不会展示。');
        manualPanel.append(urlRow, tabBar, codeWrap, faq);
        manualSection.append(manualToggleBtn, manualPanel);

        body.append(keyGroup, promptCard, steps, manualSection);
        modal.append(header, body);
        backdrop.appendChild(modal);
        document.body.appendChild(backdrop);
        renderModal();
    }

    function openModal() {
        if (!isActive()) return;
        if (!modal) buildModal();
        renderModal();
        state.open = true;
        backdrop.hidden = false;
        if (triggerBtn) triggerBtn.setAttribute('aria-expanded', 'true');
        copyPromptBtn.focus();
    }

    function closeModal() {
        if (!state.open || !backdrop) return;
        state.open = false;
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
        state.open = false;
        state.manualOpen = false;
        state.keyVisible = false;
        ['copyTimer', 'urlCopyTimer', 'codeCopyTimer'].forEach(function (k) {
            if (state[k]) {
                window.clearTimeout(state[k]);
                state[k] = null;
            }
        });
        if (keyInput) keyInput.value = '';
        if (promptBox) promptBox.textContent = '';
        if (manualCode) manualCode.textContent = '';
        if (backdrop && backdrop.parentElement) {
            backdrop.parentElement.removeChild(backdrop);
        }
        backdrop = modal = closeBtn = keyInput = toggleKeyBtn = clearKeyBtn = null;
        keyBadge = promptBox = copyPromptBtn = copyPromptLabel = null;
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
