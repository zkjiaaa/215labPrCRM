#!/usr/bin/env python3
"""Validate metadata, translations, extension boundaries and the built archive."""

import hashlib
import json
import shutil
import subprocess
from pathlib import Path
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parent
MODULE = ROOT / 'files/custom/Espo/Modules/PrCore'
RESOURCES = MODULE / 'Resources'
FILTERS = {
    'myFollowUps', 'needsAttention', 'activeCooperation', 'sampleAndPublish',
    'overdueFollowUp', 'reconsideration', 'researchPool',
}


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f'Duplicate JSON key: {key}')
        result[key] = value
    return result


def read(path):
    return json.loads(path.read_text(encoding='utf-8'), object_pairs_hook=unique_object)


def verify():
    json_files = sorted(ROOT.rglob('*.json'))
    for path in json_files:
        read(path)
    manifest = read(ROOT / 'manifest.json')
    assert (manifest['name'], manifest['version'], manifest['acceptableVersions'],
            manifest['php'], manifest['releaseDate']) == (
                '215lab PR Core', '1.4.3', ['10.1.4'], ['>=8.3'], '2026-12-06')
    assert read(RESOURCES / 'module.json')['order'] == 10

    expected_counts = {'Account': 16, 'Contact': 11, 'CPrProject': 18,
                       'CPrProjectMedia': 34, 'CPrCoverage': 1, 'Email': 1}
    for scope, expected in expected_counts.items():
        definition = read(RESOURCES / f'metadata/entityDefs/{scope}.json')
        fields = definition['fields']
        assert len([f for f in fields.values() if 'type' in f]) == expected, scope
        for name, field in fields.items():
            assert not name.startswith('cLark'), (scope, name)
            assert name.startswith('c') or name == 'projectMedia', (scope, name)
            if field.get('type') in ('int', 'float'):
                assert field['min'] == 0, (scope, name)
            if field.get('type') == 'url':
                assert field['maxLength'] == 1024, (scope, name)
        for locale in ('zh_CN', 'en_US'):
            language = read(RESOURCES / f'i18n/{locale}/{scope}.json')
            assert set(fields) <= set(language['fields']), (scope, locale)
            assert all(language['fields'][name] for name in fields)
            for name, field in fields.items():
                if 'options' in field:
                    assert set(field['options']) <= set(language['options'][name]), (scope, name, locale)
                    assert all(language['options'][name][option] for option in field['options'])

    state = read(RESOURCES / 'metadata/entityDefs/Email.json')['fields']['cPrOutreachSyncState']
    assert state['type'] == 'jsonObject'
    assert all(state[key] is True for key in (
        'readOnly', 'utility', 'directAccessDisabled', 'exportDisabled', 'importDisabled'))
    hook = (MODULE / 'Hooks/Email/PrOutreachSync.php').read_text()
    assert 'implements AfterSave' in hook
    assert 'afterSave(Entity $entity, SaveOptions $options): void' in hook
    assert 'catch (Throwable $e)' in hook
    assert '->forUpdate()' in hook and 'cPrOutreachSyncState' in hook

    account = read(RESOURCES / 'metadata/entityDefs/Account.json')
    assert account['fields']['cNormalizedDomain'] == {'type': 'varchar', 'maxLength': 255}
    assert account['indexes']['cNormalizedDomain']['columns'] == ['cNormalizedDomain']
    assert read(RESOURCES / 'i18n/zh_CN/Account.json')['fields']['parent'] == '所属集团/MCN代理'
    pm = read(RESOURCES / 'metadata/entityDefs/CPrProjectMedia.json')
    coverage = read(RESOURCES / 'metadata/entityDefs/CPrCoverage.json')
    assert pm['links']['coverages'] == {'type': 'hasMany', 'entity': 'CPrCoverage', 'foreign': 'projectMedia'}
    assert coverage['links']['projectMedia'] == {'type': 'belongsTo', 'entity': 'CPrProjectMedia', 'foreign': 'coverages'}
    for scope in ('CPrProject', 'CPrProjectMedia', 'CPrCoverage'):
        assert read(RESOURCES / f'metadata/scopes/{scope}.json')['stream'] is True

    styles = {
        'CPrProject': ('fas fa-bullhorn', '#5b8def'),
        'CPrProjectMedia': ('fas fa-layer-group', '#7c6fd6'),
        'CPrCoverage': ('fas fa-newspaper', '#4eb883'),
    }
    for scope, (icon, color) in styles.items():
        definition = read(RESOURCES / f'metadata/clientDefs/{scope}.json')
        assert (definition['iconClass'], definition['color']) == (icon, color), scope

    select_defs = read(RESOURCES / 'metadata/selectDefs/CPrProjectMedia.json')
    select = select_defs['primaryFilterClassNameMap']
    client = read(RESOURCES / 'metadata/clientDefs/CPrProjectMedia.json')
    assert client['boolFilterList'] == ['__APPEND__', 'onlyMyProjects']
    assert client['views']['list'] == 'pr-core:views/c-pr-project-media/list'
    bool_filter = select_defs['boolFilterClassNameMap']['onlyMyProjects']
    relative = bool_filter.removeprefix('Espo\\Modules\\PrCore\\').replace('\\', '/') + '.php'
    source = (MODULE / relative).read_text()
    assert 'apply(SelectBuilder $queryBuilder, OrGroupBuilder $orGroupBuilder): void' in source
    panel = read(RESOURCES / 'metadata/clientDefs/CPrProject.json')['relationshipPanels']['mediaPool']
    assert panel == {
        'layout': 'list', 'viewList': True, 'create': True, 'select': False,
        'filterList': ['needsAttention', 'activeCooperation', 'sampleAndPublish', 'overdueFollowUp',
                       'myFollowUps', 'reconsideration', 'researchPool'],
    }
    for locale, label in [('zh_CN', '仅我负责的项目'), ('en_US', 'Only My Projects')]:
        language = read(RESOURCES / f'i18n/{locale}/CPrProjectMedia.json')
        assert language['boolFilters']['onlyMyProjects'] == label
        assert all(language['projectSwitcher'][key] for key in ('all', 'myProjects', 'mine', 'more', 'label'))
    assert set(select) == FILTERS
    assert set(client['filterList']) - {'__APPEND__'} == FILTERS
    for name, class_name in select.items():
        relative = class_name.removeprefix('Espo\\Modules\\PrCore\\').replace('\\', '/') + '.php'
        source = (MODULE / relative).read_text()
        assert 'implements Filter' in source and 'apply(SelectBuilder $queryBuilder): void' in source
        for locale in ('zh_CN', 'en_US'):
            assert read(RESOURCES / f'i18n/{locale}/CPrProjectMedia.json')['presetFilters'][name]
    assert read(RESOURCES / 'i18n/zh_CN/CPrProjectMedia.json')['presetFilters']['all'] == '全部'
    global_labels = read(RESOURCES / 'i18n/zh_CN/Global.json')
    assert global_labels['presetFilters']['all'] == '全部'
    assert global_labels['labels']['All'] == '全部'
    assert client['relationshipPanels']['coverages'] == {
        'layout': 'list', 'select': True, 'create': True,
    }
    for panel, modes in [('paidTerms', ['付费合作', '混合模式']), ('affiliateTerms', ['联盟分销', '混合模式'])]:
        assert client['dynamicLogic']['panels'][panel]['visible']['conditionGroup'] == [
            {'type': 'in', 'attribute': 'cCooperationMode', 'value': modes}]

    sources = [ROOT / 'manifest.json']
    for directory in ('files', 'scripts'):
        sources += [p for p in sorted((ROOT / directory).rglob('*'))
                    if p.is_file() and not any(part.startswith('.') for part in p.relative_to(ROOT).parts)]
    client_root = ROOT / 'files/client/custom/modules/pr-core/src'
    client_files = {client_root / name for name in (
        'notification-center.js', 'notification-center.css', 'project-context.js', 'project-switcher.css',
        'ai-connect.js', 'ai-connect.css', 'views/c-pr-project-media/list.js',
    )}
    assert all(path.is_file() for path in client_files)
    assert all(p.is_relative_to(MODULE) or p in client_files
               for p in (ROOT / 'files').rglob('*') if p.is_file())
    client_app = read(RESOURCES / 'metadata/app/client.json')
    assert client_app == {
        'scriptList': [
            '__APPEND__',
            'client/custom/modules/pr-core/src/notification-center.js',
            'client/custom/modules/pr-core/src/ai-connect.js',
        ],
        'linkList': ['__APPEND__', *[
            {'href': f'client/custom/modules/pr-core/src/{name}.css', 'rel': 'stylesheet'}
            for name in ('notification-center', 'project-switcher', 'ai-connect')
        ]],
    }
    routes = read(RESOURCES / 'routes.json')
    assert {(r['method'], r['route'], r['actionClassName']) for r in routes} == {
        ('get', '/PrNotification/list', 'Espo\\Modules\\PrCore\\Api\\NotificationAction'),
        ('post', '/PrNotification/markRead', 'Espo\\Modules\\PrCore\\Api\\NotificationAction'),
        ('get', '/PrAiConnect/status', 'Espo\\Modules\\PrCore\\Api\\AiConnectAction'),
        ('post', '/PrAiConnect/key', 'Espo\\Modules\\PrCore\\Api\\AiConnectAction'),
    }
    ai_service = (MODULE / 'Services/AiConnectService.php').read_text()
    assert 'User::TYPE_REGULAR, User::TYPE_ADMIN' in ai_service and "'isAdmin' => false" in ai_service
    assert 'bin2hex(random_bytes(32))' in ai_service and 'clearCache()' in ai_service
    ai_hook = (MODULE / 'Hooks/User/SyncAiAgentActive.php').read_text()
    assert 'implements AfterSave, AfterRemove' in ai_hook and 'revokeForOwnerId' in ai_hook
    notification_hook = (MODULE / 'Hooks/Notification/FilterAndDedup.php').read_text()
    assert 'implements AfterSave' in notification_hook and 'catch (Throwable $e)' in notification_hook
    assert "!$entity->isNew()" in notification_hook and 'deleteFromDb' in notification_hook
    assert 'NotificationEmailLink::deleteReceived' in hook
    assert "'relatedType' => 'Note', 'relatedId' => $note->getId()" in hook
    assert "'userId' => $pm->get('assignedUserId'), 'type' => 'Note'" in hook
    assert "getEntityById('Note', $noteId)" in notification_hook
    assert 'NotificationNoiseFilter::isNoisyEmail($email)' in notification_hook
    assert 'NotificationEmailLink::matches($message, $emailId)' in notification_hook
    assert 'abs($a - $b) <= 60' in notification_hook
    assert 'str_starts_with' in notification_hook and '甲方审核' in notification_hook
    assert '$this->cleanReviewNotes($entity)' in notification_hook
    assert 'NotificationNoiseFilter::isAutoReplyOrReceipt' in hook
    center = (MODULE / 'Services/NotificationCenter.php').read_text()
    assert "'userId' => $user->getId()" in center and '$user->isPortal()' in center
    assert "->set(['read' => true])->where($where)" in center
    assert "['read' => false]" in center and 'NotificationEmailLink::matches' in center
    assert "getEntityById('Note', $notification->get('relatedId'))" in center
    assert "$notification->get('type') !== 'Note'" in center
    assert "$note->get('parentType') === $relatedType" in center
    assert "$note->get('relatedType') === $relatedType" in center
    assert "in_array($parentType, self::TYPES, true) && $this->validId($parentId)" in center
    assert "'Create' => '新建记录'" in center and "'Status' => '状态更新'" in center
    list_method = center.split('public function list(', 1)[1].split('public function markRead(', 1)[0]
    assert 'saveEntity' not in list_method and '->update()' not in list_method
    installer = (ROOT / 'scripts/AfterInstall.php').read_text()
    assert 'deleteFromDb' not in installer and "->in('Notification')" not in installer
    node = shutil.which('node')
    if not node:
        raise RuntimeError('node is required for client JavaScript validation')
    js_files = sorted((ROOT / 'files/client').rglob('*.js'))
    for path in js_files:
        source = path.read_text()
        assert 'innerHTML' not in source and 'outerHTML' not in source and 'insertAdjacentHTML' not in source, path
        result = subprocess.run([node, '--check', str(path)], capture_output=True, text=True)
        if result.returncode:
            raise RuntimeError(result.stdout + result.stderr)
    js = (client_root / 'notification-center.js').read_text()
    assert "}, true);" in js and "event.stopImmediatePropagation()" in js
    assert "window.addEventListener('hashchange'" in js and '15000' in js
    assert 'textContent' in js
    tests = sorted((ROOT / 'tests').glob('*.test.cjs'))
    result = subprocess.run([node, '--test', *(str(test) for test in tests)],
                            capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError(result.stdout + result.stderr)
    print('PASS: project context tests (initial selection, ownership, filter preservation, single fetch).')
    print('PASS: notification client behavior tests (capture, text safety, reads, source sync, pagination, errors, stale responses).')
    print(f'PASS: notification routes, user scope, read-only listing, dedup hooks, asset registration; node --check ({len(js_files)} files); DOM text safety.')
    for path in ROOT.rglob('*.php'):
        source = path.read_text()
        assert source.startswith('<?php\n\ndeclare(strict_types=1);'), path
        assert '->delete(' not in source and '->removeFile(' not in source and 'skipHooks' not in source, path

    archive_path = ROOT / f"dist/215lab-pr-core-{manifest['version']}.zip"
    with ZipFile(archive_path) as archive:
        assert archive.testzip() is None
        assert len(archive.namelist()) == len(set(archive.namelist()))
        assert set(archive.namelist()) == {p.relative_to(ROOT).as_posix() for p in sources}
        for path in sources:
            assert archive.read(path.relative_to(ROOT).as_posix()) == path.read_bytes(), path
    date_guard = (MODULE / 'Hooks/CPrProject/ProjectDateGuard.php').read_text()
    assert 'implements BeforeSave' in date_guard and 'cStartDate' in date_guard and 'cEndDate' in date_guard
    core_layout = (MODULE / 'Setup/CoreLayout.php').read_text()
    assert "insertListColumnAfter('Account', 'cMonthlyVisits', ['name' => 'cMediaTier'" in core_layout
    assert "insertListColumnAfter('Contact', 'name', ['name' => 'cEditorialRole'" in core_layout
    assert 'AI 执行约束（选填，可留空）' in core_layout
    print(f'PASS: {len(json_files)} JSON files; 81 new typed fields (including private email sync state); bilingual labels/options; 7 filters; relationships; panel conditions.')
    print(f'PASS: archive CRC, {len(sources)} entries, source bytes and module-only file boundaries.')
    php = shutil.which('php')
    php_files = sorted(ROOT.rglob('*.php'))
    if php:
        for path in php_files:
            result = subprocess.run([php, '-l', str(path)], capture_output=True, text=True)
            if result.returncode:
                raise RuntimeError(result.stdout + result.stderr)
        print(f'PASS: php -l ({len(php_files)} files).')
    else:
        print(f'SKIP: php -l ({len(php_files)} files); PHP is not installed or not on PATH. Runtime verification requires EspoCRM 10.1.4 / PHP 8.3.')
    print(f'SHA-256: {hashlib.sha256(archive_path.read_bytes()).hexdigest()}')


if __name__ == '__main__':
    verify()
