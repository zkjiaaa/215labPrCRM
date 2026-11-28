<?php

declare(strict_types=1);

namespace Espo\Modules\PrCore\Hooks\Account;

use Espo\Core\Hook\Hook\BeforeSave;
use Espo\Modules\PrCore\Tools\DomainNormalizer;
use Espo\ORM\Entity;
use Espo\ORM\Repository\Option\SaveOptions;

final class NormalizeDomain implements BeforeSave
{
    public function beforeSave(Entity $entity, SaveOptions $options): void
    {
        $entity->set('cNormalizedDomain', DomainNormalizer::normalize($entity->get('website')));
    }
}
