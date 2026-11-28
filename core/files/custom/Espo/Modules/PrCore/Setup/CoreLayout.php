<?php

declare(strict_types=1);

namespace Espo\Modules\PrCore\Setup;

use Espo\Core\Utils\Metadata;
use Espo\Tools\LayoutManager\LayoutManager;

final class CoreLayout
{
    public function __construct(private LayoutManager $layouts, private Metadata $metadata) {}

    public function install(): void
    {
        $this->account();
        $this->mergePanels('Contact', [
            $this->panel('contactSafety', '联系与风控', ['cContactReachability', 'cDoNotContact'], 'Contact'),
        ]);
        $this->project();
        $this->projectMedia();
        $this->coverage();
        $this->layouts->save();
    }

    private function account(): void
    {
        $groups = [
            ['basicInformation', '基本资料', [
                'name', 'website', 'parent', 'cEntityType', 'cMediaStatus', 'cOutreachPolicy',
                'cMarket', 'cLark9ykX5oR', 'cLarkAQnXgIy', 'cLarkM7OPIEA', 'description',
            ]],
            ['trafficAndAudience', '体量与受众口径', [
                'cMonthlyVisits', 'cTrafficMetricType', 'cTrafficScope', 'cTrafficPeriod',
                'cTrafficSourceType', 'cLarkCqbd5WB',
            ]],
            ['channelsAndSocialMedia', '多渠道/社媒资料', [
                'cPrimaryPlatform', 'cFollowerCount', 'cAvgViews', 'cLastActiveDate',
                'cNormalizedDomain', 'cAliasDomains',
            ]],
            ['sourcesAndVerification', '来源与核验', [
                'cLarkBN3e52P', 'cLarkIKUDIy7', 'cLarkUfkB34N', 'assignedUser', 'teams',
            ]],
        ];
        $included = array_merge(...array_column($groups, 2));
        $extraRows = [];
        foreach ($this->read('Account', 'detail') as $panel) {
            foreach ($panel['rows'] ?? [] as $row) {
                $remaining = [];
                foreach ($row as $cell) {
                    $name = is_array($cell) ? ($cell['name'] ?? null) : null;
                    if ($name && !in_array($name, [...$included, 'type', 'industry', 'sicCode'], true)) {
                        $remaining[] = $cell;
                        $included[] = $name;
                    }
                }
                if ($remaining) {
                    $extraRows[] = $remaining;
                }
            }
        }
        $layout = [];
        foreach ($groups as [$name, $label, $fields]) {
            $layout[] = $this->panel($name, $label, $fields, 'Account');
        }
        // Retain any other fields already on the form, including all legacy cLark fields.
        $layout[3]['rows'] = [...$layout[3]['rows'], ...$extraRows];
        $this->layouts->set($layout, 'Account', 'detail');
    }

    private function project(): void
    {
        $this->ensureProjectPanel('CPrProject', [
            'name', 'cLarkpWcBP5v', 'cLarkdLoFUgH', 'cLarkKxpMRDb',
            'cLarkZf0Q82k', 'assignedUser', 'description',
        ]);
        $this->mergePanels('CPrProject', [
            $this->panel('executionRules', '执行规则与产品档案', [
                'cAllowedChannels', 'cBlockedChannels', 'cMinMonthlyVisits', 'cMinFollowers',
                'cMinAvgViews', 'cPaidPolicy', 'cDefaultSamplePolicy', 'cSenderEmail',
                'cSenderName', 'cProductSkuCatalog', 'cFactSheetUrl', 'cRulebookSummary',
            ], 'CPrProject'),
        ]);
        $this->bottomPanels('CPrProject', ['stream', 'mediaPool', 'coverage']);
    }

    private function projectMedia(): void
    {
        $scope = 'CPrProjectMedia';
        $this->ensureProjectPanel($scope, ['name', 'prProject', 'media', 'assignedUser', 'description']);
        $this->mergePanels($scope, [
            $this->panel('outreachStatus', '外联与跟进状态', [
                'cCurrentStage', 'cWaitingOn', 'cNextAction', 'cNextFollowUp', 'cCooperationMode',
                'cFirstContactDate', 'cLastContactDate', 'cFollowUpCount', 'cDeliveryIssue',
                'cHasUnreadReply', 'cConfirmedAt', 'cCountInCooperation',
            ], $scope),
            $this->panel('sampleAndLogistics', '合作条件与样机物流', [
                'cSampleStatus', 'cPublicationStatus', 'cSampleSku', 'cSampleRetention',
                'cShippingRecipient', 'cShippingAddress', 'cShippingCarrier', 'cTrackingNumbers',
                'cShippedAt', 'cDeliveredAt', 'cExpectedPublishWindow', 'cEmbargoDate',
            ], $scope),
            $this->panel('paidTerms', '付费合作条款', [
                'cQuotedFee', 'cFeeCurrency', 'cApprovedBudget', 'cPaymentStatus',
                'cDeliverables', 'cUsageRights', 'cExclusivityTerms',
            ], $scope),
            $this->panel('affiliateTerms', '联盟合作配置', [
                'cAffiliatePlatform', 'cAffiliateAccountId', 'cCommissionRate',
                'cPromoCode', 'cPromoCodeExpiresAt', 'cTrackingUrl',
            ], $scope),
            $this->panel('selectionAndRisk', '项目选媒与风控', [
                'cCompetitorCoverage', 'cLegacyMediaTier', 'cReferenceCooperationModes',
                'cDataGaps', 'cReconsiderationStatus', 'cProjectExclusionReason',
            ], $scope),
        ]);
        $this->bottomPanels($scope, ['coverages', 'stream']);
        $this->appendList($scope, [
            'cCooperationMode', 'cHasUnreadReply', 'cDeliveryIssue', 'cNextFollowUp', 'cCountInCooperation',
        ]);
        $this->appendFilters($scope, [
            'assignedUser', 'prProject', 'media', 'cCurrentStage', 'cWaitingOn',
            'cCooperationMode', 'cDeliveryIssue', 'cDataGaps', 'cReconsiderationStatus',
            'cHasUnreadReply', 'cCountInCooperation', 'cNextFollowUp', 'cPaymentStatus',
        ]);
    }

