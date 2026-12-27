import { TweetData, OgpCardInfo } from '../../../types/index.js';
import { evaluateTweetVision } from '../vision.js';
import { ATTRS, SELECTORS, LOCALE_TEXTS } from './selectors.js';

let fallbackCounter = 0;

const RESERVED_PROFILE_PATHS = new Set([
  'i',
  'home',
  'explore',
  'notifications',
  'messages',
  'search',
  'hashtag',
  'settings',
  'compose',
  'intent',
  'login',
  'signup',
  'tos',
  'privacy',
]);

const STATUS_PATH = /^\/([A-Za-z0-9_]+)\/status\/(\d+)\/?$/;

function matchStatusLink(link: Element): RegExpMatchArray | null {
  const href = link.getAttribute('href');
  if (!href) return null;
  try {
    const url = new URL(href, 'https://x.com');
    return url.protocol === 'https:' && ['x.com', 'twitter.com'].includes(url.hostname)
      ? url.pathname.match(STATUS_PATH)
      : null;
  } catch {
    return null;
  }
}

// The timeline uses a role=article wrapper with a direct overlay permalink.
function getWrapperStatus(wrapper: Element): RegExpMatchArray | null {
  if (!wrapper.matches(SELECTORS.TWEET_WRAPPER)) return null;
  for (const child of wrapper.children) {
    if (!child.matches(SELECTORS.STATUS_LINK)) continue;
    const match = matchStatusLink(child);
    if (match) return match;
  }
  return null;
}

// The focused post on a status page is an article with a self permalink,
// but no role=article wrapper or time element. Match the current route and
// require a link owned by this article, not its embedded quote.
function getDetailStatus(article: Element): RegExpMatchArray | null {
  if (!article.matches('article:not([role="none"])')) return null;
  const current = article.ownerDocument.location?.pathname.match(STATUS_PATH);
  if (!current) return null;
  const statusPath = `/status/${current[2]}`;
  for (const link of article.querySelectorAll(`a[href*="${statusPath}"]`)) {
    if (link.closest('article') !== article) continue;
    const status = matchStatusLink(link);
    if (status && status[2] === current[2] && status[1].toLowerCase() === current[1].toLowerCase()) {
      return status;
    }
  }
  return null;
}

function getOwnStatus(article: Element): RegExpMatchArray | null {
  return getWrapperStatus(article) ?? getDetailStatus(article);
}

/**
 * Determines whether an element is a tweet/post article.
 * Primary: legacy article[data-testid="tweet"].
 * Fallback (new X web UI without data-testid): <article> containing both a status link and a <time> element.
 */
export function isTweetArticle(el: Element): boolean {
  for (let parent = el.parentElement; parent; parent = parent.parentElement) {
    if (parent.matches(SELECTORS.TWEET) || getOwnStatus(parent)) return false;
  }
  if (el.matches(SELECTORS.TWEET)) {
    return true;
  }
  if (el.matches(SELECTORS.TWEET_WRAPPER)) return getWrapperStatus(el) !== null;
  if (el.tagName !== 'ARTICLE' || el.getAttribute('role') === 'none') {
    return false;
  }
  return getDetailStatus(el) !== null || Boolean(el.querySelector(SELECTORS.STATUS_LINK) && el.querySelector(SELECTORS.TIME));
}

/**
 * Finds tweet article elements within root using legacy selector or structural fallback.
 */
export function findTweetArticles(
  root: ParentNode = document,
  options?: { processed?: boolean }
): HTMLElement[] {
  const candidates = `:is(${SELECTORS.TWEET_ARTICLE}, ${SELECTORS.TWEET_WRAPPER})`;
  let selector = candidates;
  if (options?.processed === true) {
    selector = `${candidates}[${ATTRS.PROCESSED}]`;
  } else if (options?.processed === false) {
    selector = `${candidates}:not([${ATTRS.PROCESSED}])`;
  }
  return Array.from(root.querySelectorAll<HTMLElement>(selector)).filter(isTweetArticle);
}

