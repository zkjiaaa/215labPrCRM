<?php

declare(strict_types=1);

namespace Espo\Modules\PrCore\Classes\Select\CPrProjectMedia\PrimaryFilters;

use Espo\Core\Select\Primary\Filter;
use Espo\ORM\Query\SelectBuilder;

final class NeedsAttention implements Filter
{
    public function apply(SelectBuilder $queryBuilder): void
    {
        $queryBuilder->where([
            'cCurrentStage!=' => ['09 已上线', '10 暂缓／结束'],
            'OR' => [
                ['cCurrentStage' => '04 登记与审核'],
                ['cReviewStatus' => ['审核中', '需补充资料']],
                [
                    'cReviewStatus' => '待提交',
                    'cCurrentStage' => ['03 沟通中', '04 登记与审核', '05 合作条件确认'],
                ],
                ['cWaitingOn' => ['品牌决定', '用户决定']],
            ],
        ]);
    }
}
