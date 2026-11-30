import type { ReactNode } from "react";

export type MetricCardProps = {
  label: string;
  value: string;
};

export type TraceSectionProps = {
  title: string;
  detail: string;
  children: ReactNode;
};
