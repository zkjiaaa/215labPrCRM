<?php

declare(strict_types=1);

namespace Espo\Modules\PrReview\Services;

use Espo\Core\Acl;
use Espo\Core\Exceptions\BadRequest;
use Espo\Core\Exceptions\Conflict;
use Espo\Core\Exceptions\Forbidden;
use Espo\Core\Exceptions\NotFound;
use Espo\Core\Utils\Config;
use Espo\ORM\Entity;
use Espo\ORM\EntityManager;

final class Review
{
    public const SUBMISSION = 'CPrReviewSubmission';
    public const APPROVED = 'approved';
    public const PORTAL_SHIPPING_SAVE = 'prReviewPortalShippingSave';
    public const SCOPE_FULL = 'full';
    public const SCOPE_SHIPPING = 'shipping';
    public const UNDO_WINDOW_SECONDS = 120;
    public const ADVANCED_STAGES = [
        '05 合作条件确认', '06 已确认合作', '07 寄样运输中', '08 测评与待发布', '09 已上线',
    ];

    private const OPEN_STATUSES = ['submitted', 'pending', 'needs_info'];
    private const CONFIRMED_STAGES = ['06 已确认合作', '07 寄样运输中', '08 测评与待发布', '09 已上线'];
    private const RECEIVED_SAMPLE_STATUSES = ['已签收', '评测中', '媒体留存'];

    private const COMMERCIAL_FIELDS = [
        'quotedFee' => 'cQuotedFee',
        'feeCurrency' => 'cFeeCurrency',
        'approvedBudget' => 'cApprovedBudget',
        'deliverables' => 'cDeliverables',
        'usageRights' => 'cUsageRights',
        'exclusivityTerms' => 'cExclusivityTerms',
    ];

    private const DECISIONS = [
        'needs_info' => ['需补充资料', '需补充资料', '04 登记与审核', '我方跟进', '按甲方反馈补充资料后重新送审'],
        'pending' => ['待定', '审核中', '04 登记与审核', '品牌决定', '跟进甲方结论或按反馈补资料'],
        self::APPROVED => ['已通过', '已通过', '05 合作条件确认', '我方跟进', '发送具体测试内容，并确认测试机器和寄送安排'],
        'rejected' => ['未通过', '已拒绝', '10 暂缓／结束', '暂停', '根据甲方反馈决定是否补充资料后重新送审'],
    ];

    public function __construct(
        private EntityManager $orm,
        private Acl $acl,
        private Config $config,
    ) {}

    public function manageLink(string $projectId, string $action): ?string
    {
        return $this->linkInfo($projectId, $action)['key'];
    }

    public function linkInfo(string $projectId, string $action): array
    {
        return $this->orm->getTransactionManager()->run(function () use ($projectId, $action): array {
            $project = $this->locked('CPrProject', $projectId);
            if (!$this->acl->checkEntityEdit($project)) {
                throw new Forbidden();
            }

            $link = $this->getLink($projectId);
            if ($action === 'revoke') {
                if ($link) {
                    $this->orm->removeEntity($link);
                }
                $link = null;
            } elseif ($action === 'rotate') {
                $link ??= $this->orm->getNewEntity('UniqueId');
                $link->set([
                    'name' => "pr-review-$projectId",
                    'data' => (object) ['nonce' => bin2hex(random_bytes(32))],
                ]);
                $this->orm->saveEntity($link);
            }

            $key = $link ? $projectId . '.' . $this->signature($projectId, $link, self::SCOPE_FULL) : null;
            $shippingKey = $link ? $projectId . '.ship.' . $this->signature($projectId, $link, self::SCOPE_SHIPPING) : null;

            $mediaList = $this->orm->getRDBRepository('CPrProjectMedia')
                ->where(['prProjectId' => $projectId])
                ->select([
                    'id', 'cReviewSubmissionId', 'cBrandDecision', 'cCurrentStage',
                    'cSampleStatus', 'cSampleRetention', 'cTrackingNumbers',
                ])
                ->find();
            $submissionIds = [];
            $pendingShipCount = 0;
            foreach ($mediaList as $media) {
                $subId = $media->get('cReviewSubmissionId');
                if ($subId) {
                    $submissionIds[] = $subId;
                }
                $stage = $media->get('cCurrentStage');
                if (($media->get('cBrandDecision') === '已通过' || in_array($stage, self::ADVANCED_STAGES, true)) &&
                    $this->isPendingShip($media)) {
                    $pendingShipCount++;
                }
            }
            $pendingCount = 0;
            if ($submissionIds) {
                $pendingCount = $this->orm->getRDBRepository(self::SUBMISSION)
                    ->where(['id' => $submissionIds, 'status' => 'submitted'])
                    ->count();
            }

            return [
                'key' => $key,
                'shippingKey' => $shippingKey,
                'projectName' => (string) ($project->get('name') ?? ''),
                'pendingCount' => $pendingCount,
                'pendingShipCount' => $pendingShipCount,
            ];
        });
    }

    public function batchSubmit(array $mediaIds): array
    {
        $unique = [];
        foreach ($mediaIds as $id) {
            if (is_string($id) && preg_match('/\A[A-Za-z0-9_-]{1,36}\z/D', $id)) {
                $unique[$id] = true;
            }
        }
        $ids = array_keys($unique);
        if (!$ids || count($ids) > 200) {
            throw new BadRequest('请选择 1 至 200 条项目媒体记录进行批量送审。');
        }

        $submitted = [];
        $skipped = [];
        foreach ($ids as $mediaId) {
            $media = $this->orm->getEntityById('CPrProjectMedia', $mediaId);
            $name = $media ? ($this->mediaDisplayName($media) ?: $mediaId) : $mediaId;
            try {
                $this->submit($mediaId);
                $submitted[] = ['id' => $mediaId, 'name' => $name];
            } catch (BadRequest|Conflict|Forbidden|NotFound $error) {
                $skipped[] = ['id' => $mediaId, 'name' => $name, 'reason' => $error->getMessage() ?: '不符合送审条件'];
            }
        }

        return ['submitted' => $submitted, 'skipped' => $skipped];
    }

