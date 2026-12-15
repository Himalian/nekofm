import { kvGetJson, kvPutJson } from './kv';

export type MetadataFixMode = 'off' | 'enrich' | 'fix';
export type FeatArtistPolicy = 'full' | 'primary';

export interface MetadataFixConfig {
  mode: MetadataFixMode;
  jpArtistOnly: boolean;
  featArtistPolicy: FeatArtistPolicy;
}

const STORAGE_KEY = 'nekofm:metadata_fix_config';

export const DEFAULT_METADATA_FIX_CONFIG: MetadataFixConfig = {
  mode: 'fix',
  jpArtistOnly: true,
  featArtistPolicy: 'full',
};

function isValidMode(value: unknown): value is MetadataFixMode {
  return value === 'off' || value === 'enrich' || value === 'fix';
}

function isValidFeatPolicy(value: unknown): value is FeatArtistPolicy {
  return value === 'full' || value === 'primary';
}

/**
 * Normalizes a partial or untrusted config object against defaults.
 */
export function normalizeMetadataFixConfig(
  input: Partial<Record<keyof MetadataFixConfig, unknown>> | null | undefined,
  base: MetadataFixConfig = DEFAULT_METADATA_FIX_CONFIG
): MetadataFixConfig {
  return {
    mode: isValidMode(input?.mode) ? input.mode : base.mode,
    jpArtistOnly: typeof input?.jpArtistOnly === 'boolean' ? input.jpArtistOnly : base.jpArtistOnly,
    featArtistPolicy: isValidFeatPolicy(input?.featArtistPolicy)
      ? input.featArtistPolicy
      : base.featArtistPolicy,
  };
}

/**
 * Retrieves the persisted metadata auto-fix configuration.
 */
export async function getMetadataFixConfig(env?: unknown): Promise<MetadataFixConfig> {
  const stored = await kvGetJson<Partial<MetadataFixConfig>>(env, STORAGE_KEY);
  return normalizeMetadataFixConfig(stored, DEFAULT_METADATA_FIX_CONFIG);
}

/**
 * Updates and persists the metadata auto-fix configuration.
 */
export async function setMetadataFixConfig(
  env: unknown,
  patch: Partial<MetadataFixConfig>
): Promise<MetadataFixConfig> {
  const current = await getMetadataFixConfig(env);
  const next = normalizeMetadataFixConfig(patch, current);
  await kvPutJson(env, STORAGE_KEY, next);
  return next;
}
