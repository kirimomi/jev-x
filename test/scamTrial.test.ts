import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FilterEngine, buildTweetState } from '../src/core/filterEngine.js';
import { normalizeSettings } from '../src/core/settings.js';
import { formatScamTrialInput, prepareScamTrialInput, SCAM_TRIAL_QUESTION, isScamTrialCandidate } from '../src/core/scamTrial.js';
import { extractTweetData } from '../src/extension/content/dom/extract.js';
import { extractTrialText, shouldHideNativeAd } from '../src/extension/content/simpleMode.js';

const read = (name: string) => readFileSync(new URL('./fixtures/' + name, import.meta.url), 'utf8');
const sample = (id: number, body: string) =>
  '<div role="article"><a href="/sample/status/' + id + '"></a><article role="none"><div class="sample-avatar"><a href="/sample"><img src="https://pbs.twimg.com/profile_images/sample.jpg"></a></div><div lang="ja" dir="auto">' + body + '</div></article></div>';
const article = (selector = '[role="article"]') => document.querySelector<HTMLElement>(selector)!;

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('simple filter policy', () => {
  it('hides an explicit native placement but not text saying Ad or a quoted marker', () => {
    document.body.innerHTML = '<div data-testid="placementTracking">' + sample(123, 'Paid placement') +
      '</div>' + sample(456, '広告です') +
      sample(789, 'これは注意喚起です<div role="link"><span data-testid="placementTracking"></span></div>');
    const posts = document.querySelectorAll<HTMLElement>('[role="article"]');
    expect([...posts].map(shouldHideNativeAd)).toEqual([true, false, false]);
  });

  it('separates current author text and quoted text; skips ambiguous and locked posts', () => {
    document.body.innerHTML = read('tweet-current-timeline.html');
    const post = article('#post');
    expect(extractTrialText(post)).toEqual({
      body: 'Main post body', quote: 'Quoted post body', reply: false,
    });
    post.querySelector('div[lang]')!.remove();
    expect(extractTrialText(post)).toBeNull();
    document.body.innerHTML = sample(123, '試験用の本文');
    article('article').insertAdjacentHTML('afterbegin', '<svg aria-label="Protected account"></svg>');
    expect(extractTrialText(article())).toBeNull();
  });

  it('reads the original body within a repost without confusing it with a nested quote', () => {
    document.body.innerHTML = read('tweet-current-repost.html');
    const post = article();
    expect(extractTrialText(post)).toEqual({
      body: 'Original body of a repost.', quote: 'Quoted context.', reply: false,
    });
    post.querySelector('[data-fixture-body]')!.remove();
    expect(extractTrialText(post)).toBeNull();
    post.querySelector('article[role="none"]')!.insertAdjacentHTML(
      'beforeend', '<article><div lang="en" dir="auto">Nested independent article</div></article>',
    );
    expect(extractTrialText(post)).toBeNull();
  });

  it('detects the current X translated body without treating other no-lang text as a post', () => {
    document.body.innerHTML = read('tweet-current-translated.html');
    const post = article();
    expect(extractTrialText(post)).toEqual({
      body: 'Translated sample text with a link.', quote: undefined, reply: false,
    });
    post.querySelector('.text-body:not([data-testid])')!.remove();
    expect(extractTrialText(post)).toBeNull();
  });

  it.each([
    ['tweet-current-timeline.html', 'Main post body', 'Quoted post body'],
    ['tweet-current-repost.html', 'Original body of a repost.', 'Quoted context.'],
    ['tweet-current-translated.html', 'Translated sample text with a link.', undefined],
  ])('agrees on author and quote text in both modes: %s', async (fixture, body, quote) => {
    document.body.innerHTML = read(fixture);
    const post = article();
    const conventional = await extractTweetData(post);
    const trialInput = extractTrialText(post);
    expect(conventional.text).toBe(body);
    expect(conventional.quoteText).toBe(quote);
    expect(trialInput?.body).toBe(body);
    expect(trialInput?.quote).toBe(quote);
  });

  it('keeps quote-only content separate and does not ask the trial for a verdict', async () => {
    document.body.innerHTML = read('tweet-current-repost.html');
    article().querySelector('[data-fixture-body]')!.remove();
    expect(await extractTweetData(article())).toMatchObject({ text: '', quoteText: 'Quoted context.' });
    expect(extractTrialText(article())).toBeNull();
  });

  it('matches the tested question and formats separated, bounded text', () => {
    const pilot = JSON.parse(read('decision-pilot-2026-12-26.json'));
    expect(SCAM_TRIAL_QUESTION).toBe(pilot.narrowQuestion);
    const input = prepareScamTrialInput('詳細は @poster https://t.co/example', '元の投稿', true)!;
    const expected = buildTweetState({
      id: '123', authorUsername: 'sample', text: '詳細は @[user] [URL]', quoteText: '元の投稿', isReply: true,
    });
    expect(formatScamTrialInput(input)).toBe(expected);
    expect(prepareScamTrialInput('x'.repeat(1501), undefined, false)).toBeNull();
    expect(prepareScamTrialInput('https://t.co/example', undefined, false)).toBeNull();
    expect([0.79, 0.8, 1, 1.1, NaN, '0.9'].map(isScamTrialCandidate)).toEqual([false, true, true, false, false, false]);
  });

  it('uses only the narrow Gemini question, and never mocks when no key exists', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({
      answers: { scam_trial: { type: 'noul', noul: 0.87 } },
    })));
    vi.stubGlobal('fetch', fetchMock);
    const input = { body: 'テスト用本文', quote: 'テスト用引用', reply: true };
    expect(await new FilterEngine().evaluateScamTrial(input)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await new FilterEngine({ geminiApiKey: 'test-key', engine: 'jev' }).evaluateScamTrial(input)).toBe(true);
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ answers: { scam_trial: { type: 'noul' } } })));
    expect(await new FilterEngine({ geminiApiKey: 'test-key' }).evaluateScamTrial(input)).toBeNull();
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/decisions');
    expect(JSON.parse(String(options?.body))).toEqual({
      model: 'gemini-decision-2',
      input: formatScamTrialInput(input),
      questions: { scam_trial: { type: 'noul', instructions: SCAM_TRIAL_QUESTION } },
    });
  });
});

