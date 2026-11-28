<?php

declare(strict_types=1);

namespace Espo\Modules\PrCore\Tools;

final class DomainNormalizer
{
    public const SOCIAL_ROOT_HOSTS = [
        'youtube.com', 'instagram.com', 'tiktok.com', 'x.com', 'twitter.com',
        'twitch.tv', 'facebook.com', 'fb.com', 'space.bilibili.com',
        'xiaohongshu.com', 'linkedin.com', 'medium.com', 'linktr.ee',
        'open.spotify.com', 'podcasts.apple.com', 'reddit.com',
    ];

    private const HOST_ALIASES = [
        'm.youtube.com' => 'youtube.com',
        'music.youtube.com' => 'youtube.com',
        'm.instagram.com' => 'instagram.com',
        'm.tiktok.com' => 'tiktok.com',
        'twitter.com' => 'x.com',
        'mobile.twitter.com' => 'x.com',
        'mobile.x.com' => 'x.com',
        'm.twitch.tv' => 'twitch.tv',
        'm.facebook.com' => 'facebook.com',
        'fb.com' => 'facebook.com',
        'old.reddit.com' => 'reddit.com',
    ];

    public static function normalize(?string $website): ?string
    {
        $website = trim($website ?? '');
        if ($website === '' || preg_match('/[\s\x00-\x1f\x7f\\\\]/u', $website)) {
            return null;
        }

        if (str_starts_with($website, '//')) {
            $website = 'https:' . $website;
        } elseif (!preg_match('~^[a-z][a-z0-9+.-]*://~i', $website)) {
            $website = 'https://' . $website;
        }

        $parts = parse_url($website);
        if ($parts === false || !isset($parts['host']) ||
            !in_array(strtolower($parts['scheme'] ?? ''), ['http', 'https'], true) ||
            isset($parts['user']) || isset($parts['pass'])) {
            return null;
        }

        $host = strtolower(rtrim($parts['host'], '.'));
        if (function_exists('idn_to_ascii')) {
            $host = idn_to_ascii($host, IDNA_DEFAULT, INTL_IDNA_VARIANT_UTS46);
            if ($host === false) {
                return null;
            }
        }
        $host = preg_replace('/^www\./', '', $host);
        if (!$host || strlen($host) > 253 || !str_contains($host, '.') ||
            !filter_var($host, FILTER_VALIDATE_DOMAIN, FILTER_FLAG_HOSTNAME)) {
            return null;
        }

        $canonicalHost = self::HOST_ALIASES[$host] ?? $host;
        $creatorKey = self::extractSocialCreatorKey($canonicalHost, (string) ($parts['path'] ?? ''));
        if ($creatorKey !== null) {
            return strlen($creatorKey) <= 255 ? $creatorKey : null;
        }

        return $host;
    }

    public static function isSocialRootHost(string $value): bool
    {
        return in_array(strtolower($value), self::SOCIAL_ROOT_HOSTS, true);
    }

    private static function extractSocialCreatorKey(string $host, string $path): ?string
    {
        $rawSegments = array_values(array_filter(explode('/', trim($path, '/')), static fn (string $s): bool => $s !== ''));
        if (!$rawSegments) {
            return null;
        }
        $segments = array_map(
            static fn (string $s): string => strtolower(rawurldecode($s)),
            $rawSegments,
        );
        $first = $segments[0];
        $second = $segments[1] ?? '';
        $third = $segments[2] ?? '';

        return match ($host) {
            'youtube.com' => self::youtubeKey($first, $second),
            'instagram.com' => self::singleSegmentKey('instagram.com', $first, [
                'p', 'reel', 'reels', 'stories', 'explore', 'accounts', 'tv', 'direct', 'about', 'developer',
            ]),
            'tiktok.com' => str_starts_with($first, '@') && strlen($first) > 1 ? 'tiktok.com/' . $first : null,
            'x.com' => self::singleSegmentKey('x.com', $first, [
                'home', 'explore', 'search', 'i', 'intent', 'hashtag', 'settings', 'compose',
                'messages', 'notifications', 'share', 'tos', 'privacy',
            ]),
            'twitch.tv' => self::singleSegmentKey('twitch.tv', $first, [
                'videos', 'directory', 'downloads', 'settings', 'jobs', 'p', 'search', 'subscriptions',
            ]),
            'facebook.com' => $first === 'groups' && $second !== ''
                ? 'facebook.com/groups/' . $second
                : self::singleSegmentKey('facebook.com', $first, [
                    'watch', 'reel', 'reels', 'groups', 'events', 'marketplace', 'share',
                    'sharer.php', 'profile.php', 'photo', 'photos', 'story.php', 'permalink.php',
                    'login', 'pages', 'gaming',
                ]),
            'space.bilibili.com' => preg_match('/^[0-9]+$/', $first) === 1 ? 'space.bilibili.com/' . $first : null,
            'xiaohongshu.com' => $first === 'user' && $second === 'profile' && $third !== ''
                ? 'xiaohongshu.com/user/profile/' . $third : null,
            'linkedin.com' => in_array($first, ['in', 'company'], true) && $second !== ''
                ? 'linkedin.com/' . $first . '/' . $second : null,
            'medium.com' => str_starts_with($first, '@') && strlen($first) > 1
                ? 'medium.com/' . $first
                : self::singleSegmentKey('medium.com', $first, ['p', 'm', 'me', 'tag', 'search', 'topics', 'about']),
            'linktr.ee' => self::singleSegmentKey('linktr.ee', $first, ['s', 'discover', 'marketplace', 'blog', 'help']),
            'open.spotify.com' => in_array($first, ['show', 'artist', 'user'], true) && $second !== ''
                ? 'open.spotify.com/' . $first . '/' . $second : null,
            'podcasts.apple.com' => self::applePodcastKey($segments),
            'reddit.com' => in_array($first, ['u', 'user', 'r'], true) && $second !== ''
                ? 'reddit.com/' . ($first === 'user' ? 'u' : $first) . '/' . $second : null,
            default => null,
        };
    }

    private static function youtubeKey(string $first, string $second): ?string
    {
        if (str_starts_with($first, '@') && strlen($first) > 1) {
            return 'youtube.com/' . $first;
        }
        if (in_array($first, ['channel', 'c', 'user'], true) && $second !== '') {
            return 'youtube.com/' . $first . '/' . $second;
        }
        return self::singleSegmentKey('youtube.com', $first, [
            'watch', 'shorts', 'playlist', 'results', 'feed', 'embed', 'live',
            'gaming', 'hashtag', 'post', 'redirect', 'clip', 'channel', 'c', 'user',
        ]);
    }

    private static function singleSegmentKey(string $host, string $segment, array $reserved): ?string
    {
        if ($segment === '' || in_array($segment, $reserved, true)) {
            return null;
        }
        return $host . '/' . $segment;
    }

    private static function applePodcastKey(array $segments): ?string
    {
        foreach (array_reverse($segments) as $seg) {
            if (preg_match('/^id[0-9]+$/', $seg) === 1) {
                return 'podcasts.apple.com/' . $seg;
            }
        }
        return null;
    }
}
