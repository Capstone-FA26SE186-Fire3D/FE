import type { Milestones } from "./milestones";

export function MilestoneBar({ name, progress }: { name: string; progress: Milestones | null }) {
  if (!progress) return null;
  const { completed, label, tone } = progress;
  const percent = Math.round(completed * 100 / 3);
  return <div className="ops-milestones" data-tone={tone}>
    <div className="ops-milestones-heading" role="status" aria-atomic="true">
      <span>{label}</span>
      <strong>{percent}%</strong>
    </div>
    <progress max={100} value={percent} aria-label={name}
      aria-valuetext={`${percent}% · ${completed}/3 mốc · ${label}`} />
    <span className="ops-milestones-caption">{completed}/3 mốc · Nhận việc → Dựng xong → Kiểm tra đạt</span>
  </div>;
}
