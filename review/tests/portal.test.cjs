'use strict';

const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {test} = require('node:test');
const vm = require('node:vm');

const client = join(__dirname, '../files/client/custom/modules/pr-review/src');
const script = readFileSync(join(client, 'pr-review/review.js'), 'utf8');
const html = readFileSync(join(__dirname, '../files/custom/Espo/Modules/PrReview/Resources/pr-review.html'), 'utf8');
const css = readFileSync(join(client, 'pr-review/review.css'), 'utf8');

class Node {
    constructor(tag = '', parent = null) {
        this.tag = tag;
        this.parent = parent;
        this.children = [];
        this.selectors = new Map();
        this.attributes = new Map();
        this.listeners = new Map();
        this.dataset = {};
        this.style = {};
        this.value = '';
        this.textContent = '';
        this.classList = {
            contains: name => this.matches('.' + name),
            add: name => { this.className = [this.className, name].filter(Boolean).join(' '); },
            toggle: name => {
                if (!this.classList.contains(name)) {
                    this.classList.add(name);
                    return true;
                }
                this.className = this.className.split(' ').filter(part => part !== name).join(' ');
                return false;
            },
        };
    }
    querySelector(selector) {
        return this.selectors.get(selector) || this.children.find(child => child.matches(selector)) ||
            this.children.map(child => child.querySelector(selector)).find(Boolean);
    }
    querySelectorAll(selector) {
        const result = [];
        const walk = node => {
            for (const child of node.children) {
                if (child.matches(selector)) result.push(child);
                walk(child);
            }
        };
        walk(this);
        return result;
    }
    addEventListener(event, callback) {
        if (!this.listeners.has(event)) this.listeners.set(event, []);
        this.listeners.get(event).push(callback);
    }
    dispatchEvent(event) {
        const list = this.listeners.get(event.type) || [];
        let last;
        for (const cb of list) last = cb(event);
        return last;
    }
    fire(event, properties) {
        const payload = {type: event, preventDefault() {}, stopPropagation() {}, ...properties};
        const list = this.listeners.get(event) || [];
        let last;
        for (const cb of list) last = cb(payload);
        return last;
    }
    click() { return this.fire('click'); }
    setAttribute(name, value) { this.attributes.set(name, value); }
    getAttribute(name) { return this.attributes.get(name); }
    removeAttribute(name) { this.attributes.delete(name); }
    setCustomValidity(message) { this.validationMessage = message; }
    focus() { this.focused = true; }
    get firstElementChild() { return this.children[0] || null; }
    get lastElementChild() { return this.children[this.children.length - 1] || null; }
    get nextElementSibling() {
        return this.parent.children[this.parent.children.indexOf(this) + 1] || null;
    }
    append(...nodes) {
        for (const node of nodes) {
            if (node.tag === 'fragment') this.append(...node.children);
            else this.insertBefore(node, null);
        }
    }
    after(node) { this.parent.insertBefore(node, this.nextElementSibling); }
    insertBefore(node, next) {
        node.remove();
        this.children.splice(next ? this.children.indexOf(next) : this.children.length, 0, node);
        node.parent = this;
    }
    remove() {
        if (!this.parent) return;
        this.parent.children.splice(this.parent.children.indexOf(this), 1);
        this.parent = null;
    }
    closest(selector) {
        if (this.matches(selector)) return this;
        return this.parent?.closest(selector);
    }
    matches(selector) {
        if (selector === this.tag) return true;
        if (selector.startsWith('.') && this.className?.split(' ').includes(selector.slice(1))) return true;
        if (selector === '[hidden]' && this.hidden) return true;
        if (selector === 'button[type="submit"]' && this.tag === 'button' && this.type === 'submit') return true;
        return false;
    }
    contains(node) { return this === node || this.children.some(child => child.contains(node)); }
}

function child(parent, tag, className) {
    const node = new Node(tag);
    node.className = className;
    parent.append(node);
    return node;
}

function mockForm(className, fields) {
    const form = new Node('form');
    form.className = className;
    form.hidden = true;
    const fieldset = child(form, 'fieldset');
    form.elements = Object.fromEntries(fields.map(name => [name, child(fieldset, 'input')]));
    const submit = child(fieldset, 'div', 'submit');
    const submitBtn = child(submit, 'button');
    submitBtn.type = 'submit';
    const cancelBtn = child(submit, 'button', 'button-secondary cancel-decision');
    cancelBtn.hidden = true;
    form.selectors.set('.submit span', child(submit, 'span'));
    form.selectors.set('button[type="submit"]', submitBtn);
    form.selectors.set('.cancel-decision', cancelBtn);
    return form;
}

function shippingForm() {
    return mockForm('shipping-form', ['shippingCarrier', 'trackingNumbers', 'shippedAt', 'sampleStatus']);
}

