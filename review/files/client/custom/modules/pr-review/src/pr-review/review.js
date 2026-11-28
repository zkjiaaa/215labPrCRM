'use strict';

const key = location.hash.slice(1);
const labels = {submitted: '待审核', pending: '待定', needs_info: '需补充资料', approved: '已通过', rejected: '不通过'};
const followupStates = ['pending', 'needs_info'];
const decisionHints = {
    '': '请选择审核结果，提交后会实时同步给项目团队。',
    approved: '确认通过后将进入合作确认与寄样排期（提交后短时内可撤销）。',
    needs_info: '将退回项目团队按您的说明补充资料，补齐后会重新送审（请填写具体待补信息）。',
    pending: '先移入「审核记录」暂存，后续随时可点击「修改决定」改判。',
    rejected: '归档为不合作；选择或填写原因有助于团队更精准筛选后续媒体。',
};
const historyDecisionHints = {
    pending: '保持「待定」状态，后续随时可再次点击「修改决定」改判。',
    needs_info: '保持「需补充资料」状态，项目团队补齐资料后会重新送审（请填写具体待补信息）。',
};
const quickReasonPresets = {
    needs_info: ['需补充报价', '需看近期案例', '需确认发布时间', '需核实受众/流量来源', '需补充媒体主页/数据截图'],
    rejected: ['受众不匹配', '流量/互动偏低', '报价超预算', '近期已发竞品', '内容风格不符'],
};

const notice = document.querySelector('#notice');
const noticeIcon = document.querySelector('#notice-icon');
const noticeMessage = document.querySelector('#notice-message');
const noticeAction = document.querySelector('#notice-action');
const noticeAnnouncement = document.querySelector('#notice-announcement');
const template = document.querySelector('#submission');
const shippingTemplate = document.querySelector('#shipping-form');
const pendingList = document.querySelector('#pending-reviews');
const historyList = document.querySelector('#history');
const cooperationList = document.querySelector('#cooperations');
const coverageList = document.querySelector('#coverages');
const pendingFilters = Array.from(document.querySelectorAll('#pending-filters button'));
const historyFilters = Array.from(document.querySelectorAll('#history-filters button'));
const shippingFilters = Array.from(document.querySelectorAll('#cooperation-filters button'));
const pendingMarketWrap = document.querySelector('#pending-market-wrap');
const pendingMarketSelect = document.querySelector('#pending-market-filter');
const pendingSortSelect = document.querySelector('#pending-sort');
const pendingBudgetSummary = document.querySelector('#pending-budget-summary');
const pendingTableHeader = document.querySelector('#pending-table-header');
const jumpToHistory = document.querySelector('#jump-to-history');
const copySummaryBtn = document.querySelector('#copy-review-summary-btn');
const emptyCopySummaryBtn = document.querySelector('#empty-copy-summary');
const onboardingBanner = document.querySelector('#onboarding-banner');
const actorDialog = document.querySelector('#actor-dialog');
const actorDialogForm = document.querySelector('#actor-dialog-form');
const actorDialogInput = document.querySelector('#actor-dialog-input');
const actorDialogCancel = document.querySelector('#actor-dialog-cancel');
const reviewDrawer = document.querySelector('#review-drawer');
const drawerBody = document.querySelector('#drawer-body');
const drawerPosition = document.querySelector('#drawer-position');
const drawerPrev = document.querySelector('#drawer-prev');
const drawerNext = document.querySelector('#drawer-next');
const drawerClose = document.querySelector('#drawer-close');

const searchFields = {
    pending: ['name', 'markets', 'format', 'brief', 'revisionNote', 'cooperationMode'],
    history: ['name', 'markets', 'format', 'brief', 'reason'],
    cooperation: ['mediaName', 'markets', 'sampleSku', 'shippingCarrier', 'trackingNumbers'],
    coverage: ['title', 'mediaName', 'cooperationTypes', 'contentType'],
};
const csvExports = {
    cooperation: {
        filename: '合作与寄样进度.csv',
        columns: [
            ['媒体名称', 'mediaName'], ['市场', 'markets'], ['当前阶段', 'stage'],
            ['合作模式', 'cooperationMode'], ['样机型号', 'sampleSku'], ['留样规则', 'sampleRetention'],
            ['收件人', 'shippingRecipient'], ['收件地址', 'shippingAddress'],
            ['承运商', 'shippingCarrier'], ['运单号', 'trackingNumbers'],
            ['发货日期', 'shippedAt'], ['签收日期', 'deliveredAt'], ['寄样状态', 'sampleStatus'],
            ['预计发布窗口', 'expectedPublishWindow'],
        ],
    },
    coverage: {
        filename: '已上线报道.csv',
        columns: [
            ['报道标题', 'title'], ['关联媒体', 'mediaName'], ['内容类型', 'contentType'],
            ['发布日期', 'publishedOn', formatPublishedOn], ['合作类型', 'cooperationTypes'], ['报道倾向', 'sentiment'],
            ['预估曝光', 'estimatedViews'], ['实际阅读', 'actualReads'], ['实际播放', 'actualViews'],
            ['互动量', 'engagement'], ['数据口径', 'dataNature'], ['报道链接', 'coverageUrl'],
        ],
    },
};

const actorNameKey = 'prReview.actorName.v1';
const viewModeKey = 'prReview.viewMode.v1';
const pendingViewKey = 'prReview.pendingView.v1';
const tourSeenKey = 'prReview.tourSeen.v1';
const shippingStatuses = ['运输中', '已签收', '待寄出'];
const receivedStatuses = ['已签收', '评测中', '媒体留存'];
const cardVersions = new WeakMap();

let portal = null;
let pendingFilter = 'all';
let pendingMarket = 'all';
let pendingSort = 'newest';
let historyFilter = 'all';
let shippingFilter = 'all';
let refreshVersion = 0;
let requestQueue = Promise.resolve();
let actorName = readStorage(actorNameKey, normalizeActorName, '');
let noticeTimer;
let noticeActionHandler = null;
let pendingActorResolve = null;
let drawerRowId = null;
const sessionDecisions = new Map();

function normalizeActorName(value) {
    return Array.from(String(value ?? '').trim()).slice(0, 60).join('');
}

function readStorage(storageKey, parse, fallback) {
    try {
        const value = localStorage.getItem(storageKey);
        return value == null ? fallback : parse(value);
    } catch {
        return fallback;
    }
}

function writeStorage(storageKey, value) {
    try {
        localStorage.setItem(storageKey, value);
    } catch {
        // Ignore storage write errors in restricted browsing modes.
    }
}

function setActorName(value) {
    actorName = normalizeActorName(value);
    writeStorage(actorNameKey, actorName);
    const header = document.querySelector('#header-actor-input');
    if (header && header.value !== actorName) header.value = actorName;
}

function bindHeaderActorInput(input) {
    if (!input) return;
    input.value = actorName;
    input.addEventListener('input', () => {
        actorName = normalizeActorName(input.value);
        writeStorage(actorNameKey, actorName);
    });
}

function ensureActorName() {
    if (actorName) return Promise.resolve(actorName);
    if (!actorDialog || typeof actorDialog.showModal !== 'function') {
        const header = document.querySelector('#header-actor-input');
        const fallback = normalizeActorName(header?.value || '');
        if (fallback) {
            setActorName(fallback);
            return Promise.resolve(fallback);
        }
        showNotice('error', '请先在右上角填写您的操作人称呼后再提交。');
        header?.focus();
        return Promise.resolve(null);
    }
    return new Promise(resolve => {
        pendingActorResolve = resolve;
        actorDialogInput.value = '';
        actorDialogInput.setCustomValidity('');
        if (!actorDialog.open) actorDialog.showModal();
        actorDialogInput.focus();
    });
}

if (actorDialogForm) {
    actorDialogInput?.addEventListener('input', () => {
        const clean = normalizeActorName(actorDialogInput.value);
        actorDialogInput.setCustomValidity(actorDialogInput.value && !clean ? '请填写操作人姓名或称呼。' : '');
    });
    actorDialogForm.addEventListener('submit', event => {
        event.preventDefault();
        const clean = normalizeActorName(actorDialogInput.value);
        if (!clean) {
            actorDialogInput.setCustomValidity('请填写操作人姓名或称呼。');
            actorDialogInput.focus();
            return;
        }
        setActorName(clean);
        const resolve = pendingActorResolve;
        pendingActorResolve = null;
        if (actorDialog.open) actorDialog.close('confirm');
        resolve?.(clean);
    });
    actorDialogCancel?.addEventListener('click', () => {
        if (actorDialog.open) actorDialog.close('cancel');
    });
    actorDialog?.addEventListener('close', () => {
        const resolve = pendingActorResolve;
        pendingActorResolve = null;
        resolve?.(null);
    });
}

function buildCsv(rows) {
    const cell = value => {
        let text = Array.isArray(value) ? value.join(' / ') : String(value ?? '');
        if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
        return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
    };
    return '\uFEFF' + rows.map(row => row.map(cell).join(',')).join('\r\n') + '\r\n';
}