/** Resolve only a known permalink. Never label a quote or a generated ID. */
export function getObservablePostId(article: HTMLElement): string | undefined {
  const ownStatus = getOwnStatus(article);
  if (ownStatus) return ownStatus[2];
  for (const time of article.querySelectorAll(SELECTORS.TIME)) {
    const link = time.closest(SELECTORS.STATUS_LINK);
    if (link?.closest('article') !== article) continue;
    const quoteLink = link.parentElement?.closest('[role="link"]');
    if (quoteLink && article.contains(quoteLink)) continue;
    const match = matchStatusLink(link);
    if (match) return match[2];
  }
  return undefined;
}

/**
 * Extracts status ID from tweet article or generates a unique fallback ID
 */
export function getTweetId(article: HTMLElement): string {
  const ownStatus = getOwnStatus(article);
  if (ownStatus) return ownStatus[2];
  const timeEl = article.querySelector(SELECTORS.TIME);
  const linkEl = timeEl?.closest(SELECTORS.STATUS_LINK) || article.querySelector(SELECTORS.STATUS_LINK);
  const href = linkEl?.getAttribute('href') || '';
  const match = href.match(/\/status\/(\d+)/);
  if (match) {
    return match[1];
  }
  fallbackCounter++;
  return `fallback-${Date.now()}-${fallbackCounter}`;
}

/**
 * Finds the user avatar container element inside a tweet article.
 * Primary: legacy div[data-testid="Tweet-User-Avatar"].
 * Fallback: dedicated avatar wrapper or profile link enclosing a profile_images img.
 */
function hasTextOutsideBadge(element: HTMLElement): boolean {
  const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.textContent?.trim() && !node.parentElement?.closest(SELECTORS.INSPECT_BADGE + ', .jev-scam-candidate')) {
      return true;
    }
  }
  return false;
}

export function findUserAvatar(article: HTMLElement): HTMLElement | null {
  const legacyAvatar = article.querySelector<HTMLElement>(SELECTORS.USER_AVATAR);
  if (legacyAvatar) {
    return legacyAvatar;
  }

  const avatarImg = article.querySelector<HTMLImageElement>(SELECTORS.PROFILE_AVATAR_IMG);
  if (!avatarImg) {
    return null;
  }

  const profileLink = avatarImg.closest<HTMLElement>(SELECTORS.PROFILE_LINK);
  if (profileLink) {
    const parent = profileLink.parentElement;
    if (parent && parent !== article && !hasTextOutsideBadge(parent)) {
      return parent;
    }
    return profileLink;
  }

  const parent = avatarImg.parentElement;
  return parent && parent !== article ? parent : null;
}

/**
 * Finds all content images inside a tweet, excluding user avatar icons and emoji
 */
export function findContentImages(article: HTMLElement): HTMLImageElement[] {
  return Array.from(
    article.querySelectorAll<HTMLImageElement>(SELECTORS.CONTENT_IMAGES)
  ).filter((img) => {
    const isAvatar = Boolean(img.closest(SELECTORS.USER_AVATAR));
    if (isAvatar) return false;
    const src = img.currentSrc || img.src || img.getAttribute('src') || '';
    if (src.includes('pbs.twimg.com/profile_images/') || src.includes('abs.twimg.com/emoji/')) {
      return false;
    }
    return true;
  });
}

function parseProfileHandle(href: string | null): string | null {
  if (!href) return null;
  const match = href.match(/^\/([A-Za-z0-9_]+)\/?$/);
  if (!match) return null;
  const handle = match[1];
  if (RESERVED_PROFILE_PATHS.has(handle.toLowerCase())) return null;
  return handle;
}

