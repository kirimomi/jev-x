import {
  GetSettingsRequest,
  GetSettingsResponse,
  PatchSettingsRequest,
} from '../messages.js';

const globalToggle = document.getElementById('global-toggle') as HTMLInputElement;
const apiStatusBadge = document.getElementById('api-status')!;
const openOptionsBtn = document.getElementById('open-options')!;

async function initPopup() {
  try {
    const req: GetSettingsRequest = { type: 'GET_SETTINGS' };
    const res: GetSettingsResponse = await chrome.runtime.sendMessage(req);

    if (res) {
      const mode = res.settings.usageMode;
      if (mode && mode !== 'filter') {
        for (const row of document.querySelectorAll<HTMLElement>('.toggle-row')) row.hidden = true;
        const pause = mode === 'scam' ? res.scamTrialDelay?.reason : undefined;
        apiStatusBadge.textContent = mode === 'scam'
          ? !res.hasGeminiApiKey ? 'Geminiキー未設定・広告のみ'
            : pause === 'limit' ? '試験の判定上限・まもなく再開'
            : pause === 'api' ? 'Gemini応答エラー・一時停止' : '勧誘判定の試験中'
          : mode === 'observe' ? '観察中' : '広告だけ非表示';
        apiStatusBadge.className = pause === 'api' || pause === 'limit' ? 'status-badge warning' : 'status-badge';
        return;
      }
      globalToggle.checked = res.settings.globalEnabled;
      const badgeToggle = document.getElementById('badge-toggle') as HTMLInputElement;
      if (badgeToggle) {
        badgeToggle.checked = res.settings.showDebugBadges !== false;
        badgeToggle.addEventListener('change', async () => {
          const patchReq: PatchSettingsRequest = {
            type: 'PATCH_SETTINGS',
            patch: { showDebugBadges: badgeToggle.checked },
          };
          await chrome.runtime.sendMessage(patchReq);
        });
      }

      const foldBannerToggle = document.getElementById('fold-banner-toggle') as HTMLInputElement;
      if (foldBannerToggle) {
        foldBannerToggle.checked = res.settings.showFoldBanner !== false;
        foldBannerToggle.addEventListener('change', async () => {
          const patchReq: PatchSettingsRequest = {
            type: 'PATCH_SETTINGS',
            patch: { showFoldBanner: foldBannerToggle.checked },
          };
          await chrome.runtime.sendMessage(patchReq);
        });
      }

      const activeHasKey =
        (res.settings.evaluationEngine ?? 'jev') === 'decisions'
          ? res.hasGeminiApiKey
          : res.hasApiKey;
      if (activeHasKey) {
        // This badge only proves the key is loaded; real connectivity is
        // verified by the connection test on the options page (Issue #16).
        apiStatusBadge.textContent = 'キー保存済み';
        apiStatusBadge.className = 'status-badge';
      } else {
        apiStatusBadge.textContent = 'モック動作中';
        apiStatusBadge.className = 'status-badge warning';
      }

      globalToggle.addEventListener('change', async () => {
        const patchReq: PatchSettingsRequest = {
          type: 'PATCH_SETTINGS',
          patch: { globalEnabled: globalToggle.checked },
        };
        await chrome.runtime.sendMessage(patchReq);
      });
    }
  } catch (error) {
    console.error('Popup init failed:', error);
  }
}

openOptionsBtn.addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

initPopup();
