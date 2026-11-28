<?php

declare(strict_types=1);

namespace Espo\Modules\PrReview\EntryPoints;

use Espo\Core\Api\Request;
use Espo\Core\Api\Response;
use Espo\Core\EntryPoint\EntryPoint;
use Espo\Core\Exceptions\BadRequest;
use Espo\Core\Exceptions\Conflict;
use Espo\Core\Exceptions\Forbidden;
use Espo\Core\Exceptions\NotFound;
use Espo\Modules\PrReview\Services\Review;

final class PrReview implements EntryPoint
{
    public function __construct(private Review $review) {}

    public function run(Request $request, Response $response): void
    {
        $response->setHeader('Cache-Control', 'no-store')
            ->setHeader('Referrer-Policy', 'no-referrer')
            ->setHeader('X-Robots-Tag', 'noindex, nofollow')
            ->setHeader('X-Content-Type-Options', 'nosniff')
            ->setHeader('Content-Security-Policy',
                "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; " .
                "frame-ancestors 'none'; base-uri 'none'; form-action 'none'");

        if ($request->getMethod() === 'GET') {
            $response->setHeader('Content-Type', 'text/html; charset=utf-8')
                ->writeBody(file_get_contents(__DIR__ . '/../Resources/pr-review.html'));
            return;
        }

        $response->setHeader('Content-Type', 'application/json; charset=utf-8');
        try {
            if ($request->getMethod() !== 'POST' || $request->getContentType() !== 'application/json' ||
                strlen($request->getBodyContents() ?? '') > 16000) {
                throw new BadRequest('请求格式无效。');
            }
            $body = $request->getParsedBody();
            if (!is_string($body->key ?? null)) {
                throw new NotFound();
            }
            $data = match ($body->action ?? null) {
                'list' => $this->review->page($body->key),
                'decide' => $this->decide($body),
                'undoDecision' => $this->undoDecision($body),
                'updateShipping' => $this->updateShipping($body),
                default => throw new BadRequest('请求无效。'),
            };
        } catch (NotFound) {
            $response->setStatus(404);
            $data = ['message' => '链接或审核条目已失效。'];
        } catch (Forbidden $error) {
            $response->setStatus(403);
            $data = ['message' => $error->getMessage() ?: '当前链接没有执行该操作的权限。'];
        } catch (BadRequest|Conflict $error) {
            $response->setStatus($error instanceof Conflict ? 409 : 400);
            $data = ['message' => $error->getMessage()];
        }

        $response->writeBody(json_encode($data, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR));
    }

    private function decide(\stdClass $body): array
    {
        if (!is_string($body->id ?? null) || !preg_match('/\A[A-Za-z0-9_-]{1,36}\z/D', $body->id) ||
            !is_int($body->revision ?? null) ||
            !is_string($body->decision ?? null) || !is_string($body->reason ?? null)) {
            throw new BadRequest('请检查审核结果和理由。');
        }
        return $this->review->decide(
            $body->key, $body->id, $body->revision, $body->decision, trim($body->reason), $this->actorName($body),
        );
    }

    private function undoDecision(\stdClass $body): array
    {
        if (!is_string($body->id ?? null) || !preg_match('/\A[A-Za-z0-9_-]{1,36}\z/D', $body->id) ||
            !is_int($body->revision ?? null)) {
            throw new BadRequest('请检查撤销参数。');
        }
        return $this->review->undoDecision(
            $body->key, $body->id, $body->revision, $this->actorName($body),
        );
    }

    private function updateShipping(\stdClass $body): array
    {
        if (!is_string($body->id ?? null) || !preg_match('/\A[A-Za-z0-9_-]{1,36}\z/D', $body->id) ||
            !is_string($body->shippingCarrier ?? null) || !is_string($body->trackingNumbers ?? null) ||
            !is_string($body->shippedAt ?? null) || !is_string($body->sampleStatus ?? null)) {
            throw new BadRequest('请检查物流信息。');
        }
        if (property_exists($body, 'allowClear') && !is_bool($body->allowClear)) {
            throw new BadRequest('请检查物流参数。');
        }

        return $this->review->updateShipping(
            $body->key, $body->id, $body->shippingCarrier, $body->trackingNumbers, $body->shippedAt, $body->sampleStatus,
            $this->actorName($body), (bool) ($body->allowClear ?? false),
        );
    }

    private function actorName(\stdClass $body): string
    {
        if (!property_exists($body, 'actorName')) {
            return '';
        }
        if (!is_string($body->actorName)) {
            throw new BadRequest('请检查操作人姓名或称呼。');
        }
        return $body->actorName;
    }
}
