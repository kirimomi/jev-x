export const OBSERVATION_KEY = 'jevObservationPostIds';
export const MAX_OBSERVED_POSTS = 100;

export function validPostId(value: unknown): value is string {
  return typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value);
}

export function normalizeObservedPosts(value: unknown): string[] {
  return Array.isArray(value) ? [...new Set(value.filter(validPostId))].slice(0, MAX_OBSERVED_POSTS) : [];
}

export function updateObservedPosts(postIds: string[], postId: unknown, marked: unknown): string[] {
  if (!validPostId(postId) || typeof marked !== 'boolean') throw new Error('Invalid observation');
  if (!marked) return postIds.includes(postId) ? postIds.filter((id) => id !== postId) : postIds;
  if (postIds.includes(postId)) return postIds;
  if (postIds.length >= MAX_OBSERVED_POSTS) throw new Error('Observation list full');
  return [postId, ...postIds];
}
