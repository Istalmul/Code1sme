export function LogoMark() {
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true">
      <rect width="64" height="64" rx="16" fill="#1d4ed8" />
      <path d="M18 20h28a6 6 0 0 1 6 6v12a6 6 0 0 1-6 6H30l-9 7v-7h-3a6 6 0 0 1-6-6V26a6 6 0 0 1 6-6z" fill="#fff" />
      <path d="M22 30h20M22 36h12" stroke="#1d4ed8" strokeWidth="3.5" strokeLinecap="round" />
    </svg>
  );
}

export function Brand({ name = 'Orderline' }: { name?: string }) {
  return (
    <span className="brand">
      <LogoMark />
      {name}
    </span>
  );
}
