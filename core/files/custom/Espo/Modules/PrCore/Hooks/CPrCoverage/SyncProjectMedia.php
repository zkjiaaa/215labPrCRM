<?php

declare(strict_types=1);

namespace Espo\Modules\PrCore\Hooks\CPrCoverage;

use Espo\Core\Hook\Hook\AfterSave;
use Espo\ORM\Entity;
use Espo\ORM\EntityManager;
use Espo\ORM\Repository\Option\SaveOptions;

final class SyncProjectMedia implements AfterSave
{
    public function __construct(private EntityManager $orm) {}

    public function afterSave(Entity $entity, SaveOptions $options): void
    {
        $projectMediaId = $entity->get('projectMediaId');
        if (!$projectMediaId || !trim((string) $entity->get('cCoverageUrl')) || !$entity->get('cPublishedOn')) {
            return;
        }

        $projectMedia = $this->orm->getEntityById('CPrProjectMedia', $projectMediaId);
        if (!$projectMedia || $projectMedia->get('cBrandDecision') !== '已通过' ||
            ($projectMedia->get('cCurrentStage') === '09 已上线' &&
                $projectMedia->get('cPublicationStatus') === '已发布')) {
            return;
        }

        $projectMedia->set('cPublicationStatus', '已发布');
        $projectMedia->set('cCurrentStage', '09 已上线');
        // Run all regular save hooks, including PrReview's approval checks.
        $this->orm->saveEntity($projectMedia);
    }
}
