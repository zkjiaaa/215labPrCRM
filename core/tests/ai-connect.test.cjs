'use strict';
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = readFileSync(path.join(__dirname, '../files/client/custom/modules/pr-core/src/ai-connect.js'), 'utf8');

class Node {
    constructor(tag = 'div') {
        this.tagName = tag;
        this.id = '';
        this.children = [];
        this.attrs = {};
        this.handlers = {};
        this.className = '';
        this.style = {};
        this.hidden = false;
        this.disabled = false;
        this.value = '';
        this.type = '';
        this.parent = null;
        this.textContent = '';
        this.focused = false;
        this.classList = {
            add: name => {
                const set = new Set(this.className.split(/\s+/).filter(Boolean));
                set.add(name);
                this.className = [...set].join(' ');
            },
            remove: name => {
                const set = new Set(this.className.split(/\s+/).filter(Boolean));
                set.delete(name);
                this.className = [...set].join(' ');
            },
            toggle: (name, force) => {
                const set = new Set(this.className.split(/\s+/).filter(Boolean));
                const next = force === undefined ? !set.has(name) : !!force;
                if (next) set.add(name);
                else set.delete(name);
                this.className = [...set].join(' ');
                return next;
            },
            contains: name => this.className.split(/\s+/).includes(name),
        };
    }
    get parentElement() { return this.parent; }
    append(...nodes) { nodes.forEach(n => this.appendChild(n)); }
    appendChild(node) { node.parent = this; this.children.push(node); return node; }
    insertBefore(node, ref) {
        node.parent = this;
        const idx = this.children.indexOf(ref);
        if (idx === -1) this.children.push(node);
        else this.children.splice(idx, 0, node);
        return node;
    }
    removeChild(node) {
        const idx = this.children.indexOf(node);
        if (idx !== -1) {
            this.children.splice(idx, 1);
            node.parent = null;
        }
        return node;
    }
    setAttribute(key, value) {
        if (key === 'id') this.id = String(value);
        if (key === 'class') this.className = String(value);
        this.attrs[key] = String(value);
    }
    getAttribute(key) { return this.attrs[key] ?? null; }
    addEventListener(name, handler) { (this.handlers[name] ||= []).push(handler); }
    matches(selector) {
        if (selector.startsWith('#')) return this.id === selector.slice(1);
        if (selector.startsWith('.')) return this.className.split(/\s+/).includes(selector.slice(1));
        return this.tagName === selector;
    }
    closest(selector) { return this.matches(selector) ? this : (this.parent ? this.parent.closest(selector) : null); }
    querySelectorAll(selector) {
        return this.children.flatMap(child => [
            ...(child.matches(selector) ? [child] : []),
            ...child.querySelectorAll(selector),
        ]);
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    focus() { this.focused = true; }
    select() {}
    dispatch(name, extra = {}) {
        if (name === 'click' && this.disabled) return null;
        const event = {
            target: this,
            preventDefault() { this.defaultPrevented = true; },
            stopPropagation() { this.stopped = true; },
            ...extra,
        };
        for (const h of this.handlers[name] || []) h(event);
        return event;
    }
}

const tick = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

function setup({loggedIn = true, origin = 'https://pr.215lab.com', clipboard = true, initialKey = ''} = {}) {
    const body = new Node('body');
    const navRight = new Node('ul');
    navRight.className = 'nav navbar-nav navbar-right';
    const bellLi = new Node('li');
    const bell = new Node('a');
    bell.className = 'notifications-button';
    if (loggedIn) {
        bellLi.appendChild(bell);
        navRight.appendChild(bellLi);
        body.appendChild(navRight);
    }

    const docHandlers = {};
    const copied = [];
    const apiCalls = [];
    let storedKey = initialKey;
    let seq = 1;
    let observerCb = null;

    const mask = k => k.slice(0, 6) + '••••••••••••' + k.slice(-4);
    const document = {
        body,
        readyState: 'complete',
        createElement: tag => new Node(tag),
        createElementNS: (_ns, tag) => new Node(tag),
        createTextNode: text => {
            const node = new Node('#text');
            node.textContent = String(text);
            return node;
        },
        querySelector: sel => body.querySelector(sel),
        querySelectorAll: sel => body.querySelectorAll(sel),
        addEventListener: (name, handler) => { (docHandlers[name] ||= []).push(handler); },
        execCommand: cmd => {
            if (cmd === 'copy') {
                const ta = body.querySelector('textarea');
                if (ta) copied.push(ta.value);
                return true;
            }
            return false;
        },
    };
    const navigator = clipboard
        ? {clipboard: {writeText: async text => { copied.push(text); }}}
        : {};
    const window = {
        location: {origin},
        Espo: loggedIn ? {
            Ajax: {
                getRequest: async url => {
                    apiCalls.push({method: 'GET', url});
                    assert.equal(url, 'PrAiConnect/status');
                    return {
                        hasKey: Boolean(storedKey),
                        maskedKey: storedKey ? mask(storedKey) : null,
                        userName: 'Leanne <img src=x>',
                        roleName: 'PR Agent',
                    };
                },
                postRequest: async (url, payload) => {
                    apiCalls.push({method: 'POST', url, payload});
                    assert.equal(url, 'PrAiConnect/key');
                    if (payload.action === 'revoke') {
                        storedKey = '';
                        return {hasKey: false, maskedKey: null, userName: 'Leanne <img src=x>', roleName: 'PR Agent'};
                    }
                    if (payload.action === 'rotate' || !storedKey) {
                        storedKey = `personal_key_${seq++}_0123456789abcdef`;
                    }
                    return {
                        hasKey: true,
                        apiKey: storedKey,
                        maskedKey: mask(storedKey),
                        userName: 'Leanne <img src=x>',
                        roleName: 'PR Agent',
                    };
                },
            },
        } : undefined,
        setTimeout: fn => { window.lastTimer = fn; return 1; },
        clearTimeout: () => {},
    };
    class MutationObserver {
        constructor(cb) { observerCb = cb; }
        observe() {}
    }

    vm.runInNewContext(source, {window, document, navigator, MutationObserver, Element: Node});
    return {
        body, navRight, bellLi, window, document, copied, apiCalls,
        trigger: () => body.querySelector('#pr-ai-connect-trigger'),
        backdrop: () => body.querySelector('#pr-ai-connect-backdrop'),
        modal: () => body.querySelector('#pr-ai-connect-modal'),
        mutate: () => observerCb && observerCb(),
        keydown: key => {
            const event = {key, preventDefault() { this.defaultPrevented = true; }};
            for (const h of docHandlers.keydown || []) h(event);
            return event;
        },
    };
}

test('mounts navbar button before notifications bell only for logged-in internal users', () => {
    const anon = setup({loggedIn: false});
    assert.equal(anon.trigger(), null);

    const app = setup({loggedIn: true});
    assert.ok(app.trigger());
    assert.equal(app.navRight.children[0].getAttribute('data-item'), 'prAiConnect');
    assert.equal(app.navRight.children[1], app.bellLi);
});

test('first-time self-service flow generates personal key, auto-fills prompt, and copies cleanly', async () => {
    const app = setup({initialKey: ''});
    app.trigger().dispatch('click');
    await tick();

    assert.equal(app.apiCalls[0].method, 'GET');
    assert.equal(app.modal().querySelector('.pr-ai-view-none').hidden, false);
    assert.equal(app.modal().querySelector('.pr-ai-view-active').hidden, true);
    assert.equal(app.modal().querySelector('img'), null);

    // Click generate button
    app.modal().querySelector('#pr-ai-generate-btn').dispatch('click');
    await tick();
    assert.equal(app.apiCalls[1].method, 'POST');
    assert.equal(app.apiCalls[1].url, 'PrAiConnect/key');
    assert.equal(app.apiCalls[1].payload.action, 'issue');
    assert.equal(app.modal().querySelector('.pr-ai-view-active').hidden, false);

    const promptBox = app.modal().querySelector('.pr-ai-prompt-box');
    assert.match(promptBox.textContent, /https:\/\/pr\.215lab\.com\/mcp/);
    assert.match(promptBox.textContent, /Bearer personal_key_1_0123456789abcdef/);
    assert.match(promptBox.textContent, /npx skills add zkjiaaa\/215labPrCRM --skill pr-crm-workflow/);
    assert.match(promptBox.textContent, /list_projects/);

    // Copy prompt
    app.modal().querySelector('#pr-ai-copy-prompt-btn').dispatch('click');
    await tick();
    assert.equal(app.copied.length, 1);
    assert.match(app.copied[0], /Bearer personal_key_1_0123456789abcdef/);
});

test('returning user sees masked key first; one-click copy fetches key, rotate/revoke require confirmation', async () => {
    const app = setup({initialKey: 'existing_personal_key_abcdef012345'});
    app.trigger().dispatch('click');
    await tick();

    // Passive GET status must never expose raw key
    assert.equal(app.modal().querySelector('.pr-ai-key-value').textContent, 'existi••••••••••••2345');
    assert.doesNotMatch(app.modal().querySelector('.pr-ai-prompt-box').textContent, /existing_personal_key_abcdef012345/);

    // One-click copy fetches key via POST issue and copies complete prompt
    app.modal().querySelector('#pr-ai-copy-prompt-btn').dispatch('click');
    await tick();
    assert.equal(app.copied.length, 1);
    assert.match(app.copied[0], /Bearer existing_personal_key_abcdef012345/);

    // Rotate with inline 2-step confirmation
    app.modal().querySelector('#pr-ai-rotate-btn').dispatch('click');
    assert.equal(app.modal().querySelector('.pr-ai-confirm').hidden, false);
    app.modal().querySelector('#pr-ai-confirm-ok').dispatch('click');
    await tick();
    assert.equal(app.apiCalls.at(-1).payload.action, 'rotate');
    assert.match(app.modal().querySelector('.pr-ai-prompt-box').textContent, /Bearer personal_key_1_0123456789abcdef/);

    // Revoke with inline 2-step confirmation also wipes hidden keyDisplay immediately
    app.modal().querySelector('#pr-ai-reveal-btn').dispatch('click');
    await tick();
    assert.match(app.modal().querySelector('.pr-ai-key-value').textContent, /personal_key_1/);
    app.modal().querySelector('#pr-ai-revoke-btn').dispatch('click');
    app.modal().querySelector('#pr-ai-confirm-ok').dispatch('click');
    await tick();
    assert.equal(app.apiCalls.at(-1).payload.action, 'revoke');
    assert.equal(app.modal().querySelector('.pr-ai-view-none').hidden, false);
    assert.equal(app.modal().querySelector('.pr-ai-view-active').hidden, true);
    assert.equal(app.modal().querySelector('.pr-ai-key-value').textContent, '');
});

test('closing modal during in-flight POST resets busy state so reopened modal stays interactive', async () => {
    const app = setup({initialKey: ''});
    let resolvePost;
    app.window.Espo.Ajax.postRequest = () => new Promise(r => { resolvePost = r; });

    app.trigger().dispatch('click');
    await tick();
    app.modal().querySelector('#pr-ai-generate-btn').dispatch('click');
    assert.equal(app.modal().querySelector('#pr-ai-generate-btn').disabled, true);

    // Close mid-POST, reopen, and ensure button is interactive again
    app.keydown('Escape');
    app.trigger().dispatch('click');
    await tick();
    assert.equal(app.modal().querySelector('#pr-ai-generate-btn').disabled, false);

    // Late POST resolution from previous generation must not overwrite reopened modal
    resolvePost({hasKey: true, apiKey: 'stale_late_key_0123456789', maskedKey: 'stale_••••••••••••6789'});
    await tick();
    assert.equal(app.modal().querySelector('.pr-ai-view-none').hidden, false);
});

test('manual config tabs shell-quote keys, report copy failure, and close/logout wipe plaintext DOM', async () => {
    const app = setup({clipboard: false, initialKey: "k'$(whoami)\"x_0123456789"});
    app.document.execCommand = () => false;
    app.trigger().dispatch('click');
    await tick();

    // Reveal key
    app.modal().querySelector('#pr-ai-reveal-btn').dispatch('click');
    await tick();
    assert.equal(app.modal().querySelector('.pr-ai-key-value').textContent, "k'$(whoami)\"x_0123456789");

    // Manual drawer tabs + shell quoting
    app.modal().querySelector('.pr-ai-manual-toggle').dispatch('click');
    const code = app.modal().querySelector('.pr-ai-code');
    const tabs = app.modal().querySelectorAll('.pr-ai-tab');
    tabs.find(t => t.getAttribute('data-client') === 'codex').dispatch('click');
    assert.match(code.textContent, /export ESPOCRM_API_KEY='k'\\''\$\(whoami\)"x_0123456789'/);
    tabs.find(t => t.getAttribute('data-client') === 'claude').dispatch('click');
    assert.match(code.textContent, /--header 'Authorization: Bearer k'\\''\$\(whoami\)"x_0123456789'/);

    // Copy failure feedback
    const copyBtn = app.modal().querySelector('#pr-ai-copy-prompt-btn');
    copyBtn.dispatch('click');
    await tick();
    assert.match(copyBtn.querySelector('span').textContent, /手动复制/);

    // Close modal wipes plaintext from hidden DOM
    const promptBox = app.modal().querySelector('.pr-ai-prompt-box');
    app.keydown('Escape');
    assert.equal(app.backdrop().hidden, true);
    assert.equal(promptBox.textContent, '');
    assert.equal(code.textContent, '');

    // Logout removes trigger and backdrop completely
    app.navRight.removeChild(app.bellLi);
    app.mutate();
    assert.equal(app.trigger(), null);
    assert.equal(app.backdrop(), null);
});

test('dual-tab setup-to-usage nudge and 6 one-click copyable usage prompt cards work cleanly', async () => {
    const app = setup({initialKey: 'existing_personal_key_abcdef012345'});
    app.trigger().dispatch('click');
    await tick();

    assert.equal(app.modal().querySelector('#pr-ai-pane-setup').hidden, false);
    assert.equal(app.modal().querySelector('#pr-ai-pane-usage').hidden, true);
    assert.equal(app.modal().querySelector('#pr-ai-after-copy-nudge').hidden, true);

    // Copying setup prompt reveals post-copy nudge to Tab 2
    app.modal().querySelector('#pr-ai-copy-prompt-btn').dispatch('click');
    await tick();
    assert.equal(app.modal().querySelector('#pr-ai-after-copy-nudge').hidden, false);

    // Clicking nudge switches directly to Tab 2 (usage examples)
    app.modal().querySelector('#pr-ai-go-usage-btn').dispatch('click');
    assert.equal(app.modal().querySelector('#pr-ai-pane-setup').hidden, true);
    assert.equal(app.modal().querySelector('#pr-ai-pane-usage').hidden, false);

    const exampleBtns = app.modal().querySelectorAll('.pr-ai-example-copy');
    assert.equal(exampleBtns.length, 6);
    exampleBtns[0].dispatch('click');
    await tick();
    assert.equal(app.copied.length, 2);
    assert.match(app.copied[1], /用 PR CRM 看看 OMNI X1 Pro/);
    assert.equal(exampleBtns[0].textContent, '已复制 ✓');

    // Switching back to Tab 1 works cleanly
    app.modal().querySelector('#pr-ai-tab-setup').dispatch('click');
    assert.equal(app.modal().querySelector('#pr-ai-pane-setup').hidden, false);
    assert.equal(app.modal().querySelector('#pr-ai-pane-usage').hidden, true);
});
