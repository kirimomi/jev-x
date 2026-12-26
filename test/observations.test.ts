import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_OBSERVED_POSTS, normalizeObservedPosts, OBSERVATION_KEY, updateObservedPosts } from '../src/core/observations.js';
import { normalizeSettings } from '../src/core/settings.js';
import { getObservablePostId } from '../src/extension/content/dom/extract.js';

describe('observation policy', () => {
  it('starts new installations in ads only, and preserves existing filter preferences', () => {
    expect(normalizeSettings(undefined).usageMode).toBe('ads');
    expect(normalizeSettings({ usageMode: 'scam' }).usageMode).toBe('scam');
    expect(normalizeSettings({ globalEnabled: false, settingsVersion: 3 }).usageMode).toBe('filter');
    expect(normalizeSettings({ usageMode: 'observe', showFoldBanner: false }).showFoldBanner).toBe(false);
    expect(normalizeSettings({ usageMode: 'observe' }).usageMode).toBe('observe');
  });

  it('accepts only unique post IDs and makes marking and undo idempotent', () => {
    const before = normalizeObservedPosts(['123', '123', '456', 'https://x.com/x', { body: 'text' }, 789]);
    expect(before).toEqual(['123', '456']);
    expect(updateObservedPosts(before, '123', true)).toBe(before);
    expect(updateObservedPosts(before, '456', false)).toEqual(['123']);
    expect(updateObservedPosts(before, '789', true)).toEqual(['789', '123', '456']);
    expect(() => updateObservedPosts(before, 'javascript:alert(1)', true)).toThrow();
    expect(() => updateObservedPosts(before, '123', 'false')).toThrow();
  });

  it('requires an explicit removal instead of silently dropping saved entries at capacity', () => {
    const full = Array.from({ length: MAX_OBSERVED_POSTS }, (_, i) => String(i + 1));
    expect(() => updateObservedPosts(full, '10001', true)).toThrow();
    expect(updateObservedPosts(full, '1', false)).toHaveLength(MAX_OBSERVED_POSTS - 1);
  });

  it('does not infer an ID from an unrelated quoted or media link', () => {
    document.body.innerHTML = `
      <article data-testid="tweet">
        <div role="link"><a href="/quote/status/12345"><time>1h</time></a></div>
        <a href="/author/status/23456/photo/1">Media</a>
      </article>
    `;
    const post = document.querySelector('article')!;
    expect(getObservablePostId(post)).toBeUndefined();
    post.insertAdjacentHTML('afterbegin', '<a href="/author/status/23456" role="link"><time>1h</time></a>');
    expect(getObservablePostId(post)).toBe('23456');
  });
});

describe('content entry point in observation mode', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('loads only settings and marked IDs, with no evaluation and no synthetic recording', async () => {
    vi.useFakeTimers();
    document.body.innerHTML = `
      <div role="article">
        <a href="/author/status/23456"></a>
        <div><a href="/author"><img src="https://pbs.twimg.com/profile_images/test.jpg"></a></div>
        <article role="none">Sample content</article>
      </div>`;
    const sendMessage = vi.fn(async () => ({ settings: normalizeSettings({ usageMode: 'observe' }) }));
    const get = vi.fn(async () => ({ [OBSERVATION_KEY]: ['23456'] }));
    const set = vi.fn();
    vi.stubGlobal('chrome', {
      runtime: { id: 'demo', sendMessage, onMessage: { addListener: vi.fn() } },
      storage: { local: { get, set }, onChanged: { addListener: vi.fn() } },
    });
    await import('../src/extension/content/index.js');
    await vi.advanceTimersByTimeAsync(3400);
    const button = document.querySelector<HTMLButtonElement>('.jev-observe-button');
    expect(button?.getAttribute('aria-pressed')).toBe('true');
    button!.click();
    expect(sendMessage.mock.calls).toEqual([[{ type: 'GET_SETTINGS' }]]);
    expect(get.mock.calls).toEqual([[OBSERVATION_KEY]]);
    expect(set).not.toHaveBeenCalled();
    expect(document.querySelector('.jev-inspect-badge, .jev-filter-banner')).toBeNull();
  });
});
