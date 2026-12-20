export const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash'

// Returns the ordered list of Gemini models to try.
// Uses GEMINI_MODEL when explicitly configured, falling back to DEFAULT_GEMINI_MODEL.
export function geminiModels(override = process.env.GEMINI_MODEL): string[] {
  const primary = (override || '').trim()
  return [primary || DEFAULT_GEMINI_MODEL, DEFAULT_GEMINI_MODEL].filter(
    (m, i, a) => !!m && a.indexOf(m) === i,
  )
}
