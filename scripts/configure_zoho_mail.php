<?php

declare(strict_types=1);

use Espo\Core\Application;
use Espo\Core\ApplicationUser;
use Espo\Core\Mail\Account\GroupAccount\Service;
use Espo\Core\Mail\Account\Storage\Params;
use Espo\Core\Utils\Config\ConfigWriter;
use Espo\Core\Utils\Crypt;
use Espo\Core\Utils\Metadata;
use Espo\ORM\EntityManager;

// Never display exception messages, server replies, credentials, or stack traces.
ini_set('display_errors', '0');
// CLI PHP logging can also write raw warnings to stderr; use sanitized failures below.
ini_set('log_errors', '0');
function fail(string $message, int $code = 2): never
{
    fwrite(STDERR, $message . PHP_EOL);
    exit($code);
}

$options = array_slice($argv, 1);
$allowed = ['--test-only', '--skip-test', '--fetch-now', '--allow-older', '--update-fetch-since'];
foreach ($options as $option) {
    if (!in_array($option, $allowed, true)) {
        fail('Unknown option. Supported: ' . implode(', ', $allowed));
    }
}
$testOnly = in_array('--test-only', $options, true);
$skipTest = in_array('--skip-test', $options, true);
$fetchNow = in_array('--fetch-now', $options, true);
$updateSince = in_array('--update-fetch-since', $options, true);
if (($testOnly && ($skipTest || $fetchNow)) || ($skipTest && $fetchNow)) {
    fail('--test-only cannot combine with --skip-test/--fetch-now; --fetch-now requires connection tests.');
}
$email = strtolower(trim((string) getenv('ZOHO_EMAIL')));
$password = (string) getenv('ZOHO_PASSWORD');
$sender = trim((string) getenv('ZOHO_SENDER_NAME'));
if ($email === '' || $password === '' || $sender === '') {
    fail('Required environment variables: ZOHO_EMAIL, ZOHO_PASSWORD, ZOHO_SENDER_NAME. See scripts/README.md.');
}
if (!filter_var($email, FILTER_VALIDATE_EMAIL) || preg_match('/[\r\n]/', $sender)) {
    fail('Invalid ZOHO_EMAIL or ZOHO_SENDER_NAME.');
}

function zohoEndpoint(string $variable, string $defaultHost, int $defaultPort): array
{
    $raw = getenv($variable);
    $value = $raw === false ? $defaultHost : trim($raw);
    if (!preg_match('/^([a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)(?::([0-9]{1,5}))?$/i', $value, $match)) {
        fail($variable . ' must be hostname or hostname:port (no URL scheme).');
    }
    $port = isset($match[2]) ? (int) $match[2] : $defaultPort;
    if ($port < 1 || $port > 65535) {
        fail($variable . ' port must be between 1 and 65535.');
    }
    return [strtolower($match[1]), $port];
}
[$imapHost, $imapPort] = zohoEndpoint('ZOHO_IMAP_HOST', 'imappro.zoho.com', 993);
[$smtpHost, $smtpPort] = zohoEndpoint('ZOHO_SMTP_HOST', 'smtppro.zoho.com', 465);
$daysValue = getenv('ZOHO_FETCH_DAYS');
$sinceValue = getenv('ZOHO_FETCH_SINCE');
$explicitSince = $daysValue !== false || $sinceValue !== false;
if ($daysValue !== false && (!preg_match('/^(?:[0-9]|1[0-4])$/D', $daysValue))) {
    fail('ZOHO_FETCH_DAYS must be an integer from 0 to 14.');
}
$days = $daysValue === false ? 5 : (int) $daysValue;
$fetchSince = gmdate('Y-m-d', strtotime("-{$days} days"));
if ($sinceValue !== false) {
    $date = DateTimeImmutable::createFromFormat('!Y-m-d', $sinceValue, new DateTimeZone('UTC'));
    if (!$date || $date->format('Y-m-d') !== $sinceValue) {
        fail('ZOHO_FETCH_SINCE must be a valid YYYY-MM-DD date.');
    }
    if ($sinceValue > gmdate('Y-m-d')) {
        fail('ZOHO_FETCH_SINCE cannot be in the future.');
    }
    if ($sinceValue < gmdate('Y-m-d', strtotime('-30 days')) && !in_array('--allow-older', $options, true)) {
        fail('ZOHO_FETCH_SINCE is older than 30 days; use --allow-older only after reviewing INBOX.');
    }
    $fetchSince = $sinceValue;
}

