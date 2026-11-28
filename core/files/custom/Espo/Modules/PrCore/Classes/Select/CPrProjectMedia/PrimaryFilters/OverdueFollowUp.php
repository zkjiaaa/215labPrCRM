<?php

declare(strict_types=1);

namespace Espo\Modules\PrCore\Classes\Select\CPrProjectMedia\PrimaryFilters;

use Espo\Core\Select\Primary\Filter;
use Espo\ORM\Query\SelectBuilder;

final class OverdueFollowUp implements Filter
{
    public function apply(SelectBuilder $queryBuilder): void
    {
        $queryBuilder->where([
            'cNextFollowUp<=' => gmdate('Y-m-d H:i:s'),
            'cCurrentStage!=' => ['09 已上线', '10 暂缓／结束'],
        ]);
    }
}
