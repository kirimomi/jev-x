import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// Set up chrome runtime mock before importing extractTweetData
const mockSendMessage = vi.fn().mockResolvedValue({ score: 0 });
(globalThis as any).chrome = {
  runtime: {
    id: 'mock-test-id',
    sendMessage: mockSendMessage,
  },
};

import { extractTweetData } from '../src/extension/content/index.js';
import {
  findTweetArticles,
  isTweetArticle,
  findContentImages,
} from '../src/extension/content/dom/extract.js';
import { ATTRS } from '../src/extension/content/dom/selectors.js';

function loadFixture(filename: string): HTMLElement {
  const filePath = path.resolve(__dirname, 'fixtures', filename);
  const html = fs.readFileSync(filePath, 'utf-8');
  document.body.innerHTML = html;
  const article = document.body.querySelector('article');
  if (!article) throw new Error(`No article found in fixture ${filename}`);
  return article as HTMLElement;
}

describe('extractTweetData', () => {
  beforeEach(() => {
    mockSendMessage.mockReset();
    mockSendMessage.mockResolvedValue({ score: 0 });
  });

  it('extracts normal tweet fixture data', async () => {
    const article = loadFixture('tweet-normal.html');
    const data = await extractTweetData(article);

    expect(data.id).toBe('1000000000000000001');
    expect(data.authorUsername).toBe('yamada_taro');
    expect(data.authorName).toBe('山田太郎');
    expect(data.text).toContain('これは通常のテスト投稿です');
    expect(data.isReply).toBe(false);
    expect(data.hasSensitiveWarning).toBe(false);
  });

  it('extracts image tweet fixture data and ALT text', async () => {
    const article = loadFixture('tweet-with-image.html');
    const data = await extractTweetData(article);

    expect(data.id).toBe('1000000000000000002');
    expect(data.authorUsername).toBe('photo_user');
    expect(data.imageAlts).toContain('青空の下に広がる富士山の風景写真');
  });

  it('extracts OGP card details', async () => {
    const article = loadFixture('tweet-with-ogp.html');
    const data = await extractTweetData(article);

    expect(data.id).toBe('1000000000000000003');
    expect(data.authorUsername).toBe('news_bot');
    expect(data.ogp).toBeDefined();
    expect(data.ogp?.title).toBe('AI技術の最新動向と今後の展望');
    expect(data.ogp?.domain).toBe('tech.example.com');
    expect(data.ogp?.url).toBe('https://tech.example.com/ai-trends');
  });

  it('detects reply in Japanese UI', async () => {
    const article = loadFixture('tweet-reply.html');
    const data = await extractTweetData(article);

    expect(data.id).toBe('1000000000000000004');
    expect(data.isReply).toBe(true);
  });

  it('detects sensitive warning overlay via warning container or emptyState', async () => {
    const article = loadFixture('tweet-sensitive-warning.html');
    const data = await extractTweetData(article);

    expect(data.id).toBe('1000000000000000005');
    expect(data.hasSensitiveWarning).toBe(true);
    expect(data.vision?.label).toBe('WarningOverlay');
  });

  it('does NOT trigger hasSensitiveWarning when sensitive words appear only in tweetText or article text', async () => {
    document.body.innerHTML = `
      <article data-testid="tweet">
        <time datetime="2026-01-01T00:00:00.000Z">
          <a href="/user/status/1000000000000000010">2026-01-01</a>
        </time>
        <div data-testid="tweetText">
          <span>このAPIは case-sensitive（大文字小文字を区別する）です。センシティブな設定に注意。</span>
        </div>
      </article>
    `;
    const article = document.body.querySelector('article') as HTMLElement;
    const data = await extractTweetData(article);

    expect(data.hasSensitiveWarning).toBe(false);
  });

  it('detects reply in English UI ("Replying to")', async () => {
    document.body.innerHTML = `
      <article data-testid="tweet">
        <time datetime="2026-01-01T00:00:00.000Z">
          <a href="/user/status/1000000000000000011">2026-01-01</a>
        </time>
        <div id="id__abc123">
          <span>Replying to </span><a href="/someone">@someone</a>
        </div>
        <div data-testid="tweetText">
          <span>Thanks for the feedback!</span>
        </div>
      </article>
    `;
    const article = document.body.querySelector('article') as HTMLElement;
    const data = await extractTweetData(article);

    expect(data.isReply).toBe(true);
  });

  it('filters out generic English image alt ("Image 1") and detects English sensitive warning button', async () => {
    document.body.innerHTML = `
      <article data-testid="tweet">
        <time datetime="2026-01-01T00:00:00.000Z">
          <a href="/user/status/1000000000000000012">2026-01-01</a>
        </time>
        <div data-testid="tweetPhoto">
          <img src="https://pbs.twimg.com/media/dummy.jpg" alt="Image 1" />
          <button><span>Show content</span></button>
        </div>
      </article>
    `;
    const article = document.body.querySelector('article') as HTMLElement;
    const data = await extractTweetData(article);

    expect(data.imageAlts).toBeUndefined();
    expect(data.hasSensitiveWarning).toBe(true);
  });
});

