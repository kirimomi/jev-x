import { TweetData, FilterDecision, UserFilterSettings, ApiConnectionTestResult } from '../types/index.js';

export interface EvaluateTweetsRequest {
  type: 'EVALUATE_TWEETS';
  tweets: TweetData[];
  /** Correlates the request with a pushed result (EvaluateTweetsResultMessage). */
  requestId?: string;
}

export interface EvaluateTweetsResponse {
  decisions: FilterDecision[];
  showDebugBadges?: boolean;
  showFoldBanner?: boolean;
}

/**
 * Result pushed from the background to the tab via chrome.tabs.sendMessage
 * (Issue #17). Some browsers (Orion on iPad) drop the sendMessage response
 * addressed to content scripts even though the background did evaluate and
 * call sendResponse; this one-way push is the fallback delivery path.
 */
export interface EvaluateTweetsResultMessage {
  type: 'EVALUATE_TWEETS_RESULT';
  requestId: string;
  decisions: FilterDecision[];
  showDebugBadges?: boolean;
  showFoldBanner?: boolean;
}

export interface EvaluateScamTrialRequest {
  type: 'EVALUATE_SCAM_TRIAL';
  body: string;
  quote?: string;
  reply: boolean;
}

export type ScamTrialDelay = { reason: 'rate' | 'limit' | 'api'; retryAt: number };

export type EvaluateScamTrialResponse =
  | { candidate: boolean; evaluated: true }
  | { delay: ScamTrialDelay }
  | { unavailable: true };

export interface GetSettingsRequest {
  type: 'GET_SETTINGS';
}

export interface GetSettingsResponse {
  settings: UserFilterSettings;
  hasApiKey: boolean;
  hasGeminiApiKey: boolean;
  scamTrialDelay?: ScamTrialDelay;
}

export interface SaveSettingsRequest {
  type: 'SAVE_SETTINGS';
  settings: UserFilterSettings;
  apiKey?: string;
  geminiApiKey?: string;
}

export interface SaveSettingsResponse {
  success: boolean;
}

export interface PatchSettingsRequest {
  type: 'PATCH_SETTINGS';
  patch: Partial<UserFilterSettings>;
}

export interface PatchSettingsResponse {
  settings: UserFilterSettings;
}

export interface SettingsUpdatedMessage {
  type: 'SETTINGS_UPDATED';
  settings: UserFilterSettings;
  hasGeminiApiKey: boolean;
}

export interface SetObservationRequest {
  type: 'SET_OBSERVATION';
  postId: string;
  marked: boolean;
}

export interface SetObservationResponse {
  postIds: string[];
}

export interface AnalyzeImageUrlRequest {
  type: 'ANALYZE_IMAGE_URL';
  url: string;
}

export interface AnalyzeImageUrlResponse {
  score: number;
}

export interface TestApiRequest {
  type: 'TEST_API';
}

export type TestApiResponse = ApiConnectionTestResult;

export interface ErrorResponse {
  error: string;
}

export type ExtensionRequest =
  | EvaluateTweetsRequest
  | EvaluateScamTrialRequest
  | GetSettingsRequest
  | SaveSettingsRequest
  | PatchSettingsRequest
  | SetObservationRequest
  | AnalyzeImageUrlRequest
  | TestApiRequest;

export type MessageMap = {
  EVALUATE_TWEETS: { request: EvaluateTweetsRequest; response: EvaluateTweetsResponse };
  EVALUATE_SCAM_TRIAL: { request: EvaluateScamTrialRequest; response: EvaluateScamTrialResponse };
  GET_SETTINGS: { request: GetSettingsRequest; response: GetSettingsResponse };
  SAVE_SETTINGS: { request: SaveSettingsRequest; response: SaveSettingsResponse };
  PATCH_SETTINGS: { request: PatchSettingsRequest; response: PatchSettingsResponse };
  SET_OBSERVATION: { request: SetObservationRequest; response: SetObservationResponse };
  ANALYZE_IMAGE_URL: { request: AnalyzeImageUrlRequest; response: AnalyzeImageUrlResponse };
  TEST_API: { request: TestApiRequest; response: TestApiResponse };
};

/**
 * Type-safe wrapper around chrome.runtime.sendMessage
 */
export async function sendExtensionMessage<M extends ExtensionRequest>(
  message: M
): Promise<MessageMap[M['type']]['response']> {
  const res = await chrome.runtime.sendMessage(message);
  if (res && typeof res === 'object' && 'error' in res && typeof res.error === 'string') {
    throw new Error(res.error);
  }
  return res as MessageMap[M['type']]['response'];
}
