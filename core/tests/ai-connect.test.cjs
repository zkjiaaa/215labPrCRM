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

const tick = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

function setup({loggedIn = true, origin = 'https://pr.215lab.com', clipboard = true} = {}) {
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
    let observerCb = null;
    const document = {
        body,
        readyState: 'complete',
        createElement: tag => new Node(tag),
        createElementNS: (_ns, tag) => new Node(tag),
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
        Espo: loggedIn ? {Ajax: {}} : undefined,
        setTimeout: fn => { window.lastTimer = fn; return 1; },
        clearTimeout: () => {},
    };
    class MutationObserver {
        constructor(cb) { observerCb = cb; }
        observe() {}
    }

    vm.runInNewContext(source, {window, document, navigator, MutationObserver, Element: Node});
    return {
        body, navRight, bellLi, window, document, copied,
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
    const trigger = app.trigger();
    assert.ok(trigger);
    assert.equal(app.navRight.children[0].getAttribute('data-item'), 'prAiConnect');
    assert.equal(app.navRight.children[1], app.bellLi);
});

test('opens modal with dynamic MCP URL, local API key stitching, copy and XSS safety', async () => {
    const app = setup({origin: 'https://pr.215lab.com'});
    app.trigger().dispatch('click');
    assert.equal(app.backdrop().hidden, false);

    const promptBox = app.modal().querySelector('.pr-ai-prompt-box');
    assert.match(promptBox.textContent, /https:\/\/pr\.215lab\.com\/mcp/);
    assert.match(promptBox.textContent, /Authorization: Bearer <你的API_KEY>/);
    assert.match(promptBox.textContent, /npx skills add zkjiaaa\/215labPrCRM --skill pr-crm-workflow/);
    assert.match(promptBox.textContent, /list_projects/);

    const keyInput = app.modal().querySelector('#pr-ai-key-input');
    assert.equal(keyInput.type, 'password');
    keyInput.value = 'test-key-<img src=x>';
    keyInput.dispatch('input');
    assert.match(promptBox.textContent, /Bearer test-key-<img src=x>/);
    assert.equal(app.modal().querySelector('img'), null);

    // Toggle visibility & copy prompt
    const toggleBtn = app.modal().querySelector('.pr-ai-key-toggle');
    toggleBtn.dispatch('click');
    assert.equal(keyInput.type, 'text');
    assert.equal(toggleBtn.textContent, '隐藏');

    app.modal().querySelector('.pr-ai-btn-primary').dispatch('click');
    await tick();
    assert.equal(app.copied.length, 1);
    assert.match(app.copied[0], /Bearer test-key-<img src=x>/);

    // Clear key resets to placeholder
    app.modal().querySelector('.pr-ai-btn-ghost').dispatch('click');
    assert.equal(keyInput.value, '');
    assert.match(promptBox.textContent, /Authorization: Bearer <你的API_KEY>/);
});

test('manual config drawer toggles and switches across all 4 AI clients with fallback copy', () => {
    const app = setup({clipboard: false});
    app.trigger().dispatch('click');
    const toggle = app.modal().querySelector('.pr-ai-manual-toggle');
    const panel = app.modal().querySelector('.pr-ai-manual-panel');
    assert.equal(panel.hidden, true);
    toggle.dispatch('click');
    assert.equal(panel.hidden, false);

    const code = app.modal().querySelector('.pr-ai-code');
    assert.match(code.textContent, /"serverUrl": "https:\/\/pr\.215lab\.com\/mcp"/);

    const tabs = app.modal().querySelectorAll('.pr-ai-tab');
    tabs.find(t => t.getAttribute('data-client') === 'codex').dispatch('click');
    assert.match(code.textContent, /bearer_token_env_var = "ESPOCRM_API_KEY"/);

    tabs.find(t => t.getAttribute('data-client') === 'claude').dispatch('click');
    assert.match(code.textContent, /claude mcp add --transport http pr-agent/);

    tabs.find(t => t.getAttribute('data-client') === 'cursor').dispatch('click');
    assert.match(code.textContent, /"type": "streamable-http"/);

    app.modal().querySelector('.pr-ai-code-copy').dispatch('click');
    assert.equal(app.copied.length, 1);
    assert.match(app.copied[0], /"streamable-http"/);
});

test('closes on Escape and backdrop click, and wipes key on logout unmount', () => {
    const app = setup();
    app.trigger().dispatch('click');
    const keyInput = app.modal().querySelector('#pr-ai-key-input');
    keyInput.value = 'secret-temp-key';
    keyInput.dispatch('input');

    app.keydown('Escape');
    assert.equal(app.backdrop().hidden, true);

    app.trigger().dispatch('click');
    assert.equal(app.backdrop().hidden, false);
    app.backdrop().dispatch('click', {target: app.backdrop()});
    assert.equal(app.backdrop().hidden, true);

    // Simulate logout (notifications button disappears): modal DOM + prompt/code text must be wiped
    app.trigger().dispatch('click');
    const promptBox = app.modal().querySelector('.pr-ai-prompt-box');
    const manualCode = app.modal().querySelector('.pr-ai-code');
    assert.match(promptBox.textContent, /secret-temp-key/);
    assert.match(manualCode.textContent, /secret-temp-key/);
    app.navRight.removeChild(app.bellLi);
    app.mutate();
    assert.equal(app.trigger(), null);
    assert.equal(app.backdrop(), null);
    assert.equal(keyInput.value, '');
    assert.equal(promptBox.textContent, '');
    assert.equal(manualCode.textContent, '');
});

test('shell-quotes API key in codex/claude snippets and reports copy failure cleanly', () => {
    const app = setup({clipboard: false});
    app.document.execCommand = () => false;
    app.trigger().dispatch('click');
    const keyInput = app.modal().querySelector('#pr-ai-key-input');
    keyInput.value = "k'$(whoami)\"x";
    keyInput.dispatch('input');

    app.modal().querySelector('.pr-ai-manual-toggle').dispatch('click');
    const code = app.modal().querySelector('.pr-ai-code');
    const tabs = app.modal().querySelectorAll('.pr-ai-tab');
    tabs.find(t => t.getAttribute('data-client') === 'codex').dispatch('click');
    assert.match(code.textContent, /export ESPOCRM_API_KEY='k'\\''\$\(whoami\)"x'/);
    tabs.find(t => t.getAttribute('data-client') === 'claude').dispatch('click');
    assert.match(code.textContent, /--header 'Authorization: Bearer k'\\''\$\(whoami\)"x'/);

    const copyBtn = app.modal().querySelector('.pr-ai-btn-primary');
    copyBtn.dispatch('click');
    assert.match(copyBtn.querySelector('span').textContent, /手动复制/);
});
