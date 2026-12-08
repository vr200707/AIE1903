export type PersonalProfile = {
  axes: { id: string; label: string; score: number }[];
  introduction: string;
};

const center = { x: 184, y: 130 };
const radius = 88;

function point(index: number, length: number) {
  const angle = index * Math.PI / 3 - Math.PI / 2;
  return { x: center.x + Math.cos(angle) * length, y: center.y + Math.sin(angle) * length };
}

function polygon(lengths: number[]) {
  return lengths.map((length, index) => {
    const { x, y } = point(index, length);
    return `${x},${y}`;
  }).join(" ");
}

export default function PersonalProfilePanel({ profile }: { profile: PersonalProfile }) {
  return <article data-resume-panel className="relative z-20 mx-5 mb-4 min-h-0 overflow-y-auto overscroll-contain rounded-2xl border border-[#efd8ae]/25 bg-[#2e231b]/55 p-4 text-[#fff6e5] sm:p-5 lg:absolute lg:inset-y-12 lg:right-[4%] lg:mx-0 lg:mb-0 lg:w-[38%]">
    <h2 className="font-serif text-[clamp(1.65rem,2.65vw,3rem)] leading-none tracking-tight">Beyond the CV</h2>
    <svg viewBox="0 0 368 260" className="mx-auto mt-1 block w-full max-w-[29rem]" role="img"
      aria-label={`Self-reported interests. ${profile.axes.map(axis => `${axis.label} ${axis.score} out of 5`).join(", ")}`}>
      {[1, 2, 3, 4, 5].map(level => <polygon key={level} points={polygon(profile.axes.map(() => radius * level / 5))}
        fill={level === 5 ? "#f6dfab09" : "none"} stroke="#efd8ae" strokeOpacity={level === 5 ? ".7" : ".33"} />)}
      {profile.axes.map((axis, index) => {
        const edge = point(index, radius);
        return <line key={axis.id} x1={center.x} y1={center.y} x2={edge.x} y2={edge.y} stroke="#efd8ae" strokeOpacity=".35"/>;
      })}
      <polygon points={polygon(profile.axes.map(axis => radius * axis.score / 5))}
        fill="#efbb69" fillOpacity=".36" stroke="#ffd38a" strokeWidth="2" strokeLinejoin="round"/>
      {profile.axes.map((axis, index) => {
        const dot = point(index, radius * axis.score / 5);
        const label = point(index, radius + 22);
        return <g key={axis.id}>
          <circle cx={dot.x} cy={dot.y} r="3.5" fill="#ffde9d"/>
          <text x={label.x} y={label.y} fill="#fff2d9" fontSize="13" textAnchor="middle" dominantBaseline="central">{axis.label}</text>
        </g>;
      })}
    </svg>
    <p className="text-center text-xs text-[#e9d5b0]">Self-reported interests · 1–5</p>
    {profile.introduction && <p className="mt-4 whitespace-pre-wrap break-words border-t border-[#efd8ae]/25 pt-3 font-serif text-base leading-relaxed sm:text-lg">
      {profile.introduction}
    </p>}
  </article>;
}
