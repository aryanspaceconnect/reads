export interface FirestoreConfig {
  projectId: string;
  firestoreDatabaseId: string;
}

export type FsValue =
  | { stringValue: string }
  | { integerValue: string }
  | { doubleValue: number }
  | { booleanValue: boolean }
  | { nullValue: null }
  | { timestampValue: string }
  | { arrayValue: { values?: FsValue[] } }
  | { mapValue: { fields?: Record<string, FsValue> } };

export interface FsDocument {
  name: string;
  fields?: Record<string, FsValue>;
  createTime?: string;
  updateTime?: string;
}

export function toFsValue(val: unknown): FsValue {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'string') return { stringValue: val };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (Number.isInteger(val)) return { integerValue: String(val) };
    return { doubleValue: val };
  }
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map(toFsValue) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FsValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) fields[k] = toFsValue(v);
    }
    return { mapValue: { fields } };
  }
  return { nullValue: null };
}

export function fromFsValue(val: FsValue | undefined): unknown {
  if (!val) return undefined;
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return val.booleanValue;
  if ('nullValue' in val) return null;
  if ('timestampValue' in val) return new Date(val.timestampValue).getTime();
  if ('arrayValue' in val) {
    return (val.arrayValue.values ?? []).map(fromFsValue);
  }
  if ('mapValue' in val) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val.mapValue.fields ?? {})) {
      out[k] = fromFsValue(v);
    }
    return out;
  }
  return undefined;
}

export function decodeDocument(doc: FsDocument): { id: string; data: Record<string, unknown> } {
  const id = doc.name.split('/').pop() ?? '';
  const data: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(doc.fields ?? {})) {
    data[k] = fromFsValue(v);
  }
  return { id, data };
}

function dbRoot(cfg: FirestoreConfig): string {
  const dbId = cfg.firestoreDatabaseId || '(default)';
  return `projects/${encodeURIComponent(cfg.projectId)}/databases/${encodeURIComponent(dbId)}/documents`;
}

function restBase(cfg: FirestoreConfig): string {
  return `https://firestore.googleapis.com/v1/${dbRoot(cfg)}`;
}

function encodeFields(obj: Record<string, unknown>): Record<string, FsValue> {
  const fields: Record<string, FsValue> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) fields[k] = toFsValue(v);
  }
  return fields;
}

export class FirestoreRestError extends Error {
  status: number;
  grpcStatus?: string;
  constructor(status: number, message: string, grpcStatus?: string) {
    super(message);
    this.status = status;
    this.grpcStatus = grpcStatus;
  }
}

async function toFirestoreError(res: Response, fallbackLabel: string): Promise<FirestoreRestError> {
  const raw = await res.text().catch(() => '');
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as { error?: { message?: string; status?: string } };
      const message = parsed?.error?.message || raw;
      const grpcStatus = parsed?.error?.status;
      return new FirestoreRestError(res.status, message, grpcStatus);
    } catch {
      return new FirestoreRestError(res.status, raw);
    }
  }
  return new FirestoreRestError(res.status, `${fallbackLabel} (${res.status})`);
}

export async function fsGetDoc(
  cfg: FirestoreConfig,
  idToken: string,
  docPath: string
): Promise<{ id: string; data: Record<string, unknown> } | null> {
  const url = `${restBase(cfg)}/${docPath}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw await toFirestoreError(res, 'Firestore GET failed');
  }
  const doc = (await res.json()) as FsDocument;
  return decodeDocument(doc);
}

export async function fsListDocs(
  cfg: FirestoreConfig,
  idToken: string,
  collectionPath: string,
  pageSize = 100
): Promise<Array<{ id: string; data: Record<string, unknown> }>> {
  const url = `${restBase(cfg)}/${collectionPath}?pageSize=${Math.min(100, Math.max(1, pageSize))}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (res.status === 404) return [];
  if (!res.ok) {
    throw await toFirestoreError(res, 'Firestore LIST failed');
  }
  const body = (await res.json()) as { documents?: FsDocument[] };
  return (body.documents ?? []).map(decodeDocument);
}

export async function fsCommitWrite(
  cfg: FirestoreConfig,
  idToken: string,
  opts: {
    docPath: string;
    data: Record<string, unknown>;
    updateMaskFields?: string[];
    serverTimestampFields?: string[];
  }
): Promise<void> {
  const commitUrl = `https://firestore.googleapis.com/v1/${dbRoot(cfg)}:commit`;
  const fullName = `${dbRoot(cfg)}/${opts.docPath}`;
  const fieldTransforms = (opts.serverTimestampFields ?? []).map((fieldPath) => ({
    fieldPath,
    setToServerValue: 'REQUEST_TIME',
  }));

  const writeOp: Record<string, unknown> = {
    update: {
      name: fullName,
      fields: encodeFields(opts.data),
    },
  };
  if (opts.updateMaskFields && opts.updateMaskFields.length > 0) {
    writeOp.updateMask = { fieldPaths: opts.updateMaskFields };
  }
  if (fieldTransforms.length > 0) {
    writeOp.updateTransforms = fieldTransforms;
  }

  const res = await fetch(commitUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ writes: [writeOp] }),
  });

  if (!res.ok) {
    throw await toFirestoreError(res, 'Firestore WRITE failed');
  }
}

export async function fsDeleteDoc(
  cfg: FirestoreConfig,
  idToken: string,
  docPath: string
): Promise<void> {
  const url = `${restBase(cfg)}/${docPath}`;
  const res = await fetch(url, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (res.status === 404) return;
  if (!res.ok) {
    throw await toFirestoreError(res, 'Firestore DELETE failed');
  }
}