    public function submit(string $mediaId): void
    {
        $media = $this->orm->getEntityById('CPrProjectMedia', $mediaId) ?? throw new NotFound();
        if (!$this->acl->checkEntityEdit($media)) {
            throw new Forbidden();
        }
        $projectId = $media->get('prProjectId') ?: throw new BadRequest('请先关联 PR 项目。');

        $this->orm->getTransactionManager()->run(function () use ($projectId, $mediaId): void {
            $project = $this->locked('CPrProject', $projectId);
            $media = $this->locked('CPrProjectMedia', $mediaId);
            if ($media->get('prProjectId') !== $projectId ||
                !$this->acl->checkEntityRead($project) || !$this->acl->checkEntityEdit($media)) {
                throw new Forbidden();
            }
            if (in_array($media->get('cCurrentStage'), self::ADVANCED_STAGES, true)) {
                throw new Conflict('这条合作已进入审核后的阶段。');
            }

            $accountId = $media->get('mediaId') ?: throw new BadRequest('请先关联公共媒体库中的媒体或创作者。');
            $account = $this->orm->getEntityById('Account', $accountId) ?? throw new NotFound();
            if (!$this->acl->checkEntityRead($account)) {
                throw new Forbidden();
            }

            $materials = $this->safeUrl($media->get('cReviewMaterialsUrl'));
            $format = trim((string) $media->get('cReviewFormat'));
            $brief = trim((string) $media->get('cReviewBrief'));
            if (!$materials || $format === '' || $brief === '') {
                throw new BadRequest('请填写可访问的资料链接、初步合作形式和送审说明。');
            }

            $revisionNote = trim((string) ($this->snapshotField($media, 'CPrProjectMedia', 'cReviewRevisionNote') ?? ''));
            $snapshot = [
                'name' => $account->get('name'),
                'website' => $this->acl->checkField('Account', 'website')
                    ? $this->safeUrl($account->get('website'))
                    : null,
                'materialsUrl' => $materials,
                'format' => $format,
                'brief' => $brief,
                'revisionNote' => $revisionNote !== '' ? $revisionNote : null,
            ];

            foreach ([
                'markets' => 'cMarket', 'mediaTypes' => 'cLarkAQnXgIy',
                'primaryPlatform' => 'cPrimaryPlatform', 'monthlyVisits' => 'cMonthlyVisits',
                'trafficMetricType' => 'cTrafficMetricType', 'trafficScope' => 'cTrafficScope',
                'trafficPeriod' => 'cTrafficPeriod', 'trafficSourceType' => 'cTrafficSourceType',
                'followerCount' => 'cFollowerCount', 'avgViews' => 'cAvgViews',
                'audience' => 'cLarkCqbd5WB',
            ] as $key => $field) {
                $value = $this->snapshotField($account, 'Account', $field);
                $snapshot[$key] = in_array($key, ['markets', 'mediaTypes'], true)
                    ? (is_array($value) ? $value : []) : $value;
            }
            foreach ([
                'competitorCoverage' => 'cCompetitorCoverage', 'cooperationMode' => 'cCooperationMode',
                ...self::COMMERCIAL_FIELDS,
            ] as $key => $field) {
                $snapshot[$key] = $this->snapshotField($media, 'CPrProjectMedia', $field);
            }

            $previous = $this->current($media);
            if ($previous && in_array($previous->get('status'), self::OPEN_STATUSES, true) &&
                ((array) $previous->get('snapshot') + ['revisionNote' => null] + array_fill_keys(array_keys(self::COMMERCIAL_FIELDS), null)) === $snapshot) {
                return;
            }

            $submission = $this->orm->createEntity(self::SUBMISSION, [
                'projectMediaId' => $mediaId,
                'snapshot' => (object) $snapshot,
                'status' => 'submitted',
                'revision' => 0,
            ]);
            $media->set([
                'cReviewSubmissionId' => $submission->getId(),
                'cReviewStatus' => '审核中',
                'cBrandDecision' => '待审核',
                'cCurrentStage' => '04 登记与审核',
                'cWaitingOn' => '品牌决定',
                'cNextAction' => '等待甲方审核',
                'cReviewSubmittedAt' => $submission->get('createdAt'),
                'cReviewDecisionReason' => null,
                'cReviewDecisionAt' => null,
            ]);
            $this->orm->saveEntity($media);
        });
    }

