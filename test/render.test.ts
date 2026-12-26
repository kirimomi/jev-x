import { describe, it, expect, beforeEach } from 'vitest';
import { applyFilterUI } from '../src/extension/content/ui/render.js';
import { FilterDecision } from '../src/types/index.js';

describe('applyFilterUI badge display', () => {
  let article: HTMLElement;
  let avatar: HTMLElement;

  beforeEach(() => {
    document.body.innerHTML = `
      <article data-testid="tweet">
        <div data-testid="Tweet-User-Avatar"></div>
        <div data-testid="tweetText">Hello World</div>
      </article>
    `;
    article = document.body.querySelector('article')!;
    avatar = article.querySelector('[data-testid="Tweet-User-Avatar"]')!;
  });

  it('displays highest category emoji and 2-digit number when tweet is safe', () => {
    const decision: FilterDecision = {
      tweetId: 't-123',
      shouldFilter: false,
      matchedCategories: [],
      latencyMs: 15,
      evaluatedAt: Date.now(),
      allScores: {
        rage_bait: 0.34,
        ai_slop: 0.12,
        scam_hustle: 0.05,
      },
    };

    applyFilterUI(article, decision, true, true);

    const badge = avatar.querySelector('.jev-inspect-badge');
    expect(badge).toBeTruthy();

    const iconSpan = badge?.querySelector('.jev-inspect-icon');
    expect(iconSpan).toBeTruthy();

    const badgeIcon = iconSpan?.querySelector('.badge-icon');
    const badgeScore = iconSpan?.querySelector('.badge-score');

    expect(badgeIcon?.textContent).toBe('🔥');
    expect(badgeScore?.textContent).toBe('34');

    const tooltip = badge?.querySelector('.jev-inspect-tooltip');
    expect(tooltip?.textContent).toContain('🔥 セーフ');
    expect(tooltip?.textContent).toContain('34%');
  });

  it('pads single-digit score with leading zero', () => {
    const decision: FilterDecision = {
      tweetId: 't-124',
      shouldFilter: false,
      matchedCategories: [],
      latencyMs: 10,
      evaluatedAt: Date.now(),
      allScores: {
        adult_nsfw: 0.05,
      },
    };

    applyFilterUI(article, decision, true, true);

    const iconSpan = avatar.querySelector('.jev-inspect-icon');
    expect(iconSpan?.querySelector('.badge-icon')?.textContent).toBe('🔞');
    expect(iconSpan?.querySelector('.badge-score')?.textContent).toBe('05');
  });

  it('displays fallback ✅00 when all scores are zero or empty', () => {
    const decision: FilterDecision = {
      tweetId: 't-125',
      shouldFilter: false,
      matchedCategories: [],
      latencyMs: 8,
      evaluatedAt: Date.now(),
      allScores: {
        rage_bait: 0,
        ai_slop: 0,
      },
    };

    applyFilterUI(article, decision, true, true);

    const iconSpan = avatar.querySelector('.jev-inspect-icon');
    expect(iconSpan?.querySelector('.badge-icon')?.textContent).toBe('✅');
    expect(iconSpan?.querySelector('.badge-score')?.textContent).toBe('00');
  });

  it('displays 🚫 icon when tweet is filtered', () => {
    const decision: FilterDecision = {
      tweetId: 't-126',
      shouldFilter: true,
      primaryReason: 'ai_slop',
      primaryProbability: 0.88,
      matchedCategories: [{ categoryId: 'ai_slop', probability: 0.88, threshold: 0.5, matched: true }],
      latencyMs: 20,
      evaluatedAt: Date.now(),
    };

    applyFilterUI(article, decision, true, true);

    const badge = avatar.querySelector('.jev-inspect-badge');
    expect(badge?.classList.contains('filtered')).toBe(true);

    const iconSpan = badge?.querySelector('.jev-inspect-icon');
    expect(iconSpan?.textContent).toBe('🚫');
  });

  it('formats full-range boundary primaryProbability (100% and 0%) on filtered banner and tooltip', () => {
    const decision100: FilterDecision = {
      tweetId: 't-127',
      shouldFilter: true,
      primaryReason: 'ai_slop',
      primaryProbability: 1,
      matchedCategories: [{ categoryId: 'ai_slop', probability: 1, threshold: 0.5, matched: true }],
      latencyMs: 12,
      evaluatedAt: Date.now(),
    };
    applyFilterUI(article, decision100, true, true);
    expect(document.body.querySelector('.jev-filter-badge')?.textContent).toContain('(100%)');
    expect(avatar.querySelector('.jev-inspect-tooltip')?.textContent).toContain('100%');

    const decision0: FilterDecision = {
      tweetId: 't-127',
      shouldFilter: true,
      primaryReason: 'ai_slop',
      primaryProbability: 0,
      matchedCategories: [{ categoryId: 'ai_slop', probability: 0, threshold: 0, matched: true }],
      latencyMs: 12,
      evaluatedAt: Date.now(),
    };
    applyFilterUI(article, decision0, true, true);
    expect(document.body.querySelector('.jev-filter-badge')?.textContent).toContain('(0%)');
    expect(avatar.querySelector('.jev-inspect-tooltip')?.textContent).toContain('0%');
  });
});