function submissionCard() {
    const card = new Node('article');
    const heading = child(card, 'div', 'row');
    const titleGroup = child(heading, 'div', 'card-title-group');
    child(titleGroup, 'h2', 'name');
    child(titleGroup, 'span', 'round-badge').hidden = true;
    child(heading, 'span', 'status');
    const body = child(card, 'div', 'card-details');
    child(body, 'div', 'meta-chips');
    const subTime = child(body, 'p', 'submitted-time');
    subTime.hidden = true;
    child(subTime, 'time');
    const commBox = child(body, 'div', 'commercial-box');
    commBox.hidden = true;
    const commHead = child(commBox, 'div', 'commercial-heading');
    child(commHead, 'span', 'commercial-fee-pill').hidden = true;
    child(commBox, 'dl', 'metrics commercial-metrics');
    for (const name of ['metrics', 'format', 'brief', 'website', 'kit', 'edit-decision']) {
        child(body, 'div', name);
    }
    const toggle = child(body, 'button', 'brief-toggle');
    toggle.hidden = true;
    toggle.textContent = '展开全文';
    toggle.setAttribute('aria-expanded', 'false');
    const feedback = child(body, 'div', 'feedback');
    feedback.hidden = true;
    child(feedback, 'strong', 'feedback-author');
    child(feedback, 'p', 'reason');
    child(child(feedback, 'p', 'decision-time'), 'time');

    const compare = child(body, 'div', 'resubmission-compare');
    compare.hidden = true;
    const previous = child(compare, 'div', 'feedback previous-feedback');
    previous.hidden = true;
    child(previous, 'span', 'status');
    child(previous, 'p', 'reason');
    const meta = child(previous, 'p', 'previous-meta');
    child(meta, 'span', 'previous-actor');
    child(meta, 'time');
    const revBox = child(compare, 'div', 'feedback revision-note-box');
    revBox.hidden = true;
    child(revBox, 'p', 'reason revision-note-text');

    const quickBar = child(body, 'div', 'quick-decision-bar');
    quickBar.hidden = true;
    const btnGroup = child(quickBar, 'div', 'decision-buttons');
    for (const [val, text] of [['approved', '✓ 通过'], ['needs_info', '需补充资料'], ['pending', '待定'], ['rejected', '✕ 不通过']]) {
        const b = child(btnGroup, 'button', `decision-btn decision-btn-${val}`);
        b.dataset.decision = val;
        b.textContent = text;
    }
    child(quickBar, 'span', 'quick-status');

    const form = mockForm('decision-form', ['decision', 'reason']);
    child(form, 'div', 'choices');
    const paidBox = child(form, 'div', 'paid-confirm-box');
    paidBox.hidden = true;
    child(paidBox, 'p', 'paid-confirm-summary');
    child(form, 'p', 'decision-hint');
    const quickReasons = child(form, 'div', 'quick-reasons');
    quickReasons.hidden = true;
    form.selectors.set('.comment span', new Node('span'));
    body.append(form);
    return card;
}

