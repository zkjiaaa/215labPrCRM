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
use Espo\Modules\PrCore\Services\AiConnectService;

final class AiConnectAction implements Action
{
    public function __construct(private AiConnectService $service, private User $user) {}

    public function process(Request $request): Response
    {
        if (
            $this->user->isPortal() ||
            $this->user->isApi() ||
            !$this->user->getId() ||
            !in_array($this->user->getType(), [User::TYPE_REGULAR, User::TYPE_ADMIN], true) ||
            !(bool) $this->user->get('isActive')
        ) {
            throw new Forbidden();
        }

        if ($request->getMethod() === 'GET') {
            $result = $this->service->status($this->user);
        } elseif ($request->getMethod() === 'POST') {
            $body = $request->getParsedBody();
            $action = is_object($body) && isset($body->action) && is_string($body->action)
                ? $body->action
                : '';
            if ($action === 'issue') {
                $result = $this->service->issue($this->user, false);
            } elseif ($action === 'rotate') {
                $result = $this->service->issue($this->user, true);
            } elseif ($action === 'revoke') {
                $result = $this->service->revoke($this->user);
            } else {
                throw new BadRequest('action must be one of: issue, rotate, revoke.');
            }
        } else {
            throw new BadRequest();
        }

        return ResponseComposer::json($result)->setHeader('Cache-Control', 'no-store');
    }
}
