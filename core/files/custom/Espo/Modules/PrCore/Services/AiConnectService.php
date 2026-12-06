<?php

declare(strict_types=1);

namespace Espo\Modules\PrCore\Services;

use Espo\Core\DataManager;
use Espo\Core\Exceptions\Forbidden;
use Espo\Core\Utils\Metadata;
use Espo\Entities\User;
use Espo\ORM\Entity;
use Espo\ORM\EntityManager;

final class AiConnectService
{
    private const ROLE_NAME = 'PR Agent';
    private const PREFIX = 'pr-agent-u-';
    private const ALLOWED_SCOPES = [
        'CPrProject',
        'Account',
        'Contact',
        'CPrProjectMedia',
        'CPrCoverage',
        'Email',
        'Note',
        'CPrReviewSubmission',
    ];
    private const READ_ONLY_REVIEW_FIELDS = [
        'cBrandDecision',
        'cReviewStatus',
        'cReviewSubmissionId',
        'cReviewDecisionReason',
        'cReviewDecisionAt',
        'cReviewSubmittedAt',
    ];

    public function __construct(
        private EntityManager $orm,
        private Metadata $metadata,
        private DataManager $dataManager
    ) {}

    public function status(User $user): array
    {
        $ownerId = $this->assertEligibleUser($user);
        $companionName = self::PREFIX . $ownerId;
        $companion = $this->findCompanion($companionName);
        $key = $companion && $companion->get('isActive') ? (string) ($companion->get('apiKey') ?? '') : '';
        $hasKey = $key !== '';

        return [
            'hasKey' => $hasKey,
            'maskedKey' => $hasKey ? $this->maskKey($key) : null,
            'userName' => $this->displayName($user),
            'agentUserName' => $hasKey ? $companionName : null,
            'roleName' => self::ROLE_NAME,
        ];
    }

    public function issue(User $user, bool $rotate = false): array
    {
        $ownerId = $this->assertEligibleUser($user);
        $companionName = self::PREFIX . $ownerId;
        $role = $this->ensurePrAgentRole();
        $companion = $this->findCompanion($companionName);
        $created = $companion === null;
        $existingKey = $companion && $companion->get('isActive') ? (string) ($companion->get('apiKey') ?? '') : '';

        if ($companion !== null && $existingKey !== '' && !$rotate) {
            $this->enforceCompanionSafety($companion, $role, $user, $existingKey);
            return [
                'hasKey' => true,
                'apiKey' => $existingKey,
                'maskedKey' => $this->maskKey($existingKey),
                'created' => false,
                'rotated' => false,
                'userName' => $this->displayName($user),
                'agentUserName' => $companionName,
                'roleName' => self::ROLE_NAME,
            ];
        }

        $newKey = bin2hex(random_bytes(32));
        if ($companion === null) {
            $companion = $this->orm->getNewEntity('User');
            $companion->set('userName', $companionName);
        }
        $this->saveCompanion($companion, $role, $user, $newKey);
        $this->dataManager->clearCache();

        return [
            'hasKey' => true,
            'apiKey' => $newKey,
            'maskedKey' => $this->maskKey($newKey),
            'created' => $created,
            'rotated' => !$created,
            'userName' => $this->displayName($user),
            'agentUserName' => $companionName,
            'roleName' => self::ROLE_NAME,
        ];
    }

    public function revoke(User $user): array
    {
        $ownerId = $this->assertEligibleUser($user);
        $this->revokeForOwnerId($ownerId);

        return [
            'hasKey' => false,
            'maskedKey' => null,
            'userName' => $this->displayName($user),
            'agentUserName' => null,
            'roleName' => self::ROLE_NAME,
        ];
    }

    public function revokeForOwnerId(string $ownerId): void
    {
        if (!preg_match('/\A[A-Za-z0-9_-]{1,36}\z/D', $ownerId)) {
            return;
        }
        $companion = $this->findCompanion(self::PREFIX . $ownerId);
        if ($companion === null) {
            return;
        }
        $wasActive = (bool) $companion->get('isActive');
        $hadKey = (string) ($companion->get('apiKey') ?? '') !== '';
        if (!$wasActive && !$hadKey) {
            return;
        }
        $companion->set([
            'isActive' => false,
            'apiKey' => null,
        ]);
        $this->orm->saveEntity($companion);
        $this->dataManager->clearCache();
    }

    private function assertEligibleUser(User $user): string
    {
        $id = $user->getId();
        $type = $user->getType();
        if (
            !$id ||
            !preg_match('/\A[A-Za-z0-9_-]{1,36}\z/D', $id) ||
            $user->isPortal() ||
            $user->isApi() ||
            !in_array($type, [User::TYPE_REGULAR, User::TYPE_ADMIN], true) ||
            !(bool) $user->get('isActive')
        ) {
            throw new Forbidden();
        }
        return $id;
    }

    private function displayName(User $user): string
    {
        $name = trim((string) ($user->get('name') ?? ''));
        if ($name !== '') {
            return $name;
        }
        return (string) ($user->get('userName') ?? $user->getId());
    }

    private function maskKey(string $key): string
    {
        if (strlen($key) < 12) {
            return '••••••••••••';
        }
        return substr($key, 0, 6) . '••••••••••••' . substr($key, -4);
    }

