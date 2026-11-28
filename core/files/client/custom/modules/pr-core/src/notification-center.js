(function () {
    'use strict';
    if (window.prCoreNotificationCenter) return;
    window.prCoreNotificationCenter = true;

    const state = {
        open: false, filter: 'unread', items: [], hasMore: false, loading: false,
        count: 0, generation: 0, revision: 0, countRequest: 0, pending: new Set(),
        needsReload: false, started: false, sourceHash: null, sourcePending: null, bell: null
    };
    let panel, list, status, unreadTab, allTab, more, allRead;
    const categories = new Set(['review', 'reply', 'bounce', 'email', 'system']);
    const allowedUrl = /^#(?:Email|CPrProjectMedia|CPrProject|Account|Contact|Task|CPrCoverage)\/view\/[A-Za-z0-9_-]{1,36}$/;

    function active() {
        return !!document.querySelector('.notifications-button') && !!(window.Espo && window.Espo.Ajax);
    }
    function element(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined && text !== null) node.textContent = String(text);
        return node;
    }
    function button(text, className, handler) {
        const node = element('button', className, text);
        node.type = 'button';
        node.addEventListener('click', handler);
        return node;
    }
    function setCount(value) {
        if (!active()) return;
        const count = Number(value);
        if (!Number.isSafeInteger(count) || count < 0) return;
        state.count = count;
        document.querySelectorAll('.notifications-button').forEach(function (bell) {
            let badge = bell.querySelector('.number-badge');
            if (!badge) {
                badge = element('span', 'number-badge');
                bell.appendChild(badge);
            }
            badge.textContent = String(count);
            badge.hidden = count === 0;
            badge.style.display = count === 0 ? 'none' : '';
            bell.setAttribute('aria-label', '通知，' + count + ' 条未读');
        });
        if (unreadTab) unreadTab.textContent = '未读 (' + count + ')';
        if (allRead) allRead.disabled = count === 0;
    }
    async function poll() {
        if (!active() || document.hidden || state.pending.size) return;
        const revision = state.revision;
        const request = ++state.countRequest;
        try {
            const result = await window.Espo.Ajax.getRequest('PrNotification/list', {filter: 'unread', maxSize: 1});
            if (revision === state.revision && request === state.countRequest) setCount(result.unreadCount);
        } catch (error) {
            // A later poll retries; never replace the badge with a fabricated zero.
        }
    }
    function relativeTime(value) {
        if (!value) return '';
        const raw = String(value);
        const date = new Date(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(raw) ? raw.replace(' ', 'T') + 'Z' : raw);
        const seconds = Math.max(0, (Date.now() - date.getTime()) / 1000);
        if (!Number.isFinite(seconds)) return '';
        if (seconds < 60) return '刚刚';
        if (seconds < 3600) return Math.floor(seconds / 60) + ' 分钟前';
        if (seconds < 86400) return Math.floor(seconds / 3600) + ' 小时前';
        if (seconds < 604800) return Math.floor(seconds / 86400) + ' 天前';
        return date.toLocaleDateString('zh-CN');
    }
    function feedback(text) {
        if (status) status.textContent = text;
    }
    function close() {
        if (!panel || !state.open) return;
        state.open = false;
        panel.hidden = true;
        if (state.bell) {
            state.bell.setAttribute('aria-expanded', 'false');
            state.bell.focus();
        }
    }
    function makePanel() {
        panel = element('section', 'pr-notifications');
        panel.id = 'pr-notification-center';
        panel.hidden = true;
        panel.setAttribute('role', 'dialog');
        panel.setAttribute('aria-labelledby', 'pr-notification-title');
        const header = element('div', 'pr-notifications-header');
        const title = element('h2', '', '通知');
        title.id = 'pr-notification-title';
        allRead = button('全部已读', 'pr-notifications-all-read', markAll);
        const dismiss = button('×', 'pr-notifications-close', close);
        dismiss.setAttribute('aria-label', '关闭通知');
        header.append(title, allRead, dismiss);
        const tabs = element('div', 'pr-notifications-tabs');
        tabs.setAttribute('role', 'tablist');
        unreadTab = button('未读 (0)', '', function () { switchTab('unread'); });
        allTab = button('全部', '', function () { switchTab('all'); });
        [unreadTab, allTab].forEach(function (tab) {
            tab.setAttribute('role', 'tab');
            tab.setAttribute('aria-controls', 'pr-notification-list');
            tab.addEventListener('keydown', function (event) {
                if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                    event.preventDefault();
                    const filter = state.filter === 'unread' ? 'all' : 'unread';
                    switchTab(filter);
                    (filter === 'unread' ? unreadTab : allTab).focus();
                }
            });
        });
        tabs.append(unreadTab, allTab);
        status = element('div', 'pr-notifications-status');
        status.setAttribute('role', 'status');
        list = element('div', 'pr-notifications-list');
        list.id = 'pr-notification-list';
        list.setAttribute('role', 'tabpanel');
        more = button('加载更多', 'pr-notifications-more', function () { load(false); });
        panel.append(header, tabs, status, list, more);
        document.body.appendChild(panel);
    }
    function switchTab(filter) {
        state.filter = filter;
        unreadTab.setAttribute('aria-selected', String(filter === 'unread'));
        allTab.setAttribute('aria-selected', String(filter === 'all'));
        unreadTab.tabIndex = filter === 'unread' ? 0 : -1;
        allTab.tabIndex = filter === 'all' ? 0 : -1;
        load(true);
    }
    function emptyState() {
        if (state.items.length || state.loading) return;
        const empty = element('div', 'pr-notifications-empty');
        empty.append(element('span', 'pr-notifications-empty-icon', '✓'),
            element('p', '', state.filter === 'unread' ? '太棒了，所有通知都已处理完毕' : '暂无通知'));
        list.replaceChildren(empty);
    }
    function renderItem(item) {
        const row = element('article', 'pr-notification-row' + (item.read ? ' is-read' : ''));
        row.dataset.id = item.id;
        const dot = element('span', 'pr-notification-dot');
        dot.setAttribute('aria-hidden', 'true');
        const body = button('', 'pr-notification-body', function () { readItem(item, row, true); });
        const meta = element('span', 'pr-notification-meta');
        const category = categories.has(item.category) ? item.category : 'system';
        meta.append(element('span', 'pr-notification-category pr-category-' + category, item.categoryLabel || '系统动态'),
            element('span', 'pr-notification-time', relativeTime(item.createdAt)));
        body.append(meta, element('span', 'pr-notification-title', item.title || '通知'),
            element('span', 'pr-notification-subtitle', item.subtitle || ''));
        const mark = button('✓ 标为已读', 'pr-notification-mark', function (event) {
            event.stopPropagation();
            readItem(item, row, false);
        });
        mark.hidden = !!item.read;
        row.append(dot, body, mark);
        return row;
    }
    async function load(reset) {
        if (!active() || (!reset && state.loading)) return;
        if (state.pending.size) { state.needsReload = true; return; }
        state.needsReload = false;
        const generation = reset ? ++state.generation : state.generation;
        const revision = state.revision;
        const filter = state.filter;
        const countRequest = ++state.countRequest;
        if (reset) {
            state.items = [];
            state.hasMore = false;
            list.replaceChildren();
        }
        state.loading = true;
        more.disabled = true;
        more.hidden = true;
        list.setAttribute('aria-busy', 'true');
        feedback('正在加载…');
        try {
            const result = await window.Espo.Ajax.getRequest('PrNotification/list', {
                filter: filter, offset: state.items.length, maxSize: 20
            });
            if (generation !== state.generation || revision !== state.revision) return;
            const known = new Set(state.items.map(function (item) { return item.id; }));
            result.list.forEach(function (item) {
                if (known.has(item.id)) return;
                known.add(item.id);
                state.items.push(item);
                list.appendChild(renderItem(item));
            });
            state.hasMore = result.hasMore;
            if (countRequest === state.countRequest) setCount(result.unreadCount);
            feedback('');
        } catch (error) {
            if (generation !== state.generation || revision !== state.revision) return;
            feedback('加载失败，请重试');
            state.hasMore = true;
        } finally {
            if (generation === state.generation && revision === state.revision) {
                state.loading = false;
                list.setAttribute('aria-busy', 'false');
                more.disabled = false;
                more.hidden = !state.hasMore;
                more.textContent = state.items.length ? '加载更多' : '重试';
                if (!state.hasMore) emptyState();
            }
        }
    }
    async function writeRead(payload, key) {
        if (!active() || state.pending.has(key)) return null;
        const sourceAtWrite = window.location.hash;
        state.pending.add(key);
        state.needsReload = state.needsReload || state.loading;
        ++state.revision;
        ++state.generation;
        state.loading = false;
        if (list) list.setAttribute('aria-busy', 'false');
        if (more) more.disabled = true;
        try {
            const result = await window.Espo.Ajax.postRequest('PrNotification/markRead', payload);
            // Serialize mutations below at the caller, and invalidate older list/poll replies.
            ++state.revision;
            setCount(result.unreadCount);
            feedback('');
            return result;
        } catch (error) {
            feedback('未能标为已读，请重试');
            return null;
        } finally {
            state.pending.delete(key);
            if (more) more.disabled = false;
            window.setTimeout(function () {
                if (state.needsReload && state.open) load(true);
                if (key !== 'source') syncSource();
                else if (sourceAtWrite !== window.location.hash) syncSource();
            }, 0);
        }
    }
    async function readItem(item, row, navigate) {
        if (state.pending.size) return;
        row.querySelectorAll('button').forEach(function (node) { node.disabled = true; });
        const result = await writeRead({id: item.id}, 'item:' + item.id);
        row.querySelectorAll('button').forEach(function (node) { node.disabled = false; });
        if (!result) return;
        item.read = true;
        row.classList.add('is-read');
        row.querySelector('.pr-notification-mark').hidden = true;
        if (state.filter === 'unread' && row.isConnected) {
            state.items = state.items.filter(function (entry) { return entry.id !== item.id; });
            row.classList.add('is-removing');
            window.setTimeout(function () {
                if (!row.isConnected) return;
                row.remove();
                if (!state.items.length && state.hasMore && state.open) load(true);
                else emptyState();
            }, 180);
        }
        if (navigate) {
            close();
            if (typeof item.url === 'string' && allowedUrl.test(item.url)) window.location.hash = item.url;
        }
    }
    async function markAll() {
        if (state.pending.size) return;
        allRead.disabled = true;
        const result = await writeRead({all: true}, 'all');
        allRead.disabled = state.count === 0;
        if (result && state.open) load(true);
    }
    async function syncSource() {
        if (!active()) return;
        const hash = window.location.hash;
        const match = /^#(Email|CPrProjectMedia)\/view\/([A-Za-z0-9_-]{1,36})(?:[/?].*)?$/.exec(hash);
        if (!match) {
            state.sourceHash = null;
            return;
        }
        if (state.sourceHash === hash || state.sourcePending === hash) return;
        if (state.pending.size) return;
        state.sourcePending = hash;
        const result = await writeRead({relatedType: match[1], relatedId: match[2]}, 'source');
        state.sourcePending = null;
        if (result) {
            state.sourceHash = hash;
            if (state.open) load(true);
        }
    }
    function start() {
        if (!active() || state.started) return;
        state.started = true;
        poll();
        syncSource();
    }
    document.addEventListener('click', function (event) {
        const target = event.target instanceof Element ? event.target : null;
        const bell = target && target.closest('.notifications-button');
        if (bell) {
            // Capture before Espo's native dropdown handler can mark its first page read.
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation();
            if (!active()) return;
            if (state.open) { close(); return; }
            if (!panel) makePanel();
            state.bell = bell;
            state.open = true;
            panel.hidden = false;
            bell.setAttribute('aria-expanded', 'true');
            bell.setAttribute('aria-controls', panel.id);
            setCount(state.count);
            switchTab('unread');
            unreadTab.focus();
        } else if (state.open && target && !panel.contains(target)) {
            close();
        }
    }, true);
    document.addEventListener('keydown', function (event) {
        if (event.key === 'Escape' && state.open) {
            event.preventDefault();
            close();
        }
    });
    window.addEventListener('hashchange', function () {
        state.sourceHash = null;
        syncSource();
    });
    document.addEventListener('visibilitychange', function () {
        if (!document.hidden) {
            start();
            state.sourceHash = null;
            syncSource();
            poll();
        }
    });
    window.setInterval(function () {
        if (!active()) {
            state.started = false;
            state.sourceHash = null;
            if (state.open) close();
            return;
        }
        start();
        poll();
        syncSource();
    }, 15000);
    function init() {
        start();
        new MutationObserver(start).observe(document.body, {childList: true, subtree: true});
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, {once: true});
    else init();
}());
