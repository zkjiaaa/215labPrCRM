<?php

declare(strict_types=1);

use Espo\Core\Container;
use Espo\Core\DataManager;
use Espo\Core\InjectableFactory;
use Espo\Core\Utils\Config;
use Espo\Core\Utils\Config\ConfigWriter;
use Espo\Core\Utils\File\Manager as FileManager;
use Espo\Core\Utils\Language;
use Espo\Core\Utils\Metadata;
use Espo\Modules\PrCore\Setup\CoreLayout;
use Espo\Modules\PrCore\Tools\DomainNormalizer;
use Espo\ORM\EntityManager;

final class AfterInstall
{
    private const RESOURCES = 'custom/Espo/Modules/PrCore/Resources';
    private const WAITING_ON = [
        '我方跟进', '媒体回复', '同事/内部协助', '品牌决定', '用户决定',
        '物流发货', '待核实', '暂停', '已完成',
    ];
    private const TABS = [
        'CPrProject', 'Account', 'Contact', 'CPrProjectMedia', 'CPrCoverage',
        'Email', 'Task', 'EmailTemplate', 'Calendar', 'User', 'Team',
    ];

    public function run(Container $container): void
    {
        $metadata = $container->getByClass(Metadata::class);
        $files = $container->getByClass(FileManager::class);
        foreach (['CPrProject', 'CPrProjectMedia', 'CPrCoverage'] as $scope) {
            $custom = $this->copyCustom($metadata, 'scopes', $scope);
            $custom->stream = true;
            $this->saveCustomIfChanged($metadata, 'scopes', $scope, $custom);
        }

        // 1.2.0 assets are registered by module app/client metadata (ClientManager).
        // Preserve email sync markers and all notification read states on every upgrade.
        // Historical notification cleanup is an explicit, external one-time operation.
        $this->configureEmailSync($metadata, $files);
        $this->configureWaitingOn($metadata, $container->getByClass(EntityManager::class));
        $this->configureClient($metadata, $files);
        $this->configureLabels($container->getByClass(Language::class), $files);

        $config = $container->getByClass(Config::class);
        if ($config->get('tabList') !== self::TABS) {
            $writer = $container->getByClass(InjectableFactory::class)->create(ConfigWriter::class);
            $writer->set('tabList', self::TABS);
            $writer->save();
        }

        // Apply the schema before accessing the new normalized-domain column.
        $container->getByClass(DataManager::class)->rebuild();
        $container->getByClass(InjectableFactory::class)->create(CoreLayout::class)->install();
        $this->backfillDomains($container->getByClass(EntityManager::class));
        $container->getByClass(DataManager::class)->clearCache();
    }

    private function configureEmailSync(Metadata $metadata, FileManager $files): void
    {
        $definition = $this->readResource($files, 'metadata/entityDefs/Email.json');
        $custom = $this->copyCustom($metadata, 'entityDefs', 'Email');
        $custom->fields ??= new stdClass();
        $custom->fields->cPrOutreachSyncState ??= new stdClass();
        foreach ($definition->fields->cPrOutreachSyncState as $key => $value) {
            $custom->fields->cPrOutreachSyncState->$key = $value;
        }
        // Only define the private storage; never reset previously processed email events.
        $this->saveCustomIfChanged($metadata, 'entityDefs', 'Email', $custom);
    }

    private function copyCustom(Metadata $metadata, string $type, string $scope): stdClass
    {
        return json_decode(json_encode($metadata->getCustom($type, $scope) ?? new stdClass(),
            JSON_THROW_ON_ERROR), false, 512, JSON_THROW_ON_ERROR);
    }

    private function saveCustomIfChanged(Metadata $metadata, string $type, string $scope, stdClass $value): void
    {
        $existing = $metadata->getCustom($type, $scope) ?? new stdClass();
        if (json_encode($existing, JSON_THROW_ON_ERROR) !== json_encode($value, JSON_THROW_ON_ERROR)) {
            $metadata->saveCustom($type, $scope, $value);
        }
    }

    private function configureWaitingOn(Metadata $metadata, EntityManager $orm): void
    {
        $options = self::WAITING_ON;
        $existing = $metadata->get(['entityDefs', 'CPrProjectMedia', 'fields', 'cWaitingOn', 'options'], []) ?? [];
        foreach ($existing as $value) {
            if (!in_array($value, $options, true)) {
                $options[] = $value;
            }
        }
        // Include values present in data even if an earlier configuration omitted them.
        $records = $orm->getRDBRepository('CPrProjectMedia')
            ->select(['id', 'cWaitingOn'])
            ->sth()
            ->find();
        foreach ($records as $record) {
            $value = $record->get('cWaitingOn');
            if (is_string($value) && $value !== '' && !in_array($value, $options, true)) {
                $options[] = $value;
            }
        }

        $custom = $this->copyCustom($metadata, 'entityDefs', 'CPrProjectMedia');
        $custom->fields ??= new stdClass();
        $custom->fields->cWaitingOn ??= new stdClass();
        $custom->fields->cWaitingOn->options = $options;
        $this->saveCustomIfChanged($metadata, 'entityDefs', 'CPrProjectMedia', $custom);
    }

