<?php

declare(strict_types=1);

namespace Espo\Modules\PrCore\Services;

use Espo\Core\Exceptions\BadRequest;
use Espo\Core\Exceptions\Forbidden;
use Espo\Entities\User;
use Espo\Modules\PrCore\Tools\NotificationEmailLink;
use Espo\Modules\PrCore\Tools\NotificationNoiseFilter;
use Espo\ORM\Entity;
use Espo\ORM\EntityManager;

final class NotificationCenter
{
    private const TYPES = ['Email', 'CPrProjectMedia', 'CPrProject', 'Account', 'Contact', 'Task', 'CPrCoverage'];
    private const LABELS = ['review' => '甲方审核', 'reply' => '媒体回复', 'bounce' => '退信预警', 'email' => '新邮件', 'system' => '系统动态'];

    public function __construct(private EntityManager $orm) {}

    public function list(User $user, string $filter = 'unread', int $offset = 0, int $maxSize = 20): array
    {
        $where = $this->scope($user);
        if (!in_array($filter, ['unread', 'all'], true) || $offset < 0 || $maxSize < 1) {
            throw new BadRequest();
        }
        $maxSize = min($maxSize, 100);
        if ($filter === 'unread') {
            $where['read'] = false;
        }
        $repository = $this->orm->getRDBRepository('Notification');
        $total = $repository->where($where)->count();
        $items = [];
        foreach ($repository->where($where)->order([['createdAt', 'DESC'], ['id', 'DESC']])
            ->limit($offset, $maxSize)->find() as $notification) {
            $items[] = $this->format($notification);
        }
        // Listing is read-only, including when called by badge polling.
        return ['list' => $items, 'total' => $total, 'unreadCount' => $this->unreadCount($user),
            'hasMore' => $offset + count($items) < $total];
    }

    public function markRead(User $user, ?string $id, ?string $relatedType, ?string $relatedId, bool $all = false): array
    {
        $where = $this->scope($user) + ['read' => false];
        if (!$all && $id !== null && $id !== '') {
            $this->validateId($id);
            $where['id'] = $id;
        } elseif (!$all) {
            if (!in_array($relatedType, self::TYPES, true) || !$relatedId) {
                throw new BadRequest();
            }
            $this->validateId($relatedId);
            // Resolve exact links, including native Stream notifications pointing at a Note.
            $ids = [];
            foreach ($this->orm->getRDBRepository('Notification')->where($where)->sth()->find() as $notification) {
                $note = $this->note($notification);
                if (($notification->get('relatedType') === $relatedType && $notification->get('relatedId') === $relatedId) ||
                    ($relatedType === 'Email' && NotificationEmailLink::matches($notification, $relatedId)) ||
                    ($note && (($note->get('parentType') === $relatedType && $note->get('parentId') === $relatedId) ||
                        ($note->get('relatedType') === $relatedType && $note->get('relatedId') === $relatedId)))) {
                    $ids[] = $notification->getId();
                }
            }
            if (!$ids) {
                return ['unreadCount' => $this->unreadCount($user)];
            }
            $where['id'] = $ids;
        }
        // Even the batch update retains userId, deleted and read predicates.
        $query = $this->orm->getQueryBuilder()->update()->in('Notification')
            ->set(['read' => true])->where($where)->build();
        $this->orm->getQueryExecutor()->execute($query);
        return ['unreadCount' => $this->unreadCount($user)];
    }

    private function scope(User $user): array
    {
        if ($user->isPortal() || !$user->getId()) {
            throw new Forbidden();
        }
        return ['userId' => $user->getId(), 'deleted' => false];
    }

    private function unreadCount(User $user): int
    {
        return $this->orm->getRDBRepository('Notification')->where($this->scope($user) + ['read' => false])->count();
    }

    private function validateId(string $id): void
    {
        if (!preg_match('/\A[A-Za-z0-9_-]{1,36}\z/D', $id)) {
            throw new BadRequest();
        }
    }

    private function validId(mixed $id): bool
    {
        return is_string($id) && (bool) preg_match('/\A[A-Za-z0-9_-]{1,36}\z/D', $id);
    }

    private function text(mixed $value, int $limit = 300): string
    {
        if (!is_scalar($value)) {
            return '';
        }
        $value = html_entity_decode(strip_tags((string) $value), ENT_QUOTES | ENT_HTML5, 'UTF-8');
        return mb_substr(trim(preg_replace('/\s+/u', ' ', $value) ?? ''), 0, $limit);
    }

