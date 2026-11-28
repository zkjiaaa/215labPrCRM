<?php

declare(strict_types=1);

namespace Espo\Modules\PrReview\Hooks\CPrProjectMedia;

use Espo\Core\Exceptions\BadRequest;
use Espo\Core\Hook\Hook\BeforeSave;
use Espo\Modules\PrReview\Services\Review;
use Espo\ORM\Entity;
use Espo\ORM\EntityManager;
use Espo\ORM\Repository\Option\SaveOptions;

final class ReviewStage implements BeforeSave
{
    public function __construct(private EntityManager $orm) {}

    public function beforeSave(Entity $entity, SaveOptions $options): void
    {
        $submissionId = $entity->get('cReviewSubmissionId');
        if ($submissionId &&
            ($entity->isAttributeChanged('mediaId') || $entity->isAttributeChanged('prProjectId'))) {
            throw new BadRequest('已送审的记录关联了当时的项目和媒体。');
        }
        // The portal has already locked the record and verified its shipping eligibility.
        if ($options->get(Review::PORTAL_SHIPPING_SAVE) === true) {
            return;
        }
        $confirmedValues = [
            'cCurrentStage' => Review::ADVANCED_STAGES,
            'cSampleStatus' => ['待寄出', '运输中', '已签收', '评测中', '需退回', '媒体留存'],
            'cPublicationStatus' => ['测评完成待发布', '已发布'],
        ];
        $requiresApproval = false;
        foreach ($confirmedValues as $field => $values) {
            if ($entity->isAttributeChanged($field) && in_array($entity->get($field), $values, true)) {
                $requiresApproval = true;
                break;
            }
        }
        if (!$requiresApproval) {
            return;
        }

        // Historic imports can retain the approvals recorded before this feature existed.
        if (!$submissionId && $entity->get('cBrandDecision') === '已通过' &&
            (PHP_SAPI === 'cli' || $entity->getFetched('cBrandDecision') === '已通过')) {
            return;
        }

        $submission = $submissionId ? $this->orm->getEntityById(Review::SUBMISSION, $submissionId) : null;
        if (!$submission || $submission->get('projectMediaId') !== $entity->getId() ||
            $submission->get('status') !== Review::APPROVED) {
            throw new BadRequest('需先取得甲方审核通过，再进入合作确认、寄样、测评或上线阶段。');
        }
    }
}