function setup(portal, fetch = () => assert.fail('Unexpected request'), options = {}) {
    const nodes = new Map();
    const node = selector => {
        if (!nodes.has(selector)) nodes.set(selector, new Node());
        return nodes.get(selector);
    };
    const filterButtons = names => names.map(name => {
        const button = new Node('button');
        button.dataset.filter = name;
        button.selectors.set('.count', new Node());
        return button;
    });
    const filterGroups = {
        '#pending-filters button': filterButtons(['all', 'resubmitted', 'paid', 'free']),
        '#history-filters button': filterButtons(['all', 'followup', 'pending', 'needs_info', 'approved', 'rejected']),
        '#cooperation-filters button': filterButtons(['all', 'confirming', 'pending_ship', 'in_transit', 'received']),
    };
    const tabs = ['pending-review', 'history', 'cooperation', 'coverage'].map(name => {
        const tab = node('#tab-' + name);
        tab.id = 'tab-' + name;
        tab.setAttribute('aria-controls', 'panel-' + name);
        tab.selectors.set('.count', node('#tab-' + name + ' .count'));
        if (name !== 'cooperation') tab.dataset.scope = 'full';
        return tab;
    });
    const viewButtons = ['history', 'cooperation'].flatMap(panel => ['cards', 'compact'].map(mode => {
        const button = node(`#${panel}-toolbar [data-view="${mode}"]`);
        button.dataset.view = mode;
        return button;
    }));
    const pendingViewButtons = ['cards', 'table'].map(mode => {
        const button = node(`#pending-toolbar [data-pending-view="${mode}"]`);
        button.dataset.pendingView = mode;
        return button;
    });
    for (const panel of ['pending', 'history', 'cooperation', 'coverage']) {
        const toolbar = node(`#${panel}-toolbar`);
        for (const selector of ['input', '.search-clear', '.search-count']) {
            toolbar.selectors.set(selector, node(`#${panel}-toolbar ${selector}`));
        }
        if (panel === 'cooperation' || panel === 'coverage') {
            const button = node(`#${panel}-toolbar .csv-export`);
            button.disabled = true;
            toolbar.selectors.set('.csv-export', button);
        }
    }
    const marketSelect = node('#pending-market-filter');
    const allOpt = new Node('option');
    allOpt.value = 'all';
    allOpt.textContent = '全部市场';
    marketSelect.append(allOpt);
    marketSelect.value = 'all';
    node('#pending-sort').value = 'newest';

    const kpis = Object.entries({
        target: 'targetCount', 'pending-review': 'awaitingReview', followup: 'followupCount',
        confirmed: 'confirmedCount', 'pending-ship': 'pendingShipCount', shipping: 'inProgressShipping', coverage: 'publishedCount',
    }).map(([name, key]) => {
        const card = node('#kpi-' + name);
        card.tag = name === 'target' ? 'div' : 'button';
        if (['pending-review', 'followup', 'coverage'].includes(name)) card.dataset.scope = 'full';
        if (name === 'pending-ship') {
            card.dataset.scope = 'shipping';
            card.hidden = true;
        }
        const count = node('#' + key);
        count.dataset.count = key;
        card.append(count);
        return count;
    });
    node('#kpis').querySelectorAll = () => kpis;
    node('#shipping-form').content = {firstElementChild: {cloneNode: shippingForm}};
    node('#submission').content = {firstElementChild: {cloneNode: submissionCard}};

    const actorDialog = node('#actor-dialog');
    actorDialog.open = false;
    actorDialog.showModal = () => { actorDialog.open = true; };
    actorDialog.close = () => { actorDialog.open = false; actorDialog.fire('close'); };

    const reviewDrawer = node('#review-drawer');
    reviewDrawer.open = false;
    reviewDrawer.showModal = () => { reviewDrawer.open = true; };
    reviewDrawer.close = () => { reviewDrawer.open = false; };
    const drawerBody = node('#drawer-body');
    drawerBody.append(new Node('h2'));

    const onboarding = node('#onboarding-banner');
    onboarding.hidden = true;

    const clipboard = [];
    const downloads = [];
    const blobs = new Map();
    class PortalURL extends URL {
        static createObjectURL(blob) {
            const url = 'blob:portal-' + blobs.size;
            blobs.set(url, blob);
            return url;
        }
        static revokeObjectURL(url) { blobs.delete(url); }
    }
    const storage = options.storage || new Map();
    if (!options.emptyActor && typeof storage.has === 'function' && !storage.has('prReview.actorName.v1')) {
        storage.set('prReview.actorName.v1', '测试操作人');
    }
    const mediaQuery = new Node();
    mediaQuery.matches = options.narrow ?? false;
    const timeouts = new Map();
    let timerId = 0;
    const href = options.href || 'https://pr.example.test/?entryPoint=prReview';
    const fullScopeNodes = [node('#kpi-pending-review'), node('#kpi-followup'), node('#kpi-coverage'),
        node('#tab-pending-review'), node('#tab-history'), node('#tab-coverage')];
    const shippingScopeNodes = [node('#kpi-pending-ship')];

    const context = vm.createContext({
        URL: PortalURL, Blob, fetch, portalFixture: portal, Event, CustomEvent,
        location: new URL(href),
        window: {matchMedia(query) {
            assert.equal(query, '(max-width: 640px)');
            return mediaQuery;
        }},
        localStorage: {getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value)},
        document: {
            querySelector: node,
            querySelectorAll(selector) {
                if (selector === '[role="tab"]') return tabs;
                if (selector === '.view-switch button[data-view]') return viewButtons;
                if (selector === '.pending-view-switch button[data-pending-view]') return pendingViewButtons;
                if (selector === '[data-scope="full"]') return fullScopeNodes;
                if (selector === '[data-scope="shipping"]') return shippingScopeNodes;
                return filterGroups[selector] || [];
            },
            getElementById: id => node('#' + id),
            createElement(tag) {
                const element = new Node(tag);
                if (tag === 'a') element.click = () => downloads.push({filename: element.download, blob: blobs.get(element.href)});
                return element;
            },
            body: new Node('body'),
            activeElement: node('#outside'),
        },
        navigator: {clipboard: {writeText: async text => clipboard.push(text)}},
        setTimeout(callback, delay) {
            timeouts.set(++timerId, {callback, delay});
            return timerId;
        },
        clearTimeout: id => timeouts.delete(id),
        requestAnimationFrame: () => 1,
    });
    const ready = vm.runInContext(script, context);
    const run = code => vm.runInContext(code, context);
    if (!options.href) run('portal = portalFixture');
    const search = (panel, value) => {
        const input = node(`#${panel}-toolbar input`);
        input.value = value;
        input.fire('input');
    };
    function mockCards(selector, rows) {
        for (const row of rows) {
            const card = new Node('article');
            card.dataset.id = row.id;
            node(selector).append(card);
        }
    }
    const visible = selector => node(selector).children.filter(card => !card.hidden).map(card => card.dataset.id);
    const resize = narrow => {
        mediaQuery.matches = narrow;
        mediaQuery.fire('change');
    };
    return {run, node, search, mockCards, visible, filterGroups, clipboard, downloads, ready, tabs, resize, timeouts, storage};
}

