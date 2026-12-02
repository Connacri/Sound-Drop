export type ExtractionSource = 'web' | 'telegram' | 'simulateur';
export type ExtractionStatus = 'success' | 'error';

export interface ExtractionRecord {
  id: string;
  createdAt: string;
  source: ExtractionSource;
  status: ExtractionStatus;
  url: string;
  title: string;
  artist: string;
  durationMs: number;
  sizeBytes: number | null;
  artworkUrl: string | null;
  errorMessage: string | null;
}

const MAX_RECORDS = 50;
const records: ExtractionRecord[] = [];

export function addExtractionRecord(
  entry: Omit<ExtractionRecord, 'id' | 'createdAt'>
): ExtractionRecord {
  const created: ExtractionRecord = {
    ...entry,
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    createdAt: new Date().toISOString(),
  };
  records.unshift(created);
  if (records.length > MAX_RECORDS) {
    records.length = MAX_RECORDS;
  }
  return created;
}

export function listExtractionRecords(): ExtractionRecord[] {
  return [...records];
}
