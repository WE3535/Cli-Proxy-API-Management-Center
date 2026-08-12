import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { copyToClipboard } from '@/utils/clipboard';
import { useNotificationStore } from '@/stores';
import styles from './CodexCommandsPage.module.scss';

type CodexMode = 'cpa' | 'account';

const shellQuote = (value: string) => `'${value.replace(/'/g, "'\\''")}'`;

const buildCommand = ({
  mode,
  model,
  provider,
  displayName,
  baseUrl,
  token,
  syncDesktop,
  restartCodex,
}: {
  mode: CodexMode;
  model: string;
  provider: string;
  displayName: string;
  baseUrl: string;
  token: string;
  syncDesktop: boolean;
  restartCodex: boolean;
}) => {
  const stamp = '$(date +%Y%m%d%H%M%S)';
  const accountBackup = '$HOME/.codex/config.toml.cpa-helper-account';
  const configPath = '$HOME/.codex/config.toml';
  const configBackup = `${configPath}.bak-cpa-helper-${stamp}`;
  const tmpTail = `${configPath}.cpa-helper-tail-${stamp}`;
  const tool = '$HOME/.codex/tools/codex-session-cloner';
  const toolRoot = '$HOME/.codex/tools';
  const sessionBackups = '$HOME/.codex/session-backups';
  const safeModel = shellQuote(model.trim() || 'gpt-5.5');
  const safeProvider = shellQuote(provider.trim() || 'cpa');
  const safeDisplayName = shellQuote(displayName.trim() || 'CPA API');
  const safeBaseUrl = shellQuote(baseUrl.trim() || 'PASTE_CPA_BASE_URL_HERE');
  const safeToken = shellQuote(token.trim() || 'PASTE_CPA_API_TOKEN_HERE');

  const lines = [
    '#!/bin/zsh',
    'set -u',
    'mkdir -p "$HOME/.codex"',
    `CONFIG_PATH=${configPath}`,
    `STAMP=${stamp}`,
    `ACCOUNT_BACKUP=${accountBackup}`,
    `TMP_TAIL=${tmpTail}`,
    `TOOL=${tool}`,
    `TOOL_ROOT=${toolRoot}`,
    `SESSION_BACKUPS=${sessionBackups}`,
    `CPA_MODEL=${safeModel}`,
    `CPA_PROVIDER=${safeProvider}`,
    `CPA_NAME=${safeDisplayName}`,
    `CPA_BASE_URL=${safeBaseUrl}`,
    `CPA_TOKEN=${safeToken}`,
    '',
    'is_cpa_config() {',
    '  [ -f "$CONFIG_PATH" ] && LC_ALL=C grep -aEq \'^[[:space:]]*model_provider[[:space:]]*=[[:space:]]*"cpa"\' "$CONFIG_PATH"',
    '}',
    '',
    'strip_cpa_overrides() {',
    '  if [ -f "$CONFIG_PATH" ]; then',
    '    awk \'BEGIN{in_table=0; skip=0} /^[[:space:]]*\\[[^]]+\\][[:space:]]*$/ {section=$0; gsub(/^[[:space:]]+|[[:space:]]+$/, "", section); skip=(section=="[model_providers.cpa]" || section=="[profiles.cpa]"); in_table=1; if(skip) next} skip {next} !in_table && /^[[:space:]]*(model|model_provider|openai_base_url|profile)[[:space:]]*=/ {next} {print}\' "$CONFIG_PATH" > "$TMP_TAIL"',
    '  else',
    '    : > "$TMP_TAIL"',
    '  fi',
    '}',
    '',
  ];

  if (mode === 'cpa') {
    lines.push(
      'if [ "$CPA_BASE_URL" = "PASTE_CPA_BASE_URL_HERE" ]; then',
      '  echo "请先把 CPA_BASE_URL 替换为实际的 CPA API 地址。"',
      '  exit 1',
      'fi',
      '',
      'if [ -f "$CONFIG_PATH" ] && ! is_cpa_config; then',
      '  cp "$CONFIG_PATH" "$ACCOUNT_BACKUP"',
      '  echo "已保存账号/插件模式配置：$ACCOUNT_BACKUP"',
      'fi',
      '[ -f "$CONFIG_PATH" ] && cp "$CONFIG_PATH" ' + configBackup,
      'strip_cpa_overrides',
      'cat > "$CONFIG_PATH" <<EOF',
      'model = "$CPA_MODEL"',
      'model_provider = "cpa"',
      '',
      '[model_providers.cpa]',
      'name = "$CPA_NAME"',
      'base_url = "$CPA_BASE_URL"',
      'experimental_bearer_token = "$CPA_TOKEN"',
      'wire_api = "responses"',
      'EOF',
      'if [ -s "$TMP_TAIL" ]; then cat "$TMP_TAIL" >> "$CONFIG_PATH"; fi',
      'rm -f "$TMP_TAIL"',
      '',
      'echo "已切换到 CPA API 模式；原配置已备份，插件/MCP 配置保留。"',
    );
  } else {
    lines.push(
      '[ -f "$CONFIG_PATH" ] && cp "$CONFIG_PATH" ' + configBackup,
      'if [ -f "$ACCOUNT_BACKUP" ]; then',
      '  cp "$ACCOUNT_BACKUP" "$CONFIG_PATH"',
      '  echo "已恢复账号/插件模式配置：$ACCOUNT_BACKUP"',
      'else',
      '  strip_cpa_overrides',
      '  mv "$TMP_TAIL" "$CONFIG_PATH"',
      '  echo "未找到账号模式快照；已仅移除 CPA provider 覆盖，其他配置保留。"',
      'fi',
      '',
      'echo "已退出 CPA API 模式；Codex 将继续使用账号登录。"',
    );
  }

  if (syncDesktop) {
    lines.push(
      '',
      'mkdir -p "$TOOL_ROOT" "$SESSION_BACKUPS"',
      'TOOL_RUN="$TOOL"',
      'TEMP_TOOL=""',
      'if [ ! -x "$TOOL/aik" ]; then',
      '  TEMP_TOOL="$(mktemp -d "$TOOL_ROOT/codex-session-cloner-download.XXXXXX")"',
      '  if command -v git >/dev/null 2>&1; then',
      '    git clone --depth=1 https://github.com/goodnightzsj/codex-session-cloner.git "$TEMP_TOOL/repo" >/dev/null 2>&1 || true',
      '  elif command -v curl >/dev/null 2>&1; then',
      '    curl -L --fail https://codeload.github.com/goodnightzsj/codex-session-cloner/zip/refs/heads/main -o "$TEMP_TOOL/repo.zip" >/dev/null 2>&1 || true',
      '    if [ -f "$TEMP_TOOL/repo.zip" ]; then',
      '      if command -v ditto >/dev/null 2>&1; then ditto -x -k "$TEMP_TOOL/repo.zip" "$TEMP_TOOL" >/dev/null 2>&1 || true; elif command -v unzip >/dev/null 2>&1; then unzip -q "$TEMP_TOOL/repo.zip" -d "$TEMP_TOOL" >/dev/null 2>&1 || true; fi',
      '    fi',
      '  fi',
      '  if [ -x "$TEMP_TOOL/repo/aik" ]; then TOOL_RUN="$TEMP_TOOL/repo"; elif [ -x "$TEMP_TOOL/codex-session-cloner-main/aik" ]; then TOOL_RUN="$TEMP_TOOL/codex-session-cloner-main"; fi',
      'fi',
      'if [ -x "$TOOL_RUN/aik" ]; then',
      '  (cd "$SESSION_BACKUPS" && "$TOOL_RUN/aik" codex export-active-desktop-all || true)',
      mode === 'cpa'
        ? '  "$TOOL_RUN/aik" codex clone-provider "$CPA_PROVIDER" || true\n  "$TOOL_RUN/aik" codex repair-desktop "$CPA_PROVIDER" || true'
        : '  "$TOOL_RUN/aik" codex dedupe-clones "$CPA_PROVIDER" || true\n  "$TOOL_RUN/aik" codex repair-desktop openai || true',
      'else',
      '  echo "未能取得 codex-session-cloner；配置切换已完成，跳过本地对话整理。"',
      'fi',
      'if [ -n "$TEMP_TOOL" ]; then rm -rf "$TEMP_TOOL"; fi',
    );
  }

  if (restartCodex) {
    lines.push(
      '',
      'osascript -e \'quit app "Codex"\' >/dev/null 2>&1 || true',
      'nohup sh -c \'sleep 2; open -a "Codex"\' >/dev/null 2>&1 &',
    );
  }

  return lines.join('\n');
};