test('P0-1: shipping-scoped portal hides review/coverage tabs and KPIs and defaults to pending_ship', async () => {
    const shipKey = 'project.ship.' + 'b'.repeat(64);
    const portal = {
        scope: 'shipping',
        project: 'OMNI X1',
        summary: {targetCount: 10, confirmedCount: 4, confirmingCount: 1, inProgressShipping: 2, pendingShipCount: 1},
        submissions: [],
        cooperations: [
            {id: 'w1', mediaName: 'TechLab', sampleStatus: '待寄出', stage: '06 已确认合作'},
            {id: 't1', mediaName: 'Studio', sampleStatus: '运输中', trackingNumbers: 'DHL1', stage: '07 寄样运输中'},
        ],
        coverages: [],
    };
    const view = setup(portal, async (url, options) => {
        assert.deepEqual(JSON.parse(options.body), {action: 'list', key: shipKey});
        return {ok: true, json: async () => portal};
    }, {href: 'https://pr.example.test/?entryPoint=prReview#' + shipKey});
    await view.ready;

    assert.equal(view.node('#portal-role-label').textContent, '仓库寄样与物流工作台');
    assert.equal(view.node('#portal-tabs').hidden, true);
    assert.equal(view.node('#kpi-pending-review').hidden, true);
    assert.equal(view.node('#kpi-followup').hidden, true);
    assert.equal(view.node('#kpi-coverage').hidden, true);
    assert.equal(view.node('#kpi-pending-ship').hidden, false);
    assert.equal(view.node('#pendingShipCount').textContent, '1');
    assert.equal(view.node('#panel-cooperation').hidden, false);
    assert.deepEqual(view.visible('#cooperations'), ['w1']);
    assert.equal(view.node('#copy-review-summary-btn').hidden, true);
});

test('P0-2: cooperation confirming filter, KPI sub-note, permanent history followup filter, and allowClear shipping save', async () => {
    const cooperations = [
        {id: '1', mediaName: 'Alpha', stage: '05 合作条件确认', sampleStatus: '待寄出'},
        {id: '2', mediaName: 'Beta', stage: '06 已确认合作', sampleStatus: '待寄出', shippingCarrier: 'DHL', trackingNumbers: 'OLD1'},
        {id: '3', mediaName: 'Gamma', stage: '07 寄样运输中', sampleStatus: '运输中', trackingNumbers: 'T1'},
    ];
    const summary = {targetCount: 5, confirmedCount: 2, confirmingCount: 1, inProgressShipping: 1, pendingShipCount: 1};
    const requests = [];
    const updated = {...cooperations[1], shippingCarrier: null, trackingNumbers: null, sampleStatus: '待寄出'};
    const view = setup({submissions: [{id: 's1', status: 'pending'}], cooperations, summary}, async (url, options) => {
        const body = JSON.parse(options.body);
        requests.push(body);
        return {ok: true, json: async () => ({cooperation: updated, inProgressShipping: 1, confirmedCount: 2, confirmingCount: 1, pendingShipCount: 2})};
    });
    view.run('renderPortal()');
    assert.equal(view.node('#kpi-confirming-note').hidden, false);
    assert.equal(view.node('#kpi-confirming-note').textContent, '另有 1 家待确认条件');

    const coopPills = view.filterGroups['#cooperation-filters button'];
    assert.deepEqual(coopPills.map(b => b.dataset.filter), ['all', 'confirming', 'pending_ship', 'in_transit', 'received']);
    assert.deepEqual(coopPills.map(b => b.querySelector('.count').textContent), ['3', '1', '1', '1', '0']);
    coopPills[1].fire('click');
    assert.deepEqual(view.visible('#cooperations'), ['1']);

    // Followup filter in history is always visible (never hidden)
    const histFollowup = view.filterGroups['#history-filters button'][1];
    assert.equal(histFollowup.dataset.filter, 'followup');
    assert.notEqual(histFollowup.hidden, true);
    histFollowup.fire('click');
    assert.equal(histFollowup.getAttribute('aria-pressed'), 'true');
    view.filterGroups['#history-filters button'][0].fire('click');
    assert.notEqual(histFollowup.hidden, true);

    // Clear tracking & carrier with allowClear: true
    coopPills[0].fire('click');
    const betaCard = view.node('#cooperations').children[1];
    const form = betaCard.querySelector('form');
    form.elements.shippingCarrier.value = '';
    form.elements.trackingNumbers.value = '';
    form.elements.sampleStatus.value = '待寄出';
    await form.fire('submit');
    assert.equal(requests[0].allowClear, true);
    assert.equal(requests[0].trackingNumbers, '');
    assert.equal(requests[0].shippingCarrier, '');
});

