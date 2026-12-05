export function getConfiguredCompanionOrigins(
  value = process.env.COMPANION_ALLOWED_ORIGINS ?? '',
): Set<string> {
  const origins = new Set<string>();
  for (const candidate of value.split(',').map((item) => item.trim())) {
    if (!candidate) continue;
    const url = new URL(candidate);
    if (
      (url.protocol !== 'http:' && url.protocol !== 'https:') ||
      url.origin !== candidate
    ) {
      throw new Error(
        `Origen Companion inválido en COMPANION_ALLOWED_ORIGINS: ${candidate}`,
      );
    }
    origins.add(url.origin);
  }
  return origins;
}
