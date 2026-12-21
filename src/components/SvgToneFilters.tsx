import { THEMES, THEME_ORDER } from '../utils/readerMath';

/**
 * Hidden SVG color-transfer filters mapping PDF pure white backgrounds and
 * pure black text directly onto our eye-friendly canvas/ink palette on the GPU.
 * This prevents harsh #000/#fff inversion halation and removes white rectangular
 * PDF page boxes seamlessly in Night, Charcoal, Paper, and Sepia modes.
 */
export function SvgToneFilters() {
  return (
    <svg
      width="0"
      height="0"
      aria-hidden="true"
      focusable="false"
      className="fixed top-0 left-0 pointer-events-none"
    >
      <defs>
        {THEME_ORDER.map((toneId) => {
          const theme = THEMES[toneId];
          return (
            <filter
              key={toneId}
              id={`reads-tone-${toneId}`}
              colorInterpolationFilters="sRGB"
            >
              <feComponentTransfer>
                <feFuncR type="table" tableValues={theme.tableR} />
                <feFuncG type="table" tableValues={theme.tableG} />
                <feFuncB type="table" tableValues={theme.tableB} />
              </feComponentTransfer>
            </filter>
          );
        })}
      </defs>
    </svg>
  );
}