function storageParams(string $host, int $port, string $email, string $password): Params
{
    $values = ['setHost' => $host, 'setPort' => $port, 'setSecurity' => 'SSL',
        'setUsername' => $email, 'setPassword' => $password, 'setEmailAddress' => $email];
    if (method_exists(Params::class, 'createBuilder')) {
        $builder = Params::createBuilder();
        $compatible = method_exists($builder, 'build');
        foreach ($values as $method => $value) {
            $compatible = $compatible && method_exists($builder, $method);
        }
        if ($compatible) {
            foreach ($values as $method => $value) {
                $builder = $builder->$method($value);
            }
            return $builder->build();
        }
    }
    return new Params($host, $port, $email, $password, 'SSL', null, null, null, $email, 'login');
}

// Parse SMTP without ever emitting the server's potentially sensitive reply text.
function smtpReply($socket, string $stage, int $expected): void
{
    for ($i = 0; $i < 100; $i++) {
        $line = @fgets($socket, 4096);
        if ($line === false || !preg_match('/^([0-9]{3})([ -])/', $line, $match)) {
            throw new RuntimeException('SMTP ' . $stage . ': timeout/invalid reply');
        }
        $code = (int) $match[1];
        if ($code !== $expected) {
            throw new RuntimeException('SMTP ' . $stage . ': code ' . $code);
        }
        if ($match[2] === ' ') {
            return;
        }
    }
    throw new RuntimeException('SMTP ' . $stage . ': reply limit');
}
function smtpCommand($socket, string $command, string $stage, int $expected): void
{
    $data = $command . "\r\n";
    while ($data !== '') {
        $length = @fwrite($socket, $data);
        if ($length === false || $length === 0) {
            throw new RuntimeException('SMTP ' . $stage . ': write failed');
        }
        $data = substr($data, $length);
    }
    smtpReply($socket, $stage, $expected);
}
function testSmtp(string $host, int $port, string $email, string $password): void
{
    $context = stream_context_create(['ssl' => [
        'verify_peer' => true, 'verify_peer_name' => true, 'peer_name' => $host,
        'allow_self_signed' => false, 'SNI_enabled' => true,
    ]]);
    $socket = @stream_socket_client("ssl://{$host}:{$port}", $errno, $error, 20, STREAM_CLIENT_CONNECT, $context);
    if ($socket === false) {
        // errno is numeric; do not expose $error or OpenSSL diagnostics.
        fail('SMTP TLS/connect failed (socket code ' . (int) $errno . '). No configuration saved.', 1);
    }
    stream_set_timeout($socket, 20);
    try {
        smtpReply($socket, 'greeting', 220);
        smtpCommand($socket, 'EHLO localhost', 'EHLO', 250);
        smtpCommand($socket, 'AUTH LOGIN', 'AUTH LOGIN', 334);
        smtpCommand($socket, base64_encode($email), 'username', 334);
        smtpCommand($socket, base64_encode($password), 'password', 235);
        smtpCommand($socket, 'QUIT', 'QUIT', 221);
    } catch (RuntimeException $e) {
        // Only our own fixed stages and numeric reply codes are exposed here.
        fail($e->getMessage() . '. No configuration saved.', 1);
    } finally {
        fclose($socket);
    }
}

