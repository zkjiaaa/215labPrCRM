<?php

declare(strict_types=1);

use Espo\Core\Container;
use Espo\Core\Utils\Metadata;

final class BeforeInstall
{
    public function run(Container $container): void
    {
        $metadata = $container->getByClass(Metadata::class);
        foreach (['CPrProject', 'CPrProjectMedia', 'CPrCoverage'] as $scope) {
            if (!$metadata->get(['scopes', $scope, 'entity'])) {
                throw new RuntimeException("The 215lab PR entity is required: $scope");
            }
        }
    }
}