function getStatusAuthorHandle(article: HTMLElement): string | null {
  const ownStatus = getOwnStatus(article);
  if (ownStatus) return ownStatus[1];
  const timeEl = article.querySelector(SELECTORS.TIME);
  const linkEl = timeEl?.closest(SELECTORS.STATUS_LINK) || article.querySelector(SELECTORS.STATUS_LINK);
  const href = linkEl?.getAttribute('href') || '';
  const match = href.match(/(?:^|https?:\/\/[^/]+)\/([A-Za-z0-9_]+)\/status\/\d+/);
  if (!match) return null;
  const handle = match[1];
  if (RESERVED_PROFILE_PATHS.has(handle.toLowerCase())) return null;
  return handle;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractAuthor(article: HTMLElement): { authorUsername: string; authorName?: string } {
  // Primary: legacy div[data-testid="User-Name"]
  const userEl = article.querySelector(SELECTORS.USER_NAME);
  if (userEl) {
    const authorText = userEl.textContent || '';
    const usernameMatch = authorText.match(/@(\w+)/);
    const authorUsername = usernameMatch ? usernameMatch[1] : 'unknown';
    const authorName = authorText.split('@')[0]?.trim() || undefined;
    return { authorUsername, authorName };
  }

  // Fallback: profile link structure (a[href^="/"]) guided by status link author handle
  const statusHandle = getStatusAuthorHandle(article);
  const profileLinks = Array.from(
    article.querySelectorAll<HTMLAnchorElement>(SELECTORS.PROFILE_LINK)
  )
    .map((el) => ({ el, handle: parseProfileHandle(el.getAttribute('href')) }))
    .filter((item): item is { el: HTMLAnchorElement; handle: string } => item.handle !== null);

  let targetHandle = statusHandle;
  if (!targetHandle && profileLinks.length > 0) {
    const firstNamed = profileLinks.find(({ el }) => Boolean(el.textContent?.trim()));
    targetHandle = (firstNamed || profileLinks[0]).handle;
  }

  let authorUsername = targetHandle || 'unknown';
  let authorName: string | undefined = undefined;

  if (targetHandle) {
    const targetLower = targetHandle.toLowerCase();
    const handleRegex = new RegExp(`@(${escapeRegExp(targetHandle)})\\b`, 'i');
    const matchingLinks = profileLinks.filter(({ handle }) => handle.toLowerCase() === targetLower);

    for (const { el } of matchingLinks) {
      const linkText = el.textContent?.trim() || '';
      if (!linkText) continue;

      const atMatch = linkText.match(handleRegex);
      if (atMatch && atMatch.index !== undefined) {
        authorUsername = atMatch[1];
        const beforeAt = linkText.slice(0, atMatch.index).trim();
        if (beforeAt && !authorName) {
          authorName = beforeAt;
        }
      } else if (!authorName && !linkText.startsWith('@')) {
        authorName = linkText;
      }
    }
  }

  return { authorUsername, authorName };
}

function isReplyPrefixText(text: string): boolean {
  return LOCALE_TEXTS.REPLY_PREFIXES.some((prefix) => text.startsWith(prefix));
}

// The current auto-translation renderer can omit lang. Its body still
// uses the text-body container and a direct, identified text span.
const TEXT_SELECTOR = `${SELECTORS.TWEET_TEXT}, div[lang][dir], div.text-body[dir="auto"]:has(> span[id])`;
const NON_POST_BODY = 'a, button, [role="button"], [data-testid*="card"], [data-testid="User-Name"], [data-testid="socialContext"]';

export function getPostArticle(post: HTMLElement): HTMLElement | null {
  return post.matches('article') ? post : post.querySelector<HTMLElement>('article[role="none"]');
}

function getTextOwner(el: HTMLElement, root: HTMLElement): 'body' | 'quote' | 'other' {
  let nestedArticle = false;
  for (let parent = el.parentElement; parent && parent !== root; parent = parent.parentElement) {
    if (parent.matches('[role="link"], [data-testid="quoteTweet"]')) return 'quote';
    // X wraps the original post of a repost in an extra presentational
    // article. It is not a separate author or quote boundary.
    if (parent.matches('article:not([role="none"])')) {
      // Older quote cards are identified by the nested article's own permalink.
      if (getObservablePostId(parent)) return 'quote';
      nestedArticle = true;
    }
  }
  return nestedArticle ? 'other' : 'body';
}

function separatePostText(root: HTMLElement | null, candidates: HTMLElement[]) {
  const body: HTMLElement[] = [];
  const quotes: HTMLElement[] = [];
  if (root) {
    for (const el of candidates) {
      const owner = getTextOwner(el, root);
      if (owner === 'body') body.push(el);
      if (owner === 'quote') quotes.push(el);
    }
  }
  return { body, quotes };
}

/** Recognize X's strong text markers; consumers decide what to do with ambiguity. */
export function findPostText(post: HTMLElement) {
  const root = getPostArticle(post);
  const candidates = root ? [...root.querySelectorAll<HTMLElement>(TEXT_SELECTOR)].filter(
    (el) => !el.closest(NON_POST_BODY) && !el.querySelector(TEXT_SELECTOR),
  ) : [];
  return { root, ...separatePostText(root, candidates) };
}

export function readQuoteText(quotes: HTMLElement[]): string | undefined {
  return quotes.map((el) => el.textContent?.trim()).filter(Boolean).join(' ') || undefined;
}

export function hasExplicitReplyContext(root: HTMLElement): boolean {
  return [...root.querySelectorAll('[data-testid="replyingTo"], div[dir="auto"]')].some(
    (el) => !el.closest(TEXT_SELECTOR) && /^(返信先|Replying to)[:： ]/.test(el.textContent?.trim() ?? ''),
  );
}

function findFallbackTextElements(
  article: HTMLElement,
  authorUsername: string,
  authorName?: string
): HTMLElement[] {
  const selector = getOwnStatus(article)
    ? `${SELECTORS.TWEET_TEXT_FALLBACK}, div[lang][dir]`
    : SELECTORS.TWEET_TEXT_FALLBACK;
  const candidates = Array.from(
    article.querySelectorAll<HTMLElement>(selector)
  ).filter((el) => {
    const trimmed = el.textContent?.trim() || '';
    if (!trimmed) return false;

    if (
      el.closest(NON_POST_BODY) ||
      el.closest('[role="group"]') ||
      el.closest(SELECTORS.USER_AVATAR)
    ) {
      return false;
    }

    if (el.querySelector(SELECTORS.TIME)) {
      return false;
    }

    if (isReplyPrefixText(trimmed)) {
      return false;
    }

    if (/^[·•|・\s]+$/.test(trimmed)) {
      return false;
    }

    if (!el.hasAttribute('lang')) {
      if (
        authorUsername !== 'unknown' &&
        trimmed.toLowerCase() === `@${authorUsername.toLowerCase()}`
      ) {
        return false;
      }
      if (authorName && trimmed === authorName) {
        return false;
      }
    }

    return true;
  });

  // Keep only leaf candidates so outer containers don't duplicate inner text nodes
  const leafCandidates = candidates.filter(
    (el) => !candidates.some((other) => other !== el && el.contains(other))
  );

  // Prefer elements with a lang attribute (standard for tweet body & quote text)
  const langCandidates = leafCandidates.filter((el) => el.hasAttribute('lang'));
  return langCandidates.length > 0 ? langCandidates : leafCandidates;
}

function extractOgpCard(article: HTMLElement, bodyTextEls: Element[]): OgpCardInfo | undefined {
  // Primary: legacy card.wrapper / data-testid*="card"
  const cardWrapper = article.querySelector(SELECTORS.CARD_WRAPPER);
  if (cardWrapper) {
    const cardTitle =
      cardWrapper.querySelector(SELECTORS.CARD_DETAIL)?.textContent?.trim() ||
      cardWrapper.querySelector('a div[dir="auto"]')?.textContent?.trim();

    const cardDomain =
      cardWrapper.querySelector(SELECTORS.CARD_DOMAIN)?.textContent?.trim() ||
      article.querySelector(`a[href*="http"] ${SELECTORS.CARD_DOMAIN}`)?.textContent?.trim();

    const cardLink = cardWrapper.querySelector(SELECTORS.CARD_LINK)?.getAttribute('href') || undefined;

    if (cardTitle || cardDomain) {
      return {
        title: cardTitle || undefined,
        domain: cardDomain || undefined,
        url: cardLink,
      };
    }
    return undefined;
  }

  // Fallback: external link card outside tweet body text
  const externalLinks = Array.from(
    article.querySelectorAll<HTMLAnchorElement>('a[href^="http"]')
  ).filter((link) => !bodyTextEls.some((el) => el.contains(link)));

  for (const link of externalLinks) {
    let cardContainer: HTMLElement | null = null;
    if (
      link.querySelector(SELECTORS.CARD_IMAGE) ||
      link.querySelector(SELECTORS.CARD_DOMAIN) ||
      link.querySelector(SELECTORS.TWEET_TEXT_FALLBACK)
    ) {
      cardContainer = link;
    } else if (
      link.parentElement &&
      link.parentElement !== article &&
      !bodyTextEls.some((el) => link.parentElement!.contains(el)) &&
      (link.parentElement.querySelector(SELECTORS.CARD_IMAGE) ||
        link.parentElement.querySelector(SELECTORS.CARD_DOMAIN))
    ) {
      cardContainer = link.parentElement;
    }

    if (!cardContainer) continue;

    const cardDomain =
      cardContainer.querySelector(SELECTORS.CARD_DOMAIN)?.textContent?.trim() || undefined;
    const rawTitle = cardContainer
      .querySelector('div[dir="auto"] span, div[dir="auto"]')
      ?.textContent?.trim();
    const cardTitle = rawTitle && rawTitle !== cardDomain ? rawTitle : undefined;
    const cardLink = link.getAttribute('href') || undefined;

    if (cardTitle || cardDomain) {
      return {
        title: cardTitle,
        domain: cardDomain,
        url: cardLink,
      };
    }
  }

  return undefined;
}

function detectSensitiveWarning(article: HTMLElement, bodyTextEls: Element[]): boolean {
  if (article.querySelector(SELECTORS.EMPTY_STATE) || article.querySelector(SELECTORS.SENSITIVE)) {
    return true;
  }

  const mediaContainers = article.querySelectorAll(
    'div[data-testid="tweetPhoto"], [data-testid="videoComponent"], div[aria-labelledby]'
  );
  for (const container of mediaContainers) {
    const cText = container.textContent || '';
    if (LOCALE_TEXTS.SENSITIVE_WARNINGS.some((warning) => cText.includes(warning))) {
      return true;
    }
    const btnSpan = container.querySelector('button span');
    const btnText = btnSpan?.textContent || '';
    if (LOCALE_TEXTS.SHOW_BUTTON_TEXTS.some((btn) => btnText.includes(btn))) {
      return true;
    }
  }

  // Fallback for new UI without data-testid: Show/View button paired with media or warning text
  const buttons = article.querySelectorAll('button');
  for (const button of buttons) {
    if (button.closest('[role="group"]') || bodyTextEls.some((el) => el.contains(button))) {
      continue;
    }
    const btnText = button.textContent?.trim() || '';
    if (!LOCALE_TEXTS.SHOW_BUTTON_TEXTS.some((label) => btnText.includes(label))) {
      continue;
    }

    let container: HTMLElement | null = button.parentElement;
    for (let depth = 0; depth < 2 && container && container !== article; depth++) {
      if (
        bodyTextEls.some((el) => container!.contains(el)) ||
        container.querySelector(SELECTORS.TIME)
      ) {
        break;
      }
      const hasMedia = Boolean(container.querySelector(`${SELECTORS.MEDIA_IMAGE}, video`));
      const cText = container.textContent || '';
      const hasWarningText = LOCALE_TEXTS.SENSITIVE_WARNINGS.some((w) => cText.includes(w));
      if (hasMedia || hasWarningText) {
        return true;
      }
      container = container.parentElement;
    }
  }

  return false;
}

function detectReply(article: HTMLElement, bodyTextEls: Element[]): boolean {
  const replyContainers = article.querySelectorAll('div[id*="id__"]');
  for (const el of replyContainers) {
    const replyText = el.textContent || '';
    if (LOCALE_TEXTS.REPLY_PREFIXES.some((prefix) => replyText.includes(prefix))) {
      return true;
    }
  }

  // Fallback for new UI without RNW id__* attributes
  const candidateDivs = article.querySelectorAll('div');
  for (const el of candidateDivs) {
    if (
      bodyTextEls.some((body) => body === el || body.contains(el) || el.contains(body)) ||
      el.querySelector(SELECTORS.TIME)
    ) {
      continue;
    }
    const trimmed = el.textContent?.trim() || '';
    if (trimmed && isReplyPrefixText(trimmed)) {
      return true;
    }
  }

  return false;
}

/**
 * Robustly extracts structured data and image analysis from any tweet article element
 */
export async function extractTweetData(article: HTMLElement): Promise<TweetData> {
  // 1. Tweet ID
  const id = getTweetId(article);

  // 2. Author username extraction (primary: User-Name, fallback: profile link structure)
  const { authorUsername, authorName } = extractAuthor(article);

  // 3. Share structural body/quote detection with the trial. Preserve the
  // conventional filter's older-layout fallback, but never promote a quote.
  const { root, body, quotes } = findPostText(article);
  const fallback = body.length ? undefined
    : separatePostText(root ?? article, findFallbackTextElements(root ?? article, authorUsername, authorName));
  const textEls = fallback?.body ?? body;
  const quotesFound = quotes.length ? quotes : fallback?.quotes ?? [];
  const quoteText = readQuoteText(quotesFound);
  const text = textEls[0]?.textContent?.trim() || (quotesFound.length ? '' : article.innerText?.slice(0, 300)) || '';

  // 4. OGP / Link card extraction
  const ogp = extractOgpCard(article, textEls);

  // 5. Image elements (Tweet photos + Link card / OGP thumbnails)
  const imageAlts: string[] = [];
  const allImgs = findContentImages(article);
  let primaryImageUrl: string | undefined = undefined;

  allImgs.forEach((img) => {
    const src = img.currentSrc || img.src;
    if (!primaryImageUrl && src && src.startsWith('https://pbs.twimg.com/')) {
      primaryImageUrl = src;
    }

    const alt = img.getAttribute('alt')?.trim();
    if (
      alt &&
      !LOCALE_TEXTS.ALT_IMAGE_PREFIXES.some((prefix) => alt.startsWith(prefix)) &&
      alt.length > 2
    ) {
      imageAlts.push(alt);
    }
  });

  // 6. X official sensitive warning overlay detection (targeted to overlay elements only)
  const hasSensitiveWarning = detectSensitiveWarning(article, textEls);

  // 7. Client-side Vision Analysis
  const vision = await evaluateTweetVision(article, allImgs, hasSensitiveWarning);

  // 8. Reply detection
  const isReply = detectReply(article, textEls);

  return {
    id,
    authorUsername,
    authorName,
    text,
    ogp,
    quoteText,
    imageAlts: imageAlts.length > 0 ? imageAlts : undefined,
    primaryImageUrl,
    isReply,
    hasSensitiveWarning,
    vision,
  };
}
