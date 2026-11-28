<?php

declare(strict_types=1);

namespace Espo\Modules\PrCore\Hooks\Email;

use Espo\Core\Hook\Hook\AfterSave;
use Espo\Modules\PrCore\Tools\DomainNormalizer;
use Espo\Modules\PrCore\Tools\NotificationNoiseFilter;
use Espo\Modules\PrCore\Tools\NotificationEmailLink;
use Espo\ORM\Entity;
use Espo\ORM\EntityManager;
use Espo\ORM\Repository\Option\SaveOptions;
use Throwable;

/** Email saves must succeed even if a related record or notification cannot be saved. */
final class PrOutreachSync implements AfterSave
{
    public static int $order = 90;

    private const ACTIVE_STAGES = [
        '01 候选媒体', '02 等待回复', '03 沟通中', '04 待内部评估',
        '05 待甲方审核', '06 已确认合作', '07 样机与履约', '08 测评与待发布',
    ];
    private const OWN_DOMAINS = ['skylinkbranding.com'];
    private const PUBLIC_DOMAINS = [
        'gmail.com', 'googlemail.com', 'zoho.com', 'zohomail.com', 'outlook.com',
        'hotmail.com', 'live.com', 'msn.com', 'yahoo.com', 'yahoo.de', 'yahoo.it',
        'icloud.com', 'me.com', 'aol.com', 'proton.me', 'protonmail.com',
        'gmx.com', 'gmx.de', 'web.de', 'mail.com', 'qq.com', '163.com', '126.com',
        'youtube.com', 'instagram.com', 'tiktok.com', 'x.com', 'twitter.com',
        'twitch.tv', 'facebook.com', 'fb.com', 'bilibili.com', 'xiaohongshu.com',
        'linkedin.com', 'medium.com', 'linktr.ee', 'spotify.com', 'reddit.com',
    ];

    public function __construct(private EntityManager $orm) {}

    public function afterSave(Entity $entity, SaveOptions $options): void
    {
        try {
            $this->sync($entity);
        } catch (Throwable $e) {
            $this->report($e);
        }
    }

    private function sync(Entity $email): void
    {
        $subject = (string) ($email->get('name') ?: $email->get('subject'));
        if ($email->get('deleted') || $email->get('status') === 'Draft' ||
            NotificationNoiseFilter::isHistorical($email)) {
            return;
        }

        $from = $this->addresses($email->get('from'), $email->get('fromAddress'), $email->get('fromString'));
        if (!$from && $email->get('fromEmailAddressId')) {
            $address = $this->orm->getEntityById('EmailAddress', $email->get('fromEmailAddressId'));
            $from = $this->addresses($address?->get('name'));
        }
        $recipients = $this->addresses($email->get('to'), $email->get('cc'),
            $email->get('toString'), $email->get('ccString'));
        foreach (['toEmailAddresses', 'ccEmailAddresses'] as $link) {
            foreach ($this->orm->getRDBRepository('Email')->getRelation($email, $link)->find() as $address) {
                $recipients = array_merge($recipients, $this->addresses($address->get('name')));
            }
        }

        if (NotificationNoiseFilter::isDelayedDelivery($email)) {
            return;
        }

        // Delivery failures take precedence over ordinary incoming replies.
        if (preg_match('/mailer-daemon@|postmaster@/i', implode(' ', $from)) ||
            NotificationNoiseFilter::isHardBounce($email)) {
            $body = (string) $email->get('bodyPlain') . "\n" .
                html_entity_decode(strip_tags((string) $email->get('body')), ENT_QUOTES | ENT_HTML5, 'UTF-8');
            preg_match_all('/(?:Final-Recipient|Original-Recipient|X-Failed-Recipients)\s*:\s*(?:rfc822;\s*)?([^\r\n]+)/i',
                $body, $failed);
            $addresses = $failed[1] ? $this->addresses($failed[1]) : $this->addresses($body, $recipients);
            $contacts = $this->contacts($addresses);
            foreach ($contacts as $contact) {
                try {
                    if ($contact->get('cContactReachability') !== '退信硬失败') {
                        $contact->set('cContactReachability', '退信硬失败');
                        $this->orm->saveEntity($contact);
                    }
                } catch (Throwable $e) {
                    $this->report($e);
                }
            }
            // Never match a bounce by a generic mail server domain or its Account parent.
            $this->syncAccounts($email, $this->contactAccounts($contacts), 'bounce', $subject);
            return;
        }

        if ($email->get('status') === 'Sent') {
            if (!$email->isNew() && !$email->isAttributeChanged('status')) {
                return;
            }
            $event = 'sent';
        } else {
            if ((!$email->get('isInbound') && $email->get('status') !== 'Archived') ||
                NotificationNoiseFilter::isAutoReplyOrReceipt($email) || NotificationNoiseFilter::isNoisyEmail($email)) {
                return;
            }
            // Archived sent-folder imports are not incoming replies.
            foreach ($from as $address) {
                if ($this->isOwn($address)) {
                    return;
                }
            }
            $event = 'inbound';
        }

        $addresses = array_values(array_unique(array_merge($from, $recipients)));
        $accounts = $this->contactAccounts($this->contacts($addresses));
        foreach ([$email->get('accountId'),
            $email->get('parentType') === 'Account' ? $email->get('parentId') : null] as $id) {
            if ($id) {
                $accounts[$id] = true;
            }
        }
        foreach ($addresses as $address) {
            $domain = DomainNormalizer::normalize(substr(strrchr($address, '@'), 1));
            if (!$domain || $this->isOwn($address) || in_array($domain, self::PUBLIC_DOMAINS, true)) {
                continue;
            }
            foreach ($this->orm->getRDBRepository('Account')->where([
                'cNormalizedDomain' => $domain, 'deleted' => false,
            ])->find() as $account) {
                $accounts[$account->getId()] = true;
            }
        }
        $this->syncAccounts($email, $accounts, $event, $subject);
    }

