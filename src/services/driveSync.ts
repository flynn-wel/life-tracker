import type { DriveFolderSnapshot } from '../domain/driveFormat';
import { buildWidgetSummary } from '../domain/widgetSummary';
import { trackerRepository } from '../TrackerRepository';
import {
  getSavedCalendarId,
  getSavedCalendarIdUpdatedAt,
  saveCalendarId,
} from './calendarSync';

/**
 * Strict per-file Google Drive OAuth scope.
 * Google enforces on its servers that this app can ONLY see/edit files and folders
 * created by this app — it cannot read, list, or delete anything else on the user's Drive.
 */
export const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const FOLDER_NAME = 'LifeTracker';
const LOGS_SUBFOLDER = 'logs';
const CLIENT_ID_STORAGE_KEY = 'life_tracker_google_client_id';
const LAST_SYNC_STORAGE_KEY = 'life_tracker_last_sync_at';

export interface SyncSummary {
  mode: 'local-folder' | 'google-drive-api';
  syncedAt: string;
  things: number;
  triggers: number;
  logs: number;
  logFilesWritten: string[];
}

export function getSavedGoogleClientId(): string {
  try {
    return localStorage.getItem(CLIENT_ID_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveGoogleClientId(clientId: string): void {
  try {
    localStorage.setItem(CLIENT_ID_STORAGE_KEY, clientId.trim());
  } catch {
    // ignore storage errors
  }
}

export function getLastSyncAt(): string | null {
  try {
    return localStorage.getItem(LAST_SYNC_STORAGE_KEY);
  } catch {
    return null;
  }
}

function recordLastSyncAt(iso: string): void {
  try {
    localStorage.setItem(LAST_SYNC_STORAGE_KEY, iso);
  } catch {
    // ignore
  }
}

// -----------------------------------------------------------------------------
// Mode A: PC Local Google Drive Synced Folder (File System Access API)
// -----------------------------------------------------------------------------

interface MinimalDirHandle {
  name: string;
  getFileHandle(name: string, opts?: { create?: boolean }): Promise<{
    getFile(): Promise<File>;
    createWritable(): Promise<{
      write(data: string): Promise<void>;
      close(): Promise<void>;
    }>;
  }>;
  getDirectoryHandle(name: string, opts?: { create?: boolean }): Promise<MinimalDirHandle>;
  entries(): AsyncIterableIterator<[string, { kind: 'file' | 'directory'; getFile?: () => Promise<File> }]>;
}

export function supportsLocalFolderSync(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
}

async function readTextIfExists(dir: MinimalDirHandle, fileName: string): Promise<string | null> {
  try {
    const handle = await dir.getFileHandle(fileName);
    const file = await handle.getFile();
    return await file.text();
  } catch {
    return null;
  }
}

async function writeTextFile(dir: MinimalDirHandle, fileName: string, content: string): Promise<void> {
  const handle = await dir.getFileHandle(fileName, { create: true });
  const writable = await handle.createWritable();
  await writable.write(content);
  await writable.close();
}

export async function syncWithLocalDriveFolder(): Promise<SyncSummary> {
  if (!supportsLocalFolderSync()) {
    throw new Error('Local folder sync is supported in Desktop Chrome or Edge.');
  }

  const picker = (window as unknown as { showDirectoryPicker: (o?: unknown) => Promise<MinimalDirHandle> })
    .showDirectoryPicker;
  const rootDir = await picker({ mode: 'readwrite' });

  // 1. Pull remote JSON/JSONL files from the selected LifeTracker folder
  const thingsText = await readTextIfExists(rootDir, 'things.json');
  const triggersText = await readTextIfExists(rootDir, 'triggers.json');
  const tasksText = await readTextIfExists(rootDir, 'tasks.json');
  const settingsText = await readTextIfExists(rootDir, 'settings.json');
  if (settingsText) {
    try {
      const parsed = JSON.parse(settingsText) as { calendarId?: string };
      if (parsed.calendarId && !getSavedCalendarId()) {
        saveCalendarId(parsed.calendarId);
      }
    } catch {
      // ignore malformed settings.json
    }
  }

  const logFiles: Record<string, string> = {};
  const logsDir = await rootDir.getDirectoryHandle(LOGS_SUBFOLDER, { create: true });
  for await (const [name, entry] of logsDir.entries()) {
    if (entry.kind === 'file' && name.endsWith('.jsonl') && entry.getFile) {
      const file = await entry.getFile();
      logFiles[name] = await file.text();
    }
  }

  const remoteSnapshot: DriveFolderSnapshot = {
    version: 1,
    exported_at: new Date().toISOString(),
    things: thingsText ? JSON.parse(thingsText) : [],
    triggers: triggersText ? JSON.parse(triggersText) : [],
    logFiles,
    tasksBundle: tasksText ? JSON.parse(tasksText) : undefined,
  };

  // 2. Merge into local IndexedDB
  const mergedCounts = await trackerRepository.importDriveSnapshot(remoteSnapshot, {
    markSynced: true,
  });

  // 3. Export merged state + tiny widget-summary.json back to the folder (Option 1 layout)
  const fresh = await trackerRepository.exportDriveSnapshot();
  const prompts = await trackerRepository.evaluatePrompts({ includeUpcoming: true });
  const widgetSummary = buildWidgetSummary(prompts);
  await writeTextFile(rootDir, 'things.json', JSON.stringify(fresh.things, null, 2));
  await writeTextFile(rootDir, 'triggers.json', JSON.stringify(fresh.triggers, null, 2));
  await writeTextFile(rootDir, 'widget-summary.json', JSON.stringify(widgetSummary, null, 2));
  const localCalId = getSavedCalendarId();
  if (localCalId) {
    await writeTextFile(
      rootDir,
      'settings.json',
      JSON.stringify({ calendarId: localCalId }, null, 2)
    );
  }
  if (fresh.tasksBundle) {
    await writeTextFile(rootDir, 'tasks.json', JSON.stringify(fresh.tasksBundle, null, 2));
  }

  const writtenLogFiles: string[] = [];
  for (const [fileName, content] of Object.entries(fresh.logFiles)) {
    await writeTextFile(logsDir, fileName, content);
    writtenLogFiles.push(fileName);
  }

  const syncedAt = new Date().toISOString();
  recordLastSyncAt(syncedAt);

  return {
    mode: 'local-folder',
    syncedAt,
    things: mergedCounts.things,
    triggers: mergedCounts.triggers,
    logs: mergedCounts.logs,
    logFilesWritten: writtenLogFiles,
  };
}

// -----------------------------------------------------------------------------
// Mode B: Google Drive REST API (drive.file scope — works on Phone & PC!)
// -----------------------------------------------------------------------------

let cachedAccessToken: string | null = null;
let cachedTokenExpiry = 0;

function loadGsiScript(): Promise<void> {
  return new Promise((resolve, reject) => {
    if ((window as unknown as { google?: { accounts?: { oauth2?: unknown } } }).google?.accounts?.oauth2) {
      resolve();
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Failed to load Google Identity Services script.'));
    document.head.appendChild(script);
  });
}

async function getGoogleDriveAccessToken(clientId: string): Promise<string> {
  if (cachedAccessToken && Date.now() < cachedTokenExpiry - 60_000) {
    return cachedAccessToken;
  }
  await loadGsiScript();

  return new Promise((resolve, reject) => {
    const googleApi = (window as unknown as {
      google: {
        accounts: {
          oauth2: {
            initTokenClient: (config: {
              client_id: string;
              scope: string;
              callback: (resp: { access_token?: string; expires_in?: number; error?: string }) => void;
            }) => { requestAccessToken: (opts?: { prompt?: string }) => void };
          };
        };
      };
    }).google;

    const tokenClient = googleApi.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: DRIVE_FILE_SCOPE,
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(new Error(resp.error ?? 'Google sign-in was cancelled.'));
          return;
        }
        cachedAccessToken = resp.access_token;
        cachedTokenExpiry = Date.now() + (resp.expires_in ?? 3600) * 1000;
        resolve(resp.access_token);
      },
    });

    tokenClient.requestAccessToken({ prompt: '' });
  });
}