    public function page(string $key): array
    {
        return $this->orm->getTransactionManager()->run(function () use ($key) {
            [$project, $scope] = $this->authorizedProject($key);
            $isShippingOnly = $scope === self::SCOPE_SHIPPING;
            $mediaBySubmission = [];
            $mediaList = $this->orm->getRDBRepository('CPrProjectMedia')
                ->where(['prProjectId' => $project->getId()])
                ->find();
            $cooperations = [];
            $approved = 0;
            foreach ($mediaList as $media) {
                $stage = $media->get('cCurrentStage');
                $isApproved = $media->get('cBrandDecision') === '已通过';
                $approved += (int) $isApproved;
                if ($isApproved || in_array($stage, self::ADVANCED_STAGES, true)) {
                    $cooperations[] = $this->cooperation($media);
                }
                if (!$isShippingOnly && $media->get('cReviewSubmissionId')) {
                    $mediaBySubmission[$media->get('cReviewSubmissionId')] = $media;
                }
            }

            $rows = [];
            if (!$isShippingOnly && $mediaBySubmission) {
                $currentSubmissions = [];
                $submittedByMedia = [];
                $allMediaIds = [];
                $submissions = $this->orm->getRDBRepository(self::SUBMISSION)
                    ->where(['id' => array_keys($mediaBySubmission)])
                    ->order('createdAt', 'DESC')
                    ->find();
                foreach ($submissions as $submission) {
                    $media = $mediaBySubmission[$submission->getId()];
                    if ($submission->get('projectMediaId') !== $media->getId()) {
                        continue;
                    }
                    $currentSubmissions[] = [$submission, $media];
                    $allMediaIds[$media->getId()] = true;
                    if ($submission->get('status') === 'submitted') {
                        $submittedByMedia[$media->getId()] = $submission;
                    }
                }
                $feedback = $submittedByMedia ? $this->previousFeedback($submittedByMedia) : [];
                $roundCounts = $allMediaIds ? $this->roundCounts(array_keys($allMediaIds)) : [];
                foreach ($currentSubmissions as [$submission, $media]) {
                    $row = $this->summary($submission, $media);
                    $row['roundNumber'] = $roundCounts[$media->getId()] ?? 1;
                    if ($row['status'] === 'submitted') {
                        $row['previousFeedback'] = $feedback[$media->getId()] ?? null;
                    }
                    $rows[] = $row;
                }
            }

            $coverages = [];
            if (!$isShippingOnly) {
                foreach ($this->orm->getRDBRepository('CPrCoverage')
                    ->where(['prProjectId' => $project->getId()])
                    ->order([['cPublishedOn', 'DESC'], ['createdAt', 'DESC']])->find() as $coverage) {
                    $coverages[] = $this->coverage($coverage);
                }
            }
            $target = $project->get('cLarkZf0Q82k');
            $target = is_numeric($target) ? $target + 0 : null;
            $coopCounts = $this->cooperationCounts($mediaList);
            $summary = $isShippingOnly
                ? [
                    'targetCount' => $target,
                    ...$coopCounts,
                ]
                : [
                    'targetCount' => $target,
                    'awaitingReview' => count(array_filter(
                        $rows, static fn (array $row): bool => $row['status'] === 'submitted',
                    )),
                    'followupCount' => count(array_filter(
                        $rows, static fn (array $row): bool => in_array($row['status'], ['pending', 'needs_info'], true),
                    )),
                    'approvedCount' => $approved,
                    ...$coopCounts,
                    'publishedCount' => count($coverages),
                ];

            return [
                'scope' => $scope,
                'project' => $project->get('name'),
                'projectMeta' => [
                    'brand' => $project->get('cLarkdLoFUgH'),
                    'targetMarkets' => $project->get('cLarkKxpMRDb'),
                    'targetCount' => $target, 'status' => $project->get('cLarkpWcBP5v'),
                ],
                'summary' => $summary,
                'submissions' => $rows, 'cooperations' => $cooperations, 'coverages' => $coverages,
            ];
        });
    }

    public function decide(
        string $key,
        string $submissionId,
        int $revision,
        string $decision,
        string $reason,
        string $actorName = '',
    ): array {
        if (!isset(self::DECISIONS[$decision]) || mb_strlen($reason) > 2000) {
            throw new BadRequest('请选择有效的审核结果。理由最多 2,000 字。');
        }
        $actorName = $this->normalizeActorName($actorName);

        $context = null;
        $result = $this->orm->getTransactionManager()->run(function () use (
            $key, $submissionId, $revision, $decision, $reason, $actorName, &$context,
        ) {
            [$project, $scope] = $this->authorizedProject($key);
            if ($scope !== self::SCOPE_FULL) {
                throw new Forbidden('此链接仅用于仓库寄样与物流更新，无审核权限。');
            }
            $submission = $this->orm->getEntityById(self::SUBMISSION, $submissionId) ?? throw new NotFound();
            $media = $this->locked('CPrProjectMedia', $submission->get('projectMediaId'));
            if ($media->get('prProjectId') !== $project->getId() ||
                $media->get('cReviewSubmissionId') !== $submissionId) {
                throw new NotFound();
            }

            // Read again after acquiring the media lock to validate against the latest decision.
            $submission = $this->locked(self::SUBMISSION, $submissionId);
            $history = $submission->get('history') ?? [];
            $last = $history ? $history[count($history) - 1] : null;
            if ($last && $last->decision === $decision && $last->reason === $reason && ($last->actor ?? '') === $actorName) {
                return $this->summary($submission, $media);
            }
            if ((int) $submission->get('revision') !== $revision ||
                !in_array($submission->get('status'), self::OPEN_STATUSES, true)) {
                throw new Conflict('该条目已有更新，请刷新后查看。');
            }

            $now = gmdate('Y-m-d H:i:s');
            $history[] = (object) [
                'decision' => $decision, 'reason' => $reason, 'actor' => $actorName !== '' ? $actorName : null, 'at' => $now,
            ];
            $submission->set(['status' => $decision, 'revision' => $revision + 1, 'history' => $history]);
            $this->orm->saveEntity($submission);

            [$brand, $review, $stage, $waiting, $next] = self::DECISIONS[$decision];
            $media->set([
                'cBrandDecision' => $brand,
                'cReviewStatus' => $review,
                'cCurrentStage' => $stage,
                'cWaitingOn' => $waiting,
                'cNextAction' => $next,
                'cReviewDecisionReason' => $reason,
                'cReviewDecisionAt' => $now,
            ]);
            $this->orm->saveEntity($media);

            $context = [$media, $project];
            $row = $this->summary($submission, $media);
            $row['roundNumber'] = $this->roundCounts([$media->getId()])[$media->getId()] ?? 1;
            return $row;
        });
        if ($context) {
            $this->notifyDecision($context[0], $context[1], $decision, $reason, $actorName);
        }
        return $result;
    }

