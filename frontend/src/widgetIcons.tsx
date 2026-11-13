/* Icons for InfoWidget badges and values — shared by the landing snapshots
   and the saved-route insights. */

export function UpArrow() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
      <path d="M8 3.5v9M4 7.5l4-4 4 4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function DownArrow() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
      <path d="M8 12.5v-9M4 8.5l4 4 4-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function WeatherIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor">
      <path d="M4.406 3.342A5.53 5.53 0 0 1 8 2c2.69 0 4.923 2 5.166 4.579C14.758 6.804 16 8.137 16 9.773 16 11.569 14.502 13 12.687 13H3.781C1.708 13 0 11.366 0 9.318c0-1.763 1.266-3.223 2.942-3.593.143-.863.698-1.723 1.464-2.383" />
    </svg>
  );
}

export function ElevationIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
      <path
        d="M3 16l4-5.5 3 3.5L14.5 7.5l6 8"
        stroke="currentColor"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function GearIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
      <path
        d="M6 16V8a6 6 0 0 1 12 0v8"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect x="3.5" y="15" width="17" height="6" rx="2.5" stroke="currentColor" strokeWidth="1.5" />
      <path d="M9.5 10V7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M14.5 10V7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}


export function ShelterIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 640 640" fill="currentColor">
      <path d="M90.9 270.9L67.7 508.9C65.8 527.7 80.6 544 99.5 544L272.2 544C298.7 544 320.2 522.5 320.2 496L320.2 367C320.2 358.7 326.9 352 335.2 352C340.7 352 345.8 355 348.4 359.9L434.5 518.9C442.9 534.4 459.1 544 476.7 544L540.8 544C559.7 544 574.5 527.7 572.6 508.9L549.6 271.1C547.7 251.5 536.8 233.8 520.1 223.3L344.9 112.3C329.2 102.3 309.1 102.4 293.4 112.4L120.1 223.2C103.6 233.8 92.8 251.4 90.9 270.9z" />
    </svg>
  );
}

export function SunIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
      <circle cx="12" cy="12" r="5" fill="currentColor" fillOpacity="0.9" />
      {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => (
        <line
          key={a}
          x1={12 + 8.5 * Math.cos((a * Math.PI) / 180)}
          y1={12 + 8.5 * Math.sin((a * Math.PI) / 180)}
          x2={12 + 10.5 * Math.cos((a * Math.PI) / 180)}
          y2={12 + 10.5 * Math.sin((a * Math.PI) / 180)}
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      ))}
    </svg>
  );
}

export function MoonPhaseIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
      <defs>
        <clipPath id="moon-clip">
          <circle cx="12" cy="12" r="10" />
        </clipPath>
      </defs>
      <circle cx="12" cy="12" r="10" fill="currentColor" />
      <ellipse cx="-2" cy="12" rx="5" ry="10" fill="#0b1228" clipPath="url(#moon-clip)" />
    </svg>
  );
}

export function TentIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
      <path
        d="M12 4.5 3.5 19h17L12 4.5Zm0 8L8.5 19h7L12 12.5Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function DropIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 3.2c3.3 4 5.9 7.3 5.9 10.6a5.9 5.9 0 0 1-11.8 0c0-3.3 2.6-6.6 5.9-10.6Z" />
    </svg>
  );
}
