import { OBSERVATION_KEY, normalizeObservedPosts, updateObservedPosts } from '../../core/observations.js';
import { FilterEngine } from '../../core/filterEngine.js';
import { getDefaultUserSettings } from '../../core/categories.js';
import { UserFilterSettings, TweetData, EvaluationEngine } from '../../types/index.js';
import { ExtensionRequest, type ScamTrialDelay } from '../messages.js';
import { markDiag } from '../diag.js';
import { isScamTrialRoute, prepareScamTrialInput, SCAM_TRIAL_MAX_REQUESTS, SCAM_TRIAL_WINDOW_MS } from '../../core/scamTrial.js';
import { normalizeSettings, CURRENT_SETTINGS_VERSION } from '../../core/settings.js';
import { analyzeImageWithLocalNsfw } from './localNsfwService.js';
import { prepareImageForJev } from './jevImageService.js';

let filterEngine: FilterEngine | null = null;
let currentSettings: UserFilterSettings = getDefaultUserSettings();
let currentApiKey: string | undefined = undefined;
let currentGeminiApiKey: string | undefined = undefined;
let initPromise: Promise<void> | null = null;
let nextTrialAt = 0;
let trialErrorUntil = 0;
const trialRequestTimes: number[] = [];
const TRIAL_WINDOW_KEY = 'jevScamTrialWindow';

async function saveTrialWindow(): Promise<void> {
  await chrome.storage.session?.set({ [TRIAL_WINDOW_KEY]: { times: [...trialRequestTimes], errorUntil: trialErrorUntil } });
}

function getTrialDelay(now: number): ScamTrialDelay | undefined {
  while (trialRequestTimes.length && trialRequestTimes[0] + SCAM_TRIAL_WINDOW_MS <= now) trialRequestTimes.shift();
  if (trialErrorUntil > now) return { reason: 'api', retryAt: trialErrorUntil };
  if (trialRequestTimes.length >= SCAM_TRIAL_MAX_REQUESTS) return { reason: 'limit', retryAt: trialRequestTimes[0] + SCAM_TRIAL_WINDOW_MS };
  if (now < nextTrialAt) return { reason: 'rate', retryAt: nextTrialAt };
  return undefined;
}
let trialRevision = 0;
let observationQueue: Promise<unknown> = Promise.resolve();

function filteringEnabled(): boolean {
  return currentSettings.usageMode === 'filter' && currentSettings.globalEnabled;
}

function activeEngine(): EvaluationEngine {
  return currentSettings.evaluationEngine ?? 'jev';
}

function createFilterEngine(): FilterEngine {
  return new FilterEngine({
    apiKey: currentApiKey,
    geminiApiKey: currentGeminiApiKey,
    engine: activeEngine(),
  });
}

/**
 * Broadcast updated settings to all open x.com / twitter.com tabs
 */
async function broadcastSettings(settings: UserFilterSettings): Promise<void> {
  try {
    const tabs = await chrome.tabs.query({ url: ['*://*.x.com/*', '*://*.twitter.com/*'] });
    for (const tab of tabs) {
      if (tab.id) {
        chrome.tabs.sendMessage(tab.id, {
          type: 'SETTINGS_UPDATED',
          settings,
          hasGeminiApiKey: Boolean(currentGeminiApiKey),
        }).catch(() => {
          // Tab may not have content script loaded or ready; ignore
        });
      }
    }
  } catch (err) {
    console.debug('[jev-x background] Tab broadcast notice:', err);
  }
}

