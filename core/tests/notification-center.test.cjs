'use strict';
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {readFileSync} = require('node:fs');
const vm = require('node:vm');
const source = readFileSync(require('node:path').join(__dirname, '../files/client/custom/modules/pr-core/src/notification-center.js'), 'utf8');

// Minimal DOM adapter: exercise the actual delivered script without a browser or dependencies.
class Node {
    constructor(tag = 'div') {
        this.tagName = tag; this.children = []; this.attrs = {}; this.handlers = {};
        this.className = ''; this.dataset = {}; this.style = {}; this.hidden = false;
        this.disabled = false; this.parent = null; this.textContent = '';
        this.classList = {add: name => { this.className += ' ' + name; }};
    }
    append(...nodes) { nodes.forEach(node => this.appendChild(node)); }
    appendChild(node) { node.parent = this; this.children.push(node); return node; }
    replaceChildren(...nodes) { this.children.forEach(node => { node.parent = null; }); this.children = []; this.append(...nodes); }
    setAttribute(key, value) { this.attrs[key] = value; }
    addEventListener(name, handler) { (this.handlers[name] ||= []).push(handler); }
    contains(node) { return node === this || this.children.some(child => child.contains(node)); }
    matches(selector) { return selector.startsWith('.') ? this.className.split(' ').includes(selector.slice(1)) : this.tagName === selector; }
    closest(selector) { return this.matches(selector) ? this : this.parent?.closest(selector); }
    querySelectorAll(selector) { return this.children.flatMap(child => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]); }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    get isConnected() { return !!this.parent && (this.parent.tagName === 'body' || this.parent.isConnected); }
    remove() { if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); this.parent = null; }
    focus() {}
    async click() {
        if (this.disabled) return;
        for (const handler of this.handlers.click || []) await handler({stopPropagation() {}});
    }
}
function deferred() { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return {promise, resolve, reject}; }
const tick = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
const item = (id, extra = {}) => ({id, read: false, category: 'email', categoryLabel: '新邮件', title: '<img src=x onerror=alert(1)>', subtitle: 'sender@example.test', url: '#Email/view/' + id, ...extra});
function setup({hash = '', get, post} = {}) {
    const body = new Node('body');
    const bell = new Node('button'); bell.className = 'notifications-button'; body.append(bell);
    const handlers = {}, calls = [], timers = [];
    const document = {
        body, hidden: false, readyState: 'complete',
        createElement: tag => new Node(tag),
        querySelector: selector => body.querySelector(selector),
        querySelectorAll: selector => body.querySelectorAll(selector),
        addEventListener: (name, handler, capture) => { (handlers[name] ||= []).push({handler, capture}); }
    };
    const window = {
        location: {hash},
        Espo: {Ajax: {
            getRequest: async (url, params) => { calls.push({method: 'GET', url, params}); return get ? get(params) : {list: [item('email1')], total: 1, unreadCount: 1, hasMore: false}; },
            postRequest: async (url, payload) => { calls.push({method: 'POST', url, payload}); return post ? post(payload) : {unreadCount: 0}; }
        }},
        setTimeout: fn => timers.push(fn), setInterval: fn => { window.interval = fn; },
        addEventListener: (name, handler) => { window[name] = handler; }
    };
    vm.runInNewContext(source, {window, document, Element: Node, MutationObserver: class { observe() {} }});
    const captureClick = target => {
        const event = {target, stopped: false, prevented: false,
            preventDefault() { this.prevented = true; }, stopPropagation() {}, stopImmediatePropagation() { this.stopped = true; }};
        for (const entry of handlers.click || []) entry.handler(event);
        return event;
    };
    return {body, bell, window, document, calls, timers, captureClick, badge: () => bell.querySelector('.number-badge'), panel: () => body.querySelector('.pr-notifications')};
}

test('opening the bell captures the native handler and never marks a notification read', async () => {
    const app = setup(); await tick();
    const event = app.captureClick(app.bell); await tick();
    assert.equal(event.stopped, true); assert.equal(event.prevented, true);
    assert.equal(app.calls.filter(call => call.method === 'POST').length, 0);
    assert.equal(app.badge().textContent, '1');
    assert.equal(app.panel().querySelector('.pr-notification-title').textContent, '<img src=x onerror=alert(1)>');
    assert.equal(app.panel().querySelector('img'), null);
});

test('the quick-read control updates the badge and removes the row without navigating', async () => {
    const app = setup(); await tick(); app.captureClick(app.bell); await tick();
    await app.panel().querySelector('.pr-notification-mark').click(); await tick();
    assert.equal(app.calls.find(call => call.method === 'POST').payload.id, 'email1');
    assert.equal(app.window.location.hash, ''); assert.equal(app.panel().hidden, false);
    assert.equal(app.badge().hidden, true);
    for (const fn of app.timers.splice(0)) fn(); await tick();
    assert.equal(app.panel().querySelector('.pr-notification-row'), null);
    assert.ok(app.panel().querySelector('.pr-notifications-empty'));
});

test('clicking the item body marks just its ID and follows the validated deep link', async () => {
    const app = setup(); await tick(); app.captureClick(app.bell); await tick();
    await app.panel().querySelector('.pr-notification-body').click(); await tick();
    assert.equal(app.window.location.hash, '#Email/view/email1');
    assert.equal(app.panel().hidden, true);
    assert.equal(app.calls.find(call => call.method === 'POST').payload.id, 'email1');
});

test('initial detail hash and later project-media hash mark linked notifications', async () => {
    const app = setup({hash: '#Email/view/email1'}); await tick();
    assert.deepEqual(JSON.parse(JSON.stringify(app.calls.find(call => call.method === 'POST').payload)), {relatedType: 'Email', relatedId: 'email1'});
    app.window.location.hash = '#CPrProjectMedia/view/media1'; app.window.hashchange(); await tick();
    assert.equal(app.calls.filter(call => call.method === 'POST').at(-1).payload.relatedId, 'media1');
    assert.equal(app.badge().hidden, true);
});

