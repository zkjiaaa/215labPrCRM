<?php

declare(strict_types=1);

namespace Espo\Modules\PrCore\Hooks\CPrProjectMedia;

use Espo\Core\Exceptions\BadRequest;
use Espo\Core\Hook\Hook\BeforeSave;
use Espo\ORM\Entity;
use Espo\ORM\EntityManager;
use Espo\ORM\Repository\Option\SaveOptions;

final class ProjectMediaGuard implements BeforeSave
{
    public function __construct(private EntityManager $orm) {}

    public function beforeSave(Entity $entity, SaveOptions $options): void
    {
        $projectId = $entity->get('prProjectId');
        $mediaId = $entity->get('mediaId');
        if ($projectId && $mediaId) {
            $where = ['prProjectId' => $projectId, 'mediaId' => $mediaId, 'deleted' => false];
            if ($entity->getId()) {
                $where['id!='] = $entity->getId();
            }
            if ($this->orm->getRDBRepository('CPrProjectMedia')->where($where)->findOne()) {
                throw new BadRequest('该媒体已在当前项目中建档，请复用既有记录。');
            }
        }

        $media = $mediaId ? $this->orm->getEntityById('Account', $mediaId) : null;
        if ($media && $entity->get('cCurrentStage') !== '10 暂缓／结束') {
            if ($media->get('cMediaStatus') === '停刊') {
                throw new BadRequest('该媒体已停刊，禁止推进外联。请设为「10 暂缓／结束」以保留记录。');
            }
            if ($media->get('cOutreachPolicy') === '明确拒收主动PR') {
                throw new BadRequest('该媒体明确拒收主动PR，禁止推进外联。请设为「10 暂缓／结束」以保留记录。');
            }
        }

        if ($entity->get('cCurrentStage') === '06 已确认合作') {
            $entity->set('cCountInCooperation', true);
            if (!$entity->get('cConfirmedAt')) {
                $entity->set('cConfirmedAt', gmdate('Y-m-d H:i:s'));
            }
        }
    }
}