describe('applyFilterUI badge placement', () => {
  it('mounts safe badge on Tweet-User-Avatar with icon and hover tooltip without inserting before tweetText', async () => {
    const { applyFilterUI } = await import('../src/extension/content/ui/render.js');
    document.body.innerHTML = `
      <article data-testid="tweet">
        <div data-testid="Tweet-User-Avatar">
          <img src="https://pbs.twimg.com/profile_images/avatar.jpg" alt="" />
        </div>
        <div class="right-col">
          <div data-testid="User-Name"><span>山田太郎</span><span>@yamada_taro</span></div>
          <div data-testid="tweetText"><span>本文の行がずれないことを確認するテスト</span></div>
        </div>
      </article>
    `;
    const article = document.body.querySelector('article') as HTMLElement;
    const avatar = article.querySelector('[data-testid="Tweet-User-Avatar"]') as HTMLElement;
    const rightCol = article.querySelector('.right-col') as HTMLElement;

    applyFilterUI(
      article,
      {
        tweetId: '1000000000000000001',
        shouldFilter: false,
        matchedCategories: [],
        allScores: { ai_slop: 0.12 },
        latencyMs: 185,
        evaluatedAt: Date.now(),
      },
      true,
      true
    );

    const badge = avatar.querySelector('.jev-inspect-badge.jev-avatar-badge');
    expect(badge).not.toBeNull();
    expect(badge?.querySelector('.jev-inspect-icon')?.textContent).toBe('🤖12');
    expect(badge?.querySelector('.jev-inspect-tooltip')?.textContent).toContain('12%');
    expect(badge?.querySelector('.jev-inspect-tooltip')?.textContent).toContain('185ms');
    // Ensure right column has only User-Name and tweetText (no badge inserted above tweetText)
    expect(rightCol.querySelector('.jev-inspect-badge')).toBeNull();
  });

  it('mounts safe badge on new UI avatar container when data-testid attributes are absent', async () => {
    const { applyFilterUI } = await import('../src/extension/content/ui/render.js');
    const article = loadFixture('tweet-new-ui-normal.html');
    const avatarCol = article.querySelector('.avatar-col') as HTMLElement;
    const contentCol = article.querySelector('.content-col') as HTMLElement;

    applyFilterUI(
      article,
      {
        tweetId: '2000000000000000001',
        shouldFilter: false,
        matchedCategories: [],
        allScores: { ai_slop: 0.25 },
        latencyMs: 90,
        evaluatedAt: Date.now(),
      },
      true,
      true
    );

    const badge = avatarCol.querySelector('.jev-inspect-badge.jev-avatar-badge');
    expect(badge).not.toBeNull();
    expect(badge?.querySelector('.jev-inspect-icon')?.textContent).toBe('🤖25');
    expect(contentCol.querySelector('.jev-inspect-badge')).toBeNull();
  });
});

describe('tweet article detection (legacy and new Web UI)', () => {
  it('detects both legacy data-testid articles and new UI articles, ignoring non-tweet articles', () => {
    const legacyHtml = fs.readFileSync(
      path.resolve(__dirname, 'fixtures', 'tweet-normal.html'),
      'utf-8'
    );
    const newUiHtml = fs.readFileSync(
      path.resolve(__dirname, 'fixtures', 'tweet-new-ui-normal.html'),
      'utf-8'
    );

    document.body.innerHTML = `
      <main>
        ${legacyHtml}
        ${newUiHtml}
        <article id="no-time">
          <a href="/promo/status/999">Promo without time</a>
        </article>
        <article id="no-status">
          <time datetime="2026-12-01T00:00:00.000Z">2026-12-01</time>
          <a href="/promo">Promo without status link</a>
        </article>
        <div id="not-article">
          <a href="/user/status/888"><time datetime="2026-12-01T00:00:00.000Z">1h</time></a>
        </div>
      </main>
    `;

    const detected = findTweetArticles(document);
    expect(detected).toHaveLength(2);
    expect(detected[0].getAttribute('data-testid')).toBe('tweet');
    expect(detected[1].getAttribute('data-testid')).toBeNull();

    expect(isTweetArticle(document.getElementById('no-time')!)).toBe(false);
    expect(isTweetArticle(document.getElementById('no-status')!)).toBe(false);
    expect(isTweetArticle(document.getElementById('not-article')!)).toBe(false);
  });

  it('filters processed and unprocessed tweet articles consistently for both UIs', () => {
    const legacyHtml = fs.readFileSync(
      path.resolve(__dirname, 'fixtures', 'tweet-normal.html'),
      'utf-8'
    );
    const newUiHtml = fs.readFileSync(
      path.resolve(__dirname, 'fixtures', 'tweet-new-ui-normal.html'),
      'utf-8'
    );
    document.body.innerHTML = `${legacyHtml}${newUiHtml}`;

    const all = findTweetArticles(document);
    expect(all).toHaveLength(2);

    all[1].setAttribute(ATTRS.PROCESSED, 'true');

    expect(findTweetArticles(document, { processed: false })).toEqual([all[0]]);
    expect(findTweetArticles(document, { processed: true })).toEqual([all[1]]);
  });
});