    private function note(Entity $notification): ?Entity
    {
        if ($notification->get('type') !== 'Note' || $notification->get('relatedType') !== 'Note' ||
            !$this->validId($notification->get('relatedId'))) {
            return null;
        }
        $note = $this->orm->getEntityById('Note', $notification->get('relatedId'));
        return $note && !$note->get('deleted') ? $note : null;
    }

    private function format(Entity $notification): array
    {
        $data = NotificationEmailLink::data($notification);
        $type = (string) $notification->get('type');
        $relatedType = $notification->get('relatedType');
        $relatedId = $notification->get('relatedId');
        $note = $this->note($notification);
        $emailId = $note && $note->get('relatedType') === 'Email' ?
            $note->get('relatedId') : NotificationEmailLink::emailId($notification);
        $emailId = $this->validId($emailId) ? $emailId : null;
        $email = $emailId ? $this->orm->getEntityById('Email', $emailId) : null;
        if ($email?->get('deleted')) {
            $email = null;
        }
        $message = $this->text($notification->get('message') ?: ($data['message'] ?? ''));
        $category = 'system';
        if ($type === 'EmailReceived' || $relatedType === 'Email') {
            $category = 'email';
        }
        if ($relatedType === 'CPrProjectMedia') {
            if (str_contains($message, '甲方审核') || ($data['category'] ?? null) === 'review') {
                $category = 'review';
            } elseif (($data['event'] ?? null) === 'bounce' || str_contains($message, '退信')) {
                $category = 'bounce';
            } elseif ($emailId || ($data['event'] ?? null) === 'inbound' || str_contains($message, '媒体来信')) {
                $category = 'reply';
            }
        }
        $title = $this->text($email?->get('name') ?: $email?->get('subject') ?: ($data['title'] ?? ''));
        $subtitle = $this->text($email?->get('fromString') ?: $email?->get('from') ?: ($data['personEntityName'] ?? ''));
        if (!$title && $relatedType === 'CPrProjectMedia' && $this->validId($relatedId)) {
            $media = $this->orm->getEntityById('CPrProjectMedia', $relatedId);
            if ($media && !$media->get('deleted')) {
                $title = $this->text($media->get('mediaName') ?: $media->get('name'));
            }
        }
        $url = null;
        if (in_array($relatedType, self::TYPES, true) && $this->validId($relatedId)) {
            $url = '#' . $relatedType . '/view/' . $relatedId;
        } elseif ($emailId) {
            $url = '#Email/view/' . $emailId;
        }
        if ($note) {
            $parentType = $note->get('parentType');
            $parentId = $note->get('parentId');
            $parentName = $this->text($note->get('parentName'));
            $url = null;
            if (in_array($parentType, self::TYPES, true) && $this->validId($parentId)) {
                $url = '#' . $parentType . '/view/' . $parentId;
                if (!$parentName) {
                    $parent = $this->orm->getEntityById($parentType, $parentId);
                    if ($parent && !$parent->get('deleted')) {
                        $parentName = $this->text($parent->get('name') ?: $parent->get('mediaName'));
                    }
                }
            }
            $post = $this->text($note->get('post'));
            $activity = match ($note->get('type')) {
                'Create' => '新建记录',
                'Status' => '状态更新',
                'Post' => $post ?: '发布动态',
                default => $post ?: '记录动态',
            };
            $category = 'system';
            if ($emailId) {
                $category = ($email && NotificationNoiseFilter::isHardBounce($email)) || str_contains($post, '退信') ?
                    'bounce' : 'reply';
            } elseif (str_starts_with($post, '甲方审核')) {
                $category = 'review';
            }
            $title = $parentName ?: ($title ?: $activity);
            $subtitle = $activity;
        }
        return [
            'id' => $notification->getId(), 'read' => (bool) $notification->get('read'), 'type' => $type,
            'createdAt' => $notification->get('createdAt'), 'relatedType' => $relatedType, 'relatedId' => $relatedId,
            'category' => $category, 'categoryLabel' => self::LABELS[$category],
            'title' => $title ?: ($message ?: self::LABELS[$category]),
            'subtitle' => $subtitle ?: $message, 'url' => $url, 'emailId' => $emailId,
        ];
    }
}