async function initEngine(): Promise<void> {
  try {
    const windowState = (await chrome.storage.session?.get(TRIAL_WINDOW_KEY))?.[TRIAL_WINDOW_KEY] as { times?: unknown; errorUntil?: unknown } | undefined;
    const now = Date.now();
    if (Array.isArray(windowState?.times)) {
      trialRequestTimes.push(...windowState.times.filter((t: unknown): t is number =>
        typeof t === 'number' && t > now - SCAM_TRIAL_WINDOW_MS && t <= now,
      ).sort((a: number, b: number) => a - b).slice(-SCAM_TRIAL_MAX_REQUESTS));
      nextTrialAt = (trialRequestTimes.at(-1) ?? 0) + 1000;
    }
    if (typeof windowState?.errorUntil === 'number' && windowState.errorUntil > now &&
        windowState.errorUntil <= now + SCAM_TRIAL_WINDOW_MS) trialErrorUntil = windowState.errorUntil;
  } catch {
    // Session storage is not implemented by every browser.
  }
  const data = await chrome.storage.local.get(['userSettings', 'typesafeApiKey', 'geminiApiKey']);
  if (data.userSettings) {
    const raw = data.userSettings;
    const normalized = normalizeSettings(raw);
    currentSettings = normalized;

    // If legacy settings were migrated, persist the normalized settings back
    const rawObj = raw as Record<string, any>;
    if (typeof raw === 'object' && raw !== null && (!('settingsVersion' in rawObj) || rawObj.settingsVersion < CURRENT_SETTINGS_VERSION)) {
      await chrome.storage.local.set({ userSettings: normalized });
    }
  } else {
    currentSettings = getDefaultUserSettings();
  }

  if (data.typesafeApiKey) {
    currentApiKey = data.typesafeApiKey as string;
  }
  if (data.geminiApiKey) {
    currentGeminiApiKey = data.geminiApiKey as string;
  }

  filterEngine = createFilterEngine();

  markDiag(
    'background.init',
    `engine=${activeEngine()} mockMode=${filterEngine.mockMode} hasApiKey=${Boolean(currentApiKey)} hasGeminiApiKey=${Boolean(currentGeminiApiKey)}`
  );
  console.log('[jev-x background] Initialized engine:', activeEngine(), 'mockMode:', filterEngine.mockMode, 'showBadges:', currentSettings.showDebugBadges);
}

function ensureEngine(): Promise<void> {
  if (!initPromise) {
    initPromise = initEngine();
  }
  return initPromise;
}

// Initial setup
ensureEngine();

