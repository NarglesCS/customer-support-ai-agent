import type { AccessNoticeProps } from "./access-notice.types";

export function AccessNotice({
  children,
  sectionClassName,
}: AccessNoticeProps) {
  return (
    <main className="accessNotice">
      <section className={sectionClassName}>{children}</section>
    </main>
  );
}
