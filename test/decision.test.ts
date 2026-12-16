import { describe, it, expect } from 'vitest';
import { decide, createUnfilteredDecision } from '../src/core/decision.js';
import { getDefaultUserSettings } from '../src/core/categories.js';
import { TweetData, CategoryId } from '../src/types/index.js';

describe('createUnfilteredDecision', () => {
  it('creates clean unfiltered decision', () => {
    const decision = createUnfilteredDecision('tweet-99', 42);
    expect(decision.tweetId).toBe('tweet-99');
    expect(decision.shouldFilter).toBe(false);
    expect(decision.matchedCategories).toEqual([]);
    expect(decision.latencyMs).toBe(42);
  });
});

describe('decide', () => {
  const defaultSettings = getDefaultUserSettings();

  it('matches category when score exceeds threshold and selects highest probability as primaryReason', () => {
    const tweet: TweetData = {
      id: 't-1',
      authorUsername: 'user1',
      text: 'Test content',
    };
    const scores: Partial<Record<CategoryId, number>> = {
      ai_slop: 0.9,
      thread_bait: 0.8,
    };

    const decision = decide(scores, tweet, defaultSettings, 10);
    expect(decision.shouldFilter).toBe(true);
    expect(decision.primaryReason).toBe('ai_slop');
    expect(decision.primaryProbability).toBe(0.9);
    expect(decision.matchedCategories.length).toBe(2);
  });

  it('returns shouldFilter=false while preserving allScores when globalEnabled is false', () => {
    const tweet: TweetData = {
      id: 't-2',
      authorUsername: 'user2',
      text: 'Adult post',
    };
    const scores: Partial<Record<CategoryId, number>> = {
      adult_nsfw: 0.95,
    };
    const settings = { ...defaultSettings, globalEnabled: false };

    const decision = decide(scores, tweet, settings, 15);
    expect(decision.shouldFilter).toBe(false);
    expect(decision.matchedCategories).toEqual([]);
    expect(decision.allScores).toEqual(scores);
  });

  it('handles full-range [0, 1] boundary scores correctly', () => {
    const tweet: TweetData = {
      id: 't-3',
      authorUsername: 'user3',
      text: 'Boundary test',
    };

    // All-zero scores stay unfiltered at default thresholds
    const zeroDecision = decide(
      { adult_nsfw: 0, ai_slop: 0, rage_bait: 0 },
      tweet,
      defaultSettings,
      5
    );
    expect(zeroDecision.shouldFilter).toBe(false);
    expect(zeroDecision.primaryReason).toBeUndefined();
    expect(zeroDecision.primaryProbability).toBeUndefined();
    expect(zeroDecision.allScores).toEqual({ adult_nsfw: 0, ai_slop: 0, rage_bait: 0 });

    // Score of 1.0 matches even when effective threshold reaches 1.0 (e.g. 0.5 * 2.0)
    const maxThresholdSettings = { ...defaultSettings, globalSensitivityMultiplier: 2.0 };
    const oneDecision = decide({ ai_slop: 1, rage_bait: 0.99 }, tweet, maxThresholdSettings, 5);
    expect(oneDecision.shouldFilter).toBe(true);
    expect(oneDecision.primaryReason).toBe('ai_slop');
    expect(oneDecision.primaryProbability).toBe(1);
    expect(oneDecision.matchedCategories).toHaveLength(1);

    // Score of 0.0 matches when effective threshold is 0.0 (multiplier = 0) and preserves primaryProbability = 0
    const zeroThresholdSettings = { ...defaultSettings, globalSensitivityMultiplier: 0 };
    const zeroMatched = decide({ adult_nsfw: 0 }, tweet, zeroThresholdSettings, 5);
    expect(zeroMatched.shouldFilter).toBe(true);
    expect(zeroMatched.primaryReason).toBeDefined();
    expect(zeroMatched.primaryProbability).toBe(0);
  });
});
