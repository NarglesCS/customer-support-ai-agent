import type {
  WorkspaceDataResult,
  WorkspaceRecordReference,
} from "../support-agent-console.types";

export function getSingleWorkspaceReference(
  results: WorkspaceDataResult[] | undefined,
): WorkspaceRecordReference | null {
  if (!results) return null;
  const totalCount = results.reduce((total, result) => total + result.totalCount, 0);
  const records = results.flatMap((result) =>
    result.records.flatMap((record) => {
      const recordNumber =
        "projectNumber" in record ? record.projectNumber : record.leadNumber;
      return recordNumber !== null &&
        Number.isSafeInteger(recordNumber) &&
        recordNumber > 0
        ? [{ recordType: result.recordType, recordNumber }]
        : [];
    }),
  );
  if (totalCount !== 1 || records.length !== 1) return null;
  return records[0];
}