    private function syncAccounts(Entity $email, array $accounts, string $event, string $subject): void
    {
        if (!$accounts) {
            return;
        }
        $records = $this->orm->getRDBRepository('CPrProjectMedia')->where([
            'mediaId' => array_keys($accounts), 'deleted' => false,
        ])->find();
        foreach ($records as $record) {
            try {
                // Lock Email then project-media in a fixed order. State and side effects commit together.
                $this->orm->getTransactionManager()->run(function () use ($email, $record, $event, $subject): void {
                    $stored = $this->orm->getRDBRepository('Email')
                        ->where(['id' => $email->getId()])->forUpdate()->findOne();
                    $pm = $this->orm->getRDBRepository('CPrProjectMedia')
                        ->where(['id' => $record->getId(), 'deleted' => false])->forUpdate()->findOne();
                    if (!$stored || !$pm || !$this->isActive((string) $pm->get('cCurrentStage'))) {
                        return;
                    }
                    $state = (array) ($stored->get('cPrOutreachSyncState') ?? []);
                    $key = $event . ':' . $pm->getId();
                    if (isset($state[$key])) {
                        return;
                    }
                    $this->apply($email, $pm, $event, $subject);
                    $state[$key] = true;
                    // Directly persist only our private marker; do not recursively save Email.
                    $query = $this->orm->getQueryBuilder()->update()->in('Email')
                        ->set(['cPrOutreachSyncState' => json_encode((object) $state, JSON_THROW_ON_ERROR)])
                        ->where(['id' => $email->getId()])->build();
                    $this->orm->getQueryExecutor()->execute($query);
                    $email->set('cPrOutreachSyncState', (object) $state);
                });
            } catch (Throwable $e) {
                $this->report($e);
            }
        }
    }

