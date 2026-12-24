import { ink } from "./Things";

const stroke = {
  stroke: ink,
  strokeWidth: 4,
  strokeLinejoin: "round",
  strokeLinecap: "round",
} as const;
export const bots = ["Pip", "Bleep", "Momo"];

export function Bot({ bot }: { bot: number }) {
  const color = ["#ff91af", "#7fe6d2", "#ba9aff", "#ffad40"][bot];
  return (
    <g {...stroke}>
      <path fill={color} d="M0-24v-10M-30-8h-9v17h78V-8H30" />
      <circle cy="-35" r="6" fill={bot === 3 ? "#ff5759" : color} />
      <rect x="-32" y="-24" width="64" height="47" rx="15" fill={color} />
      <path d="M-24-13q2-5 10-5h23" stroke="#fff" opacity=".7" fill="none" />
      <rect x="-24" y="-11" width="48" height="27" rx="10" fill={ink} />
      <g fill="none" stroke="#9cfff1">
        {bot === 1 ? (
          <path d="M-17 1l6-5 5 5M6 1l5-5 6 5" />
        ) : (
          <path d="M-12-2v6m24-6v6" strokeWidth="5" />
        )}
        <path d={bot === 2 ? "M-2 7h4" : "M-4 5q4 6 8 0"} strokeWidth="2.8" />
      </g>
      {bot === 3 && (
        <>
          <path
            d="M-25 22l-10 8 5 10m55-18 10 8-5 10"
            strokeWidth="7"
            fill="none"
          />
          <path
            d="M-25 22l-10 8 5 10m55-18 10 8-5 10"
            stroke="#ffad40"
            strokeWidth="3"
            fill="none"
          />
          <path d="M-35-14q0-17 35-17t35 17Z" fill="#ffce46" />
          <rect x="-7" y="-35" width="14" height="20" rx="3" fill="#ffe575" />
          <rect x="-39" y="-19" width="78" height="8" rx="4" fill="#ffae33" />
        </>
      )}
    </g>
  );
}

export function Goblin({ eating }: { eating: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 150 116" {...stroke}>
      <path d="M31 108Q19 78 45 69H98Q131 80 119 108Z" fill="#8851ad" />
      <g className={eating ? "chomp" : ""}>
        <path
          fill="#99d757"
          d="M37 48Q13 24 3 32Q6 65 34 73M112 48Q137 24 147 32Q144 65 116 73"
        />
        <path d="M15 44l15 10m105-10-15 10" stroke="#5e953f" />
        <path
          fill="#a5e765"
          d="M29 55Q29 22 63 19L57 7Q66 4 79 16L91 4L89 20Q122 25 121 56C145 99 6 101 29 55Z"
        />
        <path
          d="M42 40q5-9 18-10"
          fill="none"
          stroke="#dcff97"
          strokeWidth="6"
        />
        <path d="M43 64h8m49 0h8" stroke="#ff9880" strokeWidth="7" />
        <ellipse cx="54" cy="51" rx="4" ry="7" />
        <ellipse cx="96" cy="51" rx="4" ry="7" />
        <path
          fill={ink}
          d={
            eating
              ? "M53 65Q75 76 97 65Q75 76 53 65"
              : "M49 61Q75 65 101 61Q90 94 61 77Z"
          }
        />
        {!eating && (
          <>
            <path
              stroke="none"
              fill="#ff787b"
              d="M61 75Q75 65 90 75Q78 85 61 75"
            />
            <path
              fill="white"
              strokeWidth="2"
              d="M54 62l7 10 6-9m17 0 6 9 6-10"
            />
          </>
        )}
      </g>
      {[40, 110].map((x) => (
        <rect
          key={x}
          x={x - 14}
          y="88"
          width="28"
          height="19"
          rx="9"
          fill="#a5e765"
        />
      ))}
    </svg>
  );
}

export function Potato() {
  return (
    <svg viewBox="0 0 52 46" aria-hidden="true" {...stroke}>
      <path fill="#df8c3c" d="M3 25Q7 6 29 3T49 26Q47 42 22 43T3 25Z" />
      <path fill="#ffbf61" stroke="none" d="M6 24Q13 4 34 5T37 32Q1 44 6 24" />
      <path d="M15 18l8-5" stroke="#fff09e" />
      <path d="M15 29h1m20-14h1m-8 12h1" stroke="#b06c34" />
    </svg>
  );
}

export function Island() {
  return (
    <g {...stroke} transform="translate(260 485)">
      <path
        d="M-149 8l17 38 24 4 15 24 43 11 20-6 32 15 30-21 23 7 44-12 14-22 21-6 15-32Z"
        fill="#875077"
      />
      <path
        d="M-133 23l26 4 8 19 15 1 14 25 9-35L0 67 6 35l47 19 47-25"
        fill="#b56d80"
        stroke="none"
      />
      <path
        d="M-140 19h280l-12 17-35 6-14-7-24 19-15-17-41 8-28-5-27 15-13-19-48 2Z"
        fill="#d78a73"
      />
      <path
        d="M-155 12Q-155 0-143 0H143Q164 4 151 25Q145 33 131 25Q122 44 103 28L91 31Q81 56 69 52Q57 52 56 31L22 28Q9 39-7 28H-48Q-58 39-75 28Q-91 63-108 27Q-121 37-134 27Q-156 35-155 12Z"
        fill="#67b961"
      />
      <rect
        x="-152"
        y="3"
        width="304"
        height="16"
        rx="8"
        stroke="none"
        fill="#adf366"
      />
      <path d="M-133 9h40m15 0h10m111 0h68" stroke="#edffac" />
      <path
        d="M-120 52l-8 10 11 10 6-14ZM109 69l-6 15 17-9-1-9Z"
        fill="#ac6885"
        strokeWidth="3"
      />
    </g>
  );
}