// Handle messages from content script or options page
chrome.runtime.onMessage.addListener((message: ExtensionRequest, sender, sendResponse) => {
  (async () => {
    try {
      // Validate sender identity
      if (sender.id !== chrome.runtime?.id) {
        markDiag(
          'background.error',
          `unauthorized sender for ${message.type}: senderId=${sender.id ?? 'none'} tab=${sender.tab?.id ?? 'none'}`
        );
        sendResponse({ error: 'Unauthorized sender' });
        return;
      }

      await ensureEngine();

      switch (message.type) {
        case 'SET_OBSERVATION': {
          const senderUrl = new URL(sender.url ?? 'about:blank');
          const fromTimeline = senderUrl.protocol === 'https:' &&
            ['x.com', 'twitter.com'].includes(senderUrl.hostname);
          const fromOptions = senderUrl.protocol === 'chrome-extension:' &&
            senderUrl.host === chrome.runtime.id;
          if ((!fromTimeline && !fromOptions) ||
              (message.marked && (!fromTimeline || currentSettings.usageMode !== 'observe'))) {
            sendResponse({ error: 'Observation unavailable' });
            return;
          }
          const saving = observationQueue.then(async () => {
            const data = await chrome.storage.local.get(OBSERVATION_KEY);
            const before = normalizeObservedPosts(data[OBSERVATION_KEY]);
            const postIds = updateObservedPosts(before, message.postId, message.marked);
            if (postIds !== before) await chrome.storage.local.set({ [OBSERVATION_KEY]: postIds });
            return { postIds };
          });
          observationQueue = saving.catch(() => undefined);
          sendResponse(await saving);
          break;
        }

        case 'EVALUATE_SCAM_TRIAL': {
          const source = new URL(sender.url ?? 'about:blank');
          const input = prepareScamTrialInput(message.body, message.quote, message.reply);
          if (!sender.tab || source.protocol !== 'https:' ||
              !['x.com', 'twitter.com'].includes(source.hostname) || !isScamTrialRoute(source.pathname) ||
              currentSettings.usageMode !== 'scam' || !currentGeminiApiKey || !input) {
            sendResponse({ unavailable: true });
            return;
          }
          const now = Date.now();
          const delay = getTrialDelay(now);
          if (delay) {
            sendResponse({ delay });
            return;
          }
          const revision = trialRevision;
          trialRequestTimes.push(now);
          nextTrialAt = now + 1000;
          try {
            await saveTrialWindow().catch(() => undefined);
            if (revision !== trialRevision) {
              sendResponse({ unavailable: true });
              return;
            }
            const candidate = await filterEngine!.evaluateScamTrial(input);
            if (revision !== trialRevision || currentSettings.usageMode !== 'scam') {
              sendResponse({ unavailable: true });
            } else if (candidate === null) {
              throw new Error('Missing Gemini verdict');
            } else {
              sendResponse({ candidate, evaluated: true });
            }
          } catch {
            if (revision !== trialRevision) {
              sendResponse({ unavailable: true });
            } else {
              trialErrorUntil = Date.now() + SCAM_TRIAL_WINDOW_MS;
              await saveTrialWindow().catch(() => undefined);
              sendResponse({ delay: { reason: 'api', retryAt: trialErrorUntil } });
            }
          }
          break;
        }

        case 'EVALUATE_TWEETS': {
          if (!filteringEnabled()) {
            sendResponse({ decisions: [] });
            return;
          }
          markDiag('background.receive', `tweets=${message.tweets.length}`);
          const visionMode = currentSettings.imageVisionMode ?? (currentSettings.enableImageVision === false ? 'off' : 'local');
          let tweetsToEvaluate: TweetData[] = message.tweets;

          // Direct image mode: attach the downscaled 1st image (~30KB JPEG)
          // for whichever engine is active; both Jev and Gemini Decisions
          // consume attached images (Issue #18 phase 2).
          const activeEngineKey = activeEngine() === 'decisions' ? currentGeminiApiKey : currentApiKey;
          if (visionMode === 'direct' && activeEngineKey) {
            tweetsToEvaluate = await Promise.all(
              message.tweets.map(async (tweet) => {
                if (!tweet.primaryImageUrl || tweet.hasSensitiveWarning) {
                  return tweet;
                }
                const prepared = await prepareImageForJev(tweet.primaryImageUrl);
                if (!prepared) {
                  return tweet;
                }
                return {
                  ...tweet,
                  attachedImageBytes: prepared.bytes,
                  vision: {
                    hasImages: true,
                    imageCount: tweet.vision?.imageCount || 1,
                    exposureScore: 0,
                    isLikelyNsfw: false,
                    label: 'DirectVision',
                    latencyMs: prepared.latencyMs,
                  },
                };
              })
            );
          }

          if (!filteringEnabled()) {
            sendResponse({ decisions: [] });
            return;
          }
          const decisions = await filterEngine!.evaluateBatch(tweetsToEvaluate, currentSettings);
          const meta = filterEngine!.lastRunMeta;
          let evalDetail = `engine=${activeEngine()} decisions=${decisions.length}`;
          if (meta && Object.keys(meta.confidences).length > 0) {
            const conf = Object.entries(meta.confidences)
              .map(([k, v]) => `${k}:${(v as number).toFixed(2)}`)
              .join(',');
            evalDetail += ` conf(last)=${conf}`;
          }
          if (meta?.imageAttached) {
            evalDetail += ' image=attached';
          } else if (meta?.imageFallback) {
            evalDetail += ' image=text-fallback';
          }
          if (meta?.error) {
            evalDetail += ` error=${meta.error}`;
          }
          markDiag('background.evalDone', evalDetail);
          const responsePayload = {
            decisions,
            showDebugBadges: currentSettings.showDebugBadges !== false,
            showFoldBanner: currentSettings.showFoldBanner !== false,
          };
          sendResponse(responsePayload);

          // Fallback delivery (Issue #17): also push the result to the tab.
          // Some browsers drop the sendMessage response addressed to content
          // scripts; the content side takes whichever path arrives first.
          if (message.requestId && sender.tab?.id != null) {
            try {
              const ack = await chrome.tabs.sendMessage(sender.tab.id, {
                type: 'EVALUATE_TWEETS_RESULT',
                requestId: message.requestId,
                ...responsePayload,
              });
              markDiag(
                'background.pushResult',
                `requestId=${message.requestId} ack=${JSON.stringify(ack) ?? 'none'}`
              );
            } catch (pushErr) {
              markDiag(
                'background.error',
                `pushResult failed: ${pushErr instanceof Error ? pushErr.message : String(pushErr)}`
              );
            }
          }
          break;
        }

        case 'GET_SETTINGS': {
          sendResponse({
            settings: currentSettings,
            scamTrialDelay: currentSettings.usageMode === 'scam' ? getTrialDelay(Date.now()) : undefined,
            hasApiKey: Boolean(currentApiKey),
            hasGeminiApiKey: Boolean(currentGeminiApiKey),
          });
          break;
        }

        case 'SAVE_SETTINGS': {
          // Verify that SAVE_SETTINGS originates only from extension UI pages (popup/options), not content script
          const isFromExtensionPage = !sender.tab || Boolean(sender.url?.startsWith('chrome-extension://'));
          if (!isFromExtensionPage) {
            sendResponse({ error: 'Unauthorized: SAVE_SETTINGS is only permitted from extension pages' });
            return;
          }

          const normalized = normalizeSettings(message.settings);
          trialRevision++;
          currentSettings = normalized;
          const toSave: Record<string, any> = { userSettings: normalized };

          if (message.apiKey !== undefined) {
            currentApiKey = message.apiKey;
            toSave.typesafeApiKey = message.apiKey;
          }
          if (message.geminiApiKey !== undefined) {
            currentGeminiApiKey = message.geminiApiKey;
            toSave.geminiApiKey = message.geminiApiKey;
          }

          await chrome.storage.local.set(toSave);

          // Re-initialize engine with updated keys / engine selection
          filterEngine = createFilterEngine();

          await broadcastSettings(currentSettings);
          sendResponse({ success: true });
          break;
        }

        case 'PATCH_SETTINGS': {
          const isFromExtensionPage = !sender.tab || Boolean(sender.url?.startsWith('chrome-extension://'));
          if (!isFromExtensionPage) {
            sendResponse({ error: 'Unauthorized: PATCH_SETTINGS is only permitted from extension pages' });
            return;
          }

          const merged = {
            ...currentSettings,
            ...message.patch,
            categories: {
              ...currentSettings.categories,
              ...(message.patch.categories || {}),
            },
          };
          const normalized = normalizeSettings(merged);
          trialRevision++;
          currentSettings = normalized;
          await chrome.storage.local.set({ userSettings: normalized });
          await broadcastSettings(currentSettings);
          sendResponse({ settings: currentSettings });
          break;
        }

        case 'TEST_API': {
          // Spends a small amount of API quota; only allow it from extension UI pages
          const isFromExtensionPage = !sender.tab || Boolean(sender.url?.startsWith('chrome-extension://'));
          if (!isFromExtensionPage) {
            sendResponse({ error: 'Unauthorized: TEST_API is only permitted from extension pages' });
            return;
          }

          const result = await filterEngine!.testConnection();
          markDiag(
            'background.apiTest',
            `engine=${result.engine ?? activeEngine()} level=${result.level} latencyMs=${result.latencyMs}${result.error ? ` error=${result.error}` : ''}`
          );
          sendResponse(result);
          break;
        }

        case 'ANALYZE_IMAGE_URL': {
          // Restrict image fetching only to legitimate Twitter/X media CDNs
          if (!message.url || !message.url.startsWith('https://pbs.twimg.com/')) {
            sendResponse({ error: 'Unauthorized: ANALYZE_IMAGE_URL only allows https://pbs.twimg.com/' });
            return;
          }
          if (!filteringEnabled()) {
            sendResponse({ score: 0 });
            return;
          }

          const visionMode = currentSettings.imageVisionMode ?? (currentSettings.enableImageVision === false ? 'off' : 'local');
          // Skip local NSFWJS when mode is 'off' or 'direct', or when adult_nsfw category itself is disabled
          if (visionMode !== 'local' || currentSettings.categories?.adult_nsfw?.enabled === false) {
            sendResponse({ score: -1 });
            return;
          }

          const score = await analyzeImageWithLocalNsfw(message.url);
          sendResponse({ score });
          break;
        }

        default:
          sendResponse({ error: 'Unknown request type' });
      }
    } catch (err) {
      markDiag('background.error', `${message.type}: ${err instanceof Error ? err.message : String(err)}`);
      console.error('[jev-x background] Message processing error:', err);
      sendResponse({ error: String(err) });
    }
  })();

  return true; // Keep message channel open for async response
});
