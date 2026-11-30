/**
 * Lightweight server-side text screening helper for user-generated content.
 *
 * NOTE: No external AI/moderation API provider is configured in this repository.
 * This helper does NOT rely exclusively on banned words and NEVER automatically
 * bans a user on a keyword match. Instead, it flags suspicious or high-risk
 * text (spam/scam URLs, severe abuse patterns, flooding) with
 * `flagged_text_review` so administrators can prioritize it in the manual
 * moderation queue, while all new/edited UGC remains `pending` until reviewed.
 */

export type ModerationScreeningReason =
  | 'manual_review_required'
  | 'flagged_text_review';

export interface TextScreeningResult {
  flagged: boolean;
  reason: ModerationScreeningReason;
}

const SUSPICIOUS_PATTERNS: RegExp[] = [
  // Unsolicited scam / phishing / external promo links
  /\b(?:https?:\/\/|www\.)\S+\.(?:ru|tk|ml|ga|cf|gq|xyz|top|click|loan)\b/i,
  // Common spam/scam phrases
  /\b(?:earn\s+\$?\d+\s+(?:daily|weekly|per\s+day)|crypto\s+giveaway|whatsapp\s+me\s+on|telegram\s+me\s+at)\b/i,
  // Severe harassment / self-harm / violence incitement patterns
  /\b(?:kill\s+yourself|kys|go\s+die|i\s+will\s+kill\s+you|rape\s+you)\b/i,
  // Severe hate/slur patterns (kept minimal; manual review handles context & false positives)
  /\b(?:nigger|faggot|kike|chink)\b/i,
];

function normalizeForScreening(value: string): string {
  return value
    .normalize('NFKC')
    // Strip zero-width characters used to evade filters
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function screenUgcText(
  ...fields: Array<string | null | undefined>
): TextScreeningResult {
  for (const raw of fields) {
    if (typeof raw !== 'string') continue;
    const normalized = normalizeForScreening(raw);
    if (!normalized) continue;

    // Repeated character flooding (e.g. 20+ identical chars in a row)
    if (/(.)\1{19,}/.test(normalized)) {
      return { flagged: true, reason: 'flagged_text_review' };
    }

    for (const pattern of SUSPICIOUS_PATTERNS) {
      if (pattern.test(normalized)) {
        return { flagged: true, reason: 'flagged_text_review' };
      }
    }
  }

  return { flagged: false, reason: 'manual_review_required' };
}