    private function apply(Entity $email, Entity $pm, string $event, string $subject): void
    {
        if ($event === 'bounce') {
            $pm->set('cDeliveryIssue', '退信硬失败');
        } else {
            $time = $email->get('dateSent') ?: $email->get('deliveryDate') ?: $email->get('createdAt') ?: gmdate('Y-m-d H:i:s');
            if (!$pm->get('cLastContactDate') || $time > $pm->get('cLastContactDate')) {
                $pm->set('cLastContactDate', $time);
            }
            if ($event === 'sent') {
                if (!$pm->get('cFirstContactDate')) {
                    $pm->set('cFirstContactDate', $time);
                } else {
                    $pm->set('cFollowUpCount', (int) $pm->get('cFollowUpCount') + 1);
                }
                if ($pm->get('cCurrentStage') === '01 候选媒体') {
                    $pm->set('cCurrentStage', '02 等待回复');
                    $pm->set('cWaitingOn', '媒体回复');
                }
            } else {
                $pm->set('cHasUnreadReply', true);
                $pm->set('cWaitingOn', '我方跟进');
                if ($pm->get('cCurrentStage') === '02 等待回复') {
                    $pm->set('cCurrentStage', '03 沟通中');
                }
            }
        }
        // Preserve regular Core and Review validation hooks.
        $this->orm->saveEntity($pm);
        if ($event === 'sent') {
            return;
        }
        $message = $event === 'bounce' ? '检测到邮件退信硬失败，请核查联系人地址并暂停后续发送：' . $subject :
            '收到媒体来信（请及时核查，并暂停对该媒体的待发预约或冷跟进）：' . $subject;
        $note = $this->orm->getRDBRepository('Note')->getNew();
        $note->set([
            'type' => 'Post', 'parentType' => 'CPrProjectMedia', 'parentId' => $pm->getId(),
            'post' => $message, 'relatedType' => 'Email', 'relatedId' => $email->getId(),
        ]);
        $this->orm->saveEntity($note);
        if ($pm->get('assignedUserId')) {
            $notification = $this->orm->getRDBRepository('Notification')->getNew();
            $notification->set([
                'type' => 'Message', 'userId' => $pm->get('assignedUserId'), 'read' => false,
                'message' => $message, 'relatedType' => 'CPrProjectMedia', 'relatedId' => $pm->getId(),
                'data' => (object) ['message' => $message, 'emailId' => $email->getId(), 'event' => $event],
            ]);
            $this->orm->saveEntity($notification);
            $repository = $this->orm->getRDBRepository('Notification');
            foreach ($repository->where([
                'userId' => $pm->get('assignedUserId'), 'type' => 'Note',
                'relatedType' => 'Note', 'relatedId' => $note->getId(), 'deleted' => false,
            ])->sth()->find() as $duplicate) {
                $repository->deleteFromDb($duplicate->getId());
            }
            NotificationEmailLink::deleteReceived($this->orm, $pm->get('assignedUserId'), $email->getId());
        }
    }

    private function isActive(string $stage): bool
    {
        // Existing installations can use different names for stages 04, 05 and 07.
        return in_array($stage, self::ACTIVE_STAGES, true) || (bool) preg_match('/^0[1-8] /u', $stage);
    }

    /** All addresses, including secondary Contact addresses, are matched exactly. */
    private function contacts(array $addresses): array
    {
        $addresses = array_values(array_filter(array_unique($addresses), fn ($a) => !$this->isOwn($a)));
        if (!$addresses) {
            return [];
        }
        $contacts = [];
        foreach ($this->orm->getRDBRepository('Contact')->join('emailAddresses', 'prEmailAddress')
            ->where(['prEmailAddress.lower' => $addresses, 'deleted' => false])->distinct()->find() as $contact) {
            $contacts[$contact->getId()] = $contact;
        }
        return $contacts;
    }

    private function contactAccounts(array $contacts): array
    {
        $accounts = [];
        foreach ($contacts as $contact) {
            if ($contact->get('accountId')) {
                $accounts[$contact->get('accountId')] = true;
            }
            if ($contact->hasRelation('accounts')) {
                foreach ($this->orm->getRDBRepository('Contact')->getRelation($contact, 'accounts')->find() as $account) {
                    $accounts[$account->getId()] = true;
                }
            }
        }
        return $accounts;
    }

    private function isOwn(string $address): bool
    {
        $domain = strtolower(substr(strrchr($address, '@') ?: '', 1));
        foreach (self::OWN_DOMAINS as $own) {
            if ($domain === $own || str_ends_with($domain, '.' . $own)) {
                return true;
            }
        }
        return false;
    }

    private function addresses(mixed ...$values): array
    {
        $text = '';
        array_walk_recursive($values, static function ($value) use (&$text): void {
            if (is_string($value)) {
                $text .= ' ' . $value;
            }
        });
        preg_match_all('/[a-z0-9.!#$%&\x27*+\/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?/i', $text, $matches);
        return array_values(array_unique(array_map('strtolower', array_filter($matches[0],
            static fn ($address) => filter_var($address, FILTER_VALIDATE_EMAIL) !== false))));
    }

    private function report(Throwable $e): void
    {
        // No bodies, addresses, credentials or exception messages in logs.
        error_log('PrOutreachSync: isolated ' . get_class($e));
    }
}
