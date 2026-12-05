/** Product mark: a clipboard with two ticked rows. Decorative; the product name is always shown next to it. */
export function Logo({ size = 32 }: { size?: number }) {
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect x="2" y="2" width="28" height="28" rx="8" className="logo__bg" />
      <rect x="12" y="4.5" width="8" height="3.6" rx="1.8" className="logo__clip" />
      <path d="M8.5 13.2l2 2 3.4-3.6" className="logo__check" fill="none" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="16" y="12.2" width="8" height="2.3" rx="1.15" className="logo__line" />
      <path d="M8.5 21.2l2 2 3.4-3.6" className="logo__check" fill="none" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="16" y="20.2" width="6" height="2.3" rx="1.15" className="logo__line" />
    </svg>
  );
}