function downloadCsv({filename, columns}, rows) {
    const csv = buildCsv([
        columns.map(([label]) => label),
        ...rows.map(row => columns.map(([, field, format]) => format ? format(row[field]) : row[field])),
    ]);
    const url = URL.createObjectURL(new Blob([csv], {type: 'text/csv;charset=utf-8'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.append(link);
    try {
        link.click();
    } finally {
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
}

function request(data) {
    // Apply portal responses in order so a refresh cannot overwrite a newer shipping save.
    const pending = requestQueue.then(() => sendRequest(data));
    requestQueue = pending.catch(() => {});
    return pending;
}

async function sendRequest(data) {
    const url = new URL(location.href);
    url.hash = '';
    const response = await fetch(url, {
        method: 'POST', credentials: 'omit', mode: 'same-origin',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({...data, key}),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message || '操作失败，请刷新页面重试。');
    return result;
}

function display(value) {
    if (Array.isArray(value)) return value.map(display).filter(Boolean).join(' / ');
    if (typeof value === 'number') return value.toLocaleString('zh-CN');
    return typeof value === 'string' ? value : '';
}

function numericMetric(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
    const raw = String(value ?? '').replace(/,/g, '').trim();
    const match = raw.match(/(\d+(?:\.\d+)?)\s*([kKmMwW万])?/);
    if (!match) return 0;
    const base = Number(match[1]);
    if (!Number.isFinite(base)) return 0;
    const unit = (match[2] || '').toLowerCase();
    if (unit === 'k') return base * 1000;
    if (unit === 'm') return base * 1000000;
    if (unit === 'w' || unit === '万') return base * 10000;
    return base;
}

function normalizeSearch(text) {
    return text.normalize('NFKC').toLowerCase();
}

function matchesSearch(row, fields, terms) {
    if (!terms.length) return true;
    const text = normalizeSearch(fields.map(field => display(row[field])).join(' '));
    return terms.every(term => text.includes(term));
}

function bindSearch(panel, onInput) {
    const toolbar = document.querySelector(`#${panel}-toolbar`);
    const input = toolbar.querySelector('input');
    const clear = toolbar.querySelector('.search-clear');
    input.addEventListener('input', onInput);
    clear.addEventListener('click', () => {
        input.value = '';
        input.focus();
        onInput();
    });
    const exportButton = toolbar.querySelector('.csv-export');
    const search = {toolbar, input, clear, count: toolbar.querySelector('.search-count'), exportButton, visibleRows: []};
    exportButton?.addEventListener('click', () => {
        if (search.visibleRows.length) downloadCsv(csvExports[panel], search.visibleRows);
    });
    return search;
}

function filterCards(panel, list, rows, matchesFilter, emptyMessages) {
    const search = searches[panel];
    const {toolbar, input, clear, count, exportButton} = search;
    const terms = normalizeSearch(input.value).split(/\s+/).filter(Boolean);
    const matching = rows.filter(row => matchesSearch(row, searchFields[panel], terms));
    search.visibleRows = matching.filter(matchesFilter);
    const visible = new Set(search.visibleRows.map(row => String(row.id)));
    for (const card of list.children) card.hidden = !visible.has(card.dataset.id);
    if (exportButton) exportButton.disabled = visible.size === 0;

    toolbar.hidden = false;
    clear.hidden = !input.value;
    const message = `匹配 ${display(visible.size)} 项`;
    if (count.textContent !== message) count.textContent = message;
    const empty = document.querySelector(`#${panel}-empty`);
    if (empty) {
        empty.hidden = visible.size > 0;
        empty.textContent = emptyMessages[rows.length ? 1 : 0];
    }
    return matching;
}

function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = display(text);
    if (className) node.className = className;
    return node;
}

function details(container, pairs) {
    for (const [label, value] of pairs) {
        const text = display(value);
        if (!text) continue;
        const group = element('div');
        group.append(element('dt', label), element('dd', text));
        container.append(group);
    }
}

function renderMetaChips(container, values) {
    for (const value of values) {
        const text = display(value).trim();
        if (text) container.append(element('span', text, 'meta-chip'));
    }
}

function monthlyVisitsChip(value) {
    const text = display(value).trim();
    if (!text) return '';
    const visits = Number(value);
    return '月访 ' + (Number.isFinite(visits) ? display(visits) : text);
}

function safeLink(link, value) {
    // Validate again at the DOM boundary, including historical snapshots.
    try {
        const url = new URL(value);
        if (!['http:', 'https:'].includes(url.protocol)) throw new Error('scheme');
        link.href = url.href;
        link.hidden = false;
    } catch {
        link.removeAttribute('href');
        link.hidden = true;
    }
}

function externalLink(label, url, className) {
    const link = element('a', label, className);
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    safeLink(link, url);
    return link;
}

function trackingUrl(carrier, trackingNumber) {
    const enc = encodeURIComponent(trackingNumber);
    const normalized = display(carrier).trim().toLowerCase();
    if (normalized.includes('dhl')) return 'https://www.dhl.com/global-en/home/tracking.html?tracking-id=' + enc;
    if (normalized.includes('ups')) return 'https://www.ups.com/track?tracknum=' + enc;
    if (normalized.includes('fedex')) return 'https://www.fedex.com/fedextrack/?trknbr=' + enc;
    if (normalized.includes('dpd')) return 'https://tracking.dpd.de/status/en_US/parcel/' + enc;
    if (normalized.includes('gls')) return 'https://gls-group.com/GROUP/en/parcel-tracking?match=' + enc;
    if (normalized.includes('顺丰') || normalized === 'sf' || normalized.includes('sf express')) {
        return 'https://www.sf-express.com/chn/sc/dynamic_function/waybill/#search/bill-number/' + enc;
    }
    return 'https://t.17track.net/zh-cn#nums=' + enc;
}

function formatFee(value, currency) {
    if (!display(value).trim() || !Number.isFinite(Number(value))) return '';
    const amount = Number(value).toLocaleString('zh-CN', {maximumFractionDigits: 2});
    return [display(currency).trim(), amount].filter(Boolean).join(' ');
}

function isCommercialRow(row) {
    return ['付费合作', '混合模式'].includes(row.cooperationMode) ||
        Boolean(display(row.quotedFee).trim()) || Boolean(display(row.approvedBudget).trim()) ||
        Boolean(display(row.deliverables).trim());
}

function requiresBudgetConfirmation(row) {
    return ['付费合作', '混合模式'].includes(row.cooperationMode) ||
        Boolean(display(row.quotedFee).trim()) || Boolean(display(row.approvedBudget).trim());
}

function commercialMetrics(row) {
    if (!isCommercialRow(row)) return [];
    return [
        ['媒体报价', formatFee(row.quotedFee, row.feeCurrency)],
        ['核准预算', formatFee(row.approvedBudget, row.feeCurrency)],
        ['交付权益', row.deliverables],
        ['素材授权', row.usageRights],
        ['排他条款', row.exclusivityTerms],
    ];
}

function budgetConfirmSummary(row) {
    const parts = [];
    if (display(row.cooperationMode).trim()) parts.push('合作模式：' + display(row.cooperationMode).trim());
    const fee = formatFee(row.quotedFee, row.feeCurrency);
    if (fee) parts.push('媒体报价：' + fee);
    const budget = formatFee(row.approvedBudget, row.feeCurrency);
    if (budget) parts.push('核准预算：' + budget);
    if (display(row.deliverables).trim()) parts.push('交付权益：' + display(row.deliverables).trim());
    return (parts.length ? parts.join(' · ') + '。' : '') + '确认通过后将进入合作确认与排期（提交后短时内可撤销）。';
}

function fillDecisionTime(time, value) {
    const timestamp = display(value).trim().replace(' ', 'T');
    if (!timestamp) return false;
    const date = new Date(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(timestamp) ? timestamp : timestamp + 'Z');
    if (!Number.isFinite(date.getTime())) return false;
    time.dateTime = date.toISOString().replace('.000Z', 'Z');
    const clock = [date.getHours(), date.getMinutes()].map(part => String(part).padStart(2, '0')).join(':');
    time.textContent = localDate(date) + ' ' + clock;
    return true;
}

function formatPublishedOn(value) {
    return display(value).trim().match(/^\d{4}-\d{2}-\d{2}(?=$|[T ])/)?.[0] ?? '';
}

function renderPreviousFeedback(callout, feedback) {
    const badge = callout.querySelector('.status');
    badge.textContent = labels[feedback.decision] || '未知状态';
    badge.dataset.state = feedback.decision;
    const meta = callout.querySelector('.previous-meta');
    const actor = display(feedback.actor);
    const hasTime = fillDecisionTime(meta.querySelector('time'), feedback.at);
    meta.querySelector('.previous-actor').textContent = actor && (hasTime ? actor + ' · ' : actor);
    meta.hidden = !actor && !hasTime;
    callout.querySelector('.reason').textContent = display(feedback.reason) || '未填写意见。';
    callout.hidden = false;
}

function renderQuickReasonChips(container, decision, textarea) {
    while (container.firstElementChild) container.firstElementChild.remove();
    const presets = quickReasonPresets[decision];
    if (!presets || !presets.length) {
        container.hidden = true;
        return;
    }
    container.hidden = false;
    for (const label of presets) {
        const chip = element('button', label, 'quick-reason-chip');
        chip.type = 'button';
        chip.setAttribute('aria-pressed', 'false');
        chip.addEventListener('click', () => {
            const current = textarea.value.trim();
            const segments = current ? current.split(/[；;]\s*/).filter(Boolean) : [];
            const idx = segments.indexOf(label);
            if (idx >= 0) {
                segments.splice(idx, 1);
                chip.setAttribute('aria-pressed', 'false');
            } else {
                segments.push(label);
                chip.setAttribute('aria-pressed', 'true');
            }
            textarea.value = segments.join('；');
            textarea.dispatchEvent(new Event('input'));
            textarea.focus();
        });
        container.append(chip);
    }
}

function syncQuickReasonChips(container, text) {
    const segments = new Set(String(text || '').trim().split(/[；;]\s*/).filter(Boolean));
    for (const chip of container.children) {
        chip.setAttribute('aria-pressed', String(segments.has(chip.textContent)));
    }
}

function renderPendingTableRow(card, row) {
    const rowEl = element('div', undefined, 'table-row');
    const mediaCell = element('div', undefined, 'table-cell table-cell-media');
    mediaCell.append(element('strong', display(row.name) || '媒体'));
    const sub = element('div', undefined, 'table-sub');
    if (row.previousFeedback || (row.roundNumber && row.roundNumber > 1)) {
        sub.append(element('span', `第 ${row.roundNumber || 2} 轮 · 复审`, 'round-badge'));
    }
    const marketText = display(row.markets).trim();
    if (marketText) sub.append(element('span', marketText));
    const typeText = display(row.mediaTypes).trim();
    if (typeText) sub.append(element('span', typeText));
    mediaCell.append(sub);

    const commercialCell = element('div', undefined, 'table-cell');
    const modeText = display(row.cooperationMode).trim() || '免费合作';
    commercialCell.append(element('div', modeText));
    const fee = formatFee(row.quotedFee, row.feeCurrency) || formatFee(row.approvedBudget, row.feeCurrency);
    if (fee) commercialCell.append(element('div', fee, 'table-fee'));

    const reachCell = element('div', undefined, 'table-cell');
    const reachParts = [
        monthlyVisitsChip(row.monthlyVisits),
        display(row.followerCount).trim() && ('粉丝 ' + display(row.followerCount).trim()),
        display(row.avgViews).trim() && ('均播 ' + display(row.avgViews).trim()),
    ].filter(Boolean);
    reachCell.textContent = reachParts.join(' · ') || '—';

    const briefCell = element('div', display(row.brief).trim() || display(row.format).trim() || '—', 'table-cell table-brief');
    briefCell.title = briefCell.textContent;

    const actionsCell = element('div', undefined, 'table-actions');
    const approveBtn = element('button', '通过', 'decision-btn decision-btn-approved');
    approveBtn.type = 'button';
    approveBtn.addEventListener('click', event => {
        event.stopPropagation();
        if (requiresBudgetConfirmation(row)) {
            openReviewDrawer(row.id, 'approved');
            return;
        }
        return submitQuickDecision(row, 'approved', '', card);
    });
    const infoBtn = element('button', '补料', 'decision-btn decision-btn-needs_info');
    infoBtn.type = 'button';
    infoBtn.addEventListener('click', event => {
        event.stopPropagation();
        openReviewDrawer(row.id, 'needs_info');
    });
    const rejectBtn = element('button', '不通过', 'decision-btn decision-btn-rejected');
    rejectBtn.type = 'button';
    rejectBtn.addEventListener('click', event => {
        event.stopPropagation();
        openReviewDrawer(row.id, 'rejected');
    });
    const detailBtn = element('button', '详情', 'button-secondary');
    detailBtn.type = 'button';
    detailBtn.addEventListener('click', event => {
        event.stopPropagation();
        openReviewDrawer(row.id);
    });
    actionsCell.append(approveBtn, infoBtn, rejectBtn, detailBtn);

    rowEl.append(mediaCell, commercialCell, reachCell, briefCell, actionsCell);
    rowEl.addEventListener('click', () => openReviewDrawer(row.id));
    card.insertBefore(rowEl, card.firstElementChild);
}

function renderSubmission(row, options = {}) {
    const inDrawer = Boolean(options.inDrawer);
    const card = template.content.firstElementChild.cloneNode(true);
    const get = selector => card.querySelector(selector);
    const submitted = row.status === 'submitted';
    get('.name').textContent = display(row.name) || '媒体';
    const roundBadge = get('.round-badge');
    if (roundBadge && (row.previousFeedback || (row.roundNumber && row.roundNumber > 1))) {
        roundBadge.textContent = `第 ${row.roundNumber || 2} 轮 · 复审`;
        roundBadge.hidden = false;
    }
    const submittedTimeWrap = get('.submitted-time');
    if (submittedTimeWrap && row.submittedAt) {
        submittedTimeWrap.hidden = !fillDecisionTime(submittedTimeWrap.querySelector('time'), row.submittedAt);
    }

    get('.format').textContent = display(row.format);
    const brief = get('.brief');
    brief.textContent = display(row.brief);
    if (!inDrawer && (brief.textContent.length > 180 || (brief.textContent.match(/\r\n?|\n/g) || []).length >= 4)) {
        const toggle = get('.brief-toggle');
        brief.id = 'brief-' + row.id;
        brief.classList.add('is-clamped');
        toggle.setAttribute('aria-controls', brief.id);
        toggle.hidden = false;
        toggle.addEventListener('click', () => {
            const clamped = brief.classList.toggle('is-clamped');
            toggle.setAttribute('aria-expanded', String(!clamped));
            toggle.textContent = clamped ? '展开全文' : '收起全文';
        });
    }
    get('.status').textContent = row.status === 'needs_info'
        ? '需补充资料 · 等团队补交' : labels[row.status] || '未知状态';
    get('.status').dataset.state = row.status;
    renderMetaChips(get('.meta-chips'), [row.markets, row.mediaTypes, row.cooperationMode, monthlyVisitsChip(row.monthlyVisits)]);

    const commPairs = commercialMetrics(row);
    const commBox = get('.commercial-box');
    const metricsDl = get('.metrics');
    if (commPairs.length && commBox) {
        const commDl = commBox.querySelector('.commercial-metrics');
        details(commDl, commPairs);
        const feePill = commBox.querySelector('.commercial-fee-pill');
        const mainFee = formatFee(row.quotedFee, row.feeCurrency) || formatFee(row.approvedBudget, row.feeCurrency);
        if (feePill && mainFee) {
            feePill.textContent = mainFee;
            feePill.hidden = false;
        }
        commBox.hidden = commDl.children.length === 0;
    }
    details(metricsDl, [
        ['主要平台', row.primaryPlatform],
        ['流量口径', [row.trafficMetricType, row.trafficScope, row.trafficPeriod, row.trafficSourceType]],
        ['社媒粉丝', row.followerCount], ['平均播放量', row.avgViews],
        ['竞品覆盖', row.competitorCoverage], ['受众概况', row.audience],
        ...(commBox ? [] : commPairs),
    ]);
    safeLink(get('.website'), row.website);
    safeLink(get('.kit'), row.materialsUrl);

    if (!submitted) {
        const feedback = get('.feedback');
        const actor = display(row.actor);
        feedback.querySelector('.feedback-author').textContent = actor ? '甲方意见 · ' + actor : '甲方意见';
        feedback.querySelector('.reason').textContent = display(row.reason) || '未填写意见。';
        const time = feedback.querySelector('time');
        feedback.querySelector('.decision-time').hidden = !fillDecisionTime(time, row.decidedAt);
        feedback.hidden = false;
        if (!inDrawer) {
            bindCompactCard(card, historyList, 'history-details-' + row.id,
                display(row.markets).trim() || display(row.cooperationMode), time.textContent.slice(0, 10));
        }
    } else {
        const compare = get('.resubmission-compare');
        const hasPrev = Boolean(row.previousFeedback);
        const revisionNote = display(row.revisionNote).trim();
        if (hasPrev) renderPreviousFeedback(get('.previous-feedback'), row.previousFeedback);
        const revBox = get('.revision-note-box');
        if (revBox && revisionNote) {
            revBox.querySelector('.revision-note-text').textContent = revisionNote;
            revBox.hidden = false;
        }
        if (compare) compare.hidden = !hasPrev && !revisionNote;
    }

    const quickBar = get('.quick-decision-bar');
    const form = get('form');
    const edit = get('.edit-decision');
    if (submitted) {
        edit.remove();
        bindDecisionForm(form, row, null, quickBar, options);
        if (quickBar) {
            quickBar.hidden = false;
            form.hidden = true;
            bindQuickDecisionBar(quickBar, form, row, card, options);
            if (options.initialDecision) {
                openQuickDecisionPanel(quickBar, form, row, options.initialDecision);
            }
        } else {
            form.hidden = false;
        }
        if (!inDrawer) renderPendingTableRow(card, row);
    } else if (followupStates.includes(row.status)) {
        quickBar?.remove();
        form.id = 'decision-' + row.id;
        edit.hidden = false;
        edit.setAttribute('aria-controls', form.id);
        edit.addEventListener('click', () => setDecisionFormExpanded(form, edit, form.hidden));
        form.elements.decision.value = row.status;
        form.elements.reason.value = display(row.reason);
        bindDecisionForm(form, row, edit, null, options);
    } else {
        quickBar?.remove();
        form.remove();
        edit.remove();
    }
    return card;
}

function openQuickDecisionPanel(quickBar, form, row, decision) {
    const buttons = Array.from(quickBar.querySelectorAll('.decision-btn'));
    for (const btn of buttons) {
        btn.setAttribute('aria-pressed', String(btn.dataset.decision === decision));
    }
    form.elements.decision.value = decision;
    form.querySelector('.choices').hidden = true;
    const cancelBtn = form.querySelector('.cancel-decision');
    if (cancelBtn) cancelBtn.hidden = false;
    form.hidden = false;
    form.dispatchEvent(new CustomEvent('sync-decision'));
    const submitBtn = form.querySelector('button[type="submit"]');
    if (decision === 'approved') {
        submitBtn.textContent = '确认批准合作';
        submitBtn.focus();
    } else {
        submitBtn.textContent = decision === 'needs_info' ? '提交补料说明' : '确认不通过';
        form.elements.reason.focus();
        resizeReason(form.elements.reason);
    }
}

function bindQuickDecisionBar(quickBar, form, row, card, options) {
    const buttons = Array.from(quickBar.querySelectorAll('.decision-btn'));
    const cancelBtn = form.querySelector('.cancel-decision');
    cancelBtn?.addEventListener('click', () => {
        form.hidden = true;
        for (const btn of buttons) btn.setAttribute('aria-pressed', 'false');
    });

    for (const btn of buttons) {
        btn.addEventListener('click', () => {
            const decision = btn.dataset.decision;
            if (decision === 'pending') {
                return submitQuickDecision(row, 'pending', '', card, quickBar, options);
            }
            if (decision === 'approved' && !requiresBudgetConfirmation(row)) {
                return submitQuickDecision(row, 'approved', '', card, quickBar, options);
            }
            if (!form.hidden && form.elements.decision.value === decision) {
                form.hidden = true;
                btn.setAttribute('aria-pressed', 'false');
                return;
            }
            openQuickDecisionPanel(quickBar, form, row, decision);
        });
    }
}

async function submitQuickDecision(row, decision, reason, card, quickBar, options = {}) {
    const actor = await ensureActorName();
    if (!actor) return;
    const buttons = quickBar ? Array.from(quickBar.querySelectorAll('button')) : [];
    const status = quickBar?.querySelector('.quick-status');
    for (const btn of buttons) btn.disabled = true;
    if (status) status.textContent = '正在保存…';
    dismissNotice();

    try {
        await performDecisionSave(row, decision, reason, actor, card, options);
    } catch (error) {
        showNotice('error', error.message || '保存失败，请重试。');
    } finally {
        for (const btn of buttons) btn.disabled = false;
        if (status) status.textContent = '';
    }
}

function setDecisionFormExpanded(form, edit, expanded) {
    form.hidden = !expanded;
    edit.setAttribute('aria-expanded', String(expanded));
    edit.textContent = expanded ? '收起' : '修改决定';
    if (expanded) resizeReason(form.elements.reason);
}

function resizeReason(reason) {
    reason.style.height = 'auto';
    reason.style.height = (reason.scrollHeight + reason.offsetHeight - reason.clientHeight) + 'px';
}

function bindDecisionForm(form, row, edit, quickBar, options = {}) {
    const decisions = form.elements.decision;
    const reason = form.elements.reason;
    const prompt = form.querySelector('.comment span');
    const hint = form.querySelector('.decision-hint');
    const paidBox = form.querySelector('.paid-confirm-box');
    const paidSummary = form.querySelector('.paid-confirm-summary');
    const quickReasons = form.querySelector('.quick-reasons');
    const updateValidity = () => {
        reason.setCustomValidity(reason.required && !reason.value.trim() ? '请填写需要补充的资料说明' : '');
    };
    const updateDecision = () => {
        const value = decisions.value;
        const historyHint = row.status !== 'submitted' && historyDecisionHints[value];
        hint.textContent = historyHint || decisionHints[value];
        reason.required = value === 'needs_info';
        prompt.textContent = reason.required ? '请填写需要补充的资料说明（必填）' : '理由或备注（选填）';
        if (paidBox) {
            const showPaid = value === 'approved' && requiresBudgetConfirmation(row);
            paidBox.hidden = !showPaid;
            if (showPaid && paidSummary) paidSummary.textContent = budgetConfirmSummary(row);
        }
        if (quickReasons) {
            renderQuickReasonChips(quickReasons, value, reason);
            syncQuickReasonChips(quickReasons, reason.value);
        }
        updateValidity();
    };
    form.querySelector('.choices').addEventListener('change', updateDecision);
    form.addEventListener('sync-decision', updateDecision);
    reason.addEventListener('input', () => {
        updateValidity();
        resizeReason(reason);
        if (quickReasons && !quickReasons.hidden) syncQuickReasonChips(quickReasons, reason.value);
    });
    updateDecision();
    form.addEventListener('submit', event => {
        event.preventDefault();
        return saveDecision(form, row, edit, options);
    });
}

async function saveDecision(form, row, edit, options = {}) {
    const actor = await ensureActorName();
    if (!actor) return;
    const {decision, reason} = form.elements;
    const status = form.querySelector('.submit span');
    const fieldset = form.querySelector('fieldset');
    fieldset.disabled = true;
    if (edit) edit.disabled = true;
    dismissNotice();
    status.textContent = '正在保存…';

    const card = form.closest('article');
    try {
        await performDecisionSave(row, decision.value, reason.value.trim(), actor, card, options);
        fieldset.disabled = false;
        status.textContent = '';
        if (edit) {
            edit.disabled = false;
            setDecisionFormExpanded(form, edit, false);
        }
    } catch (error) {
        status.textContent = '';
        showNotice('error', error.message || '保存失败，请重试。');
        fieldset.disabled = false;
        if (edit) edit.disabled = false;
        if (document.activeElement === document.body && !form.closest('[hidden]')) {
            form.querySelector('button[type="submit"]').focus();
        }
    }
}

async function performDecisionSave(row, decisionValue, reasonText, actor, card, options = {}) {
    const data = {
        action: 'decide', id: row.id, revision: row.revision, decision: decisionValue,
        reason: reasonText, actorName: actor,
    };
    const updated = await request(data);
    const restoreFocus = document.activeElement === document.body || Boolean(card?.contains(document.activeElement));
    const currentPendingIds = options.inDrawer ? visiblePendingRows().map(item => item.id) : [];
    const currentIndex = options.inDrawer ? currentPendingIds.indexOf(row.id) : -1;

    portal.submissions = portal.submissions.map(item =>
        item.id === updated.id && item.revision <= updated.revision ? updated : item);
    sessionDecisions.set(updated.id, {
        name: display(updated.name) || '媒体',
        status: updated.status,
        actor: updated.actor || actor,
    });
    renderReviews();
    updateSummaryButtons();

    if (options.inDrawer && reviewDrawer?.open) {
        const remaining = visiblePendingRows();
        if (remaining.length) {
            const nextIdx = Math.min(Math.max(0, currentIndex), remaining.length - 1);
            openReviewDrawer(remaining[nextIdx].id);
        } else {
            reviewDrawer.close();
        }
    }

    const destination = row.status === 'submitted' ? '，已移至「审核记录」' : '，已更新「审核记录」';
    const nextStep = {needs_info: '等待项目团队补充资料。', pending: '可随时重新决定。'}[updated.status];
    const message = `已保存为「${labels[updated.status]}」${destination}${nextStep ? '，' + nextStep : '。'}`;
    const undoToken = {id: updated.id, revision: updated.revision};
    showNotice('success', message, restoreFocus, {
        label: '撤销',
        duration: 8000,
        onClick: () => undoSavedDecision(undoToken),
    });

    // Refresh cooperation data after approval and ignore responses older than a subsequent save.
    const version = ++refreshVersion;
    let refreshed;
    try {
        refreshed = await request({action: 'list'});
    } catch {
        if (version === refreshVersion && noticeMessage.textContent === message) {
            showNotice('error', message + '合作进度暂未刷新，请稍后刷新页面。');
        }
        return;
    }
    if (version === refreshVersion) {
        portal = refreshed;
        renderPortal();
    }
}

async function undoSavedDecision(undoToken) {
    dismissNotice();
    showNotice('loading', '正在撤销上一条决定…');
    let reverted;
    try {
        reverted = await request({
            action: 'undoDecision',
            id: undoToken.id,
            revision: undoToken.revision,
            actorName,
        });
    } catch (error) {
        showNotice('error', error.message || '撤销失败，请刷新页面查看最新状态。');
        return;
    }
    portal.submissions = portal.submissions.map(item =>
        item.id === reverted.id && item.revision <= reverted.revision ? reverted : item);
    if (reverted.status === 'submitted') sessionDecisions.delete(reverted.id);
    else sessionDecisions.set(reverted.id, {name: display(reverted.name) || '媒体', status: reverted.status, actor: reverted.actor || actorName});
    renderReviews();
    updateSummaryButtons();
    const targetLabel = reverted.status === 'submitted' ? '「待审核」' : `「${labels[reverted.status]}」`;
    showNotice('success', `已撤销上一条决定，媒体已恢复为${targetLabel}。`, true);

    const version = ++refreshVersion;
    try {
        const refreshed = await request({action: 'list'});
        if (version === refreshVersion) {
            portal = refreshed;
            renderPortal();
        }
    } catch {
        // Reverted state is already reflected locally.
    }
}

function showNotice(state, message, restoreFocus = false, action = null) {
    clearTimeout(noticeTimer);
    notice.dataset.state = state;
    noticeIcon.textContent = {loading: '…', success: '✓', error: '!'}[state];
    noticeMessage.textContent = message;
    if (noticeAction) {
        if (action && action.label && typeof action.onClick === 'function') {
            noticeActionHandler = action.onClick;
            noticeAction.textContent = action.label;
            noticeAction.hidden = false;
        } else {
            noticeActionHandler = null;
            noticeAction.textContent = '';
            noticeAction.hidden = true;
        }
    }
    notice.hidden = false;
    noticeAnnouncement.textContent = message;
    if (restoreFocus) notice.focus({preventScroll: true});
    if (state === 'success') noticeTimer = setTimeout(dismissNotice, action?.duration ?? 4500);
}

function dismissNotice() {
    clearTimeout(noticeTimer);
    if (notice.contains(document.activeElement)) {
        tabs.find(tab => tab.getAttribute('aria-selected') === 'true')?.focus({preventScroll: true});
    }
    notice.hidden = true;
    delete notice.dataset.state;
    noticeMessage.textContent = '';
    noticeAnnouncement.textContent = '';
    if (noticeAction) {
        noticeActionHandler = null;
        noticeAction.textContent = '';
        noticeAction.hidden = true;
    }
}

noticeAction?.addEventListener('click', () => {
    const handler = noticeActionHandler;
    noticeActionHandler = null;
    return handler?.();
});

function renderCardList(list, rows, renderCard) {
    // Keep unchanged cards in place to preserve open forms and drafts.
    const existing = new Map(Array.from(list.children, card => [card.dataset.id, card]));
    const versions = new Map(rows.map(row => [String(row.id), JSON.stringify(row)]));
    for (const [id, card] of existing) {
        if (!versions.has(id) || versions.get(id) !== cardVersions.get(card)) {
            card.remove();
            existing.delete(id);
        }
    }
    let next = list.firstElementChild;
    for (const row of rows) {
        const id = String(row.id);
        const card = existing.get(id) || renderCard(row);
        card.dataset.id = id;
        cardVersions.set(card, versions.get(id));
        if (card !== next) list.insertBefore(card, next);
        next = card.nextElementSibling;
    }
}

const narrowViewport = window.matchMedia('(max-width: 640px)');
const viewButtons = Array.from(document.querySelectorAll('.view-switch button[data-view]'));
const pendingViewButtons = Array.from(document.querySelectorAll('.pending-view-switch button[data-pending-view]'));
let viewMode = readStorage(viewModeKey, value => value === 'compact' ? 'compact' : 'cards', 'cards');
let pendingViewMode = readStorage(pendingViewKey, value => value === 'table' ? 'table' : 'cards', 'cards');

function applyViewMode() {
    const mode = narrowViewport.matches ? 'cards' : viewMode;
    for (const button of viewButtons) {
        button.setAttribute('aria-pressed', String(button.dataset.view === mode));
    }
    for (const list of [historyList, cooperationList]) {
        list.dataset.viewMode = mode;
        for (const card of list.children) syncCardView(card, mode);
    }

    const pMode = narrowViewport.matches ? 'cards' : pendingViewMode;
    for (const button of pendingViewButtons) {
        button.setAttribute('aria-pressed', String(button.dataset.pendingView === pMode));
    }
    pendingList.dataset.viewMode = pMode;
    if (pendingTableHeader) {
        const hasVisible = Array.from(pendingList.children).some(card => !card.hidden);
        pendingTableHeader.hidden = pMode !== 'table' || !hasVisible;
    }
}

function syncCardView(card, mode) {
    const toggle = card.querySelector('.compact-toggle');
    if (!toggle) return;
    const expanded = toggle.getAttribute('aria-expanded') === 'true';
    card.querySelector('.card-details').hidden = mode === 'compact' && !expanded;
}

function bindCompactCard(card, list, id, keyChip, trailingMeta) {
    const heading = card.querySelector('.row');
    const name = heading.querySelector('h2');
    name.title = name.textContent;
    const chip = element('span', keyChip, 'meta-chip compact-key');
    chip.title = keyChip;
    const meta = element('span', trailingMeta, 'compact-meta');
    meta.title = trailingMeta;
    const toggle = element('button', undefined, 'button-secondary compact-toggle');
    toggle.type = 'button';
    card.querySelector('.card-details').id = id;
    toggle.setAttribute('aria-controls', id);

    const setExpanded = expanded => {
        toggle.textContent = expanded ? '收起详情' : '详情';
        toggle.setAttribute('aria-label', `${toggle.textContent}：${name.textContent}`);
        toggle.setAttribute('aria-expanded', String(expanded));
        syncCardView(card, list.dataset.viewMode);
    };
    heading.insertBefore(chip, heading.querySelector('.status'));
    heading.append(meta, toggle);
    setExpanded(false);

    const toggleDetails = () => setExpanded(toggle.getAttribute('aria-expanded') !== 'true');
    toggle.addEventListener('click', toggleDetails);
    heading.addEventListener('click', event => {
        if (list.dataset.viewMode !== 'compact' || toggle.contains(event.target)) return;
        toggleDetails();
        toggle.focus({preventScroll: true});
    });
}

function matchesPendingFilter(row, filter) {
    switch (filter) {
        case 'resubmitted':
            return Boolean(row.previousFeedback) || (Number(row.roundNumber) > 1);
        case 'paid':
            return isCommercialRow(row);
        case 'free':
            return !isCommercialRow(row);
        default:
            return filter === 'all';
    }
}

function matchesPendingMarket(row) {
    if (pendingMarket === 'all') return true;
    const markets = Array.isArray(row.markets) ? row.markets : [row.markets];
    return markets.map(item => display(item).trim()).includes(pendingMarket);
}

function sortPendingRows(rows) {
    const list = [...rows];
    switch (pendingSort) {
        case 'visits_desc':
            return list.sort((a, b) => numericMetric(b.monthlyVisits) - numericMetric(a.monthlyVisits));
        case 'followers_desc':
            return list.sort((a, b) => numericMetric(b.followerCount) - numericMetric(a.followerCount));
        case 'fee_asc':
            return list.sort((a, b) => (Number(a.quotedFee) || Infinity) - (Number(b.quotedFee) || Infinity));
        case 'fee_desc':
            return list.sort((a, b) => (Number(b.quotedFee) || -1) - (Number(a.quotedFee) || -1));
        default:
            return list.sort((a, b) => display(b.submittedAt).localeCompare(display(a.submittedAt)));
    }
}

function visiblePendingRows() {
    return searches.pending?.visibleRows || [];
}

function updatePendingMarkets(rows) {
    if (!pendingMarketSelect || !pendingMarketWrap) return;
    const markets = Array.from(new Set(rows.flatMap(row =>
        (Array.isArray(row.markets) ? row.markets : [row.markets]).map(item => display(item).trim()).filter(Boolean)
    ))).sort((a, b) => a.localeCompare(b, 'zh-CN'));
    if (pendingMarket !== 'all' && !markets.includes(pendingMarket)) pendingMarket = 'all';
    while (pendingMarketSelect.children.length > 1) pendingMarketSelect.lastElementChild.remove();
    for (const market of markets) {
        const option = element('option', market);
        option.value = market;
        pendingMarketSelect.append(option);
    }
    pendingMarketSelect.value = pendingMarket;
    pendingMarketWrap.hidden = markets.length <= 1;
}

function renderPendingBudgetSummary(rows) {
    if (!pendingBudgetSummary) return;
    const paidRows = rows.filter(isCommercialRow);
    if (!paidRows.length) {
        pendingBudgetSummary.hidden = true;
        pendingBudgetSummary.textContent = '';
        return;
    }
    const totals = new Map();
    for (const row of paidRows) {
        const amount = Number(row.quotedFee);
        if (display(row.quotedFee).trim() && Number.isFinite(amount)) {
            const currency = display(row.feeCurrency).trim() || '报价';
            totals.set(currency, (totals.get(currency) || 0) + amount);
        }
    }
    const feeText = Array.from(totals.entries())
        .map(([currency, sum]) => `${currency} ${sum.toLocaleString('zh-CN', {maximumFractionDigits: 2})}`)
        .join(' + ');
    const freeCount = rows.length - paidRows.length;
    pendingBudgetSummary.textContent = `当前筛选待审 ${rows.length} 家（免费 ${freeCount} · 付费/混合 ${paidRows.length}）` +
        (feeText ? ` · 媒体报价小计：${feeText}` : '');
    pendingBudgetSummary.hidden = false;
}

function filterPending() {
    const allPending = sortPendingRows((portal.submissions || []).filter(row => row.status === 'submitted'));
    renderCardList(pendingList, allPending, renderSubmission);
    const matching = filterCards('pending', pendingList, allPending,
        row => matchesPendingFilter(row, pendingFilter) && matchesPendingMarket(row),
        ['当前没有新的待审核媒体。', '当前筛选下没有待审核媒体。']);
    for (const button of pendingFilters) {
        const filter = button.dataset.filter;
        button.setAttribute('aria-pressed', String(filter === pendingFilter));
        setCount(button.querySelector('.count'),
            matching.filter(row => matchesPendingFilter(row, filter) && matchesPendingMarket(row)).length);
    }
    const toolbar = document.querySelector('#pending-toolbar');
    if (toolbar) toolbar.hidden = allPending.length === 0;
    const emptyWrap = document.querySelector('#pending-review-empty');
    const emptyText = document.querySelector('#pending-empty-text');
    const visibleCount = searches.pending.visibleRows.length;
    emptyWrap.hidden = visibleCount > 0;
    if (emptyText) emptyText.textContent = allPending.length ? '当前筛选下没有待审核媒体。' : '当前没有新的待审核媒体。';
    renderPendingBudgetSummary(searches.pending.visibleRows);
    applyViewMode();
}

function openReviewDrawer(rowId, initialDecision = null) {
    if (!reviewDrawer || !drawerBody) return;
    const rows = visiblePendingRows();
    const index = rows.findIndex(item => String(item.id) === String(rowId));
    if (index === -1) return;
    drawerRowId = String(rowId);
    const row = rows[index];
    while (drawerBody.children.length > 1) drawerBody.lastElementChild.remove();
    const card = renderSubmission(row, {inDrawer: true, initialDecision});
    drawerBody.append(card);
    if (drawerPosition) drawerPosition.textContent = `${index + 1} / ${rows.length}`;
    if (drawerPrev) drawerPrev.disabled = index <= 0;
    if (drawerNext) drawerNext.disabled = index >= rows.length - 1;
    if (!reviewDrawer.open && typeof reviewDrawer.showModal === 'function') reviewDrawer.showModal();
}

drawerPrev?.addEventListener('click', () => {
    const rows = visiblePendingRows();
    const idx = rows.findIndex(item => String(item.id) === drawerRowId);
    if (idx > 0) openReviewDrawer(rows[idx - 1].id);
});
drawerNext?.addEventListener('click', () => {
    const rows = visiblePendingRows();
    const idx = rows.findIndex(item => String(item.id) === drawerRowId);
    if (idx >= 0 && idx < rows.length - 1) openReviewDrawer(rows[idx + 1].id);
});
drawerClose?.addEventListener('click', () => { if (reviewDrawer?.open) reviewDrawer.close(); });
reviewDrawer?.addEventListener('click', event => {
    if (event.target === reviewDrawer) reviewDrawer.close();
});
reviewDrawer?.addEventListener('keydown', event => {
    if (event.target.matches?.('input, textarea, select')) return;
    if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
        event.preventDefault();
        drawerPrev?.click();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
        event.preventDefault();
        drawerNext?.click();
    }
});

function setHistoryFilter(filter) {
    historyFilter = filter;
    for (const button of historyFilters) {
        const selected = button.dataset.filter === filter;
        button.setAttribute('aria-pressed', String(selected));
    }
    filterHistory();
}

function filterHistory() {
    const rows = (portal.submissions || []).filter(row => row.status !== 'submitted');
    filterCards('history', historyList, rows,
        row => historyFilter === 'all' || row.status === historyFilter ||
            (historyFilter === 'followup' && followupStates.includes(row.status)),
        ['暂无审核记录。', '当前筛选下没有审核记录。']);
}

function buildReviewSummaryText() {
    const project = display(portal?.project) || 'PR 项目';
    const items = sessionDecisions.size
        ? Array.from(sessionDecisions.values())
        : (portal?.submissions || []).filter(row => row.status !== 'submitted');
    const counts = {approved: 0, needs_info: 0, pending: 0, rejected: 0};
    for (const item of items) {
        if (item.status in counts) counts[item.status]++;
    }
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    const parts = [
        counts.approved && `通过 ${counts.approved} 家`,
        counts.needs_info && `需补充资料 ${counts.needs_info} 家`,
        counts.pending && `待定 ${counts.pending} 家`,
        counts.rejected && `不通过 ${counts.rejected} 家`,
    ].filter(Boolean).join('、');
    const pendingLeft = (portal?.submissions || []).filter(row => row.status === 'submitted').length;
    const scopeLabel = sessionDecisions.size ? '本次已完成' : '当前累计已审核';
    const actorPart = actorName ? `（操作人：${actorName}）` : '';
    const leftPart = pendingLeft > 0 ? `；另有 ${pendingLeft} 家待审核` : '，本批已全部处理完毕';
    return `【${project}】${scopeLabel} ${total} 家媒体审核${actorPart}：${parts || '暂无记录'}${leftPart}。详情见项目门户。`;
}

function updateSummaryButtons() {
    const isShipping = portal?.scope === 'shipping';
    const decidedTotal = (portal?.submissions || []).filter(row => row.status !== 'submitted').length;
    const show = !isShipping && (sessionDecisions.size > 0 || decidedTotal > 0);
    if (copySummaryBtn) copySummaryBtn.hidden = !show;
    if (emptyCopySummaryBtn) emptyCopySummaryBtn.hidden = !show;
}

async function copyReviewSummary() {
    try {
        await copyText(buildReviewSummaryText());
        showNotice('success', '已复制审核摘要，可直接粘贴到微信或飞书群通知项目团队。');
    } catch {
        showNotice('error', '复制失败，请检查浏览器剪贴板权限。');
    }
}

copySummaryBtn?.addEventListener('click', copyReviewSummary);
emptyCopySummaryBtn?.addEventListener('click', copyReviewSummary);

function renderReviews() {
    const submissions = portal.submissions || [];
    const pending = [];
    const history = [];
    const counts = new Map();
    for (const row of submissions) {
        (row.status === 'submitted' ? pending : history).push(row);
        counts.set(row.status, (counts.get(row.status) || 0) + 1);
    }
    const followup = (counts.get('pending') || 0) + (counts.get('needs_info') || 0);
    counts.set('all', history.length);
    counts.set('followup', followup);
    history.sort((a, b) => display(b.decidedAt).localeCompare(display(a.decidedAt)));

    updatePendingMarkets(pending);
    filterPending();
    renderCardList(historyList, history, renderSubmission);
    jumpToHistory.hidden = history.length === 0;
    jumpToHistory.textContent = followup ? `查看审核记录（${followup} 项待定或需补资料）` : '查看审核记录';
    jumpToHistory.dataset.filter = followup ? 'followup' : 'all';
    for (const button of historyFilters) setCount(button.querySelector('.count'), counts.get(button.dataset.filter) || 0);
    setHistoryFilter(historyFilter);
    setCount(pendingTab.querySelector('.count'), pending.length);
    setCount(historyTab.querySelector('.count'), history.length);

    // Use the submission rows for queue counts while the updated project summary is in flight.
    portal.summary = {...portal.summary, awaitingReview: pending.length, followupCount: followup};
    renderKpis();
    updateSummaryButtons();
}

function renderKpis() {
    const kpis = document.querySelector('#kpis');
    for (const count of kpis.querySelectorAll('[data-count]')) {
        const value = portal.summary?.[count.dataset.count];
        setCount(count, value);
        const button = count.closest('button');
        if (button) button.dataset.empty = String(!(Number(value) > 0));
    }
    const confirmingNote = document.querySelector('#kpi-confirming-note');
    if (confirmingNote) {
        const confirming = Number(portal.summary?.confirmingCount) || 0;
        confirmingNote.textContent = confirming > 0 ? `另有 ${display(confirming)} 家待确认条件` : '';
        confirmingNote.hidden = confirming <= 0;
    }
    kpis.hidden = false;
    renderGoalProgress();
}

function renderGoalProgress() {
    const {targetCount, confirmedCount, publishedCount} = portal.summary || {};
    const target = Number(targetCount ?? portal.projectMeta?.targetCount);
    const goal = document.querySelector('#goal-progress');
    goal.hidden = !Number.isFinite(target) || target <= 0;
    if (goal.hidden) return;

    const confirmed = Number(confirmedCount) || 0;
    const published = Number(publishedCount) || 0;
    const percent = Math.round(Math.max(0, Math.min(100, confirmed / target * 100)));
    const publishedText = portal.scope === 'shipping' ? '' : ` · 已上线 ${display(published)} 篇`;
    const progress = `${display(confirmed)} / ${display(target)} (${percent}%)${publishedText}`;
    document.querySelector('#goal-progress-label').textContent = '合作达成进度 ' + progress;
    const track = document.querySelector('#goal-progress-track');
    track.setAttribute('aria-valuenow', String(percent));
    track.setAttribute('aria-valuetext', progress);
    document.querySelector('#goal-progress-fill').style.width = `${percent}%`;
}

function setCount(node, value) {
    node.textContent = value == null ? '—' : display(value);
    node.hidden = false;
}

function mediaCard(title, badge, state, chipValues, pairs, links) {
    const card = element('article');
    const heading = element('div', undefined, 'row');
    const status = element('span', display(badge).trim() || '未标记', 'status');
    status.dataset.state = state;
    heading.append(element('h2', title || '未命名'), status);
    const body = element('div', undefined, 'card-details');
    const chips = element('div', undefined, 'meta-chips');
    renderMetaChips(chips, chipValues);
    const metrics = element('dl', undefined, 'metrics');
    details(metrics, pairs);
    const materials = element('div', undefined, 'materials');
    materials.append(...links);
    body.append(chips, metrics, materials);
    card.append(heading, body);
    return card;
}

function canEditShipping(row) {
    return row.sampleRetention !== '不涉及样机' && row.sampleStatus !== '不需要';
}

function matchesShippingFilter(row, filter) {
    switch (filter) {
        case 'confirming':
            return row.stage === '05 合作条件确认';
        case 'pending_ship':
            return !display(row.trackingNumbers).trim() && canEditShipping(row) &&
                row.sampleStatus !== '运输中' && !receivedStatuses.includes(row.sampleStatus);
        case 'in_transit':
            return row.sampleStatus === '运输中' || row.stage === '07 寄样运输中';
        case 'received':
            return receivedStatuses.includes(row.sampleStatus) ||
                ['08 测评与待发布', '09 已上线'].includes(row.stage);
        default:
            return filter === 'all';
    }
}

function filterCooperations() {
    const matching = filterCards('cooperation', cooperationList, portal.cooperations || [],
        row => matchesShippingFilter(row, shippingFilter),
        ['暂无合作与寄样进度。', '当前筛选下没有合作与寄样进度。']);
    for (const button of shippingFilters) {
        const filter = button.dataset.filter;
        button.setAttribute('aria-pressed', String(filter === shippingFilter));
        setCount(button.querySelector('.count'), matching.filter(row => matchesShippingFilter(row, filter)).length);
    }
}

function renderCooperations() {
    const rows = portal.cooperations || [];
    setCount(document.querySelector('#tab-cooperation .count'), rows.length);
    renderCardList(cooperationList, rows, renderCooperation);
    filterCooperations();
}

function renderTrackingMetric(metrics, carrier, trackingNumbers) {
    const numbers = display(trackingNumbers).split(/\r\n?|\n/).map(item => item.trim()).filter(Boolean);
    if (!numbers.length) return;
    const group = element('div');
    group.append(element('dt', '运单号'));
    const dd = element('dd');
    const links = element('div', undefined, 'tracking-links');
    for (const number of numbers) {
        links.append(externalLink(number + ' ↗', trackingUrl(carrier, number), 'tracking-link'));
    }
    dd.append(links);
    group.append(dd);
    metrics.append(group);
}

function renderCooperation(row) {
    const stage = display(row.stage).slice(0, 2);
    const state = ['06', '08', '09'].includes(stage) ? 'approved' : 'submitted';
    const card = mediaCard(
        row.mediaName, row.stage, state, [row.markets, row.cooperationMode, row.sampleSku],
        [['样机状态', row.sampleStatus], ['留样规则', row.sampleRetention], ['确认合作时间', row.confirmedAt],
            ['承运商', row.shippingCarrier],
            ['发货日期', row.shippedAt], ['签收日期', row.deliveredAt],
            ['预计发布窗口', row.expectedPublishWindow], ['禁发日期', row.embargoDate], ['发布状态', row.publicationStatus]],
        [externalLink('媒体主页 ↗', row.website)]
    );
    renderTrackingMetric(card.querySelector('.metrics'), row.shippingCarrier, row.trackingNumbers);
    const actions = card.querySelector('.materials');
    const recipient = display(row.shippingRecipient).trim();
    const address = display(row.shippingAddress).trim();
    if (recipient || address) card.querySelector('.metrics').after(renderShippingAddress(recipient, address));
    if (canEditShipping(row)) {
        addShippingForm(card.querySelector('.card-details'), actions, row);
        addInlineShippingBar(card, row);
    }
    const [firstTracking, ...moreTracking] = display(row.trackingNumbers)
        .split(/\r\n?|\n/).map(number => number.trim()).filter(Boolean);
    const trackingSummary = firstTracking && `运单 ${firstTracking}${moreTracking.length ? ` +${moreTracking.length}` : ''}`;
    bindCompactCard(card, cooperationList, 'cooperation-details-' + row.id,
        display(row.markets).trim() || display(row.cooperationMode),
        [display(row.sampleStatus), trackingSummary].filter(Boolean).join(' · '));
    return card;
}

function addInlineShippingBar(card, row) {
    const bar = element('div', undefined, 'inline-shipping');
    const carrier = element('input', undefined, 'inline-carrier');
    carrier.type = 'text';
    carrier.maxLength = 100;
    carrier.setAttribute('list', 'shipping-carriers');
    carrier.placeholder = '承运商';
    carrier.setAttribute('aria-label', `${display(row.mediaName) || '媒体'} 承运商`);
    carrier.value = display(row.shippingCarrier);

    const tracking = element('input', undefined, 'inline-tracking');
    tracking.type = 'text';
    tracking.maxLength = 1000;
    tracking.placeholder = '输入运单号按回车快速保存';
    tracking.setAttribute('aria-label', `${display(row.mediaName) || '媒体'} 运单号`);
    tracking.value = display(row.trackingNumbers).replace(/\r\n?|\n/g, ' ');

    const statusSelect = element('select', undefined, 'inline-status');
    statusSelect.setAttribute('aria-label', `${display(row.mediaName) || '媒体'} 寄样状态`);
    for (const [value, text] of [['运输中', '运输中'], ['已签收', '已签收'], ['待寄出', '待寄出']]) {
        const option = element('option', text);
        option.value = value;
        statusSelect.append(option);
    }
    const hasTracking = Boolean(display(row.trackingNumbers).trim());
    const keepStatus = shippingStatuses.includes(row.sampleStatus) && (hasTracking || row.sampleStatus !== '待寄出');
    statusSelect.value = keepStatus ? row.sampleStatus : '运输中';

    const saveBtn = element('button', '保存', 'inline-save');
    saveBtn.type = 'button';
    const msg = element('span', '', 'inline-msg');
    msg.setAttribute('role', 'status');

    tracking.addEventListener('input', () => {
        if (tracking.value.trim() && statusSelect.value === '待寄出') statusSelect.value = '运输中';
    });

    const submitInline = async advanceFocus => {
        const actor = await ensureActorName();
        if (!actor) return;
        carrier.disabled = tracking.disabled = statusSelect.disabled = saveBtn.disabled = true;
        msg.textContent = '保存中…';
        dismissNotice();
        try {
            const updated = await request({
                action: 'updateShipping',
                id: row.id,
                shippingCarrier: carrier.value.trim(),
                trackingNumbers: tracking.value.trim(),
                shippedAt: display(row.shippedAt) || localDate(),
                sampleStatus: statusSelect.value,
                actorName: actor,
                allowClear: true,
            });
            applyShippingUpdate(updated, false);
            if (advanceFocus) focusNextInlineTracking(row.id);
        } catch (error) {
            showNotice('error', error.message || '保存失败，请重试。');
        } finally {
            carrier.disabled = tracking.disabled = statusSelect.disabled = saveBtn.disabled = false;
            msg.textContent = '';
        }
    };

    tracking.addEventListener('keydown', event => {
        if (event.key === 'Enter') {
            event.preventDefault();
            return submitInline(true);
        }
    });
    carrier.addEventListener('keydown', event => {
        if (event.key === 'Enter') {
            event.preventDefault();
            tracking.focus();
        }
    });
    saveBtn.addEventListener('click', () => submitInline(false));

    bar.append(carrier, tracking, statusSelect, saveBtn, msg);
    card.insertBefore(bar, card.querySelector('.card-details'));
}

function focusNextInlineTracking(savedId) {
    const visibleCards = Array.from(cooperationList.children).filter(card => !card.hidden);
    const nextCard = visibleCards.find(card => card.dataset.id !== String(savedId) && card.querySelector('.inline-tracking'));
    nextCard?.querySelector('.inline-tracking')?.focus();
}

function renderShippingAddress(recipient, address) {
    const box = element('div', undefined, 'address-box');
    const heading = element('div', undefined, 'address-heading');
    const actions = element('div', undefined, 'address-actions');
    const copy = element('button', '复制收件信息', 'button-secondary');
    copy.type = 'button';
    const feedback = element('span', undefined, 'copy-feedback');
    feedback.setAttribute('role', 'status');
    const fields = [['收件人', recipient], ['收件地址', address]];
    const list = element('dl', undefined, 'address-details');
    details(list, fields);
    actions.append(feedback, copy);
    heading.append(element('strong', '收件信息'), actions);
    box.append(heading, list);

    const text = fields.filter(([, value]) => value).map(([label, value]) => label + '：' + value).join('\n');
    let feedbackTimer;
    copy.addEventListener('click', async () => {
        clearTimeout(feedbackTimer);
        try {
            await copyText(text);
            feedback.textContent = '已复制收件信息';
            feedbackTimer = setTimeout(() => { feedback.textContent = ''; }, 2500);
        } catch {
            feedback.textContent = '复制失败，请手动复制收件信息。';
        }
    });
    return box;
}

async function copyText(text) {
    if (navigator.clipboard?.writeText) {
        try {
            await navigator.clipboard.writeText(text);
            return;
        } catch {
            // Fall back to copying the selected text when clipboard access is restricted.
        }
    }
    const previous = document.activeElement;
    const buffer = element('textarea', undefined, 'clipboard-buffer');
    buffer.value = text;
    buffer.readOnly = true;
    document.body.append(buffer);
    try {
        buffer.select();
        if (!document.execCommand('copy')) throw new Error('Clipboard unavailable');
    } finally {
        buffer.remove();
        previous?.focus({preventScroll: true});
    }
}

function localDate(date = new Date()) {
    return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
        .map(part => String(part).padStart(2, '0')).join('-');
}

function addShippingForm(body, actions, row) {
    const hasTracking = Boolean(display(row.trackingNumbers).trim());
    const toggleLabel = hasTracking ? '更新物流' : '填写运单号';
    const toggle = element('button', toggleLabel, 'button-secondary');
    toggle.type = 'button';
    const form = shippingTemplate.content.firstElementChild.cloneNode(true);
    form.id = 'shipping-' + row.id;
    toggle.setAttribute('aria-controls', form.id);
    toggle.setAttribute('aria-expanded', 'false');
    const {shippingCarrier, trackingNumbers, shippedAt, sampleStatus} = form.elements;
    shippingCarrier.value = display(row.shippingCarrier);
    trackingNumbers.value = display(row.trackingNumbers);
    shippedAt.value = display(row.shippedAt) || localDate();
    const keepStatus = shippingStatuses.includes(row.sampleStatus) && (hasTracking || row.sampleStatus !== '待寄出');
    sampleStatus.value = keepStatus ? row.sampleStatus : '运输中';

    let keepPendingShipping = false;
    sampleStatus.addEventListener('change', () => {
        keepPendingShipping = sampleStatus.value === '待寄出' && Boolean(trackingNumbers.value.trim());
    });
    trackingNumbers.addEventListener('input', () => {
        if (!trackingNumbers.value.trim()) {
            keepPendingShipping = false;
        } else if (sampleStatus.value === '待寄出' && !keepPendingShipping) {
            sampleStatus.value = '运输中';
        }
    });

    toggle.addEventListener('click', () => {
        const opening = form.hidden;
        form.hidden = !opening;
        toggle.setAttribute('aria-expanded', String(opening));
        toggle.textContent = opening ? '收起' : toggleLabel;
        if (opening) shippingCarrier.focus();
    });
    form.addEventListener('submit', event => {
        event.preventDefault();
        return saveShipping(form, row, toggle, toggleLabel);
    });
    body.append(form);
    actions.append(toggle);
}

function applyShippingUpdate(updated, restoreFocus) {
    const index = portal.cooperations.findIndex(item => item.id === updated.cooperation.id);
    if (index === -1) portal.cooperations.push(updated.cooperation);
    else portal.cooperations[index] = updated.cooperation;
    portal.summary = {
        ...portal.summary,
        inProgressShipping: updated.inProgressShipping,
        confirmedCount: updated.confirmedCount,
        ...(updated.confirmingCount !== undefined ? {confirmingCount: updated.confirmingCount} : {}),
        ...(updated.pendingShipCount !== undefined ? {pendingShipCount: updated.pendingShipCount} : {}),
    };
    renderCooperations();
    renderKpis();
    showNotice('success', '已保存物流信息，项目团队可在 EspoCRM 查看更新。', restoreFocus);
}

async function saveShipping(form, row, toggle, toggleLabel) {
    const fieldset = form.querySelector('fieldset');
    if (fieldset.disabled) return;
    const actor = await ensureActorName();
    if (!actor) return;
    const status = form.querySelector('.submit span');
    const {shippingCarrier, trackingNumbers, shippedAt, sampleStatus} = form.elements;
    const data = {
        action: 'updateShipping', id: row.id, shippingCarrier: shippingCarrier.value.trim(),
        trackingNumbers: trackingNumbers.value.trim(), shippedAt: shippedAt.value, sampleStatus: sampleStatus.value,
        actorName: actor, allowClear: true,
    };
    fieldset.disabled = true;
    toggle.disabled = true;
    dismissNotice();
    status.textContent = '正在保存…';

    let updated;
    try {
        updated = await request(data);
    } catch (error) {
        status.textContent = '';
        showNotice('error', error.message || '保存失败，请重试。');
    } finally {
        fieldset.disabled = false;
        toggle.disabled = false;
    }
    if (!updated) {
        if (document.activeElement === document.body && !form.closest('[hidden]')) {
            form.querySelector('button[type="submit"]').focus();
        }
        return;
    }

    const card = form.closest('article');
    const restoreFocus = document.activeElement === document.body || card.contains(document.activeElement);
    form.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    toggle.textContent = toggleLabel;
    status.textContent = '';
    applyShippingUpdate(updated, restoreFocus);
}

function filterCoverage() {
    filterCards('coverage', coverageList, portal.coverages || [], () => true,
        ['暂无已上线报道。', '未找到匹配的已上线报道。']);
}

function renderCoverages() {
    const rows = portal.coverages || [];
    setCount(document.querySelector('#tab-coverage .count'), rows.length);
    renderCardList(coverageList, rows, row => mediaCard(
        row.title, row.contentType, 'approved', [row.mediaName, formatPublishedOn(row.publishedOn), row.cooperationTypes],
        [['报道倾向', row.sentiment], ['预估曝光', row.estimatedViews], ['实际阅读', row.actualReads],
            ['实际播放', row.actualViews], ['互动量', row.engagement], ['数据口径', row.dataNature]],
        [externalLink('查看已上线报道 ↗', row.coverageUrl)]
    ));
    filterCoverage();
}

function applyPortalScope() {
    const isShipping = portal?.scope === 'shipping';
    const roleLabel = document.querySelector('#portal-role-label');
    if (roleLabel) roleLabel.textContent = isShipping ? '仓库寄样与物流工作台' : '甲方项目门户';
    const onboardingText = document.querySelector('#onboarding-text');
    if (onboardingText) {
        onboardingText.textContent = isShipping
            ? '欢迎使用仓库寄样工作台：可复制收件地址，切换「紧凑 / 快速填单」支持回车连填运单号。'
            : '欢迎使用项目门户：在「待审核」可直接点击按钮拍板，结果实时同步给项目团队并支持短时撤销。';
    }
    for (const node of document.querySelectorAll('[data-scope="full"]')) {
        node.hidden = isShipping;
    }
    for (const node of document.querySelectorAll('[data-scope="shipping"]')) {
        node.hidden = !isShipping;
    }
    const tabBar = document.querySelector('#portal-tabs');
    if (tabBar) tabBar.hidden = isShipping;
    if (isShipping) {
        activateTab(cooperationTab);
    }
}

function renderProject() {
    const isShipping = portal?.scope === 'shipping';
    document.querySelector('#project').textContent = display(portal.project);
    document.title = display(portal.project) + (isShipping ? ' · 仓库寄样工作台' : ' · 甲方项目门户');
    const meta = portal.projectMeta || {};
    document.querySelector('#project-meta').textContent = [
        display(meta.brand) && '品牌：' + display(meta.brand),
        display(meta.targetMarkets) && '目标市场：' + display(meta.targetMarkets),
    ].filter(Boolean).join(' · ');
    const status = document.querySelector('#project-status');
    status.textContent = display(meta.status).trim();
    status.dataset.state = status.textContent === '进行中' ? 'approved' : 'neutral';
    status.hidden = !status.textContent;
}

function renderPortal() {
    applyPortalScope();
    renderProject();
    if (portal.scope !== 'shipping') {
        renderReviews();
        renderCoverages();
    } else {
        renderKpis();
        updateSummaryButtons();
    }
    renderCooperations();
}

const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
const pendingTab = document.querySelector('#tab-pending-review');
const historyTab = document.querySelector('#tab-history');
const cooperationTab = document.querySelector('#tab-cooperation');
const coverageTab = document.querySelector('#tab-coverage');
function activateTab(tab) {
    for (const item of tabs) {
        const active = item === tab;
        item.setAttribute('aria-selected', String(active));
        item.tabIndex = active ? 0 : -1;
        document.getElementById(item.getAttribute('aria-controls')).hidden = !active;
    }
}
for (const [index, tab] of tabs.entries()) {
    tab.addEventListener('click', () => activateTab(tab));
    tab.addEventListener('keydown', event => {
        const visibleTabs = tabs.filter(item => !item.hidden);
        const currentIdx = visibleTabs.indexOf(tab);
        const next = {
            ArrowRight: (currentIdx + 1) % visibleTabs.length,
            ArrowLeft: (currentIdx + visibleTabs.length - 1) % visibleTabs.length,
            Home: 0, End: visibleTabs.length - 1,
        }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        activateTab(visibleTabs[next]);
        visibleTabs[next].focus();
    });
}

function openTab(tab) {
    activateTab(tab);
    tab.focus();
}

function openHistory(filter) {
    setHistoryFilter(filter);
    openTab(historyTab);
}

function setShippingFilter(filter) {
    shippingFilter = filter;
    filterCooperations();
}

function activateLandingTab() {
    const params = new URL(location.href).searchParams;
    if (portal.scope === 'shipping') {
        const filter = params.get('filter');
        if (shippingFilters.some(button => button.dataset.filter === filter)) {
            shippingFilter = filter;
        } else {
            shippingFilter = (portal.cooperations || []).some(row => matchesShippingFilter(row, 'pending_ship'))
                ? 'pending_ship' : 'all';
        }
        activateTab(cooperationTab);
        return;
    }
    const explicitTab = tabs.find(tab => tab.id === 'tab-' + params.get('tab'));
    if (explicitTab) {
        const filter = params.get('filter');
        if (explicitTab === historyTab && historyFilters.some(button => button.dataset.filter === filter)) {
            historyFilter = filter;
        }
        if (explicitTab === cooperationTab && shippingFilters.some(button => button.dataset.filter === filter)) {
            shippingFilter = filter;
        }
        activateTab(explicitTab);
    } else if (portal.summary.awaitingReview > 0) {
        activateTab(pendingTab);
    } else if ((portal.cooperations || []).some(row => matchesShippingFilter(row, 'pending_ship'))) {
        activateTab(cooperationTab);
    } else if ((portal.submissions || []).some(row => row.status !== 'submitted')) {
        historyFilter = portal.summary.followupCount > 0 ? 'followup' : 'all';
        activateTab(historyTab);
    } else {
        activateTab(pendingTab);
    }
}

const searches = {
    pending: bindSearch('pending', filterPending),
    history: bindSearch('history', filterHistory),
    cooperation: bindSearch('cooperation', filterCooperations),
    coverage: bindSearch('coverage', filterCoverage),
};
for (const button of pendingFilters) {
    button.addEventListener('click', () => {
        pendingFilter = button.dataset.filter;
        filterPending();
    });
}
pendingMarketSelect?.addEventListener('change', () => {
    pendingMarket = pendingMarketSelect.value;
    filterPending();
});
pendingSortSelect?.addEventListener('change', () => {
    pendingSort = pendingSortSelect.value;
    filterPending();
});
for (const button of historyFilters) {
    button.addEventListener('click', () => setHistoryFilter(button.dataset.filter));
}
for (const button of shippingFilters) {
    button.addEventListener('click', () => setShippingFilter(button.dataset.filter));
}
document.querySelector('#kpi-pending-review')?.addEventListener('click', () => openTab(pendingTab));
document.querySelector('#kpi-followup')?.addEventListener('click', () => openHistory('followup'));
document.querySelector('#kpi-confirmed')?.addEventListener('click', () => {
    setShippingFilter('all');
    openTab(cooperationTab);
});
document.querySelector('#kpi-pending-ship')?.addEventListener('click', () => {
    setShippingFilter('pending_ship');
    openTab(cooperationTab);
});
document.querySelector('#kpi-shipping')?.addEventListener('click', () => {
    const rows = portal.cooperations || [];
    const filter = ['in_transit', 'received'].find(name => rows.some(row => matchesShippingFilter(row, name)));
    setShippingFilter(filter || 'all');
    openTab(cooperationTab);
});
document.querySelector('#kpi-coverage')?.addEventListener('click', () => openTab(coverageTab));
jumpToHistory?.addEventListener('click', () => openHistory(jumpToHistory.dataset.filter));
bindHeaderActorInput(document.querySelector('#header-actor-input'));
document.querySelector('#notice-close').addEventListener('click', dismissNotice);
for (const button of viewButtons) {
    button.addEventListener('click', () => {
        viewMode = button.dataset.view;
        writeStorage(viewModeKey, viewMode);
        applyViewMode();
    });
}
for (const button of pendingViewButtons) {
    button.addEventListener('click', () => {
        pendingViewMode = button.dataset.pendingView;
        writeStorage(pendingViewKey, pendingViewMode);
        applyViewMode();
    });
}
narrowViewport.addEventListener('change', applyViewMode);
applyViewMode();

const helpGuide = document.querySelector('#help-guide-btn');
const onboardingTourBtn = document.querySelector('#onboarding-tour-btn');
const onboardingDismissBtn = document.querySelector('#onboarding-dismiss-btn');

function maybeShowOnboardingBanner() {
    if (!onboardingBanner) return;
    if (readStorage(tourSeenKey, value => value, null) !== null) return;
    onboardingBanner.hidden = false;
}

function dismissOnboardingBanner() {
    if (onboardingBanner) onboardingBanner.hidden = true;
    writeStorage(tourSeenKey, '1');
}

onboardingDismissBtn?.addEventListener('click', dismissOnboardingBanner);
onboardingTourBtn?.addEventListener('click', () => {
    dismissOnboardingBanner();
    startTour();
});

const tourSteps = [
    {
        target: () => document.querySelector('#kpis:not([hidden])') || document.querySelector('.portal-header'),
        title: '项目核心进度一览',
        description: '这里汇总目标合作数和项目进度。点击任一进度卡片可直接跳到对应列表。',
    },
    {
        target: () => document.querySelector('#portal-tabs:not([hidden])') || document.querySelector('#cooperation-toolbar'),
        title: '分工清晰的协作分区',
        description: '「待审核」支持筛选排序、对比表格与一键拍板；「审核记录」常驻汇总待定/补资料并支持改判；「合作与寄样进度」支持紧凑行内连填运单号；「已上线报道」展示发布成果。',
    },
    {
        target: () => {
            const panel = document.querySelector('[role="tabpanel"]:not([hidden])');
            return Array.from(panel.querySelectorAll('article')).find(card => card.getClientRects().length) || panel;
        },
        title: '高效决策与物流更新',
        description: '待审卡片直接点击「通过 / 需补充资料 / 待定 / 不通过」即可保存，支持短时撤销；付费合作点通过会自动二次确认预算。',
    },
    {
        target: () => helpGuide,
        title: '随时重新查看指南',
        description: '随时点击右上角「使用指南」，即可重新打开页面导览。',
    },
];

function startTour() {
    if (document.querySelector('.review-tour')) return;
    const dialog = document.querySelector('#spotlight-tour').content.firstElementChild.cloneNode(true);
    const spotlight = dialog.querySelector('.tour-spotlight');
    const popover = dialog.querySelector('.tour-popover');
    const badge = dialog.querySelector('#tour-step');
    const title = dialog.querySelector('#tour-title');
    const description = dialog.querySelector('#tour-description');
    const back = dialog.querySelector('.tour-back');
    const next = dialog.querySelector('.tour-next');
    const viewport = window.visualViewport;
    const root = document.documentElement;
    const listeners = new AbortController();
    let step = 0;
    let frame;

    function positionTour() {
        const rect = tourSteps[step].target().getBoundingClientRect();
        const viewportLeft = viewport?.offsetLeft ?? 0;
        const viewportTop = viewport?.offsetTop ?? 0;
        const viewportWidth = viewport?.width ?? root.clientWidth;
        const viewportHeight = viewport?.height ?? root.clientHeight;
        const viewportRight = viewportLeft + viewportWidth;
        const viewportBottom = viewportTop + viewportHeight;
        const padding = 6;
        const left = Math.max(viewportLeft, rect.left - padding);
        const top = Math.max(viewportTop, rect.top - padding);
        const right = Math.min(viewportRight, rect.right + padding);
        const bottom = Math.min(viewportBottom, rect.bottom + padding);
        spotlight.hidden = right <= left || bottom <= top;
        dialog.toggleAttribute('data-target-outside', spotlight.hidden);
        if (!spotlight.hidden) {
            spotlight.style.left = `${left}px`;
            spotlight.style.top = `${top}px`;
            spotlight.style.width = `${right - left}px`;
            spotlight.style.height = `${bottom - top}px`;
        }

        const margin = 12;
        const gap = 10;
        popover.style.maxWidth = `${viewportWidth - 2 * margin}px`;
        popover.style.maxHeight = `${viewportHeight - 2 * margin}px`;
        const {width, height} = popover.getBoundingClientRect();
        const above = top - gap - viewportTop - margin;
        const below = viewportBottom - margin - bottom - gap;
        const preferBelow = below >= height || below >= above;
        const y = preferBelow ? bottom + gap : top - gap - height;
        const x = rect.left + (rect.width - width) / 2;
        popover.style.left = `${Math.max(viewportLeft + margin, Math.min(x, viewportRight - margin - width))}px`;
        popover.style.top = `${Math.max(viewportTop + margin, Math.min(y, viewportBottom - margin - height))}px`;
    }

    function schedulePosition() {
        if (frame !== undefined) return;
        frame = requestAnimationFrame(() => {
            frame = undefined;
            positionTour();
        });
    }

    function showStep(index) {
        step = index;
        const current = tourSteps[step];
        badge.textContent = `${step + 1} / ${tourSteps.length}`;
        title.textContent = current.title;
        description.textContent = current.description;
        back.disabled = step === 0;
        next.textContent = step === tourSteps.length - 1 ? '完成' : '下一步';
        if (!dialog.open) dialog.showModal();

        const target = current.target();
        const tall = target.getBoundingClientRect().height > (viewport?.height ?? root.clientHeight) / 2;
        target.scrollIntoView({block: tall ? 'start' : 'center', behavior: 'instant'});
        positionTour();
        popover.scrollTop = 0;
        title.focus({preventScroll: true});
    }

    const observer = new ResizeObserver(schedulePosition);
    const scrollOptions = {capture: true, passive: true, signal: listeners.signal};
    window.addEventListener('scroll', schedulePosition, scrollOptions);
    window.addEventListener('resize', schedulePosition, {signal: listeners.signal});
    viewport?.addEventListener('scroll', schedulePosition, scrollOptions);
    viewport?.addEventListener('resize', schedulePosition, {signal: listeners.signal});
    dialog.addEventListener('close', () => {
        listeners.abort();
        observer.disconnect();
        if (frame !== undefined) cancelAnimationFrame(frame);
        dialog.remove();
        writeStorage(tourSeenKey, '1');
        helpGuide.focus();
    }, {once: true});
    dialog.addEventListener('click', event => {
        if (event.target === dialog) dialog.close();
    });
    dialog.addEventListener('keydown', event => {
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        if (event.key === 'ArrowLeft' && step > 0) {
            event.preventDefault();
            showStep(step - 1);
        } else if (event.key === 'ArrowRight' && step < tourSteps.length - 1) {
            event.preventDefault();
            showStep(step + 1);
        }
    });
    dialog.querySelector('.tour-skip').addEventListener('click', () => dialog.close());
    back.addEventListener('click', () => showStep(step - 1));
    next.addEventListener('click', () => {
        if (step === tourSteps.length - 1) dialog.close();
        else showStep(step + 1);
    });
    document.body.append(dialog);
    observer.observe(document.querySelector('main'));
    showStep(0);
}

helpGuide.addEventListener('click', startTour);

async function load() {
    if (!/^[A-Za-z0-9_-]{1,36}\.(?:ship\.)?[a-f0-9]{64}$/.test(key)) {
        showNotice('error', '请使用项目团队提供的完整项目门户链接。');
        return;
    }
    showNotice('loading', '正在载入送审资料…');
    try {
        portal = await request({action: 'list'});
        activateLandingTab();
        renderPortal();
        dismissNotice();
        maybeShowOnboardingBanner();
    } catch (error) {
        showNotice('error', error.message || '暂时无法载入，请刷新后重试。');
    }
}
load();
