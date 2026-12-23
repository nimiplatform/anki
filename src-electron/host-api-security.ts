import { randomBytes, timingSafeEqual } from 'node:crypto';

export const NIMI_ANKI_HOST_KEY_HEADER = 'x-nimi-anki-host-key';
export const NIMI_ANKI_HOST_KEY_META_NAME = 'nimi-anki-host-key';

export function generateNimiAnkiHostKey(): string {
  return randomBytes(32).toString('hex');
}

export function injectHostKeyMetaIntoHtml(html: string, hostKey: string): string {
  const safeKey = hostKey.replace(/[^a-f0-9]/giu, '');
  const metaTag = `<meta name="${NIMI_ANKI_HOST_KEY_META_NAME}" content="${safeKey}" />`;
  const existingMetaPattern = new RegExp(
    `<meta\\s+name=["']${NIMI_ANKI_HOST_KEY_META_NAME}["'][^>]*>`,
    'iu',
  );
  if (existingMetaPattern.test(html)) {
    return html.replace(existingMetaPattern, metaTag);
  }
  if (/<head(?:\s[^>]*)?>/iu.test(html)) {
    return html.replace(/<head(?:\s[^>]*)?>/iu, (match) => `${match}\n    ${metaTag}`);
  }
  return `${metaTag}\n${html}`;
}

function timingSafeEqualsUtf8(left: string, right: string): boolean {
  const leftBuf = Buffer.from(left, 'utf8');
  const rightBuf = Buffer.from(right, 'utf8');
  if (leftBuf.length !== rightBuf.length || leftBuf.length === 0) {
    return false;
  }
  return timingSafeEqual(leftBuf, rightBuf);
}

export function isAuthorizedNimiAnkiApiRequest(
  request: Request,
  rendererOrigin: string,
  expectedHostKey: string,
): boolean {
  let requestUrl: URL;
  try {
    requestUrl = new URL(request.url);
  } catch {
    return false;
  }

  if (requestUrl.origin !== rendererOrigin) {
    return false;
  }

  const fetchMode = request.headers.get('sec-fetch-mode');
  if (fetchMode && fetchMode.toLowerCase() === 'navigate') {
    return false;
  }

  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite && fetchSite.toLowerCase() !== 'same-origin') {
    return false;
  }

  const origin = request.headers.get('origin');
  if (origin && origin !== rendererOrigin) {
    return false;
  }

  const referer = request.headers.get('referer');
  if (referer) {
    try {
      if (new URL(referer).origin !== rendererOrigin) {
        return false;
      }
    } catch {
      return false;
    }
  }

  const suppliedKey = request.headers.get(NIMI_ANKI_HOST_KEY_HEADER)?.trim() ?? '';
  return timingSafeEqualsUtf8(suppliedKey, expectedHostKey);
}
