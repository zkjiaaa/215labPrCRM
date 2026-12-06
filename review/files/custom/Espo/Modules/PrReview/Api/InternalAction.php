<?php

declare(strict_types=1);

namespace Espo\Modules\PrReview\Api;

use Espo\Core\Api\Action;
use Espo\Core\Api\Request;
use Espo\Core\Api\Response;
use Espo\Core\Api\ResponseComposer;
use Espo\Core\Exceptions\BadRequest;
use Espo\Core\Exceptions\Forbidden;
use Espo\Core\Utils\Config;
use Espo\Entities\User;
use Espo\Modules\PrReview\Services\Review;

final class InternalAction implements Action
{
    public function __construct(private Review $review, private User $user, private Config $config) {}

    public function process(Request $request): Response
    {
        if ($this->user->isPortal()) {
            throw new Forbidden();
        }
        $id = $request->getRouteParam('id') ?? throw new BadRequest();
        $body = $request->getParsedBody();
        $action = $body->action ?? null;
        if ($request->getRouteParam('kind') === 'project' && in_array($action, ['read', 'rotate', 'revoke'], true)) {
            return ResponseComposer::json([
                ...$this->review->linkInfo($id, $action),
                'baseUrl' => $this->config->get('prReviewPublicUrl') ?: $this->config->get('siteUrl'),
            ])->setHeader('Cache-Control', 'no-store');
        }
        if ($request->getRouteParam('kind') === 'media') {
            if ($id === 'batch' && $action === 'batchSubmit') {
                $ids = $body->ids ?? null;
                if (!is_array($ids)) {
                    throw new BadRequest('请提供需要送审的记录列表。');
                }
                return ResponseComposer::json($this->review->batchSubmit($ids));
            }
            if ($action === 'submit') {
                $this->review->submit($id);
                return ResponseComposer::json(['submitted' => true]);
            }
            if ($action === 'decide') {
                $decision = is_string($body->decision ?? null) ? $body->decision : '';
                $reason = is_string($body->reason ?? null) ? trim($body->reason) : '';
                $actorName = is_string($body->actorName ?? null) ? trim($body->actorName) : '';
                return ResponseComposer::json(
                    $this->review->recordDecision($id, $decision, $reason, $actorName)
                )->setHeader('Cache-Control', 'no-store');
            }
            if ($action === 'history') {
                return ResponseComposer::json($this->review->history($id));
            }
        }
        throw new BadRequest();
    }
}
