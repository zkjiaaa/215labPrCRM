#!/usr/bin/env php
<?php
/** Run from the EspoCRM installation directory; stdout contains a credential. */
declare(strict_types=1);

use Espo\Core\Application;
use Espo\Core\ApplicationUser;
use Espo\Core\DataManager;
use Espo\Core\Utils\Metadata;
use Espo\ORM\EntityManager;

if (PHP_SAPI !== 'cli') { http_response_code(403); exit(1); }
try {
    foreach (array_slice($argv, 1) as $arg) {
        if ($arg !== '--rotate') { throw new RuntimeException('Usage: php provision_agent_user.php [--rotate]'); }
    }
    $root = getenv('ESPOCRM_ROOT') ?: '/var/www/html';
    if (!chdir($root)) { throw new RuntimeException('Cannot enter ESPOCRM_ROOT.'); }
    require $root . '/bootstrap.php';
    $app = new Application();
    $container = $app->getContainer();
    $container->getByClass(ApplicationUser::class)->setupSystemUser();
    $orm = $container->getByClass(EntityManager::class);
    $metadata = $container->getByClass(Metadata::class);
    $repo = $orm->getRDBRepository('Role');
    $role = $repo->where(['name' => 'PR Agent'])->findOne() ?? $orm->getNewEntity('Role');
    // Explicitly deny other ACL scopes: omitted scopes can inherit defaults.
    $data = [];
    foreach ((array) $metadata->get(['scopes']) as $scope => $definition) {
        if (!empty($definition['acl'])) { $data[$scope] = false; }
    }
    foreach (['CPrProject', 'Account', 'Contact', 'CPrProjectMedia', 'CPrCoverage', 'Email', 'Note', 'CPrReviewSubmission'] as $scope) {
        $readOnly = in_array($scope, ['CPrProject', 'CPrReviewSubmission'], true);
        $data[$scope] = [
            'create' => $readOnly ? 'no' : 'yes', 'read' => 'all',
            'edit' => $readOnly ? 'no' : (in_array($scope, ['Email', 'Note'], true) ? 'own' : 'all'),
            'delete' => 'no',
            'stream' => in_array($scope, ['CPrProject', 'Account', 'CPrProjectMedia', 'CPrCoverage'], true) ? 'all' : 'no',
        ];
    }
    $fields = [];
    foreach (['cBrandDecision', 'cReviewStatus', 'cReviewSubmissionId', 'cReviewDecisionReason', 'cReviewDecisionAt', 'cReviewSubmittedAt'] as $field) {
        $fields[$field] = (object) ['read' => 'yes', 'edit' => 'no'];
    }
    $role->set([
        'name' => 'PR Agent', 'data' => (object) $data,
        'fieldData' => (object) ['CPrProjectMedia' => (object) $fields],
        'assignmentPermission' => 'no', 'userPermission' => 'no',
        'portalPermission' => 'no', 'exportPermission' => 'no',
        'massUpdatePermission' => 'no', 'dataPrivacyPermission' => 'no',
    ]);
    // Reset every installed global permission too, including values on a reused role.
    foreach ((array) $metadata->get(['entityDefs', 'Role', 'fields']) as $field => $definition) {
        if (str_ends_with($field, 'Permission') && in_array('no', $definition['options'] ?? [], true)) {
            $role->set($field, 'no');
        }
    }
    $orm->saveEntity($role);
    $user = $orm->getRDBRepository('User')->where(['userName' => 'pr-agent'])->findOne() ?? $orm->getNewEntity('User');
    $key = $user->get('apiKey');
    if (!$key || in_array('--rotate', $argv, true)) { $key = bin2hex(random_bytes(32)); }
    $user->set(['userName' => 'pr-agent', 'type' => 'api', 'authMethod' => 'ApiKey',
        'isActive' => true, 'isAdmin' => false, 'defaultTeamId' => null, 'apiKey' => $key]);
    $orm->saveEntity($user);
    // ACLs are additive. Remove other roles AND team-derived roles on this dedicated account.
    foreach (['roles', 'teams'] as $link) {
        $relation = $orm->getRDBRepository('User')->getRelation($user, $link);
        foreach ($relation->find() as $related) { $relation->unrelate($related); }
    }
    $orm->getRDBRepository('User')->getRelation($user, 'roles')->relate($role);
    $container->getByClass(DataManager::class)->clearCache();
    echo json_encode(['userId' => $user->getId(), 'userName' => 'pr-agent',
        'roleId' => $role->getId(), 'apiKey' => $key], JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES) . PHP_EOL;
} catch (Throwable $e) {
    // Do not include exception messages which could contain credentials or database values.
    fwrite(STDERR, "PR Agent provisioning failed (" . get_class($e) . "). Check installation and server logs.\n");
    exit(1);
}