    public function recordDecision(
        string $mediaId,
        string $decision,
        string $reason = '',
        string $actorName = '',
    ): array {
        if (!isset(self::DECISIONS[$decision]) || mb_strlen($reason) > 2000) {
            throw new BadRequest('请选择有效的审核结果。理由最多 2,000 字。');
        }
        $actorName = $this->normalizeActorName($actorName);
        $media = $this->orm->getEntityById('CPrProjectMedia', $mediaId) ?? throw new NotFound();
        if (!$this->acl->checkEntityEdit($media)) {
            throw new Forbidden();
        }
        $projectId = $media->get('prProjectId') ?: throw new BadRequest('请先关联 PR 项目。');

        $context = null;
        $result = $this->orm->getTransactionManager()->run(function () use (
            $projectId, $mediaId, $decision, $reason, $actorName, &$context,
        ): array {
            $project = $this->locked('CPrProject', $projectId);
            $media = $this->locked('CPrProjectMedia', $mediaId);
            if ($media->get('prProjectId') !== $projectId ||
                !$this->acl->checkEntityRead($project) || !$this->acl->checkEntityEdit($media)) {
                throw new Forbidden();
            }

            $submissionId = $media->get('cReviewSubmissionId');
            $submission = $submissionId ? $this->orm->getEntityById(self::SUBMISSION, $submissionId) : null;
            if (!$submission || $submission->get('projectMediaId') !== $mediaId) {
                $accountId = $media->get('mediaId');
                $account = $accountId ? $this->orm->getEntityById('Account', $accountId) : null;
                if ($account && !$this->acl->checkEntityRead($account)) {
                    throw new Forbidden();
                }
                $website = ($account && $this->acl->checkField('Account', 'website'))
                    ? $this->safeUrl($account->get('website'))
                    : null;
                $materials = $this->safeUrl($media->get('cReviewMaterialsUrl')) ?: $website;
                $format = trim((string) $media->get('cReviewFormat'));
                $brief = trim((string) $media->get('cReviewBrief'));
                $revisionNote = trim((string) ($this->snapshotField($media, 'CPrProjectMedia', 'cReviewRevisionNote') ?? ''));
                $snapshot = [
                    'name' => $account ? $account->get('name') : ($this->mediaDisplayName($media) ?: $mediaId),
                    'website' => $website,
                    'materialsUrl' => $materials,
                    'format' => $format !== '' ? $format : null,
                    'brief' => $brief !== '' ? $brief : ($reason !== '' ? $reason : null),
                    'revisionNote' => $revisionNote !== '' ? $revisionNote : null,
                ];
                if ($account) {
                    foreach ([
                        'markets' => 'cMarket', 'mediaTypes' => 'cLarkAQnXgIy',
                        'primaryPlatform' => 'cPrimaryPlatform', 'monthlyVisits' => 'cMonthlyVisits',
                        'trafficMetricType' => 'cTrafficMetricType', 'trafficScope' => 'cTrafficScope',
                        'trafficPeriod' => 'cTrafficPeriod', 'trafficSourceType' => 'cTrafficSourceType',
                        'followerCount' => 'cFollowerCount', 'avgViews' => 'cAvgViews',
                        'audience' => 'cLarkCqbd5WB',
                    ] as $key => $field) {
                        $value = $this->snapshotField($account, 'Account', $field);
                        $snapshot[$key] = in_array($key, ['markets', 'mediaTypes'], true)
                            ? (is_array($value) ? $value : []) : $value;
                    }
                }
                foreach ([
                    'competitorCoverage' => 'cCompetitorCoverage', 'cooperationMode' => 'cCooperationMode',
                    ...self::COMMERCIAL_FIELDS,
                ] as $key => $field) {
                    $snapshot[$key] = $this->snapshotField($media, 'CPrProjectMedia', $field);
                }
                $submission = $this->orm->createEntity(self::SUBMISSION, [
                    'projectMediaId' => $mediaId,
                    'snapshot' => (object) $snapshot,
                    'status' => 'submitted',
                    'revision' => 0,
                ]);
            } else {
                $submission = $this->locked(self::SUBMISSION, $submission->getId());
            }

            $now = gmdate('Y-m-d H:i:s');
            $history = $submission->get('history') ?? [];
            $history[] = (object) [
                'decision' => $decision,
                'reason' => $reason,
                'actor' => $actorName !== '' ? $actorName : 'PR Agent',
                'at' => $now,
            ];
            $submission->set([
                'status' => $decision,
                'revision' => (int) $submission->get('revision') + 1,
                'history' => $history,
            ]);
            $this->orm->saveEntity($submission);

            [$brand, $review, $stage, $waiting, $next] = self::DECISIONS[$decision];
            $alreadyAdvanced = $decision === self::APPROVED &&
                in_array($media->get('cCurrentStage'), self::ADVANCED_STAGES, true);
            $updates = [
                'cReviewSubmissionId' => $submission->getId(),
                'cBrandDecision' => $brand,
                'cReviewStatus' => $review,
                'cReviewDecisionReason' => $reason,
                'cReviewDecisionAt' => $now,
            ];
            if (!$media->get('cReviewSubmittedAt')) {
                $updates['cReviewSubmittedAt'] = $submission->get('createdAt') ?: $now;
            }
            if (!$alreadyAdvanced) {
                $updates['cCurrentStage'] = $stage;
                $updates['cWaitingOn'] = $waiting;
                $updates['cNextAction'] = $next;
            }
            $media->set($updates);
            $this->orm->saveEntity($media);

            $context = [$media, $project];
            $row = $this->summary($submission, $media);
            $row['roundNumber'] = $this->roundCounts([$media->getId()])[$media->getId()] ?? 1;
            return $row;
        });

        if ($context) {
            $this->notifyDecision($context[0], $context[1], $decision, $reason, $actorName !== '' ? $actorName : 'PR Agent');
        }
        return $result;
    }

