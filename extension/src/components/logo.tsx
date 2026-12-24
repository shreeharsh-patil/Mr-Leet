/** The Mr Leet mark, matching the toolbar icon. */
export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" fill="none" aria-hidden="true" className={className}>
      <circle cx="32" cy="14" r="9" fill="#F5B700" />
      <path
        d="M32 21L50 38C53 41 53 45 50 48L35 61C33.3 62.6 30.7 62.6 29 61L14 48C11 45 11 41 14 38L32 21Z"
        fill="#F5B700"
      />
      <path
        d="M17 29h30v4a6 6 0 0 1-6 6h-2a6 6 0 0 1-6-6h-2a6 6 0 0 1-6 6h-2a6 6 0 0 1-6-6v-4Z"
        fill="#18181B"
      />
    </svg>
  );
}
