import { normalizeObservedPosts, OBSERVATION_KEY, validPostId } from '../../core/observations.js';
import { sendExtensionMessage } from '../messages.js';
import { findTweetArticles, findUserAvatar, getObservablePostId } from './dom/extract.js';

const BUTTON = 'jev-observe-button';
const ANCHOR = 'jev-observe-anchor';
let marked = new Set<string>();
let observing = false;
let recordsLoaded = false;
let revision = 0;
let scanTimer: number | undefined;

function updateButtons(): void {
  for (const button of document.querySelectorAll<HTMLButtonElement>(`.${BUTTON}`)) {
    const on = marked.has(button.dataset.postId ?? '');
    button.setAttribute('aria-pressed', String(on));
    button.setAttribute('aria-label', on ? '記録を取り消す' : 'この投稿を隠したいと記録');
    button.title = on ? '記録を取り消す' : 'この投稿を隠したいと記録';
    const icon = on ? '✓' : '−';
    if (button.textContent !== icon) button.textContent = icon;
  }
}

function getAnchor(post: HTMLElement): HTMLElement | null {
  let anchor = findUserAvatar(post);
  // Never put a button inside X's clickable avatar link or an action button.
  const interactive = anchor?.closest<HTMLElement>('a, button, [role="link"], [role="button"]');
  if (interactive && post.contains(interactive)) anchor = interactive.parentElement;
  return anchor && anchor !== post && post.contains(anchor) ? anchor : null;
}

export function scanObservationPosts(): void {
  if (!observing || !recordsLoaded) return;
  for (const post of findTweetArticles()) {
    const id = getObservablePostId(post);
    const existing = post.querySelector<HTMLButtonElement>(`.${BUTTON}`);
    if (!validPostId(id)) {
      const oldAnchor = existing?.parentElement;
      existing?.remove();
      oldAnchor?.classList.remove(ANCHOR);
      continue;
    }
    if (existing) {
      if (existing.dataset.postId !== id) existing.dataset.postId = id;
      continue;
    }
    const anchor = getAnchor(post);
    if (!anchor) continue;
    if (getComputedStyle(anchor).position === 'static') anchor.classList.add(ANCHOR);
    const button = document.createElement('button');
    button.className = BUTTON;
    button.type = 'button';
    button.dataset.postId = id;
    button.addEventListener('pointerdown', (event) => event.stopPropagation());
    button.addEventListener('keydown', (event) => {
      if (event.key === ' ' || event.key === 'Enter') event.stopPropagation();
    });
    button.addEventListener('click', async (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (!event.isTrusted || !observing || button.disabled) return;
      const currentId = getObservablePostId(post);
      if (button.dataset.postId !== currentId || !validPostId(currentId)) return;
      const tick = revision;
      button.disabled = true;
      try {
        const result = await sendExtensionMessage({
          type: 'SET_OBSERVATION', postId: currentId, marked: !marked.has(currentId),
        });
        if (tick === revision) marked = new Set(normalizeObservedPosts(result.postIds));
        updateButtons();
      } catch {
        button.title = '記録できませんでした。設定の記録一覧を確認してください。';
      } finally {
        button.disabled = false;
      }
    });
    anchor.appendChild(button);
  }
  updateButtons();
}

export function scheduleObservationScan(): void {
  if (scanTimer !== undefined || !observing) return;
  scanTimer = window.setTimeout(() => {
    scanTimer = undefined;
    scanObservationPosts();
  }, 200);
}

export function setObservationActive(active: boolean): void {
  if (observing === active) return;
  observing = active;
  recordsLoaded = false;
  const tick = ++revision;
  if (!active) {
    if (scanTimer !== undefined) window.clearTimeout(scanTimer);
    scanTimer = undefined;
    document.querySelectorAll(`.${BUTTON}`).forEach((element) => element.remove());
    document.querySelectorAll(`.${ANCHOR}`).forEach((element) => element.classList.remove(ANCHOR));
    marked.clear();
    return;
  }
  // Do not load observation IDs at all until the user enables observation.
  void chrome.storage.local.get(OBSERVATION_KEY).then((data) => {
    if (tick !== revision || !observing) return;
    if (!recordsLoaded) marked = new Set(normalizeObservedPosts(data[OBSERVATION_KEY]));
    recordsLoaded = true;
    scanObservationPosts();
  }).catch(() => undefined);
}

export function handleObservationStorageChange(value: unknown): void {
  if (!observing) return;
  marked = new Set(normalizeObservedPosts(value));
  recordsLoaded = true;
  scanObservationPosts();
}