    public function undoDecision(
        string $key,
        string $submissionId,
        int $revision,
        string $actorName = '',
    ): array {
        $actorName = $this->normalizeActorName($actorName);
        $context = null;
        $result = $this->orm->getTransactionManager()->run(function () use (
            $key, $submissionId, $revision, &$context,
        ): array {
            [$project, $scope] = $this->authorizedProject($key);
            if ($scope !== self::SCOPE_FULL) {
                throw new Forbidden('此链接仅用于仓库寄样与物流更新，无审核权限。');
            }
            $submission = $this->orm->getEntityById(self::SUBMISSION, $submissionId) ?? throw new NotFound();
            $media = $this->locked('CPrProjectMedia', $submission->get('projectMediaId'));
            if ($media->get('prProjectId') !== $project->getId() ||
                $media->get('cReviewSubmissionId') !== $submissionId) {
                throw new NotFound();
            }

            $submission = $this->locked(self::SUBMISSION, $submissionId);
            if ((int) $submission->get('revision') !== $revision) {
                throw new Conflict('该条目已有更新，无法撤销，请刷新查看。');
            }
            $history = $submission->get('history') ?? [];
            if (!$history) {
                throw new Conflict('该条目当前没有可撤销的决定。');
            }
            $last = $history[count($history) - 1];
            $lastTime = isset($last->at) ? strtotime((string) $last->at . ' UTC') : false;
            if ($lastTime === false || (time() - $lastTime) > self::UNDO_WINDOW_SECONDS) {
                throw new Conflict('已超过可撤销时间窗口，如需调整请联系项目团队。');
            }
            if (($last->decision ?? '') === self::APPROVED &&
                in_array($media->get('cCurrentStage'), self::CONFIRMED_STAGES, true)) {
                throw new Conflict('该合作已进入确认合作或寄样执行阶段，无法撤销。');
            }

            array_pop($history);
            $previous = $history ? $history[count($history) - 1] : null;
            if ($previous && isset(self::DECISIONS[$previous->decision ?? ''])) {
                $nextStatus = $previous->decision;
                [$brand, $review, $stage, $waiting, $next] = self::DECISIONS[$nextStatus];
                $media->set([
                    'cBrandDecision' => $brand,
                    'cReviewStatus' => $review,
                    'cCurrentStage' => $stage,
                    'cWaitingOn' => $waiting,
                    'cNextAction' => $next,
                    'cReviewDecisionReason' => $previous->reason ?? '',
                    'cReviewDecisionAt' => $previous->at ?? null,
                ]);
            } else {
                $nextStatus = 'submitted';
                $media->set([
                    'cBrandDecision' => '待审核',
                    'cReviewStatus' => '审核中',
                    'cCurrentStage' => '04 登记与审核',
                    'cWaitingOn' => '品牌决定',
                    'cNextAction' => '等待甲方审核',
                    'cReviewDecisionReason' => null,
                    'cReviewDecisionAt' => null,
                ]);
            }
            $submission->set([
                'status' => $nextStatus,
                'revision' => $revision + 1,
                'history' => $history,
            ]);
            $this->orm->saveEntity($submission);
            $this->orm->saveEntity($media);

            $context = [$media, $project, (string) ($last->decision ?? '')];
            $row = $this->summary($submission, $media);
            $row['roundNumber'] = $this->roundCounts([$media->getId()])[$media->getId()] ?? 1;
            if ($row['status'] === 'submitted') {
                $feedback = $this->previousFeedback([$media->getId() => $submission]);
                $row['previousFeedback'] = $feedback[$media->getId()] ?? null;
            }
            return $row;
        });

        if ($context) {
            $this->notifyUndo($context[0], $context[1], $context[2], $actorName);
        }
        return $result;
    }

