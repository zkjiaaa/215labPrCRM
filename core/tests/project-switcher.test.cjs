'use strict';

const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {test} = require('node:test');

const src = join(__dirname, '../files/client/custom/modules/pr-core/src');
function loadAmd(path, modules = {}, globals = {}) {
    let exported;
    require('node:vm').runInNewContext(readFileSync(join(src, path), 'utf8'), {
        ...globals,
        define: (dependencies, factory) => {
            exported = factory(...dependencies.map(name => modules[name]));
        },
    });
    return exported;
}

const context = loadAmd('project-context.js');
const alice = {id: 'alpha', name: 'Alpha', assignedUserId: 'user1'};
const alice2 = {id: 'beta', name: 'Beta', assignedUserId: 'user1'};
const bob = {id: 'gamma', name: 'Gamma', assignedUserId: 'user2'};
const plain = value => JSON.parse(JSON.stringify(value));

test('explicit project filters and bool take precedence over the saved choice', () => {
    const filter = {type: 'equals', value: 'outside-catalog'};
    assert.deepEqual(plain(context.resolveContext({advanced: {prProject: filter}}, 'myProjects', [alice], 'user1')),
        {key: 'project:outside-catalog', apply: false});
    assert.deepEqual(plain(context.resolveContext({bool: {onlyMyProjects: true}}, 'all', [alice], 'user1')),
        {key: 'myProjects', apply: false});
    assert.deepEqual(plain(context.resolveContext({advanced: {prProject: {type: 'isNull'}}}, 'all', [alice], 'user1')),
        {key: null, apply: false});
});

test('saved contexts take precedence and unavailable projects fall back to ownership', () => {
    const resolve = (saved, projects) => plain(context.resolveContext({}, saved, projects, 'user1'));
    assert.deepEqual(resolve('all', [alice]), {key: 'all', apply: false});
    assert.deepEqual(resolve('myProjects', [bob]), {key: 'myProjects', apply: true});
    assert.deepEqual(resolve('project:gamma', [alice, bob]), {key: 'project:gamma', apply: true});
    assert.deepEqual(resolve('project:stale', [alice, bob]), {key: 'project:alpha', apply: true});
    assert.deepEqual(resolve(null, [alice, bob, alice2]), {key: 'myProjects', apply: true});
    assert.deepEqual(resolve(null, [bob]), {key: 'all', apply: false});
});

test('the catalog moves owned projects first and preserves modification order within each group', () => {
    const projects = [bob, alice2, alice];
    assert.deepEqual(Array.from(context.sortProjects(projects, 'user1')), [alice2, alice, bob]);
    assert.deepEqual(projects, [bob, alice2, alice]);
});

test('project switches preserve primary, text and unrelated search filters', () => {
    const data = {
        primary: 'needsAttention', textFilter: 'camera',
        advanced: {media: {value: 'media1'}}, bool: {followed: true, onlyMyProjects: true},
    };
    const project = context.applyContext(data, 'project:alpha', [alice]);
    assert.deepEqual(plain(project), {
        ...data,
        advanced: {...data.advanced, prProject: {
            type: 'equals', attribute: 'prProjectId', value: 'alpha',
            data: {type: 'is', idValue: 'alpha', nameValue: 'Alpha'},
        }},
        bool: {followed: true},
    });
    assert.deepEqual(plain(context.applyContext(project, 'myProjects', [alice])), data);
    const all = context.applyContext(project, 'all', [alice]);
    assert.deepEqual(plain(all), {...data, bool: {followed: true}});
    assert.equal(context.getContext(all), 'all');
    assert.equal(context.applyContext(data, 'project:missing', [alice]), null);
});

test('the list applies the default before creating the search view and fetches once per switch', async () => {
    const calls = [];
    const storage = new Map();
    let data = {primary: 'researchPool', textFilter: 'camera'};
    class ListView {
        getUser() { return {id: 'user1'}; }
        getMetadata() { return {get: () => ({type: 'enum'})}; }
        getView() { return this.search; }
        wait(promise) { this.ready = promise; }
        listenTo() {}
        stopListening() {}
        clearView() { this.search = undefined; }
        async createSearchView() {
            calls.push(['search', context.getContext(data)]);
            this.search = {render: async () => calls.push('render')};
            return this.search;
        }
    }
    const View = loadAmd('views/c-pr-project-media/list.js', {
        'views/list': ListView, 'pr-core:project-context': context,
    }, {
        Espo: {Ajax: {getRequest: async (scope, params) => {
            calls.push([scope, plain(params)]);
            return {list: [bob, alice]};
        }}},
        localStorage: {getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value)},
    });
    const view = new View();
    view.searchManager = {
        get: () => data,
        getWhere: () => data.advanced.prProject ?? data.bool,
        setAdvanced: advanced => { data = {...data, advanced}; },
        setBool: bool => { data = {...data, bool}; },
        clearPreset: () => { delete data.presetName; },
        set: value => {
            data = value;
            calls.push(['store-search', context.getContext(value)]);
        },
    };
    view.collection = {
        abortLastFetch: () => calls.push('abort'),
        reset: () => calls.push('reset'),
        fetch: async () => calls.push(['fetch', plain(view.collection.where)]),
    };

    view.setupSearchPanel();
    await view.ready;
    assert.equal(calls[0][0], 'CPrProject');
    assert.deepEqual(calls[0][1].where, [{type: 'in', attribute: 'cLarkpWcBP5v', value: ['筹备中', '进行中']}]);
    assert.deepEqual(calls[1], ['search', 'project:alpha']);
    assert.equal(view.collection.where.attribute, 'prProjectId');

    const buttons = ['project:alpha', 'myProjects'].map(key => {
        const classes = new Set(['btn-default']);
        return {
            dataset: {context: key},
            classes,
            classList: {toggle(name, active) {
                if (active) {
                    classes.add(name);
                } else {
                    classes.delete(name);
                }
            }},
            setAttribute() {},
        };
    });
    view.projectBar = {querySelectorAll: () => buttons};
    view.projectSelect = {querySelector: () => null, options: [''], classList: {toggle() {}}};
    const pillClasses = () => buttons.map(button => [...button.classes].sort());

    view.syncProjectSelection();
    assert.deepEqual(pillClasses(), [['active', 'btn-primary'], ['btn-default']]);

    view.collection.offset = 25;
    await view.switchProject('myProjects');
    assert.deepEqual(pillClasses(), [['btn-default'], ['active', 'btn-primary']]);
    assert.deepEqual(calls.slice(2), [
        ['store-search', 'all'], 'abort', 'reset', ['search', 'myProjects'],
        ['fetch', {onlyMyProjects: true}], 'render',
    ]);
    assert.equal(view.collection.offset, 0);
    assert.equal(data.primary, 'researchPool');
    assert.equal(data.textFilter, 'camera');
    assert.equal(storage.get('prCore.projectContext.user1'), 'myProjects');
});