    private function configureClient(Metadata $metadata, FileManager $files): void
    {
        foreach (['CPrProject', 'CPrProjectMedia', 'CPrCoverage'] as $scope) {
            $client = $this->readResource($files, "metadata/clientDefs/$scope.json");
            $custom = $this->copyCustom($metadata, 'clientDefs', $scope);
            // Fill each missing property independently, preserving user customizations.
            foreach (['iconClass', 'color'] as $key) {
                if (!property_exists($custom, $key)) {
                    $custom->$key = $client->$key;
                }
            }
            if ($scope === 'CPrProject') {
                $custom->relationshipPanels ??= new stdClass();
                $custom->relationshipPanels->mediaPool ??= new stdClass();
                if (property_exists($custom->relationshipPanels->mediaPool, 'view') && !is_string($custom->relationshipPanels->mediaPool->view)) {
                    unset($custom->relationshipPanels->mediaPool->view);
                }
                foreach ($client->relationshipPanels->mediaPool as $key => $value) {
                    $custom->relationshipPanels->mediaPool->$key = $value;
                }
            }
            $this->saveCustomIfChanged($metadata, 'clientDefs', $scope, $custom);
        }

        $scope = 'CPrProjectMedia';
        $client = $this->readResource($files, "metadata/clientDefs/$scope.json");
        $custom = $this->copyCustom($metadata, 'clientDefs', $scope);
        foreach (['filterList', 'boolFilterList'] as $key) {
            $list = $metadata->get(['clientDefs', $scope, $key], []) ?? [];
            $list = array_values(array_filter($list, static fn ($item): bool => $item !== '__APPEND__'));
            $names = array_map(static fn ($item) => is_string($item) ? $item :
                (is_array($item) ? ($item['name'] ?? null) : ($item->name ?? null)), $list);
            foreach ($client->$key as $name) {
                if ($name !== '__APPEND__' && !in_array($name, $names, true)) {
                    $list[] = $name;
                    $names[] = $name;
                }
            }
            $custom->$key = $list;
        }
        $custom->views ??= new stdClass();
        $custom->views->list = $client->views->list;
        $custom->dynamicLogic ??= new stdClass();
        $custom->dynamicLogic->panels ??= new stdClass();
        foreach ($client->dynamicLogic->panels as $name => $logic) {
            $custom->dynamicLogic->panels->$name ??= new stdClass();
            $custom->dynamicLogic->panels->$name->visible = $logic->visible;
        }
        $custom->relationshipPanels ??= new stdClass();
        $custom->relationshipPanels->coverages ??= new stdClass();
        foreach ($client->relationshipPanels->coverages as $key => $value) {
            $custom->relationshipPanels->coverages->$key = $value;
        }
        $this->saveCustomIfChanged($metadata, 'clientDefs', $scope, $custom);

        $select = $this->copyCustom($metadata, 'selectDefs', $scope);
        $definitions = $this->readResource($files, "metadata/selectDefs/$scope.json");
        foreach (['primaryFilterClassNameMap', 'boolFilterClassNameMap'] as $key) {
            $select->$key ??= new stdClass();
            foreach ($definitions->$key as $name => $className) {
                $select->$key->$name = $className;
            }
        }
        $this->saveCustomIfChanged($metadata, 'selectDefs', $scope, $select);
    }

    private function configureLabels(Language $language, FileManager $files): void
    {
        foreach (['zh_CN', 'en_US'] as $locale) {
            $language->setLanguage($locale);
            $scopes = ['Account', 'Contact', 'CPrProject', 'CPrProjectMedia', 'CPrCoverage'];
            if ($locale === 'zh_CN') {
                $scopes[] = 'Global';
            }
            foreach ($scopes as $scope) {
                $labels = $this->readResource($files, "i18n/$locale/$scope.json");
                $custom = $language->getScopeCustom($scope) ?? new stdClass();
                foreach ($labels as $category => $entries) {
                    $custom->$category ??= new stdClass();
                    foreach ($entries as $key => $value) {
                        if ($category === 'options') {
                            $custom->$category->$key ??= new stdClass();
                            foreach ($value as $option => $label) {
                                $custom->$category->$key->$option = $label;
                            }
                        } else {
                            $custom->$category->$key = $value;
                        }
                    }
                }
                $language->saveScopeCustom($scope, $custom);
            }
        }
    }

    private function backfillDomains(EntityManager $orm): void
    {
        $records = $orm->getRDBRepository('Account')
            ->select(['id', 'website', 'cNormalizedDomain'])
            ->where([
                'website!=' => null,
                'OR' => [
                    ['cNormalizedDomain' => null],
                    ['cNormalizedDomain' => ''],
                    ['cNormalizedDomain' => DomainNormalizer::SOCIAL_ROOT_HOSTS],
                ],
            ])
            ->sth()
            ->find();
        foreach ($records as $record) {
            $domain = DomainNormalizer::normalize($record->get('website'));
            $current = (string) ($record->get('cNormalizedDomain') ?? '');
            if ($domain === null || $domain === $current) {
                continue;
            }
            // Only fill blank values or upgrade bare social platform hosts to creator handles.
            $query = $orm->getQueryBuilder()->update()->in('Account')
                ->set(['cNormalizedDomain' => $domain])
                ->where([
                    'id' => $record->getId(),
                    'website' => $record->get('website'),
                    'OR' => [
                        ['cNormalizedDomain' => null],
                        ['cNormalizedDomain' => ''],
                        ['cNormalizedDomain' => DomainNormalizer::SOCIAL_ROOT_HOSTS],
                    ],
                ])
                ->build();
            $orm->getQueryExecutor()->execute($query);
        }
    }

    private function readResource(FileManager $files, string $path): stdClass
    {
        return json_decode($files->getContents(self::RESOURCES . '/' . $path), false, 512, JSON_THROW_ON_ERROR);
    }
}
