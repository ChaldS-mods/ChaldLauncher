#!/usr/bin/env node
/**
 * Collect CloudTips donations into docs/supporters.json for the public supporters page.
 *
 * Tokens are read from cloudtips.local.json (git-ignored) or from
 * CLOUDTIPS_ACCESS_TOKEN / CLOUDTIPS_REFRESH_TOKEN / CLOUDTIPS_EXPIRES_AT.
 * Refresh tokens are one-time: new tokens are saved back to the config file.
 */
import { readFile, writeFile, chmod } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG_PATH = path.resolve(ROOT, process.env.CLOUDTIPS_CONFIG || 'cloudtips.local.json');
const OUTPUT_PATH = path.join(ROOT, 'docs', 'supporters.json');
const HTML_PATH = path.join(ROOT, 'docs', 'supporters.html');

const IDENTITY_TOKEN_URL = 'https://identity.cloudtips.ru/connect/token';
const API_TIMELINE_URL = 'https://api.cloudtips.ru/api/timeline';
const PAGE_SIZE = 50;
const MAX_PAGES = 200;
const REFRESH_BUFFER_SECONDS = 120;

const API_HEADERS = {
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'ru-RU,ru;q=0.9',
  Origin: 'https://lk.cloudtips.ru',
  Referer: 'https://lk.cloudtips.ru/',
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
};

async function readConfig() {
  try {
    return JSON.parse(await readFile(CONFIG_PATH, 'utf8'));
  } catch (err) {
    if (err?.code === 'ENOENT') return {};
    throw new Error(`Не удалось прочитать ${path.basename(CONFIG_PATH)}: ${err.message}`);
  }
}