describe('extractTweetData (new Web UI without data-testid)', () => {
  beforeEach(() => {
    mockSendMessage.mockReset();
    mockSendMessage.mockResolvedValue({ score: 0 });
  });

  it('extracts normal new UI tweet fixture data', async () => {
    const article = loadFixture('tweet-new-ui-normal.html');
    expect(isTweetArticle(article)).toBe(true);

    const data = await extractTweetData(article);

    expect(data.id).toBe('2000000000000000001');
    expect(data.authorUsername).toBe('yamada_taro');
    expect(data.authorName).toBe('山田太郎');
    expect(data.text).toBe('これは新Web UIの通常テスト投稿です。data-testid属性がありません。');
    expect(data.quoteText).toBeUndefined();
    expect(data.isReply).toBe(false);
    expect(data.hasSensitiveWarning).toBe(false);
  });

  it('extracts new UI image tweet data, ALT text, and excludes avatar image', async () => {
    const article = loadFixture('tweet-new-ui-with-image.html');
    const imgs = findContentImages(article);
    expect(imgs).toHaveLength(1);
    expect(imgs[0].getAttribute('src')).toBe('https://pbs.twimg.com/media/new_ui_fuji.jpg');

    const data = await extractTweetData(article);

    expect(data.id).toBe('2000000000000000002');
    expect(data.authorUsername).toBe('photo_user');
    expect(data.authorName).toBe('フォトグラファー');
    expect(data.text).toBe('青空と富士山の写真です。');
    expect(data.primaryImageUrl).toBe('https://pbs.twimg.com/media/new_ui_fuji.jpg');
    expect(data.imageAlts).toEqual(['青空の下に広がる富士山の風景写真']);
  });

  it('extracts new UI OGP card details without card.wrapper data-testid', async () => {
    const article = loadFixture('tweet-new-ui-with-ogp.html');
    const data = await extractTweetData(article);

    expect(data.id).toBe('2000000000000000003');
    expect(data.authorUsername).toBe('news_bot');
    expect(data.authorName).toBe('ニュース速報');
    expect(data.text).toBe('最新のテクノロジーニュースをお届けします。');
    expect(data.ogp).toBeDefined();
    expect(data.ogp?.title).toBe('AI技術の最新動向と今後の展望');
    expect(data.ogp?.domain).toBe('tech.example.com');
    expect(data.ogp?.url).toBe('https://tech.example.com/ai-trends');
  });

  it('detects reply in new UI without id__* container and excludes reply prefix from body text', async () => {
    const article = loadFixture('tweet-new-ui-reply.html');
    const data = await extractTweetData(article);

    expect(data.id).toBe('2000000000000000004');
    expect(data.authorUsername).toBe('reply_user');
    expect(data.authorName).toBe('返信マン');
    expect(data.text).toBe('素晴らしい投稿ですね！同感です。');
    expect(data.isReply).toBe(true);
  });

  it('detects sensitive warning overlay in new UI without emptyState/sensitive data-testid', async () => {
    const article = loadFixture('tweet-new-ui-sensitive-warning.html');
    const data = await extractTweetData(article);

    expect(data.id).toBe('2000000000000000005');
    expect(data.authorUsername).toBe('warning_user');
    expect(data.authorName).toBe('注意ユーザー');
    expect(data.hasSensitiveWarning).toBe(true);
    expect(data.vision?.label).toBe('WarningOverlay');
  });

  it('extracts main author (ignoring repost social context) and quoteText in new UI quote tweet', async () => {
    const article = loadFixture('tweet-new-ui-quote.html');
    const data = await extractTweetData(article);

    expect(data.id).toBe('2000000000000000006');
    expect(data.authorUsername).toBe('quote_author');
    expect(data.authorName).toBe('引用ユーザー');
    expect(data.text).toBe('これは面白い記事ですね！');
    expect(data.quoteText).toBe('引用元の投稿本文です。');
  });

  it('falls back to div[dir="auto"] without lang attribute and avoids false positives on sensitive words, Show more button, and inline links', async () => {
    document.body.innerHTML = `
      <article>
        <div>
          <a href="/dev_user"><span>開発者</span></a>
          <div dir="auto"><span>@dev_user</span></div>
          <a href="/dev_user/status/2000000000000000010">
            <time datetime="2026-12-01T06:00:00.000Z">2026-12-01</time>
          </a>
        </div>
        <div dir="auto">
          <span>このAPIはcase-sensitiveです。センシティブな設定は</span>
          <a href="https://docs.example.com/guide"><span dir="ltr">docs.example.com</span></a>
          <span>を参照。</span>
        </div>
        <div>
          <button type="button"><span>Show more</span></button>
        </div>
      </article>
    `;
    const article = document.body.querySelector('article') as HTMLElement;
    expect(isTweetArticle(article)).toBe(true);

    const data = await extractTweetData(article);

    expect(data.id).toBe('2000000000000000010');
    expect(data.authorUsername).toBe('dev_user');
    expect(data.authorName).toBe('開発者');
    expect(data.text).toContain('このAPIはcase-sensitiveです');
    expect(data.hasSensitiveWarning).toBe(false);
    expect(data.ogp).toBeUndefined();
    expect(data.isReply).toBe(false);
  });
});


