<?php

declare(strict_types=1);

namespace Espo\Modules\PrCore\Classes\Select\CPrProjectMedia\PrimaryFilters;

use Espo\Core\Select\Primary\Filter;
use Espo\Entities\User;
use Espo\ORM\Query\SelectBuilder;

final class MyFollowUps implements Filter
{
    public function __construct(private User $user) {}

    public function apply(SelectBuilder $queryBuilder): void
    {
        $queryBuilder->where(['assignedUserId' => $this->user->getId(), 'cCurrentStage!=' => ['09 已上线', '10 暂缓／结束']]);
    }
}
