<?php

declare(strict_types=1);

use Espo\Core\Container;
use Espo\Core\InjectableFactory;
use Espo\Modules\PrReview\Setup\ReviewLayout;

final class BeforeUninstall
{
    public function run(Container $container, array $params): void
    {
        if (!($params['isUpgrade'] ?? false)) {
            $container->getByClass(InjectableFactory::class)->create(ReviewLayout::class)->uninstall();
        }
    }
}
