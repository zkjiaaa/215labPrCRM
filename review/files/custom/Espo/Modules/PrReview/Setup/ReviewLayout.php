<?php

declare(strict_types=1);

namespace Espo\Modules\PrReview\Setup;

use Espo\Tools\LayoutManager\LayoutManager;

final class ReviewLayout
{
    private const MEDIA = 'CPrProjectMedia';
    private const PANEL = '甲方审核';
    private const SUBMITTED_AT = 'cReviewSubmittedAt';
    private const LEGACY_SUBMITTED_AT = 'cLarkN399Ith';
    private const REVIEW_FIELDS = [
        'cReviewMaterialsUrl', 'cReviewFormat', 'cReviewBrief', 'cReviewRevisionNote',
        self::SUBMITTED_AT, 'cReviewDecisionAt', 'cReviewDecisionReason',
    ];
    private const LAYOUTS = ['detail', 'detailSmall'];

    public function __construct(private LayoutManager $layouts) {}

    public function install(): void
    {
        foreach (self::LAYOUTS as $name) {
            $original = $this->read($name);
            if (!$original) {
                continue;
            }
            $layout = $this->replaceSubmittedAt($original);
            if (in_array(self::PANEL, array_column($layout, 'label'), true)) {
                $layout = $this->ensureRevisionNote($layout);
                if ($layout !== $original) {
                    $this->layouts->set($layout, self::MEDIA, $name);
                }
                continue;
            }
            $layout = $this->removeFields($layout, [self::SUBMITTED_AT, 'cReviewRevisionNote']);
            $panel = [
                'label' => self::PANEL,
                'rows' => [
                    [['name' => 'cReviewMaterialsUrl'], ['name' => 'cReviewFormat']],
                    [['name' => 'cReviewBrief', 'fullWidth' => true]],
                    [['name' => 'cReviewRevisionNote', 'fullWidth' => true]],
                    [['name' => self::SUBMITTED_AT], ['name' => 'cReviewDecisionAt']],
                    [['name' => 'cReviewDecisionReason', 'fullWidth' => true]],
                ],
            ];
            array_splice($layout, $name === 'detail' ? 1 : count($layout), 0, [$panel]);
            $this->layouts->set($layout, self::MEDIA, $name);
        }
        $this->layouts->save();
    }

    public function uninstall(): void
    {
        foreach (self::LAYOUTS as $name) {
            $layout = $this->read($name);
            $cleaned = $this->removeFields($layout, self::REVIEW_FIELDS);
            if ($layout !== $cleaned) {
                $this->layouts->set($cleaned, self::MEDIA, $name);
            }
        }
        $this->layouts->save();
    }

    private function ensureRevisionNote(array $layout): array
    {
        foreach ($layout as $panel) {
            foreach ($panel['rows'] ?? [] as $row) {
                foreach ($row as $cell) {
                    if (($cell['name'] ?? null) === 'cReviewRevisionNote') {
                        return $layout;
                    }
                }
            }
        }
        foreach ($layout as &$panel) {
            if (($panel['label'] ?? null) !== self::PANEL) {
                continue;
            }
            $insertAt = count($panel['rows']);
            foreach ($panel['rows'] as $i => $row) {
                foreach ($row as $cell) {
                    if (($cell['name'] ?? null) === 'cReviewBrief') {
                        $insertAt = $i + 1;
                        break 2;
                    }
                }
            }
            array_splice($panel['rows'], $insertAt, 0, [[['name' => 'cReviewRevisionNote', 'fullWidth' => true]]]);
            break;
        }
        unset($panel);
        return $layout;
    }

    private function replaceSubmittedAt(array $layout): array
    {
        foreach ($layout as &$panel) {
            foreach ($panel['rows'] as &$row) {
                foreach ($row as &$cell) {
                    if (($cell['name'] ?? null) === self::LEGACY_SUBMITTED_AT) {
                        $cell['name'] = self::SUBMITTED_AT;
                    }
                }
                unset($cell);
            }
            unset($row);
        }
        unset($panel);
        return $layout;
    }

    private function read(string $name): array
    {
        return json_decode($this->layouts->get(self::MEDIA, $name) ?? '[]', true, 512, JSON_THROW_ON_ERROR);
    }

    private function removeFields(array $layout, array $fields): array
    {
        foreach ($layout as $index => &$panel) {
            $changed = false;
            foreach ($panel['rows'] as &$row) {
                foreach ($row as &$cell) {
                    if (in_array($cell['name'] ?? null, $fields, true)) {
                        $cell = false;
                        $changed = true;
                    }
                }
                unset($cell);
            }
            unset($row);
            if ($changed) {
                $panel['rows'] = array_values(array_filter($panel['rows'], static fn (array $row): bool => (bool) array_filter($row)));
                if (!$panel['rows']) {
                    unset($layout[$index]);
                }
            }
        }
        unset($panel);

        return array_values($layout);
    }
}