export function CodexCommandsPage() {
  const { t } = useTranslation();
  const { showNotification } = useNotificationStore();
  const [mode, setMode] = useState<CodexMode>('cpa');
  const [model, setModel] = useState('gpt-5.5');
  const [provider, setProvider] = useState('cpa');
  const [displayName, setDisplayName] = useState('CPA API');
  const [baseUrl, setBaseUrl] = useState('');
  const [token, setToken] = useState('');
  const [syncDesktop, setSyncDesktop] = useState(true);
  const [restartCodex, setRestartCodex] = useState(true);

  const command = useMemo(
    () =>
      buildCommand({
        mode,
        model,
        provider,
        displayName,
        baseUrl,
        token,
        syncDesktop,
        restartCodex,
      }),
    [mode, model, provider, displayName, baseUrl, token, syncDesktop, restartCodex]
  );

  const handleCopy = async () => {
    const copied = await copyToClipboard(command);
    showNotification(
      copied
        ? t('codex_commands.copy_success', { defaultValue: '命令已复制到剪贴板' })
        : t('codex_commands.copy_failed', { defaultValue: '复制失败，请手动复制命令' }),
      copied ? 'success' : 'error'
    );
  };

  return (
    <div className={styles.container}>
      <section className={styles.hero}>
        <div>
          <div className={styles.eyebrow}>
            {t('codex_commands.eyebrow', { defaultValue: 'MAC · CODEX DESKTOP' })}
          </div>
          <h1 className={styles.pageTitle}>
            {t('codex_commands.title', { defaultValue: 'Codex 模式命令' })}
          </h1>
          <p className={styles.description}>
            {t('codex_commands.description', {
              defaultValue:
                '生成可复制到本机终端的一键命令，在 CPA API 模式与账号/插件模式之间切换，并按全部活跃 Desktop 会话同步，不绑定某一个固定会话 ID。',
            })}
          </p>
        </div>
        <div className={styles.scopeBadge}>
          <span className={styles.scopeDot} />
          {t('codex_commands.local_only', { defaultValue: '仅生成本机命令' })}
        </div>
      </section>

      <div className={styles.modeSwitch} role="tablist" aria-label="Codex mode">
        <button
          type="button"
          className={`${styles.modeTab} ${mode === 'cpa' ? styles.modeTabActive : ''}`}
          onClick={() => setMode('cpa')}
          role="tab"
          aria-selected={mode === 'cpa'}
        >
          <span className={styles.modeKicker}>01</span>
          <span>{t('codex_commands.cpa_mode', { defaultValue: 'CPA API 模式' })}</span>
        </button>
        <button
          type="button"
          className={`${styles.modeTab} ${mode === 'account' ? styles.modeTabActive : ''}`}
          onClick={() => setMode('account')}
          role="tab"
          aria-selected={mode === 'account'}
        >
          <span className={styles.modeKicker}>02</span>
          <span>{t('codex_commands.account_mode', { defaultValue: '账号 / 插件模式' })}</span>
        </button>
      </div>

      <div className={styles.grid}>
        <Card
          title={t('codex_commands.settings_title', { defaultValue: '模式参数' })}
          extra={
            <span className={styles.modePill}>
              {mode === 'cpa'
                ? t('codex_commands.cpa_mode_short', { defaultValue: 'CPA API' })
                : t('codex_commands.account_mode_short', { defaultValue: '账号登录' })}
            </span>
          }
          className={styles.settingsCard}
        >
          {mode === 'cpa' ? (
            <div className={styles.formGrid}>
              <Input
                label={t('codex_commands.model_label', { defaultValue: '模型' })}
                value={model}
                onChange={(event) => setModel(event.target.value)}
                placeholder="gpt-5.5"
              />
              <Input
                label={t('codex_commands.provider_label', { defaultValue: 'Provider ID' })}
                hint={t('codex_commands.provider_hint', { defaultValue: '必须与 model_provider 和 clone-provider 参数一致。' })}
                value={provider}
                onChange={(event) => setProvider(event.target.value)}
                placeholder="cpa"
              />
              <Input
                label={t('codex_commands.name_label', { defaultValue: '显示名称' })}
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                placeholder="CPA API"
              />
              <Input
                label={t('codex_commands.base_url_label', { defaultValue: 'CPA API Base URL' })}
                hint={t('codex_commands.base_url_hint', { defaultValue: '例如 https://your-cpa-host/v1；不会自动使用 2H8G 的地址。' })}
                value={baseUrl}
                onChange={(event) => setBaseUrl(event.target.value)}
                placeholder="https://your-cpa-host/v1"
                type="url"
              />
              <Input
                label={t('codex_commands.token_label', { defaultValue: 'CPA API Token' })}
                hint={t('codex_commands.token_hint', { defaultValue: '只在本页内存中生成命令，不上传、不保存。' })}
                value={token}
                onChange={(event) => setToken(event.target.value)}
                placeholder="sk-..."
                type="password"
                autoComplete="off"
              />
            </div>
          ) : (
            <div className={styles.accountNotice}>
              <div className={styles.noticeMark}>↩</div>
              <div>
                <div className={styles.noticeTitle}>
                  {t('codex_commands.account_restore_title', { defaultValue: '恢复账号登录配置' })}
                </div>
                <p>
                  {t('codex_commands.account_restore_description', {
                    defaultValue:
                      '命令会优先恢复 CPA 模式前保存的账号/插件配置；如果没有快照，只移除 CPA provider 覆盖，保留其他配置。',
                  })}
                </p>
              </div>
            </div>
          )}

          <div className={styles.options}>
            <label className={styles.checkRow}>
              <input
                type="checkbox"
                checked={syncDesktop}
                onChange={(event) => setSyncDesktop(event.target.checked)}
              />
              <span>
                <strong>{t('codex_commands.sync_label', { defaultValue: '同步全部活跃 Desktop 对话' })}</strong>
                <small>{t('codex_commands.sync_hint', { defaultValue: '导出备份后批量整理，不写死或要求输入某个会话 ID。' })}</small>
              </span>
            </label>
            <label className={styles.checkRow}>
              <input
                type="checkbox"
                checked={restartCodex}
                onChange={(event) => setRestartCodex(event.target.checked)}
              />
              <span>
                <strong>{t('codex_commands.restart_label', { defaultValue: '切换后重启 Codex' })}</strong>
                <small>{t('codex_commands.restart_hint', { defaultValue: '退出当前桌面进程，等待 2 秒后重新打开。' })}</small>
              </span>
            </label>
          </div>
        </Card>

        <Card
          title={t('codex_commands.command_title', { defaultValue: '终端命令' })}
          extra={<span className={styles.shellBadge}>zsh</span>}
          className={styles.commandCard}
        >
          <div className={styles.commandIntro}>
            <span className={styles.commandNumber}>{mode === 'cpa' ? 'A' : 'B'}</span>
            <p>
              {mode === 'cpa'
                ? t('codex_commands.cpa_command_intro', { defaultValue: '切换 provider，保留插件/MCP，批量同步活跃 Desktop 会话。' })
                : t('codex_commands.account_command_intro', { defaultValue: '恢复账号 provider，清理 CPA 克隆关系，再整理 Desktop 可见性。' })}
            </p>
          </div>
          <textarea className={styles.commandBox} value={command} readOnly spellCheck={false} />
          <div className={styles.commandFooter}>
            <span>
              {t('codex_commands.no_fixed_id', { defaultValue: '✓ 不包含固定会话 ID' })}
            </span>
            <Button onClick={() => void handleCopy()}>{t('codex_commands.copy_button', { defaultValue: '复制命令' })}</Button>
          </div>
        </Card>
      </div>

      <div className={styles.warning}>
        <span className={styles.warningIcon}>!</span>
        <p>
          {t('codex_commands.warning', {
            defaultValue:
              '执行前请退出 Codex 中正在编辑的会话。命令会在 ~/.codex 下创建带时间戳的配置备份和会话备份；不要把 Token 提交到仓库或发送给他人。',
          })}
        </p>
      </div>
    </div>
  );
}