describe('current X timeline wrapper', () => {
  it('sends the outer post once and renders its badge without mistaking the quote for the owner', async () => {
    const { scanTweets, processBatch } = await import('../src/extension/content/scheduler.js');
    document.body.innerHTML = `
      <div id="post" role="article" tabindex="0">
        <a aria-hidden="true" href="/outer_user/status/2000000000000000020"></a>
        <article role="none">
          <a href="/outer_user"><img src="https://pbs.twimg.com/profile_images/outer.jpg" alt=""></a>
          <a href="/outer_user">Outer User</a>
          <a href="/outer_user/status/2000000000000000020"><span>11m</span></a>
          <div lang="en" dir="ltr">Main post body</div>
          <article>
            <a href="/quoted_user/status/2000000000000000021"><time>1h</time></a>
            <div lang="en" dir="ltr">Quoted post body</div>
          </article>
        </article>
      </div>
      <div id="unrelated" role="article">
        <a href="https://example.org/outer_user/status/10">Unrelated link</a>
        <a href="/outer_user/status/10/photo/1">Not a post permalink</a>
      </div>
    `;
    const post = document.querySelector<HTMLElement>('#post')!;
    expect(findTweetArticles(document, { processed: false })).toEqual([post]);
    mockSendMessage.mockReset();
    mockSendMessage.mockResolvedValue({
      decisions: [{
        tweetId: '2000000000000000020',
        shouldFilter: false,
        matchedCategories: [],
        allScores: { ai_slop: 0.25 },
        latencyMs: 25,
        evaluatedAt: Date.now(),
      }],
    });

    scanTweets();
    await processBatch();

    expect(mockSendMessage).toHaveBeenCalledTimes(1);
    expect(mockSendMessage).toHaveBeenCalledWith(expect.objectContaining({
      type: 'EVALUATE_TWEETS',
      tweets: [expect.objectContaining({
        id: '2000000000000000020',
        authorUsername: 'outer_user',
        text: 'Main post body',
        quoteText: 'Quoted post body',
      })],
    }));
    expect(post.querySelectorAll('.jev-inspect-badge.jev-avatar-badge')).toHaveLength(1);
    expect(findTweetArticles(document, { processed: true })).toEqual([post]);
    expect(findTweetArticles(document, { processed: false })).toEqual([]);
  });
});

describe('current X status page', () => {
  it('matches the focused article by its self link, not a quote timestamp or media URL', async () => {
    const originalPath = location.pathname;
    history.replaceState(null, '', '/detail_user/status/2000000000000000030');
    try {
      document.body.innerHTML = `
        <main>
          <article id="focused">
            <a href="/detail_user">Detail User</a>
            <div dir="ltr" lang="en">Focused post body</div>
            <article>
              <a href="/quote_user/status/2000000000000000031"><time>2h</time></a>
              <div dir="ltr" lang="en">Quoted text</div>
            </article>
            <a href="/detail_user/status/2000000000000000030">Posted at 08:55</a>
          </article>
          <article>
            <a href="/detail_user/status/2000000000000000030/photo/1">Media</a>
          </article>
          <article>
            <a href="https://example.org/detail_user/status/2000000000000000030">External</a>
          </article>
        </main>
      `;
      const focused = document.getElementById('focused')!;
      expect(findTweetArticles(document)).toEqual([focused]);
      expect(await extractTweetData(focused)).toMatchObject({
        id: '2000000000000000030',
        authorUsername: 'detail_user',
        text: 'Focused post body',
        quoteText: 'Quoted text',
      });
    } finally {
      history.replaceState(null, '', originalPath);
    }
  });
});
