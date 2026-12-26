export function LogoMark({ dark, className = "size-8" }: { dark?: boolean; className?: string }) {
  const [tile, shield] = dark ? ["#c0ec3f", "#103c1e"] : ["#103c1e", "#c0ec3f"];
  return (
    <svg viewBox="0 0 40 40" className={className} aria-hidden>
      <rect width="40" height="40" rx="10" fill={tile} />
      <path
        d="M20 7.5l10 3.8v7.4c0 6.9-4.6 11.7-10 13.8-5.4-2.1-10-6.9-10-13.8v-7.4z"
        fill={shield}
      />
      <path
        d="M20 12.5l1.8 4.6 4.6 1.8-4.6 1.8-1.8 4.6-1.8-4.6-4.6-1.8 4.6-1.8z"
        fill={tile}
      />
    </svg>
  );
}

export function Logo({ dark }: { dark?: boolean }) {
  return (
    <span className="flex items-center gap-2.5 font-display text-lg font-semibold tracking-tight">
      <LogoMark dark={dark} className={dark ? "size-10" : "size-8"} />
      <span className={dark ? "text-white" : ""}>
        Private <span className={dark ? "text-[#c0ec3f]" : "text-brand"}>AI</span>
      </span>
    </span>
  );
}