describe('fold banner toggle on the current X timeline', () => {
  it('keeps the badge on the same avatar through settings changes', () => {
    document.body.innerHTML = `
      <div role="article" style="display:flex">
        <div id="avatar"><a href="/alice"><img src="https://pbs.twimg.com/profile_images/avatar.jpg"></a></div>
        <article role="none">Post</article>
      </div>
    `;
    const post = document.querySelector<HTMLElement>('[role="article"]')!;
    const avatar = document.getElementById('avatar')!;
    const decision: FilterDecision = {
      tweetId: '1234', shouldFilter: false, matchedCategories: [],
      latencyMs: 10, evaluatedAt: Date.now(), allScores: { ai_slop: 0.12 },
    };
    applyFilterUI(post, decision, true, true);
    const badge = avatar.querySelector(':scope > .jev-inspect-badge');
    expect(badge).not.toBeNull();
    applyFilterUI(post, decision, true, false);
    expect(badge?.parentElement).toBe(avatar);
    applyFilterUI(post, decision, true, true);
    expect(badge?.parentElement).toBe(avatar);
    expect(post.querySelectorAll('.jev-inspect-badge')).toHaveLength(1);
    expect(post.style.display).toBe('flex');
  });

  it.each(['div', 'article'])('hides and restores a filtered %s without overwriting its native display', (tag) => {
    document.body.innerHTML = `
      <div id="row">
        <${tag} role="article" style="display:flex"><div>Matched content</div></${tag}>
      </div>
    `;
    const post = document.querySelector<HTMLElement>('[role="article"]')!;
    const decision: FilterDecision = {
      tweetId: '1235', shouldFilter: true, matchedCategories: [],
      latencyMs: 10, evaluatedAt: Date.now(), primaryReason: 'ai_slop', primaryProbability: 0.95,
    };
    applyFilterUI(post, decision, false, true);
    expect(document.querySelectorAll('.jev-filter-banner')).toHaveLength(1);
    applyFilterUI(post, decision, false, false);
    expect(document.querySelector('.jev-filter-banner')).toBeNull();
    expect(post.classList.contains('jev-post-hidden')).toBe(true);
    expect(post.classList.contains('jev-post-folded')).toBe(false);
    expect(post.style.display).toBe('flex');
    applyFilterUI(post, decision, false, true);
    expect(post.classList.contains('jev-post-hidden')).toBe(false);
    expect(document.querySelectorAll('.jev-filter-banner')).toHaveLength(1);
    document.querySelector<HTMLButtonElement>('.jev-toggle-btn')!.click();
    expect(post.classList.contains('jev-post-folded')).toBe(false);
    expect(post.style.display).toBe('flex');
    applyFilterUI(post, decision, false, false);
    applyFilterUI(post, { ...decision, shouldFilter: false }, false, false);
    expect(post.classList.contains('jev-post-hidden')).toBe(false);
    expect(post.style.display).toBe('flex');
  });
});