async function driveFetch(token: string, url: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Google Drive API error (${res.status}): ${body.slice(0, 200)}`);
  }
  return res;
}

async function findOrCreateDriveFolder(
  token: string,
  name: string,
  parentId?: string
): Promise<string> {
  const parentFilter = parentId ? ` and '${parentId}' in parents` : '';
  const q = encodeURIComponent(
    `name='${name}' and mimeType='application/vnd.google-apps.folder' and trashed=false${parentFilter}`
  );
  const listRes = await driveFetch(
    token,
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)`
  );
  const data = (await listRes.json()) as { files: Array<{ id: string; name: string }> };
  if (data.files && data.files.length > 0) {
    return data.files[0].id;
  }

  const createRes = await driveFetch(token, 'https://www.googleapis.com/drive/v3/files', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name,
      mimeType: 'application/vnd.google-apps.folder',
      ...(parentId ? { parents: [parentId] } : {}),
    }),
  });
  const created = (await createRes.json()) as { id: string };
  return created.id;
}

async function listDriveFilesInFolder(
  token: string,
  folderId: string
): Promise<Array<{ id: string; name: string }>> {
  const q = encodeURIComponent(`'${folderId}' in parents and trashed=false`);
  const res = await driveFetch(
    token,
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&pageSize=100`
  );
  const data = (await res.json()) as { files: Array<{ id: string; name: string }> };
  return data.files ?? [];
}

async function downloadDriveFileText(token: string, fileId: string): Promise<string> {
  const res = await driveFetch(
    token,
    `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`
  );
  return await res.text();
}

async function upsertDriveTextFile(
  token: string,
  folderId: string,
  existingFileId: string | undefined,
  fileName: string,
  content: string,
  mimeType = 'application/json'
): Promise<void> {
  if (existingFileId) {
    await driveFetch(
      token,
      `https://www.googleapis.com/upload/drive/v3/files/${existingFileId}?uploadType=media`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': mimeType },
        body: content,
      }
    );
    return;
  }

  const boundary = 'life_tracker_multipart_boundary';
  const metadata = JSON.stringify({ name: fileName, parents: [folderId], mimeType });
  const body =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n` +
    `--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n${content}\r\n--${boundary}--`;

  await driveFetch(
    token,
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart',
    {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    }
  );
}

export async function syncWithGoogleDriveApi(clientId: string): Promise<SyncSummary> {
  if (!clientId.trim()) {
    throw new Error('Enter your Google OAuth Client ID first.');
  }

  const token = await getGoogleDriveAccessToken(clientId.trim());
  const rootFolderId = await findOrCreateDriveFolder(token, FOLDER_NAME);
  const logsFolderId = await findOrCreateDriveFolder(token, LOGS_SUBFOLDER, rootFolderId);

  const rootFiles = await listDriveFilesInFolder(token, rootFolderId);
  const rootFileMap = new Map(rootFiles.map((f) => [f.name, f.id]));

  const remoteLogFiles = await listDriveFilesInFolder(token, logsFolderId);
  const logFileIdMap = new Map(remoteLogFiles.map((f) => [f.name, f.id]));

  const thingsId = rootFileMap.get('things.json');
  const triggersId = rootFileMap.get('triggers.json');
  const tasksId = rootFileMap.get('tasks.json');
  const settingsId = rootFileMap.get('settings.json');

  const [thingsText, triggersText, tasksText, settingsText] = await Promise.all([
    thingsId ? downloadDriveFileText(token, thingsId) : Promise.resolve(null),
    triggersId ? downloadDriveFileText(token, triggersId) : Promise.resolve(null),
    tasksId ? downloadDriveFileText(token, tasksId) : Promise.resolve(null),
    settingsId ? downloadDriveFileText(token, settingsId) : Promise.resolve(null),
  ]);

  // Share the single dedicated calendar ID across PC and Phone via Drive settings.json (LWW)
  let sharedCalendarId = getSavedCalendarId();
  let sharedCalendarUpdatedAt =
    getSavedCalendarIdUpdatedAt() ?? new Date().toISOString();
  if (settingsText) {
    try {
      const parsed = JSON.parse(settingsText) as {
        calendarId?: string;
        updated_at?: string;
      };
      const remoteTs = parsed.updated_at ? Date.parse(parsed.updated_at) : 0;
      const localTs = getSavedCalendarIdUpdatedAt()
        ? Date.parse(getSavedCalendarIdUpdatedAt()!)
        : 0;
      if (parsed.calendarId && (!sharedCalendarId || remoteTs > localTs)) {
        sharedCalendarId = parsed.calendarId;
        sharedCalendarUpdatedAt = parsed.updated_at ?? new Date().toISOString();
        saveCalendarId(parsed.calendarId, sharedCalendarUpdatedAt);
      }
    } catch {
      // ignore malformed settings.json
    }
  }

  const logContents: Record<string, string> = {};
  for (const lf of remoteLogFiles) {
    if (lf.name.endsWith('.jsonl')) {
      logContents[lf.name] = await downloadDriveFileText(token, lf.id);
    }
  }

  const remoteSnapshot: DriveFolderSnapshot = {
    version: 1,
    exported_at: new Date().toISOString(),
    things: thingsText ? JSON.parse(thingsText) : [],
    triggers: triggersText ? JSON.parse(triggersText) : [],
    logFiles: logContents,
    tasksBundle: tasksText ? JSON.parse(tasksText) : undefined,
  };

  const mergedCounts = await trackerRepository.importDriveSnapshot(remoteSnapshot, {
    markSynced: true,
  });

  const fresh = await trackerRepository.exportDriveSnapshot();
  const prompts = await trackerRepository.evaluatePrompts({ includeUpcoming: true });
  const widgetSummary = buildWidgetSummary(prompts);
  await upsertDriveTextFile(
    token,
    rootFolderId,
    thingsId,
    'things.json',
    JSON.stringify(fresh.things, null, 2)
  );
  await upsertDriveTextFile(
    token,
    rootFolderId,
    triggersId,
    'triggers.json',
    JSON.stringify(fresh.triggers, null, 2)
  );
  await upsertDriveTextFile(
    token,
    rootFolderId,
    rootFileMap.get('widget-summary.json'),
    'widget-summary.json',
    JSON.stringify(widgetSummary, null, 2)
  );
  if (sharedCalendarId) {
    await upsertDriveTextFile(
      token,
      rootFolderId,
      settingsId,
      'settings.json',
      JSON.stringify(
        { calendarId: sharedCalendarId, updated_at: sharedCalendarUpdatedAt },
        null,
        2
      )
    );
  }
  if (fresh.tasksBundle) {
    await upsertDriveTextFile(
      token,
      rootFolderId,
      tasksId,
      'tasks.json',
      JSON.stringify(fresh.tasksBundle, null, 2)
    );
  }

  const writtenLogFiles: string[] = [];
  for (const [fileName, content] of Object.entries(fresh.logFiles)) {
    await upsertDriveTextFile(
      token,
      logsFolderId,
      logFileIdMap.get(fileName),
      fileName,
      content,
      'application/x-ndjson'
    );
    writtenLogFiles.push(fileName);
  }

  const syncedAt = new Date().toISOString();
  recordLastSyncAt(syncedAt);

  return {
    mode: 'google-drive-api',
    syncedAt,
    things: mergedCounts.things,
    triggers: mergedCounts.triggers,
    logs: mergedCounts.logs,
    logFilesWritten: writtenLogFiles,
  };
}
