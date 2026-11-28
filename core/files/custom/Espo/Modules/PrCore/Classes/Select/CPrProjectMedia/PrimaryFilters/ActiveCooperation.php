<?php

declare(strict_types=1);

namespace Espo\Modules\PrCore\Classes\Select\CPrProjectMedia\PrimaryFilters;

use Espo\Core\Select\Primary\Filter;
use Espo\ORM\Query\SelectBuilder;

final class ActiveCooperation implements Filter
{
    public function apply(SelectBuilder $queryBuilder): void
    {
        $queryBuilder->where(['cCurrentStage' => [
            '03 沟通中', '04 登记与审核', '05 合作条件确认', '06 已确认合作',
            '07 寄样运输中', '08 测评与待发布', '09 已上线',
        ]]);
    }
}
