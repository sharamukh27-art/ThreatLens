export function Mark({ size = 26 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 26 26" aria-hidden><path fill="#1c1c1f" d="M0 0h26v26H0z" /><path fill="#ff5a1f" d="M4 4h18v4.5H4z" /><path fill="#ffb15c" d="M10.75 11h4.5v11h-4.5z" /></svg>
}
export const Wordmark = () => <span className="flex items-center gap-3"><Mark /><span className="font-display text-[15px] whitespace-nowrap font-medium leading-none tracking-tight">ThreatLens <span className="text-mute">by Shar</span></span></span>
