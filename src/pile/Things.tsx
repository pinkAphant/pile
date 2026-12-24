import { things } from "./wishes";

export const ink = "#302343";

function Face({ x = 0, y = 0 }) {
  return (
    <g transform={`translate(${x} ${y})`} fill={ink} stroke="none">
      <ellipse cx="-12" rx="2.6" ry="4" />
      <ellipse cx="12" rx="2.6" ry="4" />
      <path d="M-5 3q5 7 10 0" fill="none" stroke={ink} strokeWidth="2.5" />
      <path stroke="#ff867f" strokeWidth="4" d="M-21 5h4m34 0h4" />
    </g>
  );
}

const art = {
  Loaf: (
    <>
      <path fill="#87473b" d="M-41 13h16v15h-16zm66 0h16v15H25z" />
      <rect x="-50" y="-27" width="100" height="48" rx="18" fill="#e99341" />
      <rect
        x="-48"
        y="-25"
        width="96"
        height="39"
        rx="17"
        fill="#ffca67"
        stroke="none"
      />
      <path
        d="M-27-24l-5 8m25-10-5 8m25-8-5 8m25-5-5 7"
        stroke="#d98039"
        strokeWidth="6"
      />
      <Face />
    </>
  ),
  Aquarium: (
    <>
      <rect x="-34" y="-29" width="68" height="58" rx="6" fill="#bdffff" />
      <path d="M-31-10q16 6 31 0t31 0V24h-62" fill="#44ccec" stroke="none" />
      <path d="M-20 20l4-7m-7 7-4-11" stroke="#1a9484" strokeWidth="4" />
      <path fill="#ff913b" d="M11 0l12-6v17L11 6Q-6 21-13 4Q-7-12 11 0Z" />
      <circle cx="-5" cy="3" r="2" fill={ink} stroke="none" />
      <path d="M-32-26h64M-32 26h64" strokeWidth="8" />
      <circle cx="-19" cy="-6" r="3" fill="white" stroke="none" />
    </>
  ),
  Snail: (
    <>
      <path
        d="M-40 20L-15 9H14L23-12Q39-19 43-2L39 14Q37 23 25 23Z"
        fill="#bdf064"
      />
      <circle cx="-6" cy="-2" r="21" fill="#ff92bb" />
      <path
        d="M0 17C-26 13-21-16-3-14S9 7-1 5Q-8 4-5-3"
        fill="none"
        stroke="#ac3e78"
      />
      <path d="M25-12l-2-9m13 9 3-9M26 0q4 6 9 0" fill="none" />
      <circle cx="22" cy="-21" r="3" />
      <circle cx="40" cy="-21" r="3" />
    </>
  ),
  Lemon: (
    <>
      <circle r="29" fill="#ffda35" />
      <path fill="#fff487" stroke="none" d="M-25-3Q-19-30 7-24Q-17-14-25-3" />
      <path d="M0-23Q10-41 21-27Q13-16 0-23" fill="#86cf50" />
      <Face />
    </>
  ),
  Bed: (
    <>
      <rect x="-56" y="-10" width="112" height="24" rx="6" fill="#ff9cad" />
      <path fill="#dc8850" d="M-57-20h9V7h96V-8h9v29h-9v-6h-96v6h-9Z" />
      <rect x="-44" y="-20" width="34" height="12" rx="5" fill="ivory" />
      <path d="M-1-10V6M9-10V6" stroke="ivory" strokeWidth="5" />
    </>
  ),
  Television: (
    <>
      <rect x="-38" y="-31" width="76" height="62" rx="9" fill="#bc92fb" />
      <rect x="-30" y="-23" width="48" height="44" rx="9" fill="#342845" />
      <path fill="white" d="M-25 0q18-27 38 0Q-7 25-25 0Z" />
      <circle cx="-6" r="7" fill={ink} />
      <circle cx="28" cy="-14" r="5" fill="#ffea76" />
      <path d="M25 5h6m-6 8h6" />
    </>
  ),
  Cheese: (
    <>
      <rect x="-46" y="-26" width="92" height="52" rx="6" fill="#ffd751" />
      <path d="M-42-17H42" stroke="#fff6a9" strokeWidth="7" />
      <g stroke="none" fill="#ed9737">
        <circle cx="-30" cy="-2" r="9" />
        <circle cx="30" cy="-11" r="7" />
        <circle cx="21" cy="15" r="5" />
        <circle cx="-14" cy="19" r="5" />
      </g>
      <Face />
    </>
  ),
  Cat: (
    <>
      <path d="M-25 4v-36l13 10h24l13-10V4" fill="#f69551" />
      <Face y={-12} />
      <path d="M-31-1h62v34h-62z" fill="#d7a06e" />
      <path d="M-31 6h62" />
      <path d="M-6 8H6v14l-6-4-6 4" fill="#ffe1ab" stroke="none" />
    </>
  ),
  Pickle: (
    <>
      <path d="M-52 9Q-57-12-31-8L-21-21H23L37-6Q55-6 53 10Z" fill="#8ddd5d" />
      <path d="M-15-16h34l9 10h-49Z" fill="#caf7ff" />
      <path d="M3-16v9" />
      {[-32, 32].map((x) => (
        <circle key={x} cx={x} cy="12" r="8" strokeWidth="5" fill="white" />
      ))}
    </>
  ),
  Planet: (
    <>
      <circle r="33" fill="#ff98d1" />
      <ellipse rx="17" ry="33" fill="#e8adff" />
      <path d="M-32 0h64M-26-18h52M-26 18h52M0-32v64" strokeWidth="2" />
      <path
        d="M-16-28l4 10 9 3-9 3-4 10-3-10-9-3 9-3Z"
        fill="white"
        stroke="none"
      />
    </>
  ),
  Bees: (
    <>
      <rect x="-16" y="-28" width="32" height="16" rx="5" fill="none" />
      <rect x="-41" y="-20" width="82" height="49" rx="7" fill="#e87647" />
      <path d="M-29-19v47m58-47v47" strokeWidth="7" />
      <ellipse rx="13" ry="9" cy="6" fill="#ffdf52" />
      <path d="M-4-2v16m7-16v16" />
      <ellipse cy="-6" rx="8" ry="5" fill="white" />
    </>
  ),
  Toaster: (
    <>
      <path d="M-21-5v-11Q-33-34-3-34T21-16V-5" fill="#ffc560" />
      <Face y={-21} />
      <rect x="-33" y="-8" width="66" height="43" rx="10" fill="#5ae3c6" />
      <path d="M-24 2h22" stroke="white" />
      <circle cx="17" cy="15" r="8" fill="#fd837d" />
    </>
  ),
};

export function Thing({ id }: { id: number }) {
  return (
    <g
      stroke={ink}
      strokeWidth="3.5"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      {art[things[id].name]}
    </g>
  );
}
