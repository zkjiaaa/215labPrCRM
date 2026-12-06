<?php

declare(strict_types=1);

namespace Espo\Modules\PrCore\Hooks\User;

use Espo\Core\Hook\Hook\AfterRemove;
use Espo\Core\Hook\Hook\AfterSave;
use Espo\Core\Utils\Log;
use Espo\Entities\User;
use Espo\Modules\PrCore\Services\AiConnectService;
use Espo\ORM\Entity;
use Espo\ORM\Repository\Option\RemoveOptions;
use Espo\ORM\Repository\Option\SaveOptions;
use Throwable;

final class SyncAiAgentActive implements AfterSave, AfterRemove
{
    public function __construct(private AiConnectService $service, private Log $log) {}

    public function afterSave(Entity $entity, SaveOptions $options): void
    {
        try {
            if (!in_array($entity->get('type'), [User::TYPE_REGULAR, User::TYPE_ADMIN], true)) {
                return;
            }
            if ((bool) $entity->get('isActive') && !(bool) $entity->get('deleted')) {
                return;
            }
            $id = (string) ($entity->getId() ?? '');
            if ($id !== '') {
                $this->service->revokeForOwnerId($id);
            }
        } catch (Throwable $e) {
            $this->log->error('PR Core SyncAiAgentActive afterSave failed: ' . $e->getMessage());
        }
    }

    public function afterRemove(Entity $entity, RemoveOptions $options): void
    {
        try {
            if (!in_array($entity->get('type'), [User::TYPE_REGULAR, User::TYPE_ADMIN], true)) {
                return;
            }
            $id = (string) ($entity->getId() ?? '');
            if ($id !== '') {
                $this->service->revokeForOwnerId($id);
            }
        } catch (Throwable $e) {
            $this->log->error('PR Core SyncAiAgentActive afterRemove failed: ' . $e->getMessage());
        }
    }
}
