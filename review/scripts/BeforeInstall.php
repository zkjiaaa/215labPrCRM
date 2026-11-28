<?php

declare(strict_types=1);

use Espo\Core\Container;
use Espo\Core\Utils\Metadata;

final class BeforeInstall
{
    public function run(Container $container): void
    {
        $metadata = $container->getByClass(Metadata::class);
        if (!$metadata->get(['scopes', 'CPrProject', 'entity'])) {
            throw new RuntimeException('The 215lab PR Project entity is required.');
        }

        $required = [
            'prProject', 'media', 'cCurrentStage', 'cReviewStatus', 'cBrandDecision',
            'cWaitingOn', 'cNextAction', 'cSampleStatus', 'cPublicationStatus',
        ];

        $fields = $metadata->get(['entityDefs', 'CPrProjectMedia', 'fields'], []);
        $missing = array_diff($required, array_keys($fields));
        if ($missing) {
            throw new RuntimeException('The 215lab Project Media configuration is missing: ' . implode(', ', $missing));
        }
    }
}
