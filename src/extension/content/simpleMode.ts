import { isScamTrialRoute, prepareScamTrialInput, type ScamTrialInput } from '../../core/scamTrial.js';
import { sendExtensionMessage } from '../messages.js';
import { findPostText, findTweetArticles, findUserAvatar, getObservablePostId, getPostArticle, hasExplicitReplyContext, readQuoteText } from './dom/extract.js';

const AD = '[data-testid="placementTracking"]';
const AD_CLASS = 'jev-native-ad';
const CANDIDATE_CLASS = 'jev-scam-candidate';
const BADGE_ANCHOR = 'jev-scam-anchor';
const PROTECTED = '[data-testid="icon-lock"], [data-testid="protectedIcon"], [aria-label="Protected account"], [aria-label="非公開アカウント"]';

export function extractTrialText(post: HTMLElement): ScamTrialInput | null {
  const { root, body, quotes } = findPostText(post);
  // No verdict for a locked post or when the author text is ambiguous.
  if (!root || root.querySelector(PROTECTED) || body.length !== 1) return null;
  return prepareScamTrialInput(body[0].textContent, readQuoteText(quotes), hasExplicitReplyContext(root));
}

export function shouldHideNativeAd(post: HTMLElement): boolean {
  const placement = post.closest(AD);
  if (placement) return findTweetArticles(placement).every((other) => other === post);
  // On layouts where the promotion marker is inside the article, ignore
  // markers in nested quotes or link cards.
  const root = getPostArticle(post);
  return [...post.querySelectorAll(AD)].some((marker) =>
    marker.closest('article') === root && !marker.closest('[role="link"], [data-testid*="card"]'),
  );
}

let ads = false;
let trial = false;
let generation = 0;
let timer: number | undefined;
let scanAt = 0;
let inFlight = false;
let nextRequest = 0;
const CACHE_LIMIT = 128;
const checked = new Map<string, boolean>();
const failures = new Map<string, number>();
const visibilityTargets = new Set<HTMLElement>();
let visibilityObserver: IntersectionObserver | undefined;

function trackVisiblePosts(posts: HTMLElement[]): void {
  if (!visibilityObserver && typeof IntersectionObserver === 'function') {
    visibilityObserver = new IntersectionObserver((entries) => {
      if (trial && entries.some((entry) => entry.isIntersecting)) scheduleSimpleScan();
    });
  }
  if (!visibilityObserver) return;
  const next = new Set(posts);
  for (const previous of visibilityTargets) {
    if (next.has(previous)) continue;
    visibilityObserver.unobserve(previous);
    visibilityTargets.delete(previous);
  }
  for (const post of next) {
    if (visibilityTargets.has(post)) continue;
    visibilityTargets.add(post);
    visibilityObserver.observe(post);
  }
}

function remember<T>(map: Map<string, T>, key: string, result: T): void {
  map.delete(key);
  map.set(key, result);
  if (map.size > CACHE_LIMIT) map.delete(map.keys().next().value!);
}

export function setSimpleMode(hideAds: boolean, runTrial: boolean): void {
  if (ads === hideAds && trial === runTrial) return;
  ads = hideAds;
  trial = runTrial;
  if (!trial && visibilityTargets.size > 0) {
    visibilityObserver?.disconnect();
    visibilityTargets.clear();
  }
  generation++;
  checked.clear();
  failures.clear();
  nextRequest = 0;
  if (timer !== undefined) window.clearTimeout(timer);
  timer = undefined;
  document.querySelectorAll('.' + CANDIDATE_CLASS).forEach((mark) => removeMark(mark));
  if (!ads) document.querySelectorAll('.' + AD_CLASS).forEach((ad) => ad.classList.remove(AD_CLASS));
  scheduleSimpleScan();
}

export function scheduleSimpleScan(delay = 180): void {
  const due = Date.now() + delay;
  if ((!ads && !trial) || (timer !== undefined && scanAt <= due)) return;
  if (timer !== undefined) window.clearTimeout(timer);
  scanAt = due;
  timer = window.setTimeout(() => {
    timer = undefined;
    scanSimpleMode();
  }, delay);
}

