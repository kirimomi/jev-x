import { describe, it, expect, vi, beforeEach } from 'vitest';
import { OBSERVATION_KEY } from '../src/core/observations.js';
import { getDefaultUserSettings } from '../src/core/categories.js';
import { ExtensionRequest } from '../src/extension/messages.js';

describe('Background message security validation', () => {
  let messageHandler: (
    message: ExtensionRequest,
    sender: chrome.runtime.MessageSender,
    sendResponse: (response: any) => void
  ) => boolean;

  let storageData: Record<string, any> = {};

  beforeEach(async () => {
    storageData = {};
    vi.resetModules();

    // Mock chrome APIs before importing background
    (globalThis as any).chrome = {
      runtime: {
        id: 'valid-extension-id',
        onMessage: {
          addListener: vi.fn((fn) => {
            messageHandler = fn;
          }),
        },
      },
      storage: {
        local: {
          get: vi.fn(async (keys: string | string[]) => {
            const result: Record<string, any> = {};
            for (const k of typeof keys === 'string' ? [keys] : keys) {
              if (storageData[k] !== undefined) result[k] = storageData[k];
            }
            return result;
          }),
          set: vi.fn(async (items: Record<string, any>) => {
            Object.assign(storageData, items);
          }),
        },
      },
      tabs: {
        query: vi.fn().mockResolvedValue([]),
        sendMessage: vi.fn().mockResolvedValue(undefined),
      },
    };

    // Import background to register listener
    await import('../src/extension/background/index.js');
  });

  const optionsPage = { id: 'valid-extension-id', url: 'chrome-extension://valid-extension-id/options.html' };
  const call = (message: ExtensionRequest, sender: chrome.runtime.MessageSender = optionsPage) => new Promise((resolve) => messageHandler(message, sender, resolve));

  it('stops both evaluation requests and image analysis in ads-only mode', async () => {
    const sender = { id: 'valid-extension-id', url: 'https://x.com/home' };
    const evaluate = new Promise((resolve) => messageHandler({
      type: 'EVALUATE_TWEETS', tweets: [{ id: '12345', text: 'synthetic fixture', authorUsername: 'sample' }],
    }, sender, resolve));
    const image = new Promise((resolve) => messageHandler({
      type: 'ANALYZE_IMAGE_URL', url: 'https://pbs.twimg.com/media/test.jpg',
    }, sender, resolve));
    expect(await evaluate).toEqual({ decisions: [] });
    expect(await image).toEqual({ score: 0 });
  });

  it('stores only explicitly marked IDs, not extra fields; other origins cannot record', async () => {
    await call({ type: 'PATCH_SETTINGS', patch: { usageMode: 'observe' } });
    const sender = { id: 'valid-extension-id', url: 'https://x.com/home' };
    const message = { type: 'SET_OBSERVATION', postId: '12345', marked: true, text: 'not retained' } as const;
    expect(await new Promise((resolve) => messageHandler(message, sender, resolve)))
      .toEqual({ postIds: ['12345'] });
    expect(storageData[OBSERVATION_KEY]).toEqual(['12345']);
    const other = { ...sender, url: 'https://example.org/' };
    expect(await new Promise((resolve) => messageHandler(message, other, resolve)))
      .toEqual({ error: 'Observation unavailable' });
    const options = { ...sender, url: 'chrome-extension://valid-extension-id/options.html' };
    expect(await new Promise((resolve) => messageHandler({ ...message, marked: false }, options, resolve)))
      .toEqual({ postIds: [] });
    expect(storageData[OBSERVATION_KEY]).toEqual([]);
  });

  it('only sends text to Gemini from an X tab after explicit trial selection and key setup', async () => {
    const request = { type: 'EVALUATE_SCAM_TRIAL', body: 'Synthetic text', reply: false } as const;
    const xTab = { id: 'valid-extension-id', url: 'https://x.com/home', tab: { id: 42 } as chrome.tabs.Tab };
    const externalTab = { ...xTab, url: 'https://example.org/' };
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      answers: { scam_trial: { type: 'noul', noul: 0.9 } },
    })));
    try {
      const paused = { unavailable: true };
      expect(await call(request, xTab)).toEqual(paused);
      await call({ type: 'PATCH_SETTINGS', patch: { usageMode: 'scam' } });
      expect(await call(request, xTab)).toEqual(paused);
      await call({ type: 'SAVE_SETTINGS', settings: { ...getDefaultUserSettings(), usageMode: 'ads' }, geminiApiKey: 'fake-key' });
      expect(await call(request, xTab)).toEqual(paused);
      await call({ type: 'PATCH_SETTINGS', patch: { usageMode: 'scam' } });
      expect(await call(request, externalTab)).toEqual(paused);
      expect(await call(request, { ...xTab, url: 'https://x.com/i/chat' })).toEqual(paused);
      expect(await call(request, optionsPage)).toEqual(paused);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(await call(request, xTab)).toEqual({ candidate: true, evaluated: true });
      expect(await call(request, xTab)).toEqual({ delay: { reason: 'rate', retryAt: expect.any(Number) } });
      expect(fetchMock).toHaveBeenCalledOnce();
      expect(storageData).not.toHaveProperty('body');
    } finally {
      fetchMock.mockRestore();
    }
  });

  it('limits dispatch to 24 per minute across tabs and resumes after the window', async () => {
    const start = 1_800_000_000_000;
    const date = vi.spyOn(Date, 'now').mockReturnValue(start);
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({
      answers: { scam_trial: { type: 'noul', noul: 0.25 } },
    })));
    try {
      await call({ type: 'SAVE_SETTINGS', settings: { ...getDefaultUserSettings(), usageMode: 'scam' }, geminiApiKey: 'fake-key' });
      const check = (i: number) => call({ type: 'EVALUATE_SCAM_TRIAL', body: 'Post ' + i, reply: false }, {
        id: 'valid-extension-id', url: 'https://x.com/home', tab: { id: i % 2 } as chrome.tabs.Tab,
      });
      for (let i = 0; i < 24; i++) {
        date.mockReturnValue(start + i * 1200);
        expect(await check(i)).toEqual({ candidate: false, evaluated: true });
      }
      date.mockReturnValue(start + 24 * 1200);
      expect(await check(24)).toEqual({ delay: { reason: 'limit', retryAt: start + 60_000 } });
      expect(await call({ type: 'GET_SETTINGS' })).toMatchObject({ scamTrialDelay: { reason: 'limit' } });
      expect(fetchMock).toHaveBeenCalledTimes(24);
      date.mockReturnValue(start + 60_000);
      expect(await check(24)).toEqual({ candidate: false, evaluated: true });
      expect(fetchMock).toHaveBeenCalledTimes(25);
    } finally {
      date.mockRestore();
      fetchMock.mockRestore();
    }
  });

  it('rejects messages from invalid sender id', async () => {
    let response: any = null;
    const sender = { id: 'malicious-extension-id' } as chrome.runtime.MessageSender;

    messageHandler({ type: 'GET_SETTINGS' }, sender, (res) => {
      response = res;
    });

    await new Promise((r) => setTimeout(r, 20));
    expect(response).toEqual({ error: 'Unauthorized sender' });
  });

  it('rejects SAVE_SETTINGS originating from content script (sender has tab)', async () => {
    let response: any = null;
    const sender = {
      id: 'valid-extension-id',
      tab: { id: 123 } as chrome.tabs.Tab,
      url: 'https://x.com/home',
    } as chrome.runtime.MessageSender;

    messageHandler(
      { type: 'SAVE_SETTINGS', settings: getDefaultUserSettings() },
      sender,
      (res) => {
        response = res;
      }
    );

    await new Promise((r) => setTimeout(r, 20));
    expect(response?.error).toContain('SAVE_SETTINGS is only permitted from extension pages');
  });

  it('rejects ANALYZE_IMAGE_URL with non-twimg domain', async () => {
    let response: any = null;
    const sender = {
      id: 'valid-extension-id',
    } as chrome.runtime.MessageSender;

    messageHandler(
      { type: 'ANALYZE_IMAGE_URL', url: 'https://malicious.example.com/exploit.png' },
      sender,
      (res) => {
        response = res;
      }
    );

    await new Promise((r) => setTimeout(r, 20));
    expect(response?.error).toContain('ANALYZE_IMAGE_URL only allows https://pbs.twimg.com/');
  });

  it('rejects PATCH_SETTINGS originating from content script (sender has tab)', async () => {
    let response: any = null;
    const sender = {
      id: 'valid-extension-id',
      tab: { id: 123 } as chrome.tabs.Tab,
      url: 'https://x.com/home',
    } as chrome.runtime.MessageSender;

    messageHandler(
      { type: 'PATCH_SETTINGS', patch: { globalEnabled: false } },
      sender,
      (res) => {
        response = res;
      }
    );

    await new Promise((r) => setTimeout(r, 20));
    expect(response?.error).toContain('PATCH_SETTINGS is only permitted from extension pages');
  });

  it('accepts and persists PATCH_SETTINGS from extension page', async () => {
    let response: any = null;
    const sender = {
      id: 'valid-extension-id',
      url: 'chrome-extension://valid-extension-id/popup.html',
    } as chrome.runtime.MessageSender;

    messageHandler(
      { type: 'PATCH_SETTINGS', patch: { showDebugBadges: false } },
      sender,
      (res) => {
        response = res;
      }
    );

    await new Promise((r) => setTimeout(r, 20));
    expect(response?.settings?.showDebugBadges).toBe(false);
    expect(storageData.userSettings?.showDebugBadges).toBe(false);
  });
});