function folderNames(array $folders): array
{
    $names = [];
    foreach ($folders as $key => $folder) {
        if (is_string($folder)) {
            $names[] = $folder;
        } elseif (is_array($folder) && is_string($folder['name'] ?? null)) {
            $names[] = $folder['name'];
        } elseif (is_object($folder) && is_string($folder->name ?? null)) {
            $names[] = $folder->name;
        } elseif (is_string($key)) {
            $names[] = $key;
        } else {
            throw new RuntimeException('Unsupported folder list shape');
        }
    }
    return array_values(array_unique($names));
}

// Count only this account's email membership, using the installed ORM metadata.
// No global Email-count delta: unrelated concurrent imports must not be counted.
function accountEmailCounter(EntityManager $orm, Metadata $metadata, $account): Closure
{
    $links = (array) $metadata->get(['entityDefs', 'Email', 'links']);
    foreach ($links as $name => $definition) {
        $definition = (array) $definition;
        if (($definition['entity'] ?? null) === 'InboundEmail' && ($definition['type'] ?? null) === 'belongsTo') {
            return fn (): int => $orm->getRDBRepository('Email')->where([$name . 'Id' => $account->getId()])->count();
        }
    }
    $links = (array) $metadata->get(['entityDefs', 'InboundEmail', 'links']);
    foreach ($links as $name => $definition) {
        $definition = (array) $definition;
        if (($definition['entity'] ?? null) === 'Email' && in_array($definition['type'] ?? null, ['hasMany', 'manyMany'], true)) {
            return fn (): int => $orm->getRDBRepository('InboundEmail')->getRelation($account, $name)->count();
        }
    }
    throw new RuntimeException('Account Email relation unavailable');
}

