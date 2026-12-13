// The AgentSessions mark: a shell prompt on a coral tile. Same drawing as
// app/icon.svg, but the tile follows the theme's accent.
export function Logo({ size = 22, className = "" }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className={`shrink-0 ${className}`}>
      <rect width="24" height="24" rx="6.5" fill="var(--color-accent)" />
      <path
        d="M7.5 8.25 11.25 12 7.5 15.75M13.5 15.75h3.5"
        fill="none"
        stroke="#fff"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
