import { safeArticleUrl } from './auto-summary.js';
import { metadata, sameArticle, trustedTitle } from './metadata.js';
import { readLimitedText } from './reading.js';
import { archiveTodayHost, isManagedRedirect, REDIRECT_TITLE_KEY } from './redirect.js';

export async function fetchRedirectTitle(target, original, transport=fetch) {
  const safe = safeArticleUrl(target);
  if (!safe) return '';
  const start = new URL(safe);
  const archiveToday = archiveTodayHost.test(start.hostname);
  const archive = archiveToday || start.hostname === 'web.archive.org';
  const canFetch = url => !archiveToday || !/^\/(?:submit|wip)(?:\/|$)/i.test(url.pathname);
  const signal = AbortSignal.timeout(4500);
  let url = start;
  for (let attempt = 0; attempt < 3 && canFetch(url); attempt++) {
    const response = await transport(url.href, {redirect:'manual', signal, headers:{Accept:'text/html'}});
    if ([301,302,303,307,308].includes(response.status)) {
      await response.body?.cancel();
      const location = response.headers.get('location');
      if (!location) return '';
      const next = new URL(location, url);
      if (next.origin !== start.origin || !safeArticleUrl(next.href) || next.href === url.href) return '';
      url = next;
      continue;
    }
    if (!response.ok || !/^(?:text\/html|application\/xhtml\+xml)\b/i.test(response.headers.get('content-type') || '')) {
      await response.body?.cancel();
      return '';
    }
    const html = await readLimitedText(response, 512000);
    if (!html) return '';
    const {title, originalUrl} = metadata(html);
    // A real short Chinese title need not have five code units.
    const shortCjk=/^[\p{Script=Han}\p{P} ]{2,4}$/u.test(title);
    if ((!trustedTitle(title)&&!shortCjk) || /^(?:(?:attention required|captcha|security check|verify (?:that )?you are human|robot check)\b|保存網頁|請稍等|安全驗證|环境异常|環境異常|微信公众平台|微信公眾平台)/i.test(title) ||
        archive && /^(?:wayback machine|internet archive|archive\.\w+|webpage archive)$/i.test(title)) return '';
    if (originalUrl) {
      const canonical = new URL(originalUrl, url).href;
      if (!sameArticle(url.href, canonical) && !(archive && sameArticle(original, canonical))) return '';
    }
    return title;
  }
  return '';
}

// Cache by destination so a concurrent edit can never display the old URL's title.
// An empty value records a recent lookup with no usable result.
export async function cacheRedirectTitle(db, item, transport = fetch) {
  if (!item?.redirect_url || item.redirect_title || isManagedRedirect(item.url,item.redirect_url)) return false;
  const key = REDIRECT_TITLE_KEY + item.redirect_url;
  const now = new Date();
  const retryBefore = new Date(now.getTime() - 7 * 86400000).toISOString();
  const cached = await db.prepare('SELECT value,updated_at FROM bookmark_settings WHERE key=?').bind(key).first();
  if (cached && (cached.value || cached.updated_at >= retryBefore)) return false;
  let title = '';
  try { title = await fetchRedirectTitle(item.redirect_url, item.url, transport); } catch {}
  const saved = await db.prepare(`INSERT INTO bookmark_settings(key,value,updated_at) VALUES(?,?,?)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at
    WHERE bookmark_settings.value='' AND (excluded.value<>'' OR bookmark_settings.updated_at<?)`)
    .bind(key,title,now.toISOString(),retryBefore).run();
  return !!title && !!saved.meta.changes;
}

export async function backfillRedirectTitles(db) {
  const rows = await db.prepare(`SELECT b.url,b.redirect_url
    FROM bookmarks b LEFT JOIN bookmark_settings s ON s.key=?||b.redirect_url
    WHERE b.redirect_url IS NOT NULL AND b.stage>=3
      AND (s.key IS NULL OR (s.value='' AND s.updated_at<strftime('%Y-%m-%dT%H:%M:%fZ','now','-7 days')))
    ORDER BY s.updated_at
    LIMIT 8`).bind(REDIRECT_TITLE_KEY).all();
  const results = await Promise.all(rows.results.map(item => cacheRedirectTitle(db, item)));
  return results.some(Boolean);
}
