/** Product mark: two people. Decorative, because the product name is always next to it. */
export function Logo({ size = 32 }: { size?: number }) {
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect x="2" y="2" width="28" height="28" rx="8" className="logo__bg" />
      <g className="logo__second">
        <circle cx="21" cy="11.5" r="3" />
        <path d="M19 17.2c4.2-1 7 1.6 7 5.3 0 .8-.6 1.3-1.3 1.3H21c0-2.8-.6-4.9-2-6.6z" />
      </g>
      <g className="logo__first">
        <circle cx="12.5" cy="11.8" r="3.8" />
        <path d="M5.5 23.2c0-4 2.8-6.2 7-6.2s7 2.2 7 6.2c0 .8-.6 1.3-1.3 1.3H6.8c-.7 0-1.3-.5-1.3-1.3z" />
      </g>
    </svg>
  );
}
