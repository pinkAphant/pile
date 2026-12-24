export function Sky() {
  return (
    <svg
      className="sky"
      viewBox="0 0 1440 900"
      preserveAspectRatio="xMidYMax slice"
      aria-hidden="true"
    >
      <defs>
        <g id="cloud" fill="#fffefa">
          <path d="M0 0q-13-33 36-38 12-66 78-38 54-104 131-59 42 24 46 70 85-29 98 33 50-5 52 32Z" />
          <rect x="44" y="15" width="135" height="13" rx="7" />
          <rect x="192" y="15" width="31" height="13" rx="7" />
        </g>
        <g id="hill">
          <path fill="#a99bda" d="M0 0q15-291 72-309 86-26 100 309Z" />
          <path
            fill="#c6b9ee"
            d="M0 0q15-291 72-309 48-14 64 66l-29-32-10 59-14-17-37 161Z"
          />
        </g>
        <g id="mill" stroke="#665381" strokeWidth="4" strokeLinejoin="round">
          <path d="M-31 1l13-98h36L30 1Z" fill="#ffe8c2" />
          <path d="M-30-92l30-31 30 31Z" fill="#ff8880" />
          <path d="M-8 1v-19q8-15 16 0V1" fill="#8560a8" />
          <g transform="translate(0 -81)">
            <g className="rotor">
              {[0, 90, 180, 270].map((a) => (
                <path
                  key={a}
                  transform={`rotate(${a})`}
                  d="M0 0v-64h17L8-20H0"
                  fill="#fff6d9"
                />
              ))}
            </g>
            <circle r="9" fill="#ffbf6c" />
          </g>
        </g>
        <g id="outcrop">
          <path
            d="M-130 0l21 28 12 3 12 26 45 2L4 92l50-32 20 4 14-27 33-6 9-31Z"
            fill="#9f78a6"
          />
          <path
            d="M-130 0l43 40 39 3 9-18 39 39 29-39 51 14 50-39"
            fill="#d99592"
          />
          <use href="#mill" x="14" y="-9" />
          <path
            d="M-130 0q0-17 29-17 18-50 42-11 18-6 36 13h62q18-20 24-13 23-63 39 3 31-4 28 25l-29 7-8 19L73 7 26 9 9 27-9 6-75 13-87 5Z"
            fill="#75c59c"
          />
          <path
            d="M-120-5h235"
            stroke="#c3ed99"
            strokeWidth="8"
            strokeLinecap="round"
          />
        </g>
      </defs>
      <use href="#cloud" transform="translate(-58 315)" opacity=".72" />
      <use
        href="#cloud"
        transform="translate(1080 265) scale(1.25)"
        opacity=".75"
      />
      <use
        href="#cloud"
        transform="translate(830 387) scale(.39)"
        opacity=".62"
      />
      <use
        href="#cloud"
        transform="translate(319 480) scale(.5)"
        opacity=".84"
      />
      <g opacity=".82">
        <use href="#outcrop" transform="translate(182 493) scale(.92)" />
        <use href="#outcrop" transform="translate(1260 422) scale(-.58 .58)" />
      </g>
      <path
        d="M0 645Q164 515 288 661T620 706T896 739T1160 668T1440 586V900H0Z"
        fill="#e5c4e2"
      />
      {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => (
        <use
          key={i}
          href="#hill"
          transform={`translate(${i * 158 - 65} 940) scale(1.43 ${0.85 + 0.4 * Math.cos(i * 2.1)})`}
        />
      ))}
      <path
        d="M0 740q75-67 144 30 96-22 147 56 109-77 207 45 181-81 327 3 174-112 319-64 122-89 172-55 81-66 124-62V900H0Z"
        fill="#8876bd"
      />
      <use
        href="#cloud"
        transform="translate(-127 927) scale(1.4)"
        opacity=".86"
      />
      <use
        href="#cloud"
        transform="translate(1007 914) scale(1.5)"
        opacity=".86"
      />
      <path
        d="M0 865Q260 812 512 868T1050 860T1440 832V900H0Z"
        fill="#c8bafe"
      />
    </svg>
  );
}