    private function findCompanion(string $userName): ?Entity
    {
        return $this->orm->getRDBRepository('User')
            ->where([
                'userName' => $userName,
                'type' => User::TYPE_API,
                'deleted' => false,
            ])
            ->findOne();
    }

    private function enforceCompanionSafety(Entity $companion, Entity $role, User $owner, string $key): void
    {
        $needsSave = (
            $companion->get('type') !== User::TYPE_API ||
            $companion->get('authMethod') !== 'ApiKey' ||
            (bool) $companion->get('isAdmin') ||
            $companion->get('defaultTeamId') !== null
        );
        if ($needsSave) {
            $this->saveCompanion($companion, $role, $owner, $key);
            $this->dataManager->clearCache();
            return;
        }
        if ($this->syncCompanionRelations($companion, $role)) {
            $this->dataManager->clearCache();
        }
    }

    private function saveCompanion(Entity $companion, Entity $role, User $owner, string $key): void
    {
        $ownerId = (string) $owner->getId();
        $ownerHandle = trim((string) ($owner->get('userName') ?? $ownerId));
        // Step 1: persist as inactive first so a partial failure never leaves an active unconverged API user.
        $companion->set([
            'type' => User::TYPE_API,
            'authMethod' => 'ApiKey',
            'firstName' => self::ROLE_NAME,
            'lastName' => substr($ownerHandle, 0, 80),
            'isActive' => false,
            'isAdmin' => false,
            'defaultTeamId' => null,
            'apiKey' => null,
        ]);
        $this->orm->saveEntity($companion);

        // Step 2: converge relations strictly to PR Agent role only (zero teams, zero extra roles).
        $this->syncCompanionRelations($companion, $role);

        // Step 3: re-verify owner is still active & not deleted before activating the companion key.
        $freshOwner = $this->orm->getEntityById('User', $ownerId);
        if (
            !$freshOwner ||
            (bool) $freshOwner->get('deleted') ||
            !(bool) $freshOwner->get('isActive') ||
            !in_array($freshOwner->get('type'), [User::TYPE_REGULAR, User::TYPE_ADMIN], true)
        ) {
            throw new Forbidden();
        }

        $companion->set([
            'isActive' => true,
            'apiKey' => $key,
        ]);
        $this->orm->saveEntity($companion);
    }

    private function syncCompanionRelations(Entity $companion, Entity $role): bool
    {
        $changed = false;
        $userRepo = $this->orm->getRDBRepository('User');
        $teams = $userRepo->getRelation($companion, 'teams');
        foreach ($teams->find() as $team) {
            $teams->unrelate($team);
            $changed = true;
        }
        $roles = $userRepo->getRelation($companion, 'roles');
        $hasTarget = false;
        foreach ($roles->find() as $existingRole) {
            if ($existingRole->getId() === $role->getId()) {
                $hasTarget = true;
            } else {
                $roles->unrelate($existingRole);
                $changed = true;
            }
        }
        if (!$hasTarget) {
            $roles->relate($role);
            $changed = true;
        }
        return $changed;
    }

    private function ensurePrAgentRole(): Entity
    {
        $repo = $this->orm->getRDBRepository('Role');
        $existing = $repo->where(['name' => self::ROLE_NAME, 'deleted' => false])->findOne();
        if ($existing !== null) {
            return $existing;
        }

        $data = [];
        foreach ((array) $this->metadata->get(['scopes']) as $scope => $definition) {
            if (!empty($definition['acl'])) {
                $data[$scope] = false;
            }
        }
        foreach (self::ALLOWED_SCOPES as $scope) {
            $readOnly = in_array($scope, ['CPrProject', 'CPrReviewSubmission'], true);
            $data[$scope] = [
                'create' => $readOnly ? 'no' : 'yes',
                'read' => 'all',
                'edit' => $readOnly ? 'no' : (in_array($scope, ['Email', 'Note'], true) ? 'own' : 'all'),
                'delete' => 'no',
                'stream' => in_array($scope, ['CPrProject', 'Account', 'CPrProjectMedia', 'CPrCoverage'], true) ? 'all' : 'no',
            ];
        }
        $fields = [];
        foreach (self::READ_ONLY_REVIEW_FIELDS as $field) {
            $fields[$field] = (object) ['read' => 'yes', 'edit' => 'no'];
        }

        $role = $this->orm->getNewEntity('Role');
        $role->set([
            'name' => self::ROLE_NAME,
            'data' => (object) $data,
            'fieldData' => (object) ['CPrProjectMedia' => (object) $fields],
            'assignmentPermission' => 'no',
            'userPermission' => 'no',
            'portalPermission' => 'no',
            'exportPermission' => 'no',
            'massUpdatePermission' => 'no',
            'dataPrivacyPermission' => 'no',
        ]);
        foreach ((array) $this->metadata->get(['entityDefs', 'Role', 'fields']) as $field => $definition) {
            if (str_ends_with((string) $field, 'Permission') && in_array('no', $definition['options'] ?? [], true)) {
                $role->set((string) $field, 'no');
            }
        }
        $this->orm->saveEntity($role);
        return $role;
    }
}
