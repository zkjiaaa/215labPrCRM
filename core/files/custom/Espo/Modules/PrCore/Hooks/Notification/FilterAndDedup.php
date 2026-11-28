<?php

declare(strict_types=1);

namespace Espo\Modules\PrCore\Hooks\Notification;

use Espo\Core\Hook\Hook\AfterSave;
use Espo\Modules\PrCore\Tools\NotificationEmailLink;
use Espo\Modules\PrCore\Tools\NotificationNoiseFilter;
use Espo\ORM\Entity;
use Espo\ORM\EntityManager;
use Espo\ORM\Repository\Option\SaveOptions;
use Throwable;

final class FilterAndDedup implements AfterSave
{
    public static int $order = 99;

    public function __construct(private EntityManager $orm) {}

    public function afterSave(Entity $entity, SaveOptions $options): void
    {
        try {
            if (!$entity->isNew()) {
                return;
            }
            if ($entity->get('type') === 'Note' && $entity->get('relatedType') === 'Note') {
                $this->filterNote($entity);
                return;
            }
            // Review writes the Stream post before its business notification.
            if ($entity->get('type') === 'Message' && $entity->get('relatedType') === 'CPrProjectMedia' &&
                str_contains((string) $entity->get('message'), '甲方审核')) {
                $this->cleanReviewNotes($entity);
                return;
            }
            if ($entity->get('type') !== 'EmailReceived') {
                return;
            }
            $emailId = NotificationEmailLink::emailId($entity);
            if (!$emailId) {
                return;
            }
            $email = $this->orm->getEntityById('Email', $emailId);
            $repository = $this->orm->getRDBRepository('Notification');
            if ($email && NotificationNoiseFilter::isNoisyEmail($email)) {
                $repository->deleteFromDb($entity->getId());
                return;
            }
            $userId = $entity->get('userId');
            if (!$userId) {
                return;
            }
            foreach ($repository->where([
                'userId' => $userId, 'type' => 'Message', 'relatedType' => 'CPrProjectMedia', 'deleted' => false,
            ])->sth()->find() as $notification) {
                if (NotificationEmailLink::matches($notification, $emailId)) {
                    $repository->deleteFromDb($entity->getId());
                    return;
                }
            }
        } catch (Throwable $e) {
            error_log('PrCore notification filter: isolated ' . get_class($e));
        }
    }

    private function filterNote(Entity $notification): void
    {
        $noteId = $notification->get('relatedId');
        if (!$noteId) {
            return;
        }
        $note = $this->orm->getEntityById('Note', $noteId);
        if (!$note || $note->get('deleted')) {
            return;
        }
        $emailId = $note->get('relatedType') === 'Email' ? $note->get('relatedId') : null;
        $email = $emailId ? $this->orm->getEntityById('Email', $emailId) : null;
        $repository = $this->orm->getRDBRepository('Notification');
        if ($email && NotificationNoiseFilter::isNoisyEmail($email)) {
            $repository->deleteFromDb($notification->getId());
            return;
        }
        $userId = $notification->get('userId');
        if (!$userId || $note->get('type') !== 'Post' || $note->get('parentType') !== 'CPrProjectMedia') {
            return;
        }
        foreach ($repository->where([
            'userId' => $userId, 'type' => 'Message', 'deleted' => false,
        ])->sth()->find() as $message) {
            if (($emailId && NotificationEmailLink::matches($message, $emailId)) ||
                ($this->isReview($note) && $message->get('relatedType') === 'CPrProjectMedia' &&
                    $message->get('relatedId') === $note->get('parentId') && $this->withinMinute($notification, $message))) {
                $repository->deleteFromDb($notification->getId());
                return;
            }
        }
    }

    private function isReview(Entity $note): bool
    {
        return $note->get('type') === 'Post' && $note->get('parentType') === 'CPrProjectMedia' &&
            str_starts_with((string) $note->get('post'), '甲方审核');
    }

    private function withinMinute(Entity $first, Entity $second): bool
    {
        $a = strtotime((string) $first->get('createdAt'));
        $b = strtotime((string) $second->get('createdAt'));
        return $a !== false && $b !== false && abs($a - $b) <= 60;
    }

    private function cleanReviewNotes(Entity $message): void
    {
        if (!$message->get('userId') || !$message->get('relatedId')) {
            return;
        }
        $repository = $this->orm->getRDBRepository('Notification');
        foreach ($repository->where([
            'userId' => $message->get('userId'), 'type' => 'Note', 'relatedType' => 'Note', 'deleted' => false,
        ])->sth()->find() as $notification) {
            if (!$notification->get('relatedId') || !$this->withinMinute($notification, $message)) {
                continue;
            }
            $note = $this->orm->getEntityById('Note', $notification->get('relatedId'));
            if ($note && !$note->get('deleted') && $this->isReview($note) &&
                $note->get('parentId') === $message->get('relatedId')) {
                $repository->deleteFromDb($notification->getId());
            }
        }
    }
}