describe('real content entry point', () => {
  it('defaults to ads without AI, runs an opt-in marking-only trial and drops late results', async () => {
    vi.useFakeTimers();
    history.replaceState(null, '', '/home');
    const css = document.createElement('style');
    css.textContent = readFileSync('src/extension/content/style.css', 'utf8');
    document.head.append(css);
    document.body.innerHTML = '<div data-testid="placementTracking">' + sample(123, 'Native ad') +
      '</div>' + sample(456, 'Prompt candidate') + sample(789, 'Ordinary sample') + sample(999, 'Unavailable') + sample(1234, 'Late response');
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(10, 10, 400, 80));
    const listeners: Array<(m: unknown) => void> = [];
    const pending: Array<(v: unknown) => void> = [];
    const send = vi.fn((m: { type: string }) => m.type === 'GET_SETTINGS'
      ? Promise.resolve({ settings: normalizeSettings(undefined), hasGeminiApiKey: true })
      : new Promise((resolve) => { pending.push(resolve); }));
    vi.stubGlobal('chrome', { runtime: {
      id: 'test', sendMessage: send, onMessage: { addListener: (l: typeof listeners[number]) => listeners.push(l) },
    } });
    // simpleMode is also imported above; install its observer lazily on activation.
    let onIntersect!: IntersectionObserverCallback;
    const intersections = { observe: vi.fn(), unobserve: vi.fn(), disconnect: vi.fn() };
    vi.stubGlobal('IntersectionObserver', class {
      constructor(cb: IntersectionObserverCallback) { onIntersect = cb; return intersections; }
    });
    await import('../src/extension/content/index.js');
    await vi.advanceTimersByTimeAsync(300);
    const posts = document.querySelectorAll<HTMLElement>('[role="article"]');
    expect(posts[0].classList.contains('jev-native-ad')).toBe(true);
    expect(send.mock.calls.map(([m]) => m.type)).toEqual(['GET_SETTINGS']);

    const change = (mode: string, hasGeminiApiKey: boolean) => listeners.forEach((l) => l({
      type: 'SETTINGS_UPDATED', settings: normalizeSettings({ usageMode: mode }), hasGeminiApiKey,
    }));
    change('scam', false);
    await vi.advanceTimersByTimeAsync(500);
    expect(send).toHaveBeenCalledTimes(1);
    change('scam', true);
    await vi.advanceTimersByTimeAsync(300);
    expect(send.mock.calls.at(-1)?.[0]).toEqual({ type: 'EVALUATE_SCAM_TRIAL', body: 'Prompt candidate', quote: undefined, reply: false });
    pending.shift()!({ candidate: true, evaluated: true });
    await vi.advanceTimersByTimeAsync(0);
    const badge = posts[1].querySelector<HTMLElement>('.sample-avatar > .jev-scam-candidate')!;
    expect(badge.textContent).toBe('!');
    expect(badge.getAttribute('aria-label')).toBe('勧誘の候補');
    expect(badge.parentElement?.classList.contains('jev-scam-anchor')).toBe(true);
    expect(posts[1].querySelector('[lang="ja"]')?.previousElementSibling).toBe(badge.parentElement);
    expect(getComputedStyle(badge).position).toBe('absolute');
    expect(posts[1].matches('.jev-native-ad, .jev-post-hidden, .jev-post-folded')).toBe(false);
    await vi.advanceTimersByTimeAsync(1300);
    expect(pending).toHaveLength(1);
    pending.shift()!({ candidate: false, evaluated: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(posts[2].querySelector('.sample-avatar > .jev-scam-checked')?.textContent).toBe('✓');
    expect(posts[2].querySelector('.jev-scam-checked')?.getAttribute('aria-label')).toBe('確認済み');
    expect(posts[2].matches('.jev-native-ad, .jev-post-hidden, .jev-post-folded')).toBe(false);
    await vi.advanceTimersByTimeAsync(1300);
    pending.shift()!({ delay: { reason: 'api', retryAt: Date.now() + 60_000 } });
    await vi.advanceTimersByTimeAsync(0);
    expect(posts[3].querySelector('.jev-scam-candidate')).toBeNull();
    posts[3].remove();
    await vi.advanceTimersByTimeAsync(61000);
    expect(pending).toHaveLength(1);
    change('ads', true);
    pending.shift()!({ candidate: true, evaluated: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(document.querySelector('.jev-scam-candidate, .jev-scam-anchor, .jev-filter-banner')).toBeNull();
    css.remove();
    expect(posts[0].classList.contains('jev-native-ad')).toBe(true);
    expect(send.mock.calls.map(([m]) => m.type)).toEqual(['GET_SETTINGS', 'EVALUATE_SCAM_TRIAL', 'EVALUATE_SCAM_TRIAL', 'EVALUATE_SCAM_TRIAL', 'EVALUATE_SCAM_TRIAL']);
    // X replaces the already-checked DOM and prepends a new post while the tab stays open.
    document.body.innerHTML = sample(555, 'New top') + sample(456, 'Prompt candidate');
    change('scam', true);
    // Swapping modes resets the view, so verify re-render on the newly evaluated first post.
    await vi.advanceTimersByTimeAsync(300);
    expect(send.mock.calls.at(-1)?.[0]).toMatchObject({ type: 'EVALUATE_SCAM_TRIAL', body: 'New top' });
    document.body.innerHTML = sample(555, 'New top') + sample(456, 'Prompt candidate');
    pending.shift()!({ candidate: false, evaluated: true });
    await vi.advanceTimersByTimeAsync(250);
    expect(article().querySelector('.jev-scam-checked')?.textContent).toBe('✓');
    expect(pending).toHaveLength(0);
    // A newly inserted top post can receive its DOM identity during hydration.
    document.body.insertAdjacentHTML('afterbegin', read('tweet-current-repost.html').replace('role="article"', 'data-hydrating'));
    await vi.advanceTimersByTimeAsync(1300);
    const earlier = pending.shift()!;
    document.querySelector('[data-hydrating]')!.setAttribute('role', 'article');
    earlier({ candidate: false, evaluated: true });
    await vi.advanceTimersByTimeAsync(1300);
    expect(send.mock.calls.at(-1)?.[0]).toMatchObject({ type: 'EVALUATE_SCAM_TRIAL', body: 'Original body of a repost.', quote: 'Quoted context.' });
    pending.shift()!({ candidate: false, evaluated: true });
    await vi.advanceTimersByTimeAsync(250);
    expect(article().querySelector('.jev-scam-checked')?.textContent).toBe('✓');
    // A list can reveal a post via layout alone, after its DOM was already scanned.
    await vi.advanceTimersByTimeAsync(1600);
    while (pending.length) {
      pending.shift()!({ candidate: false, evaluated: true });
      await vi.advanceTimersByTimeAsync(1600);
    }
    let revealed = false;
    const existingRect = vi.mocked(HTMLElement.prototype.getBoundingClientRect);
    existingRect.mockImplementation(function (this: HTMLElement) {
      return this.matches('[data-layout-only]') && !revealed
        ? new DOMRect(10, 5000, 400, 80)
        : new DOMRect(10, 10, 400, 80);
    });
    document.body.insertAdjacentHTML('afterbegin', sample(889, 'List switch post').replace('role="article"', 'role="article" data-layout-only'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(pending).toHaveLength(0);
    const newlyVisible = article('[data-layout-only]');
    expect(intersections.observe).toHaveBeenCalledWith(newlyVisible);
    revealed = true;
    onIntersect([{ target: newlyVisible, isIntersecting: true, time: performance.now(), intersectionRatio: 1, rootBounds: null,
      boundingClientRect: newlyVisible.getBoundingClientRect(), intersectionRect: newlyVisible.getBoundingClientRect() }], intersections as unknown as IntersectionObserver);
    await vi.advanceTimersByTimeAsync(1000);
    expect(send.mock.calls.at(-1)?.[0]).toMatchObject({ type: 'EVALUATE_SCAM_TRIAL', body: 'List switch post' });
    pending.shift()!({ candidate: false, evaluated: true });
    await vi.advanceTimersByTimeAsync(250);
    expect(newlyVisible.querySelector('.jev-scam-checked')).not.toBeNull();
    newlyVisible.remove();
    await vi.advanceTimersByTimeAsync(250);
    expect(intersections.unobserve).toHaveBeenCalledWith(newlyVisible);
    change('ads', true);
  });
});
