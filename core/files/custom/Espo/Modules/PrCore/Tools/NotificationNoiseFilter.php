<?php

declare(strict_types=1);

namespace Espo\Modules\PrCore\Tools;

use Espo\ORM\Entity;

final class NotificationNoiseFilter
{
    public static function subject(Entity $email): string
    {
        return (string) $email->get('name') . ' ' . (string) $email->get('subject');
    }

    public static function isHistorical(Entity $email): bool
    {
        return (bool) preg_match('/历史确认邮件|历史迁移|迁移归档|historical[ -]migration|migration[ -]archive/iu', self::subject($email));
    }

    public static function isAutoReplyOrReceipt(Entity $email): bool
    {
        return $email->get('isAutoReply') === true || (bool) preg_match(
            '/Out of Office|Automatic reply|Automatische Antwort|Risposta automatica|Auto-Reply|hat Ihre Anfrage erhalten|Wir haben deine Anfrage erhalten|Deine Nachricht an|Thank you for contacting|We received your|Ticket #|\[#\d+\]/iu',
            self::subject($email)
        );
    }

    public static function isHardBounce(Entity $email): bool
    {
        return (bool) preg_match('/Undelivered Mail|550\s|Mail delivery failed|Delivery Status Notification\s*\(Failure\)|Undeliverable/iu', self::subject($email));
    }

    public static function isDelayedDelivery(Entity $email): bool
    {
        return !self::isHardBounce($email) &&
            (bool) preg_match('/mailer-daemon@|postmaster@/iu', self::sender($email)) &&
            (bool) preg_match('/Delay|delayed|Warning/iu', self::subject($email));
    }

    public static function isNoisyEmail(Entity $email): bool
    {
        if (self::isHistorical($email)) {
            return true;
        }
        // A hard failure must stay actionable, even from an automated sender.
        if (self::isHardBounce($email)) {
            return false;
        }
        return self::isAutoReplyOrReceipt($email) || self::isDelayedDelivery($email) ||
            (bool) preg_match('/ZohoMail\s*-|New login activity|Security alert|Sign-in|登录提醒/iu', self::subject($email)) ||
            (bool) preg_match('/noreply@|no-reply@|donotreply@|do-not-reply@|notifications?@|alert@/iu', self::sender($email));
    }

    private static function sender(Entity $email): string
    {
        return (string) $email->get('from') . ' ' . (string) $email->get('fromAddress') . ' ' . (string) $email->get('fromString');
    }
}
