<?php

declare(strict_types=1);

namespace Espo\Modules\PrCore\Hooks\CPrProject;

use Espo\Core\Exceptions\BadRequest;
use Espo\Core\Hook\Hook\BeforeSave;
use Espo\ORM\Entity;
use Espo\ORM\Repository\Option\SaveOptions;

final class ProjectDateGuard implements BeforeSave
{
    public function beforeSave(Entity $entity, SaveOptions $options): void
    {
        $start = trim((string) ($entity->get('cStartDate') ?? ''));
        $end = trim((string) ($entity->get('cEndDate') ?? ''));
        if ($start !== '' && $end !== '' && $end < $start) {
            throw new BadRequest('项目结束日期不能早于项目开始日期。');
        }
    }
}
