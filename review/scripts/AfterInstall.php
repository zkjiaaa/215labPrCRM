<?php

declare(strict_types=1);

use Espo\Core\Container;
use Espo\Core\DataManager;
use Espo\Core\InjectableFactory;
use Espo\Core\Utils\File\Manager as FileManager;
use Espo\Core\Utils\Language;
use Espo\Core\Utils\Metadata;
use Espo\Modules\PrReview\Services\Review;
use Espo\Modules\PrReview\Setup\ReviewLayout;
use Espo\ORM\EntityManager;

final class AfterInstall
{
    private const LEGACY_ROOT = 'custom/Espo/Custom/Resources';
    private const LEGACY_ENTRY = 'custom/Espo/Custom/EntryPoints/PrReview.php';
    private const LEGACY_HANDLER = 'custom:handlers/pr-review';
    private const LEGACY_CLASS = 'Espo\\Custom\\Tools\\PrReview\\InternalAction';

    public function run(Container $container): void
    {
        $metadata = $container->getByClass(Metadata::class);
        $files = $container->getByClass(FileManager::class);
        $legacy = $files->isFile(self::LEGACY_ENTRY);
        if ($legacy) {
            $this->removeLegacyConfiguration($metadata, $files);
            $this->removeLegacyLabels($container->getByClass(Language::class));
        }

        $this->configureHostFields($metadata, $legacy);
        $this->mergeHostActions($metadata);
        $this->migrateSubmissionTimes($container->getByClass(EntityManager::class), $metadata);
        $container->getByClass(InjectableFactory::class)->create(ReviewLayout::class)->install();

        if ($legacy) {
            $this->remove($files, [
                'custom/Espo/Custom/Tools/PrReview/Review.php',
                'custom/Espo/Custom/Tools/PrReview/InternalAction.php',
                'custom/Espo/Custom/Hooks/CPrProjectMedia/ReviewStage.php',
                'client/custom/src/handlers/pr-review.js',
                'client/custom/src/views/pr-review-link.js',
                'client/custom/src/views/pr-review-history.js',
                'client/custom/src/pr-review/review.css',
                'client/custom/src/pr-review/review.js',
                self::LEGACY_ROOT . '/pr-review.html',
                self::LEGACY_ENTRY,
            ]);
        }

        $container->getByClass(DataManager::class)->clearCache();
    }

    private function migrateSubmissionTimes(EntityManager $orm, Metadata $metadata): void
    {
        $legacyField = 'cLarkN399Ith';
        $fields = ['id', 'cReviewSubmissionId'];
        $hasLegacyField = $metadata->get(['entityDefs', 'CPrProjectMedia', 'fields', $legacyField, 'type']) === 'datetime';
        if ($hasLegacyField) {
            $fields[] = $legacyField;
        }

        $records = $orm->getRDBRepository('CPrProjectMedia')
            ->where(['cReviewSubmittedAt' => null])
            ->select($fields)
            ->sth()
            ->find();
        foreach ($records as $record) {
            $id = $record->get('cReviewSubmissionId');
            $submission = $id ? $orm->getEntityById(Review::SUBMISSION, $id) : null;
            $submittedAt = $submission?->get('createdAt') ?? ($hasLegacyField ? $record->get($legacyField) : null);
            if (!$submittedAt) {
                continue;
            }
            $query = $orm->getQueryBuilder()->update()->in('CPrProjectMedia')
                ->set(['cReviewSubmittedAt' => $submittedAt])
                ->where(['id' => $record->getId(), 'cReviewSubmittedAt' => null])
                ->build();
            $orm->getQueryExecutor()->execute($query);
        }
    }

