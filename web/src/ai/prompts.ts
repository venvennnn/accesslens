/** Versioned prompts. Remote Config key `capture_prompt_version` selects the capture prompt. */

export const PROMPT_VERSION = "v1";

export const CAPTURE_PROMPTS: Record<string, string> = {
  v1: "You are an accessibility surveyor. Look at the photo of a street or building entrance. Identify the single most significant barrier to people using wheelchairs, walking aids, prams, older people or people with low vision. Return JSON matching the schema. Use barrierType \"other\" if none of the types fit, and \"none\" in description if you see no barrier. Put any measurement you cannot determine from the photo (kerb height, slope degrees, width) into uncertainFields instead of guessing. Never describe people, faces, vehicles' plates or house numbers. confidence is your honest 0–1 confidence.",
};

export function capturePrompt(version: string): string {
  return CAPTURE_PROMPTS[version] ?? CAPTURE_PROMPTS[PROMPT_VERSION];
}

export const VOICE_PROMPT =
  "You are an accessibility surveyor. A person described a street barrier out loud or in text. Return JSON matching the schema for the single most significant barrier. Use barrierType \"other\" if none of the types fit, and \"none\" in description if they describe no barrier. Put any measurement they did not actually state into uncertainFields. Do not invent kerb heights, widths or slopes. Never include names, faces, plates or house numbers. confidence is your honest 0–1 confidence.";

export const PROFILE_PROMPT =
  "Turn the person's own words into a mobility profile JSON. Set a field to null when they did not say enough to determine it. Do not invent a slope, a rest interval, or a walking speed. avoidSteps is true only if they mention a wheelchair, a pram, a walker, or that steps stop them; otherwise null. restEveryM is metres between rests only when they name a distance. Name the profile from their words.";

export const GUIDANCE_PROMPT =
  "Rewrite these already-computed walking steps as short spoken directions. Keep every distance and count exactly as given. Do not add barriers, benches or turns that are not in the input. If a value is missing, say unknown. One sentence per step.";

export const TRANSLATE_PROMPT =
  "Translate each UI string into the requested language. Return JSON with the same keys. Do not add keys, do not drop keys, and do not translate numbers or place names that are proper nouns. Keep the meaning.";

export const MERGE_PROMPT =
  "Write one short sentence summarising this cluster of accessibility reports. Use only the types, severities and descriptions provided. Do not invent a count, a measurement or a location detail that is not in the input.";

export const WORK_ORDER_PROMPT =
  "Draft a formal repair request to the city council. Use only the evidence JSON. Where a figure is null, write \"unknown\" rather than estimating. Include the barrier type, severity, verification count, posterior, residents unlocked, and whether a photo was shared. Do not invent a date, a cost, or a street name.";
