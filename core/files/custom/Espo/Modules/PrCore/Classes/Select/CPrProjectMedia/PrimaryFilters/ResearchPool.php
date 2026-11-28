<?php

declare(strict_types=1);

namespace Espo\Modules\PrCore\Classes\Select\CPrProjectMedia\PrimaryFilters;

use Espo\Core\Select\Primary\Filter;
use Espo\ORM\Query\SelectBuilder;

final class ResearchPool implements Filter
{
    public function apply(SelectBuilder $queryBuilder): void
    {
        $queryBuilder->where(['cCurrentStage' => '01 候选媒体']);
    }
}
