import type {
  MetricCardProps,
  TraceSectionProps,
} from "./observability-components.types";
import styles from "./support-agent.module.css";

export function MetricCard({ label, value }: MetricCardProps) {
  return (
    <div>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

export function TraceSection({
  title,
  detail,
  children,
}: TraceSectionProps) {
  return (
    <div className={styles.traceSection}>
      <div className={styles.traceTitle}>
        <h3>{title}</h3>
        <span>{detail}</span>
      </div>
      {children}
    </div>
  );
}