    public function updateShipping(
        string $key,
        string $mediaId,
        string $carrier,
        string $trackingNumbers,
        string $shippedAt,
        string $sampleStatus,
        string $actorName = '',
        bool $allowClear = false,
    ): array {
        $actorName = $this->normalizeActorName($actorName);
        [$media, $project, $result, $changed] = $this->orm->getTransactionManager()->run(
            function () use ($key, $mediaId, $carrier, $trackingNumbers, $shippedAt, $sampleStatus, $allowClear): array {
                [$project] = $this->authorizedProject($key);
                $media = $this->locked('CPrProjectMedia', $mediaId);
                $stage = $media->get('cCurrentStage');
                if ($media->get('prProjectId') !== $project->getId() ||
                    ($media->get('cBrandDecision') !== '已通过' && !in_array($stage, self::ADVANCED_STAGES, true))) {
                    throw new NotFound();
                }

                $carrier = trim($carrier);
                $trackingNumbers = trim($trackingNumbers);
                $shippedAt = trim($shippedAt);
                $sampleStatus = trim($sampleStatus);
                if (mb_strlen($carrier) > 100 || mb_strlen($trackingNumbers) > 1000) {
                    throw new BadRequest('承运商最多 100 字，运单号最多 1,000 字。');
                }
                if ($shippedAt !== '' &&
                    (!preg_match('/\A([0-9]{4})-([0-9]{2})-([0-9]{2})\z/', $shippedAt, $parts) ||
                        !checkdate((int) $parts[2], (int) $parts[3], (int) $parts[1]))) {
                    throw new BadRequest('请填写有效的发货日期。');
                }
                if (!in_array($sampleStatus, ['', '待寄出', '运输中', '已签收'], true)) {
                    throw new BadRequest('请选择有效的寄样状态。');
                }
                if ($sampleStatus === '' && $trackingNumbers !== '') {
                    $sampleStatus = '运输中';
                }
                if ($trackingNumbers === '' && $carrier === '' && $sampleStatus === '') {
                    throw new BadRequest('请填写承运商、运单号或寄样状态。');
                }
                if ($sampleStatus === '运输中' && $trackingNumbers === '' &&
                    ($allowClear || trim((string) $media->get('cTrackingNumbers')) === '')) {
                    throw new BadRequest('请填写运单号。');
                }

                $previousStatus = $media->get('cSampleStatus');
                if ($allowClear) {
                    $changes = [
                        'cShippingCarrier' => $carrier !== '' ? $carrier : null,
                        'cTrackingNumbers' => $trackingNumbers !== '' ? $trackingNumbers : null,
                        'cShippedAt' => $shippedAt !== '' ? $shippedAt : null,
                    ];
                    if ($sampleStatus !== '') {
                        $changes['cSampleStatus'] = $sampleStatus;
                    }
                } else {
                    $changes = array_filter([
                        'cShippingCarrier' => $carrier,
                        'cTrackingNumbers' => $trackingNumbers,
                        'cShippedAt' => $shippedAt,
                        'cSampleStatus' => $sampleStatus,
                    ], static fn (string $value): bool => $value !== '');
                }

                $today = gmdate('Y-m-d');
                $finalStatus = $changes['cSampleStatus'] ?? $previousStatus;
                if ($finalStatus === '运输中') {
                    if ($previousStatus !== $finalStatus && $shippedAt === '' && !$media->get('cShippedAt')) {
                        $changes['cShippedAt'] = $today;
                    }
                    if (in_array($stage, ['05 合作条件确认', '06 已确认合作'], true)) {
                        $changes['cCurrentStage'] = '07 寄样运输中';
                        $changes['cWaitingOn'] = '我方跟进';
                        $changes['cNextAction'] = '将运单号同步给媒体并跟进签收';
                    }
                }
                if ($finalStatus === '已签收') {
                    if (!$media->get('cDeliveredAt')) {
                        $changes['cDeliveredAt'] = $today;
                    }
                    if (in_array($stage, ['05 合作条件确认', '06 已确认合作', '07 寄样运输中'], true)) {
                        $changes['cCurrentStage'] = '08 测评与待发布';
                        $changes['cWaitingOn'] = '媒体回复';
                        $changes['cNextAction'] = '确认媒体签收并跟进测评排期';
                    }
                }

                $media->set($changes);
                $changed = false;
                foreach (array_keys($changes) as $field) {
                    if ($media->isAttributeChanged($field)) {
                        $this->orm->saveEntity($media, [self::PORTAL_SHIPPING_SAVE => true]);
                        $changed = true;
                        break;
                    }
                }

                $projectMedia = $this->orm->getRDBRepository('CPrProjectMedia')
                    ->where(['prProjectId' => $project->getId()])
                    ->select([
                        'id', 'mediaId', 'cBrandDecision', 'cCurrentStage', 'cCountInCooperation',
                        'cSampleStatus', 'cSampleRetention', 'cTrackingNumbers',
                    ])->find();
                return [$media, $project, [
                    'cooperation' => $this->cooperation($media),
                    ...$this->cooperationCounts($projectMedia),
                ], $changed];
            },
        );

        if ($changed) {
            $this->notifyShipping($media, $project, $actorName);
        }
        return $result;
    }

    public function history(string $mediaId): array
    {
        $media = $this->orm->getEntityById('CPrProjectMedia', $mediaId) ?? throw new NotFound();
        if (!$this->acl->checkEntityRead($media)) {
            throw new Forbidden();
        }
        $rows = [];
        foreach ($this->orm->getRDBRepository(self::SUBMISSION)
            ->where(['projectMediaId' => $mediaId])->order('createdAt', 'ASC')->find() as $submission) {
            $rows[] = [
                'submittedAt' => $submission->get('createdAt'),
                'events' => array_map($this->decisionEvent(...), $submission->get('history') ?? []),
            ];
        }
        return $rows;
    }

    private function normalizeActorName(string $name): string
    {
        $name = preg_replace('/\A[\s\p{Z}\x{FEFF}]+|[\s\p{Z}\x{FEFF}]+\z/u', '', $name) ?? '';
        if (mb_strlen($name) > 60) {
            throw new BadRequest('操作人姓名或称呼最多 60 字。');
        }
        return $name;
    }

    private function previousFeedback(array $submittedByMedia): array
    {
        $feedback = [];
        $rounds = $this->orm->getRDBRepository(self::SUBMISSION)
            ->where(['projectMediaId' => array_keys($submittedByMedia)])
            ->select(['id', 'projectMediaId', 'createdAt', 'history'])
            ->order([['createdAt', 'DESC'], ['id', 'DESC']])->find();

        foreach ($rounds as $round) {
            $mediaId = $round->get('projectMediaId');
            $current = $submittedByMedia[$mediaId];
            // The current pointer advances on resubmission, including rounds created in the same second.
            if (isset($feedback[$mediaId]) || $round->getId() === $current->getId() ||
                $round->get('createdAt') > $current->get('createdAt')) {
                continue;
            }
            $last = $this->lastDecision($round);
            if (isset(self::DECISIONS[$last->decision ?? ''])) {
                $feedback[$mediaId] = $this->decisionEvent($last);
                if (count($feedback) === count($submittedByMedia)) {
                    break;
                }
            }
        }
        return $feedback;
    }

    private function lastDecision(Entity $submission): ?\stdClass
    {
        $history = $submission->get('history') ?? [];
        return $history ? $history[count($history) - 1] : null;
    }

    private function decisionEvent(\stdClass $event): array
    {
        return [
            'decision' => $event->decision,
            'reason' => $event->reason ?? '',
            'actor' => $event->actor ?? null,
            'at' => $event->at ?? null,
        ];
    }

    // Optional enrichment respects the submitting user's field ACL, including missing host fields.
    private function snapshotField(Entity $entity, string $type, string $field): mixed
    {
        try {
            return $entity->hasAttribute($field) && $this->acl->checkField($type, $field)
                ? $entity->get($field) : null;
        } catch (\Throwable) {
            return null;
        }
    }

    private function roundCounts(array $mediaIds): array
    {
        $counts = [];
        $rounds = $this->orm->getRDBRepository(self::SUBMISSION)
            ->where(['projectMediaId' => $mediaIds])
            ->select(['id', 'projectMediaId'])
            ->find();
        foreach ($rounds as $round) {
            $mediaId = $round->get('projectMediaId');
            $counts[$mediaId] = ($counts[$mediaId] ?? 0) + 1;
        }
        return $counts;
    }

