import { isScamTrialRoute, prepareScamTrialInput, SCAM_TRIAL_MAX_REQUESTS, type ScamTrialInput } from '../../core/scamTrial.js';
import { sendExtensionMessage } from '../messages.js';
import { findTweetArticles, getObservablePostId } from './dom/extract.js';

const AD = '[data-testid="placementTracking"]';
const AD_CLASS = 'jev-native-ad';
const CANDIDATE_CLASS = 'jev-scam-candidate';
const TEXT_SELECTOR = 'div[data-testid="tweetText"], div[lang][dir]';
const NON_POST_BODY = 'a, button, [role="button"], [data-testid*="card"], [data-testid="User-Name"], [data-testid="socialContext"]';
const PROTECTED = '[data-testid="icon-lock"], [data-testid="protectedIcon"], [aria-label="Protected account"], [aria-label="非公開アカウント"]';

interface PostText {
  anchor: HTMLElement;
  input: ScamTrialInput;
}

export function extractTrialText(post: HTMLElement): PostText | null {
  const main = post.matches('article') ? post : post.querySelector('article[role="none"]');
  if (!main || main.querySelector(PROTECTED)) return null;

  const textNodes = Array.from(main.querySelectorAll<HTMLElement>(TEXT_SELECTOR)).filter(
    (el) => !el.closest(NON_POST_BODY) && !el.querySelector(TEXT_SELECTOR),
  );
  const ownsText = (el: HTMLElement) => {
    const quote = el.closest('[role="link"], [data-testid="quoteTweet"]');
    return el.closest('article') === main && (!quote || !main.contains(quote));
  };
  const body = textNodes.filter(ownsText);
  // If there is no unambiguous author text (e.g. quote-only), do not request a verdict.
  if (body.length !== 1) return null;
  const quoted = textNodes.filter((el) => !ownsText(el)).map((el) => el.textContent?.trim() ?? '').join(' ');
  const reply = [...main.querySelectorAll('[data-testid="replyingTo"], div[dir="auto"]')].some(
    (el) => !el.closest(TEXT_SELECTOR) && /^(返信先|Replying to)[:： ]/.test(el.textContent?.trim() ?? ''),
  );
  const input = prepareScamTrialInput(body[0].textContent, quoted || undefined, reply);
  return input ? { anchor: body[0], input } : null;
}

export function shouldHideNativeAd(post: HTMLElement): boolean {
  const placement = post.closest(AD);
  if (placement) return findTweetArticles(placement).every((other) => other === post);
  // On layouts where the promotion marker is inside the article, ignore
  // markers in nested quotes or link cards.
  const root = post.matches('article') ? post : post.querySelector('article[role="none"]');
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
let requests = 0;
let nextRequest = 0;
let checked = new WeakMap<HTMLElement, { key: string; candidate: boolean }>();

export function setSimpleMode(hideAds: boolean, runTrial: boolean): void {
  if (ads === hideAds && trial === runTrial) return;
  ads = hideAds;
  trial = runTrial;
  generation++;
  checked = new WeakMap();
  if (timer !== undefined) window.clearTimeout(timer);
  timer = undefined;
  document.querySelectorAll('.' + CANDIDATE_CLASS).forEach((mark) => mark.remove());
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

function syncMark(post: HTMLElement, anchor: HTMLElement | undefined, candidate?: boolean): void {
  const old = post.querySelector<HTMLElement>('.' + CANDIDATE_CLASS);
  if (old && (candidate === undefined || old.nextElementSibling !== anchor)) old.remove();
  if (candidate === undefined || !anchor) return;
  const badge = old?.nextElementSibling === anchor ? old : document.createElement('span');
  const label = candidate ? '勧誘の候補' : '確認済み';
  if (badge.textContent === label && badge.isConnected) return;
  badge.className = CANDIDATE_CLASS;
  badge.classList.toggle('jev-scam-checked', !candidate);
  badge.textContent = label;
  badge.title = candidate
    ? 'AIが勧誘の候補と判定しました。投稿は非表示にしていません。'
    : 'AIの判定が完了しました。勧誘の候補には入りませんでした。';
  if (!badge.isConnected) anchor.before(badge);
}

export function scanSimpleMode(): void {
  const posts = findTweetArticles();
  const eligible = trial && !document.hidden && isScamTrialRoute(location.pathname);
  for (const post of posts) {
    const hideAd = ads && shouldHideNativeAd(post);
    post.classList.toggle(AD_CLASS, hideAd);
    if (hideAd || !eligible || !visible(post)) {
      syncMark(post, undefined);
      continue;
    }
    const id = getObservablePostId(post);
    const content = id && extractTrialText(post);
    if (!content) {
      syncMark(post, undefined);
      continue;
    }
    const key = JSON.stringify([id, content.input]);
    const previous = checked.get(post);
    syncMark(post, content.anchor, previous?.key === key ? previous.candidate : undefined);
    if (previous?.key === key || inFlight || requests >= SCAM_TRIAL_MAX_REQUESTS) continue;
    if (Date.now() < nextRequest) {
      scheduleSimpleScan(nextRequest - Date.now());
      continue;
    }
    inFlight = true;
    requests++;
    const tick = generation;
    nextRequest = Date.now() + 1200;
    void sendExtensionMessage({ type: 'EVALUATE_SCAM_TRIAL', ...content.input }).then((result) => {
      if (tick !== generation || !trial || !post.isConnected || !isScamTrialRoute(location.pathname)) return;
      if (result?.paused) nextRequest = Date.now() + 60_000;
      const latest = extractTrialText(post);
      if (latest && result?.evaluated === true && typeof result.candidate === 'boolean' && !result.paused &&
          JSON.stringify([getObservablePostId(post), latest.input]) === key) {
        checked.set(post, { key, candidate: result.candidate });
        syncMark(post, latest.anchor, visible(post) ? result.candidate : undefined);
      }
    }).catch(() => {
      if (tick === generation) nextRequest = Date.now() + 60_000;
    }).finally(() => {
      inFlight = false;
      if (trial) scheduleSimpleScan(Math.max(180, nextRequest - Date.now()));
    });
  }
}

window.addEventListener('scroll', () => { if (trial) scheduleSimpleScan(); }, { passive: true });
window.addEventListener('resize', () => { if (trial) scheduleSimpleScan(); });

document.addEventListener('visibilitychange', () => { if (trial) scheduleSimpleScan(); });