test('a failed read preserves the row, badge and navigation and exposes a retry message', async () => {
    const app = setup({post: () => Promise.reject(new Error('offline'))}); await tick(); app.captureClick(app.bell); await tick();
    await app.panel().querySelector('.pr-notification-body').click(); await tick();
    assert.equal(app.window.location.hash, ''); assert.equal(app.badge().textContent, '1');
    assert.equal(app.panel().querySelector('.pr-notifications-status').textContent, '未能标为已读，请重试');
    assert.ok(app.panel().querySelector('.pr-notification-row'));
});

test('an older badge response cannot overwrite a completed read', async () => {
    const slow = deferred(); let polls = 0;
    const app = setup({get: params => params.maxSize === 1 && ++polls === 2 ? slow.promise : {list: [item('email1')], total: 1, unreadCount: 1, hasMore: false}});
    await tick(); app.captureClick(app.bell); await tick();
    app.window.interval(); await tick();
    await app.panel().querySelector('.pr-notification-mark').click(); await tick();
    slow.resolve({list: [], total: 1, unreadCount: 1, hasMore: false}); await tick();
    assert.equal(app.badge().textContent, '0'); assert.equal(app.badge().hidden, true);
});

test('all tab and pagination pass the requested filter and loaded offset', async () => {
    const app = setup({get: params => ({list: [item(params.offset ? 'email2' : 'email1')], total: 2, unreadCount: 2, hasMore: !params.offset})});
    await tick(); app.captureClick(app.bell); await tick();
    const tabs = app.panel().querySelector('.pr-notifications-tabs').children;
    await tabs[1].click(); await tick();
    await app.panel().querySelector('.pr-notifications-more').click(); await tick();
    assert.equal(app.calls.filter(call => call.method === 'GET').at(-1).params.filter, 'all');
    assert.equal(app.calls.filter(call => call.method === 'GET').at(-1).params.offset, 1);
    assert.equal(app.panel().querySelectorAll('.pr-notification-row').length, 2);
    assert.equal(app.calls.filter(call => call.method === 'POST').length, 0);
});

test('when a mutation overlaps a tab load the deferred list reload completes', async () => {
    const slow = deferred();
    const app = setup({post: () => slow.promise}); await tick(); app.captureClick(app.bell); await tick();
    const reading = app.panel().querySelector('.pr-notification-mark').click(); await tick();
    await app.panel().querySelector('.pr-notifications-tabs').children[1].click();
    slow.resolve({unreadCount: 0}); await reading; await tick();
    for (const fn of app.timers.splice(0)) fn(); await tick();
    const last = app.calls.filter(call => call.method === 'GET').at(-1);
    assert.equal(last.params.filter, 'all');
    assert.equal(app.panel().querySelector('.pr-notifications-list').attrs['aria-busy'], 'false');
});

test('mark all sends an explicit all flag and refreshes the current tab', async () => {
    let marked = false;
    const app = setup({
        get: () => ({list: marked ? [] : [item('email1')], total: marked ? 0 : 1, unreadCount: marked ? 0 : 1, hasMore: false}),
        post: payload => { marked = payload.all === true; return {unreadCount: 0}; }
    });
    await tick(); app.captureClick(app.bell); await tick();
    await app.panel().querySelector('.pr-notifications-all-read').click(); await tick();
    assert.equal(app.calls.find(call => call.method === 'POST').payload.all, true);
    assert.equal(app.panel().querySelector('.pr-notification-row'), null);
    assert.ok(app.panel().querySelector('.pr-notifications-empty'));
});

test('untrusted URLs never become a navigation target', async () => {
    const app = setup({get: () => ({list: [item('email1', {url: 'javascript:alert(1)'})], total: 1, unreadCount: 1, hasMore: false})});
    await tick(); app.captureClick(app.bell); await tick();
    await app.panel().querySelector('.pr-notification-body').click(); await tick();
    assert.equal(app.window.location.hash, '');
});

test('polling stops when the logged-in notification button disappears', async () => {
    const app = setup(); await tick(); const before = app.calls.length;
    app.bell.remove(); app.window.interval(); await tick();
    assert.equal(app.calls.length, before);
});

for (const parentType of ['CPrProjectMedia', 'CPrProject', 'Account']) {
    test(`native Note opens its ${parentType} parent and marks the notification read`, async () => {
        const url = '#' + parentType + '/view/parent1';
        const app = setup({get: () => ({
            list: [item('noteNotification1', {type: 'Note', relatedType: 'Note', relatedId: 'note1',
                category: 'system', categoryLabel: '系统动态', title: '父记录', subtitle: '状态更新', url})],
            total: 1, unreadCount: 1, hasMore: false
        })});
        await tick(); app.captureClick(app.bell); await tick();
        assert.equal(app.panel().querySelector('.pr-notification-title').textContent, '父记录');
        await app.panel().querySelector('.pr-notification-body').click(); await tick();
        assert.equal(app.calls.find(call => call.method === 'POST').payload.id, 'noteNotification1');
        assert.equal(app.window.location.hash, url);
        app.window.hashchange(); await tick();
        const payload = app.calls.filter(call => call.method === 'POST').at(-1).payload;
        if (parentType === 'CPrProjectMedia') {
            assert.equal(payload.relatedType, parentType);
            assert.equal(payload.relatedId, 'parent1');
        } else {
            assert.equal(app.calls.filter(call => call.method === 'POST').length, 1);
        }
    });
}
