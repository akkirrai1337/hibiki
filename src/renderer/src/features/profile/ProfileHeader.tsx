import { type LevelProgress } from "@/lib/levelProgress";
import { type StreakInfo } from "@/components/StreakBadge";
import { BannerMedia, BannerActions } from "./banner";
import { LevelBar } from "./LevelBar";
import { AvatarPicker } from "./avatar";
import { NameEditor } from "./NameEditor";

export function ProfileHeader({
  name,
  onNameChange,
  avatarDataUrl,
  onAvatarChange,
  bannerFilename,
  onBannerChange,
  levelProgress,
  streak,
  playStreakOnMount,
}: {
  name: string;
  onNameChange: (name: string | null) => void;
  avatarDataUrl: string | null;
  onAvatarChange: (dataUrl: string | null) => void;
  bannerFilename: string | null;
  onBannerChange: (filename: string | null) => void;
  levelProgress: LevelProgress;
  streak: StreakInfo;
  playStreakOnMount: boolean;
}) {
  return (
    <div className="group/header relative flex min-h-[176px] items-center overflow-hidden border-b border-border">
      <BannerMedia filename={bannerFilename} />
      {/* The banner's own darkening only guarantees contrast for light text on it - forced here
          via the same CSS vars text-text/text-muted read from, regardless of which theme (light
          or dark) is actually active, since a light theme's near-black text would otherwise
          vanish into that overlay. Centered vertically in the banner (the outer flex above) rather
          than pinned to its bottom - a taller banner used to leave the avatar/name hugging the
          bottom edge with a lot of dead space above them instead of sitting in the middle of it. */}
      <div
        className="relative flex w-full items-center gap-5 px-(--page-pad-x) py-8"
        style={bannerFilename ? ({ "--color-text": "244 244 245", "--color-muted": "161 161 170" } as React.CSSProperties) : undefined}
      >
        <AvatarPicker avatarDataUrl={avatarDataUrl} onChange={onAvatarChange} />
        <div className="min-w-0 flex-1">
          <NameEditor name={name} onChange={onNameChange} streak={streak} playStreakOnMount={playStreakOnMount} />
          <LevelBar levelProgress={levelProgress} />
        </div>
      </div>
      {/* Painted last, after the row above, purely so its buttons win the hit-test over that row's
          own box (an absolutely-positioned sibling earlier in the DOM loses that fight even where
          the later one is visually empty) - see BannerActions for why the wrapper itself has to
          stay click-through. */}
      <BannerActions filename={bannerFilename} onChange={onBannerChange} />
    </div>
  );
}
