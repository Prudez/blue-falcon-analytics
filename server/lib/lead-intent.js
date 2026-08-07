// server/lib/lead-intent.js
//
// Decides whether a comment on a synced post reads as buyer intent worth
// turning into a lead, vs. generic engagement ("nice house 🔥").

const PHONE_RE = /(\+?254|0)[17]\d{8}/; // Kenyan mobile formats
const INTENT_WORDS =
  /\b(price|cost|available|availability|interested|dm me|dm|inbox|how much|book|viewing|visit|call me|contact)\b/i;

export function isHighIntentComment(text) {
  if (!text) return false;
  return PHONE_RE.test(text) || INTENT_WORDS.test(text);
}
