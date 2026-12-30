/** Small illustrations used only in the new-task mode picker. */
function Layer({ offset, fill }: { offset: number; fill: string }) {
  return <g transform={`translate(0 ${offset})`}>
    <path d="M10 23 35 35 60 23v4L35 40 10 27z" fill="#628cf3" />
    <path d="M10 23 35 11 60 23 35 36z" fill={fill} />
  </g>
}

function Block({ x, y }: { x: number; y: number }) {
  return <g transform={`translate(${x} ${y})`}>
    <path d="m0 7 14-7 14 7v15l-14 7-14-7z" fill="#ffdeac" />
    <path d="m0 7 14 7 14-7-14-7z" fill="#fff2d6" />
    <path d="M14 14v15l14-7V7z" fill="#ffbc72" />
  </g>
}

function Artwork({ mode }: { mode: string }) {
  switch (mode) {
    case 'standard':
      return <g stroke="#325ac4">
        <Layer offset={9} fill="#a3c5ff" />
        <Layer offset={1} fill="#bcd6ff" />
        <Layer offset={-7} fill="#e3efff" />
        <path d="m28 16 5 3 9-5" strokeWidth="2.3" />
      </g>
    case 'ptc':
      return <g stroke="#7948bd">
        <rect x="19" y="5" width="42" height="32" rx="5" fill="#c6a9fa" />
        <rect x="10" y="13" width="43" height="32" rx="5" fill="#ede3ff" />
        <path d="M10 21h43" />
        <path d="m23 27-5 5 5 5m17-10 5 5-5 5m-6-12-5 14" strokeWidth="2.3" />
        <circle cx="16" cy="17" r=".8" /><circle cx="21" cy="17" r=".8" />
      </g>
    case 'minimal':
      return <g stroke="#147d69">
        <path d="M10 13 16 7h39a5 5 0 0 1 5 5v23l-6 7" fill="#90d6c4" />
        <rect x="8" y="12" width="47" height="32" rx="5" fill="#daf8ee" />
        <path d="m17 22 7 6-7 6m13 0h11" strokeWidth="2.5" />
        <path d="m50 12 6-5" />
      </g>
    case 'cordis':
      return <g stroke="#b96521">
        <Block x={8} y={19} /><Block x={36} y={19} /><Block x={22} y={4} />
      </g>
    default:
      return <g stroke="#53647e">
        <rect x="12" y="8" width="48" height="36" rx="6" fill="#e3eaf5" />
        <path d="M21 20h30M21 32h30" strokeWidth="2" />
        <circle cx="30" cy="20" r="4" fill="white" /><circle cx="43" cy="32" r="4" fill="white" />
      </g>
  }
}

/**
 * Draw the mode icon, using sliders for user-defined presets.
 * @param props.mode - built-in mode id or custom.
 * @returns A decorative illustration above the mode name.
 */
export function PresetIllustration({ mode }: { mode: string }) {
  return <svg aria-hidden="true" width="64" height="45" viewBox="0 0 72 54"
    strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" fill="none">
    <ellipse cx="36" cy="45" rx="26" ry="5" fill="currentColor" opacity=".1" />
    <Artwork mode={mode} />
  </svg>
}
