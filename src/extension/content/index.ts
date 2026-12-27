import './style.css';
import { UserFilterSettings } from '../../types/index.js';
import { OBSERVATION_KEY } from '../../core/observations.js';
import { markDiag } from '../diag.js';
import { sendExtensionMessage } from '../messages.js';
import { scanTweets, throttledScan, reapplySettingsToRenderedPosts, setFilteringActive } from './scheduler.js';
import { setSimpleMode, scheduleSimpleScan } from './simpleMode.js';
import { handleObservationStorageChange, scheduleObservationScan, setObservationActive } from './observations.js';

export { extractTweetData } from './dom/extract.js';

type Mode = 'ads' | 'observe' | 'scam' | 'filter' | 'off';
let mode: Mode = 'off';
let generation = 0;
setFilteringActive(false);

function applySettings(settings: UserFilterSettings, hasGeminiApiKey: boolean): void {
  const usageMode = settings.usageMode ?? 'filter';
  const next = usageMode === 'filter' && !settings.globalEnabled ? 'off' : usageMode;
  const changed = mode !== next;
  mode = next;
  setFilteringActive(mode === 'filter');
  setObservationActive(mode === 'observe');
  setSimpleMode(mode === 'ads' || mode === 'observe' || mode === 'scam', mode === 'scam' && hasGeminiApiKey);
  if (mode === 'filter') {
    if (changed) markDiag('content.injected');
    reapplySettingsToRenderedPosts(settings);
    throttledScan();
  }
}

if (typeof chrome !== 'undefined' && chrome.runtime?.id) {
  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === 'SETTINGS_UPDATED' && message.settings) {
      generation++;
      applySettings(message.settings, message.hasGeminiApiKey === true);
    }
  });
  chrome.storage?.onChanged?.addListener((changes, area) => {
    if (area === 'local' && changes[OBSERVATION_KEY]) {
      handleObservationStorageChange(changes[OBSERVATION_KEY].newValue);
    }
  });
  // Stay idle until the settings have loaded. In particular do not extract
  // or send anything on startup while the saved mode is still unknown.
  void sendExtensionMessage({ type: 'GET_SETTINGS' }).then((result) => {
    if (generation === 0 && result?.settings) applySettings(result.settings, result.hasGeminiApiKey);
  }).catch(() => undefined);
}

const observer = new MutationObserver(() => {
  if (mode === 'filter') throttledScan();
  if (mode === 'observe') scheduleObservationScan();
  scheduleSimpleScan();
});
observer.observe(document.body, {
  childList: true,
  subtree: true,
  characterData: true,
  attributes: true,
  attributeFilter: ['href', 'role', 'data-testid', 'lang', 'dir', 'aria-label', 'src'],
});

window.addEventListener('pageshow', () => scheduleSimpleScan());

// The first render may be delayed by X's client-side hydration.
for (const delay of [500, 1500, 3000]) {
  setTimeout(() => {
    if (mode === 'filter') scanTweets();
    if (mode === 'observe') scheduleObservationScan();
    scheduleSimpleScan();
  }, delay);
}