function pick(...values) {
  for (const value of values) {
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function loadCredentials(cfg) {
  const accessToken = pick(
    process.env.CLOUDTIPS_ACCESS_TOKEN,
    cfg.accessToken,
    cfg.cloudtips_token,
    cfg.access_token,
  );
  const refreshToken = pick(
    process.env.CLOUDTIPS_REFRESH_TOKEN,
    cfg.refreshToken,
    cfg.cloudtips_refresh_token,
    cfg.refresh_token,
  );
  const expiresAt = Number(pick(
    process.env.CLOUDTIPS_EXPIRES_AT,
    cfg.expiresAt,
    cfg.cloudtips_expires_at,
    cfg.expires_at,
    0,
  ));

  if (!accessToken || !refreshToken) {
    throw new Error(
      'Нет токенов CloudTips. Положите accessToken/refreshToken/expiresAt в cloudtips.local.json '
      + 'или задайте CLOUDTIPS_ACCESS_TOKEN, CLOUDTIPS_REFRESH_TOKEN и CLOUDTIPS_EXPIRES_AT.',
    );
  }
  return { accessToken, refreshToken, expiresAt: Number.isFinite(expiresAt) ? expiresAt : 0 };
}

async function saveCredentials(cfg, tokens) {
  const next = {
    ...cfg,
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    expiresAt: tokens.expiresAt,
  };
  await writeFile(CONFIG_PATH, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  await chmod(CONFIG_PATH, 0o600);
  console.log('Токены CloudTips обновлены и сохранены локально (в репозиторий не попадут).');
}

async function refreshTokens(tokens, cfg) {
  const response = await fetch(IDENTITY_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: tokens.refreshToken,
      client_id: 'MobilePhone',
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 500);
    throw new Error(`Не удалось обновить токен CloudTips (HTTP ${response.status}): ${detail}`);
  }
  const data = await response.json();
  const next = {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Math.floor(Date.now() / 1000) + Number(data.expires_in || 0),
  };
  if (!next.accessToken || !next.refreshToken) throw new Error('CloudTips вернул пустые токены');
  Object.assign(tokens, next);
  await saveCredentials(cfg, tokens);
  return next.accessToken;
}

async function ensureToken(tokens, cfg) {
  if (tokens.expiresAt - REFRESH_BUFFER_SECONDS > Math.floor(Date.now() / 1000)) return tokens.accessToken;
  return refreshTokens(tokens, cfg);
}

function parseDate(raw) {
  const value = String(raw || '').trim();
  if (!value) return null;
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value);
  const date = new Date(hasZone ? value : `${value.replace(' ', 'T')}+03:00`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function toPublicDonation(item, includeAnonymous) {
  if (item?.operationType && item.operationType !== 'Transaction') return null;
  const amount = Number(item?.paymentAmount);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const date = parseDate(item?.createdDate);
  if (!date) return null;

  const name = String(item?.payerName || '').trim().slice(0, 80) || 'Аноним';
  if (!includeAnonymous && name === 'Аноним') return null;

  return {
    name,
    amount: Math.round(amount * 100) / 100,
    date,
  };
}

async function fetchTimeline(tokens, cfg, params, allowRefresh = true) {
  const response = await fetch(
    `${API_TIMELINE_URL}?${new URLSearchParams(params)}`,
    {
      headers: {
        ...API_HEADERS,
        Authorization: `Bearer ${tokens.accessToken}`,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(15000),
    },
  );

  if (response.status === 401 && allowRefresh) {
    await refreshTokens(tokens, cfg);
    return fetchTimeline(tokens, cfg, params, false);
  }
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 500);
    throw new Error(`CloudTips API вернул HTTP ${response.status}: ${detail}`);
  }
  return response.json();
}

async function main() {
  const cfg = await readConfig();
  const tokens = loadCredentials(cfg);
  await ensureToken(tokens, cfg);

  const sinceRaw = pick(
    process.env.CLOUDTIPS_SINCE,
    cfg.since,
    cfg.dateFrom,
    '2020-01-01T00:00:00+03:00',
  );
  const untilRaw = pick(process.env.CLOUDTIPS_UNTIL, cfg.until, cfg.dateTo, new Date().toISOString());
  const includeAnonymous = pick(
    process.env.CLOUDTIPS_INCLUDE_ANONYMOUS,
    cfg.includeAnonymous,
    true,
  ) !== false && process.env.CLOUDTIPS_INCLUDE_ANONYMOUS !== 'false';

  const since = new Date(sinceRaw);
  if (Number.isNaN(since.getTime())) throw new Error(`Некорректная дата CLOUDTIPS_SINCE: ${sinceRaw}`);

  const donations = [];
  const seen = new Set();
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const payload = await fetchTimeline(tokens, cfg, {
      page: String(page),
      limit: String(PAGE_SIZE),
      dateFrom: sinceRaw,
      dateTo: untilRaw,
    });
    const items = payload?.data?.items;
    if (!Array.isArray(items)) throw new Error('CloudTips вернул неожиданный формат /timeline');
    for (const item of items) {
      const key = item?.transactionId ?? `${item?.createdDate}|${item?.payerName}|${item?.paymentAmount}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const donation = toPublicDonation(item, includeAnonymous);
      if (donation) donations.push(donation);
    }
    if (items.length < PAGE_SIZE) break;
  }

  donations.sort((a, b) => new Date(b.date) - new Date(a.date));
  const totalAmount = donations.reduce((sum, d) => sum + d.amount, 0);
  const output = {
    updatedAt: new Date().toISOString(),
    count: donations.length,
    totalAmount: Math.round(totalAmount * 100) / 100,
    supporters: donations,
  };
  await writeFile(OUTPUT_PATH, `${JSON.stringify(output, null, 2)}\n`, 'utf8');

  // Keep a copy in the HTML too, so the page works even from file:// where fetch is blocked.
  const snapshot = JSON.stringify(output).replace(/</g, '\\u003c');
  const block = `<!--supporters:start--><script id="supporters-data" type="application/json">${snapshot}</script><!--supporters:end-->`;
  const html = await readFile(HTML_PATH, 'utf8');
  const nextHtml = html.replace(/<!--supporters:start-->[\s\S]*?<!--supporters:end-->/, () => block);
  if (nextHtml === html) throw new Error('Не найдены маркеры supporters:start/end в docs/supporters.html');
  await writeFile(HTML_PATH, nextHtml, 'utf8');

  console.log(`Готово: ${donations.length} донатов на ${output.totalAmount} ₽ → docs/supporters.json и docs/supporters.html`);
}

main().catch((err) => {
  console.error(`Ошибка: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