test('P0-3: first visit shows non-intrusive onboarding banner instead of auto-launching full-screen tour', async () => {
    const key = 'project.' + 'a'.repeat(64);
    const fixture = {submissions: [], cooperations: [], coverages: [], summary: {}};
    const storage = new Map();
    const view = setup(fixture, async () => ({ok: true, json: async () => fixture}), {
        href: 'https://pr.example.test/?entryPoint=prReview#' + key,
        storage,
    });
    await view.ready;
    assert.equal(view.node('#onboarding-banner').hidden, false);
    assert.equal(storage.get('prReview.tourSeen.v1'), undefined);
    view.node('#onboarding-dismiss-btn').fire('click');
    assert.equal(view.node('#onboarding-banner').hidden, true);
    assert.equal(storage.get('prReview.tourSeen.v1'), '1');
});

test('P0-4 & P1-1: quick decision buttons one-click free approve, budget-confirm paid approve, quick reasons, and 8s undo', async () => {
    const freeRow = {id: 'free-1', name: 'FreeMedia', status: 'submitted', revision: 0, cooperationMode: '免费寄样'};
    const paidRow = {id: 'paid-1', name: 'PaidMedia', status: 'submitted', revision: 0, cooperationMode: '付费合作', quotedFee: 1500, feeCurrency: 'EUR', deliverables: '一条深度视频'};
    const portal = {submissions: [freeRow, paidRow], cooperations: [], coverages: [], summary: {}};
    const requests = [];
    const view = setup(portal, async (url, options) => {
        const body = JSON.parse(options.body);
        requests.push(body);
        if (body.action === 'decide') {
            const src = portal.submissions.find(s => s.id === body.id);
            return {ok: true, json: async () => ({...src, status: body.decision, revision: src.revision + 1, reason: body.reason, actor: body.actorName})};
        }
        if (body.action === 'undoDecision') {
            const src = portal.submissions.find(s => s.id === body.id);
            return {ok: true, json: async () => ({...src, status: 'submitted', revision: src.revision + 1, reason: ''})};
        }
        return {ok: true, json: async () => portal};
    });
    view.run('renderPortal()');

    const [freeCard, paidCard] = view.node('#pending-reviews').children;
    // Free media: clicking approve submits immediately!
    const freeApprove = freeCard.querySelector('.quick-decision-bar').querySelector('.decision-btn-approved');
    await freeApprove.fire('click');
    assert.equal(requests[0].action, 'decide');
    assert.equal(requests[0].id, 'free-1');
    assert.equal(requests[0].decision, 'approved');
    assert.equal(view.node('#notice-action').hidden, false);
    assert.equal(view.node('#notice-action').textContent, '撤销');
    assert.equal(view.visible('#pending-reviews').length, 1);

    // Click Undo in toast -> reverts free-1 back to submitted!
    await view.node('#notice-action').fire('click');
    assert.ok(requests.some(r => r.action === 'undoDecision' && r.id === 'free-1' && r.revision === 1));
    assert.equal(view.visible('#pending-reviews').length, 2);

    // Paid media: clicking approve opens inline budget confirmation instead of immediate submit
    const reqCountBefore = requests.length;
    const paidCardNow = view.node('#pending-reviews').children.find(c => c.dataset.id === 'paid-1');
    paidCardNow.querySelector('.quick-decision-bar').querySelector('.decision-btn-approved').fire('click');
    assert.equal(requests.length, reqCountBefore);
    const paidForm = paidCardNow.querySelector('form');
    assert.equal(paidForm.hidden, false);
    assert.equal(paidForm.querySelector('.paid-confirm-box').hidden, false);
    assert.match(paidForm.querySelector('.paid-confirm-summary').textContent, /EUR 1,500/);
    assert.equal(paidForm.querySelector('button[type="submit"]').textContent, '确认批准合作');

    // Clicking needs_info shows quick reason chips that append to textarea
    paidCardNow.querySelector('.quick-decision-bar').querySelector('.decision-btn-needs_info').fire('click');
    const chips = paidForm.querySelector('.quick-reasons').children;
    assert.ok(chips.length >= 4);
    chips[0].fire('click');
    chips[1].fire('click');
    assert.equal(paidForm.elements.reason.value, '需补充报价；需看近期案例');
    assert.equal(paidForm.elements.reason.required, true);
});

