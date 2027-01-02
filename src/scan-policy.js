// Decision policy for rapid scanning. Kept separate from the UI so the
// confidence/margin thresholds are unit-testable without a camera.

export const RAPID_MIN_CONFIDENCE = 0.86;
export const RAPID_MIN_MARGIN = 0.06;

export function suggestionMargin(ranked, index = 0) {
  if (!Array.isArray(ranked) || !ranked.length) return 0;
  if (index > 0) return 0;
  const top = ranked[0];
  const runnerUp = ranked[1];
  if (runnerUp) return Math.max(0, top.confidence - runnerUp.confidence);
  return 1;
}

export function shouldAutoAddSuggestion(ranked, options = {}) {
  const minConfidence = options.minConfidence ?? RAPID_MIN_CONFIDENCE;
  const minMargin = options.minMargin ?? RAPID_MIN_MARGIN;
  if (!Array.isArray(ranked) || ranked.length !== 1) return false;
  const top = ranked[0];
  if (!top || !Number.isFinite(top.confidence)) return false;
  if (top.confidence < minConfidence) return false;
  return suggestionMargin(ranked, 0) >= minMargin;
}

export function isAmbiguousSuggestion(ranked, options = {}) {
  const minMargin = options.minMargin ?? RAPID_MIN_MARGIN;
  if (!Array.isArray(ranked) || ranked.length < 2) return false;
  return suggestionMargin(ranked, 0) < minMargin;
}

export function suggestScanMessage(ranked, options = {}) {
  const minMargin = options.minMargin ?? RAPID_MIN_MARGIN;
  if (Array.isArray(ranked) && ranked.length > 1 && suggestionMargin(ranked, 0) < minMargin) {
    return 'Multiple cards share these facts — check Power/Might before adding.';
  }
  return null;
}
