import { useId } from 'react'

const TREES = [
  [10, 15], [42, 30], [5, 85], [159, 10], [211, 2], [238, 12], [394, 22],
  [431, 13], [471, 30], [510, 10], [556, 20], [598, 4], [621, 32], [608, 64],
  [610, 197], [576, 212], [430, 222], [390, 216], [249, 214], [221, 213], [9, 203], [45, 212],
  [192, 80], [391, 78], [208, 131], [355, 148], [377, 145], [35, 122],
] as const

/** 학교 약도. 이름과 건수는 지도 위의 실제 버튼에 붙인다. */
export function Campus() {
  const grass = useId()
  return (<svg viewBox="0 0 620 220" aria-hidden="true" preserveAspectRatio="xMidYMid slice">
    <defs>
      <pattern id={grass} width="29" height="22" patternUnits="userSpaceOnUse">
        <path stroke="#9bbb69" strokeWidth="1.6" d="m4 7 2 3 3-4m10 9 1 2 2-3" fill="none"/>
      </pattern>
    </defs>
    <rect width="620" height="220" fill="#d4e8a2"/>
    <rect width="620" height="220" fill={`url(#${grass})`} opacity=".6"/>
    <path d="M-5 58H110Q138 58 138 110V139H336V54H650M279 100V230M185 139L147 232M340 139L460 223" fill="none" stroke="#f6dfa6" strokeWidth="21" strokeLinejoin="round"/>
    <rect x="404" y="70" width="185" height="127" fill="#c57949" rx="61"/>
    <rect x="408" y="68" width="179" height="123" fill="#e69a68" rx="60"/>
    <rect x="412" y="73" width="170" height="113" rx="57" fill="none" stroke="white" strokeWidth="1.7"/>
    <rect x="418" y="79" width="158" height="101" rx="51" fill="none" stroke="white" strokeWidth="1.7"/>
    <rect x="424" y="85" width="146" height="89" rx="45" fill="none" stroke="white" strokeWidth="1.7"/>
    <rect x="435" y="93" width="124" height="73" fill="#81bd77" rx="34"/>
    <rect x="455" y="103" width="85" height="51" fill="none" stroke="white"/>
    <path d="M497 103v51" stroke="white"/>
    <circle cx="497" cy="129" r="12" fill="none" stroke="white"/>
    <path d="M37 107C20 80 47 43 88 60C142 65 141 112 119 136C86 178 31 140 37 107Z" fill="#7baa71"/>
    <path d="M42 105C24 83 49 45 89 64C142 69 133 109 116 132C84 172 35 137 42 105Z" fill="#68bdc9" stroke="#f7edcc" strokeWidth="4"/>
    <path d="M52 120h22m-14 6h9m28-42h19m-14 5h7m-28 48h20" stroke="white" strokeWidth="2" opacity=".65"/>
    {Array.from({ length: 6 }, (_, i) => <g key={i} transform={`translate(${14+i%3*49} ${157+Math.floor(i/3)*25})`}>
      <rect width="43" height="20" rx="6" fill="#7d9753"/>
      {Array.from({ length: 8 }, (_, j) => <circle key={j} cx={7+j%4*10} cy={5+Math.floor(j/4)*9} r={4}
        fill={['#fffcec','#e56274','#f6c448','#f08cb4'][(i+j*3)%4]} />)}
    </g>)}
    <g transform="translate(190 18)">
      <rect x="3" y="12" width="173" height="75" fill="#74573c38" rx="6"/>
      <rect x="0" y="17" width="172" height="62" fill="#f4cb8a" stroke="#bb8452" strokeWidth="2"/>
      {Array.from({ length: 18 }, (_, i) => <rect key={i} x={8+i%9*18} y={37+Math.floor(i/9)*21} width="12" height="15"
        fill="#6098bc" stroke="#fff6d4" strokeWidth="3"/>)}
      <path fill="#aa5339" d="M-8 31L3 5H170L181 31Z"/>
      <path fill="#d97149" d="M-8 26L3 3H170L181 26Z"/>
      <rect x="62" y="23" width="48" height="57" fill="#fff0c4" stroke="#b98550" strokeWidth="2"/>
      <path d="m55 27 31-29 31 29z" fill="#9a4936"/>
      <path d="m55 22 31-28 31 28z" fill="#e07b54"/>
      <circle cx="86" cy="32" r="10" fill="#fff" stroke="#80543f" strokeWidth="2"/>
      <path d="M86 26v6l5 3" fill="none" stroke="#80543f" strokeWidth="2"/>
      <rect x="75" y="54" width="22" height="26" fill="#795235"/>
      <path stroke="#f5da99" d="M86 55v24"/>
    </g>
    {TREES.map(([x,y],i) => <g key={i} transform={`translate(${x} ${y}) scale(${0.68+i%3*0.2})`}>
      <ellipse cx="0" cy="22" rx="22" ry="8" fill="#475e542e"/>
      <rect x="-4" y="0" width="8" height="24" fill="#91653d"/>
      <circle cy="-6" r="18" fill="#408359"/>
      <circle cx="-4" cy="-11" r="15" fill="#72ac55"/>
      <circle cx="-8" cy="-16" r="9" fill="#a3c963"/>
    </g>)}
  </svg>)
}