    private function removeLegacyConfiguration(Metadata $metadata, FileManager $files): void
    {
        $entries = $metadata->getCustom('app', 'entryPoints') ?? new stdClass();
        if (($entries->prReview->className ?? null) === 'Espo\\Custom\\EntryPoints\\PrReview') {
            unset($entries->prReview);
            if ((array) $entries) {
                $metadata->saveCustom('app', 'entryPoints', $entries);
            } else {
                $this->remove($files, [self::LEGACY_ROOT . '/metadata/app/entryPoints.json']);
            }
        }

        $this->remove($files, [
            self::LEGACY_ROOT . '/metadata/scopes/CPrReviewSubmission.json',
            self::LEGACY_ROOT . '/metadata/entityDefs/CPrReviewSubmission.json',
        ]);

        $routesPath = self::LEGACY_ROOT . '/routes.json';
        if ($files->isFile($routesPath)) {
            $routes = json_decode($files->getContents($routesPath), true, 512, JSON_THROW_ON_ERROR);
            $remaining = array_values(array_filter(
                $routes,
                static fn (array $route): bool => ($route['actionClassName'] ?? null) !== self::LEGACY_CLASS,
            ));
            if ($remaining !== $routes) {
                if ($remaining) {
                    $data = json_encode($remaining, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
                    if (!$files->putContents($routesPath, $data . "\n", useRenaming: true)) {
                        throw new RuntimeException('Could not update the legacy review routes.');
                    }
                } else {
                    $this->remove($files, [$routesPath]);
                }
            }
        }
    }

    private function configureHostFields(Metadata $metadata, bool $legacy): void
    {
        $host = $metadata->getCustom('entityDefs', 'CPrProjectMedia') ?? new stdClass();
        $hostFields = $host->fields ?? new stdClass();
        $changed = false;
        if ($legacy) {
            foreach ([
                'cReviewMaterialsUrl', 'cReviewFormat', 'cReviewBrief', 'cReviewSubmissionId',
                'cReviewDecisionReason', 'cReviewDecisionAt',
            ] as $field) {
                if (isset($hostFields->$field)) {
                    unset($hostFields->$field);
                    $changed = true;
                }
            }
            foreach (['cBrandDecision', 'cReviewStatus', 'cLarkN399Ith'] as $field) {
                if (($hostFields->$field->readOnly ?? false) === true) {
                    unset($hostFields->$field->readOnly);
                    $changed = true;
                }
            }
        }

        foreach ([
            'cBrandDecision' => ['需补充资料', '待定'],
            'cReviewStatus' => ['需补充资料'],
            'cWaitingOn' => ['我方跟进'],
        ] as $field => $requiredOptions) {
            $options = $metadata->get(['entityDefs', 'CPrProjectMedia', 'fields', $field, 'options'], []);
            $merged = array_values(array_unique([...$options, ...$requiredOptions]));
            if ($merged === $options) {
                continue;
            }
            $hostFields->$field ??= new stdClass();
            $hostFields->$field->options = $merged;
            $changed = true;
        }

        if ($changed) {
            $host ??= new stdClass();
            $host->fields = $hostFields;
            $metadata->saveCustom('entityDefs', 'CPrProjectMedia', $host);
        }
    }

    private function removeLegacyLabels(Language $language): void
    {
        $language->setLanguage('zh_CN');
        $defaults = [
            'CPrProject' => ['labels' => [
                'manageLink' => '甲方审核链接',
                'submitForReview' => '提交甲方审核',
                'reviewHistory' => '甲方审核记录',
            ]],
            'CPrProjectMedia' => ['fields' => [
                'cReviewMaterialsUrl' => '送审资料链接',
                'cReviewFormat' => '初步合作形式',
                'cReviewBrief' => '送审说明与推荐理由',
                'cReviewDecisionReason' => '甲方审核理由',
                'cReviewDecisionAt' => '甲方决定时间',
            ]],
        ];
        foreach ($defaults as $scope => $categories) {
            $custom = $language->getScopeCustom($scope);
            if (!$custom) {
                continue;
            }
            $changed = false;
            foreach ($categories as $category => $labels) {
                foreach ($labels as $field => $label) {
                    if (($custom->$category->$field ?? null) === $label) {
                        unset($custom->$category->$field);
                        $changed = true;
                    }
                }
                if (isset($custom->$category) && !(array) $custom->$category) {
                    unset($custom->$category);
                }
            }
            if ($changed) {
                $language->saveScopeCustom($scope, $custom);
            }
        }
    }

    private function mergeHostActions(Metadata $metadata): void
    {
        foreach (['CPrProject', 'CPrProjectMedia'] as $scope) {
            $definition = $metadata->getCustom('clientDefs', $scope) ?? new stdClass();
            $changed = false;
            foreach (['detailActionList', 'modalDetailActionList'] as $list) {
                if (!isset($definition->$list)) {
                    continue;
                }
                $actions = array_values(array_filter(
                    $definition->$list,
                    static fn ($item): bool => $item !== '__APPEND__' &&
                        ($item->handler ?? null) !== self::LEGACY_HANDLER,
                ));
                if (!$actions) {
                    unset($definition->$list);
                    $changed = true;
                } elseif (['__APPEND__', ...$actions] !== $definition->$list) {
                    $definition->$list = ['__APPEND__', ...$actions];
                    $changed = true;
                }
            }
            if ($changed) {
                $metadata->saveCustom('clientDefs', $scope, $definition);
            }
        }
    }

    private function remove(FileManager $files, array $paths): void
    {
        foreach ($paths as $path) {
            if ($files->isFile($path) && !$files->removeFile($path)) {
                throw new RuntimeException("Could not remove the legacy review file: $path");
            }
        }
    }
}