test('P1-2: first submission without actor name prompts modal once and continues submission automatically', async () => {
    const row = {id: 'r1', name: 'MediaA', status: 'submitted', revision: 0};
    const portal = {submissions: [row], cooperations: [], coverages: [], summary: {}};
    const requests = [];
    const view = setup(portal, async (url, options) => {
        const body = JSON.parse(options.body);
        requests.push(body);
        if (body.action === 'decide') return {ok: true, json: async () => ({...row, status: 'pending', revision: 1, actor: body.actorName})};
        return {ok: true, json: async () => portal};
    }, {emptyActor: true, storage: new Map()});
    view.run('renderPortal()');

    const card = view.node('#pending-reviews').children[0];
    const pendingClick = card.querySelector('.decision-btn-pending').fire('click');
    assert.equal(view.node('#actor-dialog').open, true);
    assert.equal(requests.length, 0);

    view.node('#actor-dialog-input').value = ' 品牌总监-王琳 ';
    view.node('#actor-dialog-form').fire('submit');
    await pendingClick;

    assert.equal(view.node('#actor-dialog').open, false);
    assert.equal(view.node('#header-actor-input').value, '品牌总监-王琳');
    assert.equal(view.storage.get('prReview.actorName.v1'), '品牌总监-王琳');
    assert.equal(requests[0].action, 'decide');
    assert.equal(requests[0].actorName, '品牌总监-王琳');
});

test('P1-3: pending filters, market filter, sorting, budget summary, and resubmission revisionNote compare', () => {
    const submissions = [
        {id: 'a', name: 'Alpha', status: 'submitted', markets: ['DE'], cooperationMode: '免费寄样', monthlyVisits: 100000, submittedAt: '2026-11-20 10:00:00'},
        {id: 'b', name: 'Beta', status: 'submitted', markets: ['US'], cooperationMode: '付费合作', quotedFee: 2000, feeCurrency: 'USD', monthlyVisits: 500000, submittedAt: '2026-11-22 10:00:00',
            roundNumber: 2, previousFeedback: {decision: 'needs_info', actor: 'Lisa', reason: '请补报价'}, revisionNote: '已补充最新报价 USD 2,000'},
        {id: 'c', name: 'Gamma', status: 'submitted', markets: ['DE'], cooperationMode: '混合模式', quotedFee: 800, feeCurrency: 'EUR', monthlyVisits: 300000, submittedAt: '2026-11-21 10:00:00'},
    ];
    const view = setup({submissions, cooperations: [], coverages: [], summary: {}});
    view.run('renderPortal()');

    // Budget summary shows count & fee subtotals
    const budgetText = view.node('#pending-budget-summary').textContent;
    assert.match(budgetText, /当前筛选待审 3 家（免费 1 · 付费\/混合 2）/);
    assert.match(budgetText, /USD 2,000/);
    assert.match(budgetText, /EUR 800/);

    // Resubmission compare renders both previousFeedback and revisionNote
    const betaCard = view.node('#pending-reviews').children.find(c => c.dataset.id === 'b');
    assert.equal(betaCard.querySelector('.round-badge').textContent, '第 2 轮 · 复审');
    assert.equal(betaCard.querySelector('.resubmission-compare').hidden, false);
    assert.equal(betaCard.querySelector('.revision-note-box').hidden, false);
    assert.equal(betaCard.querySelector('.revision-note-text').textContent, '已补充最新报价 USD 2,000');

    // Filter by resubmitted
    view.filterGroups['#pending-filters button'][1].fire('click');
    assert.deepEqual(view.visible('#pending-reviews'), ['b']);

    // Reset filter and sort by visits_desc
    view.filterGroups['#pending-filters button'][0].fire('click');
    view.node('#pending-sort').value = 'visits_desc';
    view.node('#pending-sort').fire('change');
    assert.deepEqual(view.visible('#pending-reviews'), ['b', 'c', 'a']);

    // Filter by market DE
    view.node('#pending-market-filter').value = 'DE';
    view.node('#pending-market-filter').fire('change');
    assert.deepEqual(view.visible('#pending-reviews'), ['c', 'a']);
});