    private function coverage(): void
    {
        $scope = 'CPrCoverage';
        $this->ensureProjectPanel($scope, ['name', 'prProject', 'media', 'cCoverageUrl', 'cPublishedOn']);
        $layout = $this->read($scope, 'detail');
        $layout = $this->removeFields($layout, ['projectMedia']);
        foreach ($layout as &$panel) {
            if (($panel['label'] ?? '') === '项目资料') {
                $panel['rows'][] = [['name' => 'projectMedia']];
                break;
            }
        }
        unset($panel);
        $this->layouts->set($layout, $scope, 'detail');
        $this->bottomPanels($scope, ['stream']);
    }

    private function ensureProjectPanel(string $scope, array $fields): void
    {
        $layout = $this->read($scope, 'detail');
        if (!in_array('项目资料', array_column($layout, 'label'), true)) {
            array_unshift($layout, $this->panel('projectInformation', '项目资料', $fields, $scope));
            $this->layouts->set($layout, $scope, 'detail');
        }
    }

    private function mergePanels(string $scope, array $panels): void
    {
        $layout = $this->read($scope, 'detail');
        $fields = [];
        foreach ($panels as $panel) {
            foreach ($panel['rows'] as $row) {
                foreach ($row as $cell) {
                    $fields[] = $cell['name'];
                }
            }
        }
        $layout = $this->removeFields($layout, $fields);
        foreach ($panels as $panel) {
            $remaining = [];
            foreach ($layout as $index => $existing) {
                if (($existing['name'] ?? null) === $panel['name'] ||
                    ($existing['label'] ?? null) === $panel['label']) {
                    $remaining = [...$remaining, ...($existing['rows'] ?? [])];
                    unset($layout[$index]);
                }
            }
            $panel['rows'] = [...$panel['rows'], ...$remaining];
            $layout[] = $panel;
        }
        $this->layouts->set(array_values($layout), $scope, 'detail');
    }

    private function removeFields(array $layout, array $fields): array
    {
        foreach ($layout as $index => &$panel) {
            // PrReview owns this entire panel. Preserve its structure and settings verbatim.
            if (($panel['label'] ?? '') === '甲方审核') {
                continue;
            }
            $rows = [];
            foreach ($panel['rows'] ?? [] as $row) {
                $changed = false;
                foreach ($row as &$cell) {
                    if (is_array($cell) && in_array($cell['name'] ?? null, $fields, true)) {
                        $cell = false;
                        $changed = true;
                    }
                }
                unset($cell);
                if (!$changed || array_filter($row)) {
                    $rows[] = $row;
                }
            }
            $panel['rows'] = $rows;
            // Keep the host's project information panel even if it initially only had moved fields.
            if (!$rows && ($panel['label'] ?? '') !== '项目资料') {
                unset($layout[$index]);
            }
        }
        unset($panel);
        return array_values($layout);
    }

    private function panel(string $name, string $label, array $fields, string $scope): array
    {
        $rows = $pair = [];
        foreach ($fields as $field) {
            $type = $this->metadata->get(['entityDefs', $scope, 'fields', $field, 'type']);
            if (!$type) {
                continue;
            }
            if (in_array($type, ['text', 'multiEnum', 'linkMultiple'], true)) {
                if ($pair) {
                    $rows[] = $pair;
                    $pair = [];
                }
                $rows[] = [['name' => $field, 'fullWidth' => true]];
            } else {
                $pair[] = ['name' => $field];
                if (count($pair) === 2) {
                    $rows[] = $pair;
                    $pair = [];
                }
            }
        }
        if ($pair) {
            $rows[] = $pair;
        }
        return ['name' => $name, 'label' => $label, 'rows' => $rows];
    }

    private function bottomPanels(string $scope, array $names): void
    {
        $panels = $this->read($scope, 'bottomPanelsDetail');
        $last = max([-1, ...array_map(static fn ($item): int => is_array($item) ? ($item['index'] ?? 0) : 0, $panels)]);
        foreach ($names as $name) {
            $panels[$name] ??= ['index' => ++$last];
            $panels[$name]['disabled'] = false;
        }
        $this->layouts->set((object) $panels, $scope, 'bottomPanelsDetail');
    }

    private function appendList(string $scope, array $names): void
    {
        $list = $this->read($scope, 'list');
        if (!$list) {
            $list = [['name' => 'name', 'link' => true], ['name' => 'media'], ['name' => 'cCurrentStage']];
        }
        foreach ($names as $name) {
            $found = false;
            foreach ($list as &$column) {
                if (($column['name'] ?? null) === $name) {
                    unset($column['hidden']);
                    $found = true;
                }
            }
            unset($column);
            if (!$found) {
                $list[] = ['name' => $name];
            }
        }
        $this->layouts->set($list, $scope, 'list');
    }

    private function appendFilters(string $scope, array $names): void
    {
        $filters = $this->read($scope, 'filters');
        foreach ($names as $name) {
            if (!in_array($name, $filters, true)) {
                $filters[] = $name;
            }
        }
        $this->layouts->set($filters, $scope, 'filters');
    }

    private function read(string $scope, string $name): array
    {
        return json_decode($this->layouts->get($scope, $name) ?? '[]', true, 512, JSON_THROW_ON_ERROR) ?? [];
    }
}
