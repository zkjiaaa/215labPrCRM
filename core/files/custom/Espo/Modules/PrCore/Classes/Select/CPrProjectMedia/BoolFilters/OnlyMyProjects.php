<?php

declare(strict_types=1);

namespace Espo\Modules\PrCore\Classes\Select\CPrProjectMedia\BoolFilters;

use Espo\Core\Select\Bool\Filter;
use Espo\Entities\User;
use Espo\ORM\Query\Part\Expression;
use Espo\ORM\Query\Part\Where\Comparison;
use Espo\ORM\Query\Part\Where\OrGroupBuilder;
use Espo\ORM\Query\SelectBuilder;

final class OnlyMyProjects implements Filter
{
    public function __construct(private User $user) {}

    public function apply(SelectBuilder $queryBuilder, OrGroupBuilder $orGroupBuilder): void
    {
        $queryBuilder->leftJoin('prProject');
        $userId = $this->user->getId();
        $orGroupBuilder
            ->add(Comparison::equal(Expression::column('prProject.assignedUserId'), $userId))
            ->add(Comparison::equal(Expression::column('assignedUserId'), $userId));
    }
}