test('P2-1: pending table mode opens comparison drawer with prev/next navigation', () => {
    const submissions = [
        {id: '1', name: 'MediaOne', status: 'submitted', markets: ['DE'], submittedAt: '2026-11-22 10:00:00'},
        {id: '2', name: 'MediaTwo', status: 'submitted', markets: ['US'], submittedAt: '2026-11-21 10:00:00'},
    ];
    const view = setup({submissions, cooperations: [], coverages: [], summary: {}});
    view.run('renderPortal()');

    view.node('#pending-toolbar [data-pending-view="table"]').fire('click');
    assert.equal(view.node('#pending-reviews').dataset.viewMode, 'table');
    assert.equal(view.node('#pending-table-header').hidden, false);

    const firstRow = view.node('#pending-reviews').children[0].querySelector('.table-row');
    firstRow.fire('click');
    assert.equal(view.node('#review-drawer').open, true);
    assert.equal(view.node('#drawer-position').textContent, '1 / 2');
    assert.equal(view.node('#drawer-prev').disabled, true);
    assert.equal(view.node('#drawer-next').disabled, false);

    view.node('#drawer-next').fire('click');
    assert.equal(view.node('#drawer-position').textContent, '2 / 2');
    assert.equal(view.node('#drawer-next').disabled, true);
});

test('P2-2: tracking numbers render carrier tracking links and compact inline entry saves on Enter and advances focus', async () => {
    const cooperations = [
        {id: '1', mediaName: 'Alpha', stage: '06 已确认合作', sampleStatus: '待寄出', shippingCarrier: 'DHL'},
        {id: '2', mediaName: 'Beta', stage: '06 已确认合作', sampleStatus: '待寄出', shippingCarrier: '顺丰', trackingNumbers: 'SF123456'},
        {id: '3', mediaName: 'Gamma', stage: '07 寄样运输中', sampleStatus: '运输中', shippingCarrier: 'OtherCourier', trackingNumbers: 'TRK999'},
    ];
    const requests = [];
    const view = setup({submissions: [], cooperations, coverages: [], summary: {}}, async (url, options) => {
        const body = JSON.parse(options.body);
        requests.push(body);
        return {ok: true, json: async () => ({
            cooperation: {...cooperations[0], shippingCarrier: body.shippingCarrier, trackingNumbers: body.trackingNumbers, sampleStatus: body.sampleStatus},
            inProgressShipping: 2, confirmedCount: 3, confirmingCount: 0, pendingShipCount: 1,
        })};
    });
    view.run('renderPortal()');

    // Check tracking links generated for SF and fallback 17TRACK
    const betaLinks = view.node('#cooperations').children[1].querySelectorAll('.tracking-link');
    assert.equal(betaLinks.length, 1);
    assert.match(betaLinks[0].href, /sf-express\.com/);
    const gammaLinks = view.node('#cooperations').children[2].querySelectorAll('.tracking-link');
    assert.match(gammaLinks[0].href, /17track\.net/);

    // Switch to compact and press Enter on inline tracking input
    view.node('#cooperation-toolbar [data-view="compact"]').fire('click');
    const alphaCard = view.node('#cooperations').children[0];
    const inlineTracking = alphaCard.querySelector('.inline-tracking');
    inlineTracking.value = 'DHL8888';
    inlineTracking.fire('input');
    await inlineTracking.fire('keydown', {key: 'Enter'});

    assert.equal(requests[0].action, 'updateShipping');
    assert.equal(requests[0].trackingNumbers, 'DHL8888');
    assert.equal(requests[0].allowClear, true);
    // Focus advanced to next visible card's inline tracking input
    assert.equal(view.node('#cooperations').children[1].querySelector('.inline-tracking').focused, true);
});