function visible(post: HTMLElement): boolean {
  const rect = post.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight &&
    rect.right > 0 && rect.left < window.innerWidth;
}

function removeMark(mark: Element): void {
  const parent = mark.parentElement;
  mark.remove();
  parent?.classList.remove(BADGE_ANCHOR);
}

function syncMark(post: HTMLElement, candidate?: boolean): void {
  const old = post.querySelector<HTMLElement>('.' + CANDIDATE_CLASS);
  const avatar = candidate === undefined ? null : findUserAvatar(post);
  // Never fall back to inserting a badge into the post flow without an avatar.
  const anchor = avatar && avatar !== post && avatar.tagName !== 'IMG' ? avatar : null;
  if (old && (!anchor || old.parentElement !== anchor)) removeMark(old);
  if (candidate === undefined || !anchor) return;

  const badge = old?.parentElement === anchor ? old : document.createElement('span');
  const label = candidate ? '勧誘の候補' : '確認済み';
  if (badge.isConnected && badge.getAttribute('aria-label') === label) return;
  badge.className = CANDIDATE_CLASS;
  badge.classList.toggle('jev-scam-checked', !candidate);
  badge.setAttribute('role', 'img');
  badge.setAttribute('aria-label', label);
  badge.textContent = candidate ? '!' : '✓';
  badge.title = candidate ? '勧誘の候補：AIの試験判定。非表示にはしていません。' : '確認済み：勧誘の候補には入りませんでした。';
  if (!badge.isConnected) {
    const position = getComputedStyle(anchor).position;
    if (!position || position === 'static') anchor.classList.add(BADGE_ANCHOR);
    anchor.appendChild(badge);
  }
}

export function scanSimpleMode(): void {
  const posts = findTweetArticles();
  const allowed = trial && isScamTrialRoute(location.pathname);
  // A list switch can lay out existing nodes without another DOM mutation
  // or user scroll. Recheck when a post actually comes into the viewport.
  if (trial) trackVisiblePosts(allowed ? posts : []);
  const eligible = allowed && !document.hidden;
  for (const post of posts) {
    const hideAd = ads && shouldHideNativeAd(post);
    post.classList.toggle(AD_CLASS, hideAd);
    if (hideAd || !allowed) {
      syncMark(post);
      continue;
    }
    const id = getObservablePostId(post);
    const content = id && extractTrialText(post);
    if (!content) {
      syncMark(post, undefined);
      continue;
    }
    const key = JSON.stringify([id, content]);
    syncMark(post, checked.get(key));
    if (!eligible || !visible(post) || checked.has(key) || inFlight || (failures.get(key) ?? 0) >= 2) continue;
    if (Date.now() < nextRequest) {
      scheduleSimpleScan(nextRequest - Date.now());
      continue;
    }
    inFlight = true;
    const tick = generation;
    nextRequest = Date.now() + 1200;
    void sendExtensionMessage({ type: 'EVALUATE_SCAM_TRIAL', ...content }).then((result) => {
      if (tick !== generation || !trial) return;
      if (result && 'delay' in result) {
        nextRequest = Math.max(nextRequest, result.delay.retryAt);
        if (result.delay.reason === 'api') remember(failures, key, (failures.get(key) ?? 0) + 1);
      } else if (result && 'evaluated' in result && result.evaluated === true && typeof result.candidate === 'boolean') {
        remember(checked, key, result.candidate);
        failures.delete(key);
        const latest = post.isConnected && extractTrialText(post);
        if (latest && isScamTrialRoute(location.pathname) &&
            JSON.stringify([getObservablePostId(post), latest]) === key) syncMark(post, result.candidate);
      } else {
        remember(failures, key, 2);
      }
    }).catch(() => {
      if (tick === generation) {
        remember(failures, key, (failures.get(key) ?? 0) + 1);
        nextRequest = Date.now() + 5000;
      }
    }).finally(() => {
      inFlight = false;
      if (trial) scheduleSimpleScan();
    });
  }
}

window.addEventListener('scroll', () => { if (trial) scheduleSimpleScan(); }, { passive: true });
window.addEventListener('resize', () => { if (trial) scheduleSimpleScan(); });

document.addEventListener('visibilitychange', () => { if (trial) scheduleSimpleScan(); });
