<?php

declare(strict_types=1);

namespace Espo\Modules\PrCore\Tools;

use Espo\ORM\Entity;
use Espo\ORM\EntityManager;

/** Compare decoded JSON values exactly; never use a substring match on email IDs. */
final class NotificationEmailLink
{
    public static function data(Entity $notification): array
    {
        $data = $notification->get('data');
        if (is_string($data)) {
            $data = json_decode($data);
        }
        return is_object($data) || is_array($data) ? (array) $data : [];
    }

    public static function emailId(Entity $notification): ?string
    {
        $id = $notification->get('relatedType') === 'Email' || $notification->get('type') === 'EmailReceived' ?
            $notification->get('relatedId') : null;
        $id = $id ?: (self::data($notification)['emailId'] ?? null);
        return is_string($id) && $id !== '' ? $id : null;
    }

    public static function matches(Entity $notification, string $emailId): bool
    {
        return self::emailId($notification) === $emailId || (self::data($notification)['emailId'] ?? null) === $emailId;
    }

    public static function deleteReceived(EntityManager $orm, string $userId, string $emailId): void
    {
        $repository = $orm->getRDBRepository('Notification');
        foreach ($repository->where(['userId' => $userId, 'type' => 'EmailReceived', 'deleted' => false])->sth()->find() as $notification) {
            if (self::matches($notification, $emailId)) {
                $repository->deleteFromDb($notification->getId());
            }
        }
    }
}
