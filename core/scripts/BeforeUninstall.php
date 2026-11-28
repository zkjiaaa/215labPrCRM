<?php

declare(strict_types=1);

use Espo\Core\Container;
use Espo\Core\Utils\File\Manager as FileManager;
use Espo\Core\Utils\Metadata;

final class BeforeUninstall
{
    public function run(Container $container, array $params): void
    {
        if ($params['isUpgrade'] ?? false) {
            return;
        }

        $metadata = $container->getByClass(Metadata::class);
        $files = $container->getByClass(FileManager::class);
        $root = 'custom/Espo/Modules/PrCore/Resources/metadata';
        // Preserve schema in Custom so extension removal cannot drop columns or relationship data.
        foreach (['Account', 'Contact', 'CPrProject', 'CPrProjectMedia', 'CPrCoverage', 'Email'] as $scope) {
            $definition = json_decode($files->getContents("$root/entityDefs/$scope.json"), false, 512, JSON_THROW_ON_ERROR);
            $custom = $metadata->getCustom('entityDefs', $scope) ?? new stdClass();
            foreach ($definition as $section => $items) {
                $custom->$section ??= new stdClass();
                foreach ($items as $name => $item) {
                    $effective = $metadata->get(['entityDefs', $scope, $section, $name]);
                    $custom->$section->$name = json_decode(json_encode($effective, JSON_THROW_ON_ERROR), false, 512, JSON_THROW_ON_ERROR);
                }
            }
            $metadata->saveCustom('entityDefs', $scope, $custom);
        }

        $scope = 'CPrProjectMedia';
        $definitions = json_decode($files->getContents("$root/selectDefs/$scope.json"), false, 512, JSON_THROW_ON_ERROR);
        $owned = array_keys((array) $definitions->primaryFilterClassNameMap);
        $client = $metadata->getCustom('clientDefs', $scope) ?? new stdClass();
        if (isset($client->filterList)) {
            $client->filterList = array_values(array_filter($client->filterList, static function ($item) use ($owned): bool {
                $name = is_string($item) ? $item : ($item->name ?? null);
                return !in_array($name, $owned, true);
            }));
            $metadata->saveCustom('clientDefs', $scope, $client);
        }
        $select = $metadata->getCustom('selectDefs', $scope) ?? new stdClass();
        foreach ($definitions->primaryFilterClassNameMap as $name => $className) {
            if (($select->primaryFilterClassNameMap->$name ?? null) === $className) {
                unset($select->primaryFilterClassNameMap->$name);
            }
        }
        $metadata->saveCustom('selectDefs', $scope, $select);
    }
}