test('P2-3: client portal copies review summary and CRM link modal isolates shippingKey with chat messages', async () => {
    const portal = {
        project: 'OMNI X1 Pro',
        submissions: [
            {id: '1', name: 'M1', status: 'approved'},
            {id: '2', name: 'M2', status: 'needs_info'},
            {id: '3', name: 'M3', status: 'submitted'},
        ],
        cooperations: [], coverages: [], summary: {},
    };
    const view = setup(portal);
    view.run('renderPortal()');
    assert.equal(view.node('#copy-review-summary-btn').hidden, false);
    await view.node('#copy-review-summary-btn').fire('click');
    assert.equal(view.clipboard.length, 1);
    assert.match(view.clipboard[0], /【OMNI X1 Pro】当前累计已审核 2 家媒体审核/);
    assert.match(view.clipboard[0], /通过 1 家、需补充资料 1 家/);
    assert.match(view.clipboard[0], /另有 1 家待审核/);

    // Test CRM link modal with isolated shippingKey & message templates
    const baseUrl = 'https://pr.example.test/crm/?discard=1#old';
    const fullKey = 'project.' + 'a'.repeat(64);
    const shipKey = 'project.ship.' + 'b'.repeat(64);
    let Modal;
    const modalClip = [];
    vm.runInNewContext(readFileSync(join(client, 'views/pr-review-link.js'), 'utf8'), {
        URL, window: {location: {href: baseUrl}},
        define: (_, factory) => { Modal = factory(class {}); },
        Espo: {
            Ajax: {postRequest: async () => ({key: fullKey, shippingKey: shipKey, baseUrl, projectName: 'OMNI X1', pendingCount: 5, pendingShipCount: 2})},
            Ui: {success() {}, notify() {}},
        },
        navigator: {clipboard: {writeText: async value => modalClip.push(value)}},
    });
    const modal = new Modal();
    modal.options = {projectId: 'project'};
    await modal.request('read');
    const data = modal.data();
    assert.equal(data.link, 'https://pr.example.test/crm/?entryPoint=prReview#' + fullKey);
    assert.equal(data.shippingLink, 'https://pr.example.test/crm/?entryPoint=prReview&tab=cooperation&filter=pending_ship#' + shipKey);
    assert.notEqual(fullKey, shipKey);
    await modal.actionCopyClientMessage();
    await modal.actionCopyWarehouseMessage();
    assert.match(modalClip[0], /【OMNI X1】.*5 家待审核媒体/);
    assert.ok(modalClip[0].includes(data.link));
    assert.match(modalClip[1], /【OMNI X1】仓库同事您好，当前有 2 家媒体待寄样/);
    assert.ok(modalClip[1].includes(data.shippingLink));
});

test('P2-3: CRM massSubmitForReview posts selected IDs and shows skipped reasons', async () => {
    let Handler;
    const ajaxCalls = [];
    const viewsCreated = [];
    let fetched = false;
    let unchecked = false;
    vm.runInNewContext(readFileSync(join(client, 'handlers/pr-review.js'), 'utf8'), {
        define: (_, factory) => { Handler = factory(class {}); },
        Espo: {
            Ajax: {postRequest: async (url, data) => {
                ajaxCalls.push({url, data});
                return {submitted: [{id: 'm1', name: 'GoodMedia'}], skipped: [{id: 'm2', name: 'BadMedia', reason: '缺少送审说明'}]};
            }},
            Ui: {success() {}, warning() {}, notify() {}},
        },
    });
    const handler = new Handler();
    handler.view = {
        allResultIsChecked: false,
        checkedList: ['m1', 'm2'],
        confirm: async (msg, cb) => { assert.match(msg, /2 条/); await cb(); },
        uncheckAll: () => { unchecked = true; },
        collection: {fetch: async () => { fetched = true; }},
        createView: (name, viewName, opts, cb) => { viewsCreated.push({name, opts}); cb({render() {}}); },
    };
    await handler.massSubmitForReview();
    assert.deepEqual(JSON.parse(JSON.stringify(ajaxCalls)), [{url: 'PrReview/media/batch', data: {action: 'batchSubmit', ids: ['m1', 'm2']}}]);
    assert.equal(unchecked, true);
    assert.equal(fetched, true);
    assert.equal(viewsCreated[0].name, 'prReviewBatchResult');
    assert.match(viewsCreated[0].opts.data().lines, /BadMedia：缺少送审说明/);
});

test('release branding, version 1.7.1, and DOM text safety checks', () => {
    const manifest = JSON.parse(readFileSync(join(__dirname, '../manifest.json'), 'utf8'));
    assert.equal(manifest.version, '1.7.1');
    assert.match(html, /<footer>215lab · PR 项目协作门户<\/footer>/);
    assert.match(html, /review\.css\?v=1\.7\.1"/);
    assert.match(html, /review\.js\?v=1\.7\.1"/);
    assert.match(html, /id="onboarding-banner"/);
    assert.match(html, /id="actor-dialog"/);
    assert.match(html, /id="review-drawer"/);
    assert.match(html, /id="notice-action"/);
    assert.doesNotMatch(script, /\b(?:innerHTML|outerHTML|insertAdjacentHTML)\b/);
});

test('CSV adds UTF-8 BOM and escapes commas, quotes, line breaks and formula prefixes', () => {
    const view = setup(null);
    const csv = view.run(String.raw`buildCsv([
        ['媒体', '运单号', '报价'],
        ['A, B "studio"', 'line 1\r\nline 2', 1500],
        ['=SUM(1,1)', '+cmd', '-cmd', '@cmd', '\tcmd', '\rcmd'],
    ])`);
    assert.equal(csv,
        '\uFEFF媒体,运单号,报价\r\n' +
        '"A, B ""studio""","line 1\r\nline 2",1500\r\n' +
        '"\'=SUM(1,1)",\'+cmd,\'-cmd,\'@cmd,\'\tcmd,"\'\rcmd"\r\n');
});
