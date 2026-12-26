/**
 * OGP (Open Graph Protocol) link card information
 */
export interface OgpCardInfo {
  title?: string;
  description?: string;
  domain?: string;
  url?: string;
}

/**
 * Evaluation engine:
 * - 'jev': TypeSafe AI (Jev) systemOne
 * - 'decisions': Gemini Decisions API (gemini-decision-2)
 */
export type EvaluationEngine = 'jev' | 'decisions';

/**
 * Image vision evaluation mode (engine-neutral, Issue #18 phase 2):
 * - 'local': Local NSFWJS in Offscreen Document (only affects adult_nsfw exposure)
 * - 'direct': Experimental direct image attachment to the active evaluation
 *   engine, Jev or Gemini Decisions (affects AI slop, scam text in images, adult, etc.)
 * - 'off': Text-only evaluation
 */
export type ImageVisionMode = 'local' | 'direct' | 'off';

/**
 * Image vision analysis result
 */
export interface ImageVisionResult {
  hasImages: boolean;
  imageCount: number;
  exposureScore: number; // 0.0 - 1.0 (skin/nudity ratio estimate)
  isLikelyNsfw: boolean;
  label: 'Neutral' | 'Sexy' | 'Explicit' | 'WarningOverlay' | 'Skipped' | 'DirectVision';
  details?: string;
  latencyMs?: number;
}

/**
 * Extracted Tweet / Post data from X (Twitter) DOM
 */
export interface TweetData {
  id: string;
  authorUsername: string;
  authorName?: string;
  text: string;
  ogp?: OgpCardInfo;
  quoteText?: string;
  imageAlts?: string[];
  /** Primary content image URL (1st image on pbs.twimg.com) for optional direct image evaluation */
  primaryImageUrl?: string;
  /** Resized small JPEG bytes attached by background service when imageVisionMode === 'direct' */
  attachedImageBytes?: Uint8Array;
  isReply?: boolean;
  hasSensitiveWarning?: boolean;
  vision?: ImageVisionResult;
}

/**
 * Filter Category Identifier
 */
export type CategoryId =
  | 'adult_nsfw'
  | 'rage_bait'
  | 'toxic_venting'
  | 'scam_hustle'
  | 'affiliate_spam'
  | 'thread_bait'
  | 'ai_slop'
  | 'impression_zombie';

/**
 * Configuration for a single filter category
 */
export interface CategoryDefinition {
  id: CategoryId;
  name: string;
  description: string;
  /** Natural language instruction question evaluated by Jev */
  instruction: string;
  /** Default threshold (0.0 - 1.0). Probability >= threshold triggers mask. */
  defaultThreshold: number;
  /** Whether enabled by default */
  defaultEnabled: boolean;
  /** Icon/emoji for UI badge */
  badgeIcon: string;
}

/**
 * User's customized category preference
 */
export interface CategorySetting {
  enabled: boolean;
  threshold: number;
}

/**
 * Full user filter preferences
 */
export interface UserFilterSettings {
  /** Non-legacy modes hide native ads without folding ordinary posts. */
  usageMode?: 'ads' | 'observe' | 'scam' | 'filter';
  categories: Record<CategoryId, CategorySetting>;
  globalEnabled: boolean;
  /** Whether to display a compact decision badge on every post */
  showDebugBadges: boolean;
  /** Whether to show accordion fold/unfold banner (true) or completely hide filtered posts without banner (false) */
  showFoldBanner: boolean;
  /** Whether to run local image recognition (pixel exposure analysis) - kept synced with imageVisionMode for compatibility */
  enableImageVision: boolean;
  /** Image recognition mode selection ('local' | 'direct' | 'off'). Defaults to 'local'. */
  imageVisionMode?: ImageVisionMode;
  /** Schema version for settings persistence & migration */
  settingsVersion?: number;
  /** Global multiplier applied to category thresholds (0.0 to 1.0, representing 0-100%). Defaults to 1.0 */
  globalSensitivityMultiplier?: number;
  /** Evaluation engine selection ('jev' | 'decisions'). Defaults to 'jev'. */
  evaluationEngine?: EvaluationEngine;
}

/**
 * Individual category evaluation result
 */
export interface CategoryScoreResult {
  categoryId: CategoryId;
  probability: number;
  matched: boolean;
  threshold: number;
}

/**
 * Overall filtering decision for a tweet
 */
export interface FilterDecision {
  tweetId: string;
  shouldFilter: boolean;
  primaryReason?: CategoryId;
  primaryProbability?: number;
  matchedCategories: CategoryScoreResult[];
  allScores?: Partial<Record<CategoryId, number>>;
  visionResult?: ImageVisionResult;
  evaluatedAt: number; // timestamp
  latencyMs: number;
}

/**
 * How far an API connection test got (Issue #16).
 * - 'no-key': no API key configured (mock mode)
 * - 'unreachable': the request itself failed (network error / timeout)
 * - 'auth-failed': the API responded but rejected the key (401/403 etc.)
 * - 'evaluation-failed': request went through but no usable answer came back
 * - 'ok': a real evaluation returned an answer
 */
export type ApiTestLevel = 'no-key' | 'unreachable' | 'auth-failed' | 'evaluation-failed' | 'ok';

export interface ApiConnectionTestResult {
  level: ApiTestLevel;
  latencyMs: number;
  error?: string;
  /** Which engine the test ran against */
  engine?: EvaluationEngine;
}
