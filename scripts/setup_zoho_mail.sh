#!/usr/bin/env bash
# Run directly from a local bash/zsh terminal. Never source this file.
set +x
set -euo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd -- "$script_dir/.."

cleanup() {
    unset ZOHO_PASSWORD
    docker compose exec -T espocrm rm -f /tmp/configure_zoho_mail.php >/dev/null 2>&1 || true
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

if [[ ! -t 0 ]]; then
    printf '请在本地交互式终端直接运行 ./scripts/setup_zoho_mail.sh\n' >&2
    exit 2
fi

prompt_default() {
    local variable="$1" label="$2" default="$3" value
    printf '%s [%s]: ' "$label" "$default"
    IFS= read -r value
    printf -v "$variable" '%s' "${value:-$default}"
    export "$variable"
}
prompt_default ZOHO_EMAIL 'Zoho 邮箱' 'pr@yourdomain.com'
prompt_default ZOHO_SENDER_NAME '发件显示名' 'PR Team'
while true; do
    prompt_default ZOHO_FETCH_DAYS '补抓最近几天 INBOX（0-14）' '5'
    if [[ "$ZOHO_FETCH_DAYS" =~ ^([0-9]|1[0-4])$ ]]; then
        break
    fi
    printf '请输入 0 到 14 的整数。\n' >&2
done
prompt_default ZOHO_IMAP_HOST 'IMAP 主机:端口' 'imappro.zoho.com:993'
prompt_default ZOHO_SMTP_HOST 'SMTP 主机:端口' 'smtppro.zoho.com:465'
# Do not inherit a hidden date override from a previous terminal session.
unset ZOHO_FETCH_SINCE
printf '密码 / 应用专用密码（隐藏输入）: '
IFS= read -r -s ZOHO_PASSWORD
printf '\n'
if [[ -z "$ZOHO_PASSWORD" ]]; then
    printf '密码不能为空。\n' >&2
    exit 2
fi
export ZOHO_PASSWORD

run_configure() {
    # Pass variable names only: no credential values in shell history or argv.
    docker compose exec -T \
        -e ZOHO_EMAIL -e ZOHO_PASSWORD -e ZOHO_SENDER_NAME \
        -e ZOHO_FETCH_DAYS -e ZOHO_IMAP_HOST -e ZOHO_SMTP_HOST \
        espocrm php /tmp/configure_zoho_mail.php "$@"
}

docker compose cp scripts/configure_zoho_mail.php espocrm:/tmp/configure_zoho_mail.php
run_configure
printf '已有账户默认保留 Fetch Since 和游标；补抓天数仅用于新账户。\n'
printf '是否立即执行一次 INBOX 抓取？[y/N]: '
IFS= read -r answer
case "$answer" in
    y|Y|yes|YES|Yes|是)
        run_configure --fetch-now
        ;;
    *)
        printf '配置完成；未立即抓取，请确认 Check Group Email Accounts 定时任务正常运行。\n'
        ;;
esac