    private function mediaDisplayName(Entity $media): string
    {
        $name = trim((string) ($media->get('mediaName') ?? ''));
        if ($name !== '') {
            return $name;
        }
        $accountId = $media->get('mediaId');
        if ($accountId) {
            $account = $this->orm->getEntityById('Account', $accountId);
            if ($account && trim((string) $account->get('name')) !== '') {
                return trim((string) $account->get('name'));
            }
        }
        return trim((string) ($media->get('name') ?? ''));
    }

    private function isPendingShip(Entity $media): bool
    {
        $retention = (string) ($media->get('cSampleRetention') ?? '');
        $status = (string) ($media->get('cSampleStatus') ?? '');
        $tracking = trim((string) ($media->get('cTrackingNumbers') ?? ''));
        if ($retention === '不涉及样机' || $status === '不需要') {
            return false;
        }
        return $tracking === '' && $status !== '运输中' && !in_array($status, self::RECEIVED_SAMPLE_STATUSES, true);
    }

    private function cooperationCounts(iterable $mediaList): array
    {
        $confirmed = [];
        $confirming = 0;
        $shipping = 0;
        $pendingShip = 0;
        foreach ($mediaList as $media) {
            $stage = $media->get('cCurrentStage');
            $isApproved = $media->get('cBrandDecision') === '已通过';
            if ($media->get('cCountInCooperation') === true || in_array($stage, self::CONFIRMED_STAGES, true)) {
                $confirmed[$media->get('mediaId') ?: $media->getId()] = true;
            } elseif ($stage === '05 合作条件确认' || $isApproved) {
                $confirming++;
            }
            $shipping += (int) in_array($stage, ['07 寄样运输中', '08 测评与待发布'], true);
            if (($isApproved || in_array($stage, self::ADVANCED_STAGES, true)) && $this->isPendingShip($media)) {
                $pendingShip++;
            }
        }
        return [
            'confirmedCount' => count($confirmed),
            'confirmingCount' => $confirming,
            'inProgressShipping' => $shipping,
            'pendingShipCount' => $pendingShip,
        ];
    }

    private function cooperation(Entity $media): array
    {
        $account = $media->get('mediaId') ? $this->orm->getEntityById('Account', $media->get('mediaId')) : null;
        $row = [
            'id' => $media->getId(), 'mediaName' => $account?->get('name'),
            'website' => $this->safeUrl($account?->get('website')),
            'markets' => is_array($account?->get('cMarket')) ? $account->get('cMarket') : [],
        ];
        foreach ([
            'stage' => 'cCurrentStage', 'cooperationMode' => 'cCooperationMode',
            'sampleStatus' => 'cSampleStatus', 'sampleSku' => 'cSampleSku',
            'sampleRetention' => 'cSampleRetention', 'shippingRecipient' => 'cShippingRecipient',
            'shippingAddress' => 'cShippingAddress', 'shippingCarrier' => 'cShippingCarrier',
            'trackingNumbers' => 'cTrackingNumbers', 'shippedAt' => 'cShippedAt',
            'deliveredAt' => 'cDeliveredAt', 'expectedPublishWindow' => 'cExpectedPublishWindow',
            'embargoDate' => 'cEmbargoDate', 'publicationStatus' => 'cPublicationStatus',
            'confirmedAt' => 'cConfirmedAt',
        ] as $key => $field) {
            $row[$key] = $media->get($field);
        }
        return $row;
    }

    private function coverage(Entity $coverage): array
    {
        $account = $coverage->get('mediaId') ? $this->orm->getEntityById('Account', $coverage->get('mediaId')) : null;
        $row = [
            'id' => $coverage->getId(), 'title' => $coverage->get('name'),
            'mediaName' => $account?->get('name'),
            'coverageUrl' => $this->safeUrl($coverage->get('cCoverageUrl')),
        ];
        foreach ([
            'publishedOn' => 'cPublishedOn', 'contentType' => 'cLarkF3QGSsq',
            'cooperationTypes' => 'cLarkmMv9FvN', 'sentiment' => 'cLarkJaoQFVx',
            'estimatedViews' => 'cLark2ke44uE', 'actualReads' => 'cLarkk3Ct3Kr',
            'actualViews' => 'cLarkXjvS82G', 'engagement' => 'cLark7Ob2HcC',
            'dataNature' => 'cLarkZsTj1Aj',
        ] as $key => $field) {
            $row[$key] = $coverage->get($field);
        }
        return $row;
    }

    private function notifyDecision(
        Entity $media, Entity $project, string $decision, string $reason, string $actorName,
    ): void {
        $label = ['approved' => '通过', 'rejected' => '不通过', 'pending' => '待定', 'needs_info' => '需补充资料'][$decision];
        $message = $this->actorLabel($actorName) . '已审核：' . $label;
        $post = $message . ($reason !== '' ? "\n理由：" . mb_substr($reason, 0, 500) : '');
        $this->notifyMediaOwner($media, $project, $message, $post, ['category' => 'review']);
    }

    private function notifyUndo(
        Entity $media, Entity $project, string $previousDecision, string $actorName,
    ): void {
        $label = ['approved' => '通过', 'rejected' => '不通过', 'pending' => '待定', 'needs_info' => '需补充资料'][$previousDecision] ?? '审核决定';
        $message = $this->actorLabel($actorName) . '撤销了上一条审核决定（原结论：' . $label . '）';
        $this->notifyMediaOwner($media, $project, $message, $message, ['category' => 'review']);
    }

