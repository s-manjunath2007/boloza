/* eslint-disable @next/next/no-img-element */

/**
 * Official Boloza logo. Both supplied variants are rendered and CSS shows the one that matches
 * the active theme, so the right variant appears before any JavaScript runs.
 * Source asset: public/brand/boloza-logo-source.webp (unaltered upload).
 */
export function Logo({ height = 22, variant = "full" }: { height?: number; variant?: "full" | "mark" }) {
  const base = variant === "full" ? "boloza-logo" : "boloza-mark";
  const ratio = variant === "full" ? 910 / 173 : 228 / 165;
  const width = Math.round(height * ratio);
  return (
    <span className="logo" style={{ ["--logo-h" as string]: `${height}px` }}>
      <img className="logo-light" src={`/brand/${base}-light.png`} alt="Boloza" width={width} height={height} />
      <img className="logo-dark" src={`/brand/${base}-dark.png`} alt="Boloza" width={width} height={height} />
    </span>
  );
}
