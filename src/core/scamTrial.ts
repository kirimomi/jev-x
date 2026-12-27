export const SCAM_TRIAL_QUESTION = "Is the author personally soliciting participation in an obviously suspicious side-income offer? Answer yes only when both are explicit: (1) an invitation to enroll, send a direct message, register externally, or send money and (2) a concrete warning sign such as guaranteed easy earnings, payment needed to unlock earnings, or an implausibly assured income claim. An attributed quote is not the author's endorsement. Answer no for warnings, discussion, personal experiences, transparent campaigns or advertising, and ambiguous links or replies without enough context. Do not infer intent from keywords, account identity, or platform alone.";
export const SCAM_TRIAL_THRESHOLD = 0.8;
export const SCAM_TRIAL_MAX_REQUESTS = 24;
export const SCAM_TRIAL_WINDOW_MS = 60_000;
const MAX_PART_LENGTH = 1500;

export function isScamTrialRoute(pathname: string): boolean {
  return pathname === '/home' || pathname === '/search' || /^\/[A-Za-z0-9_]+\/status\/\d+\/?$/.test(pathname);
}

export interface ScamTrialInput {
  body: string;
  quote?: string;
  reply: boolean;
}

function cleanText(value: string): string {
  return value.trim()
    .replace(/https?:\/\/[^\s]+/gi, '[URL]')
    .replace(/@[a-z0-9_]{1,15}\b/gi, '@[user]');
}

export function prepareScamTrialInput(body: unknown, quote: unknown, reply: unknown): ScamTrialInput | null {
  if (typeof body !== 'string' || typeof reply !== 'boolean' || body.length > MAX_PART_LENGTH ||
      (quote !== undefined && (typeof quote !== 'string' || quote.length > MAX_PART_LENGTH))) return null;
  const text = cleanText(body);
  if (!text || text === '[URL]') return null;
  return { body: text, quote: typeof quote === 'string' ? cleanText(quote) || undefined : undefined, reply };
}

export function formatScamTrialInput(input: ScamTrialInput): string {
  return '[投稿者]: @sample\n\n' + (input.reply ? '[投稿種別]: 他ユーザーへの返信 (リプライ)\n\n' : '') +
    '[本文]:\n' + input.body + (input.quote ? '\n\n[引用元ポスト]:\n' + input.quote : '');
}

export function isScamTrialCandidate(score: unknown): boolean {
  return typeof score === 'number' && score >= SCAM_TRIAL_THRESHOLD && score <= 1;
}