$stage = 'bootstrap';
try {
    chdir('/var/www/html');
    require '/var/www/html/bootstrap.php';
    $application = new Application();
    $container = $application->getContainer();
    $container->getByClass(ApplicationUser::class)->setupSystemUser();
    $orm = $container->getByClass(EntityManager::class);
    $crypt = $application->getInjectableFactory()->create(Crypt::class);
    $service = $application->getInjectableFactory()->create(Service::class);
    if (!$skipTest) {
        $stage = 'IMAP connection/folders';
        $params = storageParams($imapHost, $imapPort, $email, $password);
        $service->testConnection($params);
        $folders = folderNames($service->getFolderList($params));
        if (!in_array('INBOX', $folders, true)) {
            fail('IMAP folder check failed: INBOX missing. No configuration saved.', 1);
        }
        $excluded = array_values(array_filter($folders, fn (string $name): bool => $name !== 'INBOX'));
        echo "IMAP 连接成功；" . ($testOnly ? '计划监控：INBOX' : '已核对监控范围：INBOX') . PHP_EOL;
        // JSON escapes control characters in untrusted folder names.
        echo '已自动排除的非 INBOX 文件夹数量：' . count($excluded) . '；示例：' .
            json_encode(array_slice($excluded, 0, 8), JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE) . PHP_EOL;
        $stage = 'SMTP';
        testSmtp($smtpHost, $smtpPort, $email, $password);
        echo 'SMTP TLS / EHLO / AUTH LOGIN (235) / QUIT 成功；未发送邮件。' . PHP_EOL;
    } else {
        echo 'SKIP-TEST：已跳过网络握手与文件夹核对，仅供测试/离线场景。' . PHP_EOL;
    }
    if ($testOnly) {
        echo 'TEST-ONLY：连通性与 INBOX 核对完成，未写库或修改系统配置。' . PHP_EOL;
        exit(0);
    }

    $stage = 'account/team preflight';
    $repository = $orm->getRDBRepository('InboundEmail');
    $account = $repository->where(['emailAddress' => $email, 'deleted' => false])->findOne();
    $isNew = $account === null;
    $account ??= $repository->getNew();
    $admin = $orm->getRDBRepository('User')->where(['userName' => 'admin', 'deleted' => false])->findOne();
    if (!$admin) {
        fail('Admin user missing. No configuration saved.', 1);
    }
    $counter = $fetchNow ? accountEmailCounter($orm, $container->getByClass(Metadata::class), $account) : null;
    $stage = 'account/team save';
    $teamRepository = $orm->getRDBRepository('Team');
    $team = $teamRepository->where(['name' => 'PR 团队', 'deleted' => false])->findOne();
    if (!$team) {
        $team = $teamRepository->getNew();
        $team->set('name', 'PR 团队');
        $orm->saveEntity($team);
    }
    $teamRepository->getRelation($team, 'users')->relate($admin);
    $account->set([
        'emailAddress' => $email, 'status' => 'Active', 'useImap' => true,
        'host' => $imapHost, 'port' => $imapPort, 'security' => 'SSL', 'username' => $email,
        // ORM bypasses Record input filtering; encrypt exactly once.
        'password' => $crypt->encrypt($password), 'fromName' => $sender,
        'useSmtp' => true, 'smtpHost' => $smtpHost, 'smtpPort' => $smtpPort,
        'smtpSecurity' => 'SSL', 'smtpAuth' => true, 'smtpAuthMechanism' => 'login',
        'smtpUsername' => $email, 'smtpPassword' => $crypt->encrypt($password),
        'teamId' => $team->getId(), 'addAllTeamUsers' => true, 'smtpIsShared' => true,
        'monitoredFolders' => ['INBOX'],
    ]);
    if ($isNew) {
        $account->set([
            'name' => 'Zoho PR — ' . $email, 'fetchSince' => $fetchSince,
            'keepFetchedEmailsUnread' => true, 'storeSentEmails' => false,
            'createCase' => false, 'reply' => false,
        ]);
    } elseif ($explicitSince && $updateSince) {
        $account->set('fetchSince', $fetchSince);
    }
    // Never set/reset fetchData: changing fetchSince alone does not rewind existing cursors.
    $orm->saveEntity($account);
    $repository->getRelation($account, 'teams')->relate($team);

    $stage = 'system SMTP save';
    $writer = $application->getInjectableFactory()->create(ConfigWriter::class);
    foreach ([
        'smtpServer' => $smtpHost, 'smtpPort' => $smtpPort, 'smtpSecurity' => 'SSL',
        'smtpAuth' => true, 'smtpAuthMechanism' => 'login', 'smtpUsername' => $email,
        'smtpPassword' => $crypt->encrypt($password), 'outboundEmailFromAddress' => $email,
        'outboundEmailFromName' => $sender, 'outboundEmailIsShared' => true,
    ] as $key => $value) {
        $writer->set($key, $value);
    }
    $writer->save();
    echo ($isNew ? 'CREATED' : 'UPDATED') . ': Zoho Group Email Account / system SMTP configured.' . PHP_EOL;
    echo '已监控：INBOX；PR 团队已关联 admin，共享收件箱/发件箱已启用。' . PHP_EOL;
    echo 'Fetch Since: ' . (string) $account->get('fetchSince') . '；既有 fetchData 游标保持不变。' . PHP_EOL;
    if (!$isNew && $explicitSince && !$updateSince) {
        echo '已有账户日期未更新：显式日期/天数必须配合 --update-fetch-since。' . PHP_EOL;
    }
    if ($fetchNow) {
        $stage = 'fetch/count';
        $before = $counter();
        $service->fetch($account->getId());
        $after = $counter();
        echo '本轮新拉取邮件数（该账户关联 Email 净增）：' . max(0, $after - $before) . PHP_EOL;
    }
} catch (Throwable $e) {
    // Stage is controlled locally. Never disclose exception messages/classes or credentials.
    fail('Zoho operation failed at stage: ' . $stage . '. Configuration may be partial after save; fetch may be partial after fetch starts. Check EspoCRM logs securely.', 1);
}
