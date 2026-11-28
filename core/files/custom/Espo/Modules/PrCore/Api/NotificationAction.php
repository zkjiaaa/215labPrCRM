<?php

declare(strict_types=1);

namespace Espo\Modules\PrCore\Api;

use Espo\Core\Api\Action;
use Espo\Core\Api\Request;
use Espo\Core\Api\Response;
use Espo\Core\Api\ResponseComposer;
use Espo\Core\Exceptions\BadRequest;
use Espo\Core\Exceptions\Forbidden;
use Espo\Entities\User;
use Espo\Modules\PrCore\Services\NotificationCenter;

final class NotificationAction implements Action
{
    public function __construct(private NotificationCenter $center, private User $user) {}

    public function process(Request $request): Response
    {
        if ($this->user->isPortal() || !$this->user->getId()) {
            throw new Forbidden();
        }
        if ($request->getMethod() === 'GET') {
            $filter = $request->getQueryParam('filter') ?? 'unread';
            $offset = $request->getQueryParam('offset') ?? '0';
            $maxSize = $request->getQueryParam('maxSize') ?? '20';
            if (!is_string($filter) || !is_scalar($offset) || !is_scalar($maxSize) ||
                !preg_match('/\A\d{1,9}\z/D', (string) $offset) ||
                !preg_match('/\A\d{1,3}\z/D', (string) $maxSize)) {
                throw new BadRequest();
            }
            $result = $this->center->list($this->user, $filter, (int) $offset, (int) $maxSize);
        } elseif ($request->getMethod() === 'POST') {
            $body = $request->getParsedBody();
            foreach (['id', 'relatedType', 'relatedId'] as $key) {
                if (isset($body->$key) && !is_string($body->$key)) {
                    throw new BadRequest();
                }
            }
            if (isset($body->all) && !is_bool($body->all)) {
                throw new BadRequest();
            }
            $result = $this->center->markRead($this->user, $body->id ?? null,
                $body->relatedType ?? null, $body->relatedId ?? null, $body->all ?? false);
        } else {
            throw new BadRequest();
        }
        return ResponseComposer::json($result)->setHeader('Cache-Control', 'no-store');
    }
}
