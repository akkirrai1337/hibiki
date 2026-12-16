// Keep the existing ceilings and proxy quality until the comparison has been reviewed.
export const ART_PROFILES = {
  current: { desktop: { banner: 1920, logo: 480 }, phone: { banner: 1280, logo: 480 }, quality: undefined },
  compact: { desktop: { banner: 1280, logo: 480 }, phone: { banner: 800, logo: 320 }, quality: 70 },
  detailed: { desktop: { banner: 1600, logo: 480 }, phone: { banner: 960, logo: 400 }, quality: 80 },
} as const;
export const ACTIVE_ART_PROFILE: keyof typeof ART_PROFILES = "current";
const STEPS = { banner: [640, 800, 960, 1280, 1600, 1920], logo: [240, 320, 400, 480] };

export function artworkUrl(url: string, kind: keyof typeof STEPS, pixels: number, phone: boolean,
  profile: keyof typeof ART_PROFILES = ACTIVE_ART_PROFILE) {
  const settings = ART_PROFILES[profile];
  const max = settings[phone ? "phone" : "desktop"][kind];
  const width = Math.min(max, STEPS[kind].find((step) => step >= pixels) ?? max);
  const params = new URLSearchParams({ url, w: String(width), output: "webp", hibiki: kind });
  if (kind === "logo") params.set("trim", "10");
  if (settings.quality) params.set("q", String(settings.quality));
  return `https://wsrv.nl/?${params}`;
}