    private function notifyShipping(Entity $media, Entity $project, string $actorName): void
    {
        $details = [];
        foreach (['状态' => 'cSampleStatus', '承运商' => 'cShippingCarrier', '运单号' => 'cTrackingNumbers',
            '发货日期' => 'cShippedAt'] as $label => $field) {
            $value = trim(preg_replace('/\s+/u', ' ', (string) $media->get($field)) ?? '');
            if ($value !== '') {
                $details[] = $label . '：' . $value;
            }
        }
        $summary = $details ? '（' . implode('；', $details) . '）' : '（已清空部分字段）';
        $message = $this->actorLabel($actorName) . '已更新寄样物流' . $summary;
        $this->notifyMediaOwner($media, $project, $message, $message);
    }

    private function actorLabel(string $actorName): string
    {
        return $actorName === '' ? '甲方' : '甲方（' . $actorName . '）';
    }

    private function notifyMediaOwner(
        Entity $media, Entity $project, string $message, string $post, array $data = [],
    ): void {
        $post = addcslashes($post, '\\`*_{}[]<>()~!|');
        // Isolate each side effect after the portal save commits.
        try {
            $this->orm->getTransactionManager()->run(function () use ($media, $post): void {
                $this->orm->createEntity('Note', [
                    'type' => 'Post', 'parentType' => 'CPrProjectMedia',
                    'parentId' => $media->getId(), 'post' => $post,
                ]);
            });
        } catch (\Throwable $error) {
            error_log('PR review stream post failed: ' . $error->getMessage());
        }
        $userId = $media->get('assignedUserId') ?: $project->get('assignedUserId');
        if (!$userId) {
            return;
        }
        try {
            $this->orm->getTransactionManager()->run(function () use ($media, $project, $userId, $message, $data): void {
                // Espo 10.1.4: user is link, related is linkParent, data is jsonObject,
                // message is a real text attribute (not a custom ORM attribute).
                $this->orm->createEntity('Notification', [
                    'type' => 'Message', 'userId' => $userId,
                    'relatedType' => 'CPrProjectMedia', 'relatedId' => $media->getId(),
                    'message' => $project->get('name') . ' · ' . $media->get('mediaName') . ' · ' . $message,
                    'data' => (object) $data,
                ]);
            });
        } catch (\Throwable $error) {
            error_log('PR review notification failed: ' . $error->getMessage());
        }
    }

    private function authorizedProject(string $key): array
    {
        if (preg_match('/\A([A-Za-z0-9_-]{1,36})\.(?:(ship)\.)?([a-f0-9]{64})\z/D', $key, $parts) !== 1) {
            throw new NotFound();
        }

        [, $projectId, $scopeMarker, $provided] = $parts;
        $scope = $scopeMarker === 'ship' ? self::SCOPE_SHIPPING : self::SCOPE_FULL;
        $project = $this->locked('CPrProject', $projectId);
        $link = $this->getLink($projectId);
        if (!$link || !hash_equals($this->signature($projectId, $link, $scope), $provided)) {
            throw new NotFound();
        }

        return [$project, $scope];
    }

    private function getLink(string $projectId): ?Entity
    {
        return $this->orm->getRDBRepository('UniqueId')->where(['name' => "pr-review-$projectId"])->findOne();
    }

    private function signature(string $projectId, Entity $link, string $scope = self::SCOPE_FULL): string
    {
        $secret = $this->config->get('cryptKey');
        if (!is_string($secret) || $secret === '') {
            throw new \RuntimeException('CRM signing key is unavailable.');
        }
        $prefix = $scope === self::SCOPE_SHIPPING ? 'pr-review:shipping:' : 'pr-review:';
        return hash_hmac('sha256', $prefix . "$projectId:" . $link->get('data')->nonce, $secret);
    }

    private function locked(string $type, string $id): Entity
    {
        return $this->orm->getRDBRepository($type)->where(['id' => $id])->forUpdate()->findOne()
            ?? throw new NotFound();
    }

    private function current(Entity $media): ?Entity
    {
        $id = $media->get('cReviewSubmissionId');
        return $id ? $this->orm->getEntityById(self::SUBMISSION, $id) : null;
    }

    private function summary(Entity $submission, Entity $media): array
    {
        $last = $this->lastDecision($submission);
        $snapshot = (array) $submission->get('snapshot');
        $missingTerms = array_diff_key(self::COMMERCIAL_FIELDS, $snapshot);
        if ($missingTerms &&
            (in_array($media->get('cCooperationMode'), ['付费合作', '混合模式'], true) ||
                ($media->hasAttribute('cQuotedFee') && $media->get('cQuotedFee') !== null && $media->get('cQuotedFee') !== '') ||
                ($media->hasAttribute('cDeliverables') && trim((string) $media->get('cDeliverables')) !== ''))) {
            foreach ($missingTerms as $key => $field) {
                $snapshot[$key] = $media->hasAttribute($field) ? $media->get($field) : null;
            }
        }

        return [
            ...array_intersect_key($snapshot, array_flip([
                'name', 'website', 'materialsUrl', 'format', 'brief', 'revisionNote', 'markets', 'mediaTypes',
                'primaryPlatform', 'monthlyVisits', 'trafficMetricType', 'trafficScope',
                'trafficPeriod', 'trafficSourceType', 'followerCount', 'avgViews', 'audience',
                'competitorCoverage', 'cooperationMode', ...array_keys(self::COMMERCIAL_FIELDS),
            ])),
            'id' => $submission->getId(),
            'submittedAt' => $submission->get('createdAt'),
            'status' => $submission->get('status'),
            'revision' => (int) $submission->get('revision'),
            'reason' => $last?->reason ?? '',
            'actor' => $last?->actor ?? null,
            'decidedAt' => $last?->at,
            'history' => array_map($this->decisionEvent(...), $submission->get('history') ?? []),
        ];
    }

    private function safeUrl(?string $url): ?string
    {
        $url = trim($url ?? '');
        if (!filter_var($url, FILTER_VALIDATE_URL) ||
            !in_array(strtolower((string) parse_url($url, PHP_URL_SCHEME)), ['https', 'http'], true)) {
            return null;
        }
        return $url;
    }
}
