import { googleProvider } from "./google";
import { metaProvider } from "./meta";
import { PLATFORM_ENV, platformConfigured } from "./platforms";
import type { AdsProvider } from "./provider";
import { SandboxAdsProvider } from "./sandbox";
import { tiktokProvider } from "./tiktok";
import type { Platform } from "./types";

const real: Record<Platform, AdsProvider> = { meta: metaProvider, tiktok: tiktokProvider, google: googleProvider };
const sandboxes: Partial<Record<Platform, AdsProvider>> = {};

/** A real ad account exists but the platform's credentials are absent, so we refuse to guess. */
export class PlatformNotConfiguredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlatformNotConfiguredError";
  }
}

/**
 * The provider for a platform: the real adapter when its env is configured, otherwise a
 * sandbox that simulates the platform so the flow is demoable offline.
 */
export function getAdsProvider(platform: Platform): AdsProvider {
  if (platformConfigured(platform)) return real[platform];
  return (sandboxes[platform] ??= new SandboxAdsProvider(platform));
}

/**
 * A provider for an already-connected account. Sandbox accounts always stay sandboxed, and a
 * real account is only ever served by the real adapter.
 *
 * It must never fall back to the sandbox: a real account handled by `SandboxAdsProvider` would
 * invent metrics and report publishing as successful, so a workspace whose platform credentials
 * went missing would see healthy numbers for ads that were never delivered. Failing loudly is
 * the only safe behaviour, because the alternative is indistinguishable from working.
 */
export function providerForAccount(platform: Platform, accountExternalId: string): AdsProvider {
  if (accountExternalId.startsWith("sandbox-")) return (sandboxes[platform] ??= new SandboxAdsProvider(platform));
  if (!platformConfigured(platform)) {
    throw new PlatformNotConfiguredError(
      `${platform} is connected to a real ad account but its credentials are missing on this server (${PLATFORM_ENV[platform].join(", ")}). ` +
        `Add them in Admin → Providers, or disconnect the account. Reporting and publishing stay unavailable until then, so no simulated figures are shown as real.`,
    );
  }
  return real[platform];
}

export function isSandboxAccount(accountExternalId: string) {
  return accountExternalId.startsWith("sandbox-");
}
