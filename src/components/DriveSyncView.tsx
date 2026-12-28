import React, { useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  Cloud,
  Download,
  FolderSync,
  Shield,
  Upload,
} from 'lucide-react';
import type { DriveFolderSnapshot } from '../domain/driveFormat';
import {
  CALENDAR_APP_CREATED_SCOPE,
  getSavedCalendarId,
  saveCalendarId,
  syncDedicatedGoogleCalendar,
  type CalendarSyncResult,
} from '../services/calendarSync';
import {
  DRIVE_FILE_SCOPE,
  getLastSyncAt,
  getSavedGoogleClientId,
  saveGoogleClientId,
  supportsLocalFolderSync,
  syncWithGoogleDriveApi,
  syncWithLocalDriveFolder,
  type SyncSummary,
} from '../services/driveSync';
import { trackerRepository } from '../TrackerRepository';

interface DriveSyncViewProps {
  onRefresh: () => Promise<void>;
}

export function DriveSyncView({ onRefresh }: DriveSyncViewProps) {
  const [clientId, setClientId] = useState(getSavedGoogleClientId());
  const [calendarIdInput, setCalendarIdInput] = useState(getSavedCalendarId() ?? '');
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<SyncSummary | null>(null);
  const [calSummary, setCalSummary] = useState<CalendarSyncResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(getLastSyncAt());

  const handleLocalFolderSync = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await syncWithLocalDriveFolder();
      setSummary(res);
      setLastSyncAt(res.syncedAt);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Local folder sync cancelled or failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleDriveSync = async (e: React.FormEvent) => {
    e.preventDefault();
    saveGoogleClientId(clientId);
    if (calendarIdInput.trim() && calendarIdInput.trim() !== getSavedCalendarId()) {
      saveCalendarId(calendarIdInput);
    }
    setBusy(true);
    setError(null);
    try {
      const res = await syncWithGoogleDriveApi(clientId);
      setSummary(res);
      setLastSyncAt(res.syncedAt);
      setCalendarIdInput(getSavedCalendarId() ?? '');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google Drive sync failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleCalendarSync = async () => {
    saveGoogleClientId(clientId);
    if (calendarIdInput.trim()) {
      saveCalendarId(calendarIdInput);
    }
    setBusy(true);
    setError(null);
    try {
      const res = await syncDedicatedGoogleCalendar(clientId);
      setCalSummary(res);
      setCalendarIdInput(res.calendarId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google Calendar sync failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleExportJson = async () => {
    const snap = await trackerRepository.exportDriveSnapshot();
    const blob = new Blob([JSON.stringify(snap, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `life-tracker-drive-bundle-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as DriveFolderSnapshot;
      const counts = await trackerRepository.importDriveSnapshot(parsed);
      setSummary({
        mode: 'local-folder',
        syncedAt: new Date().toISOString(),
        things: counts.things,
        triggers: counts.triggers,
        logs: counts.logs,
        logFilesWritten: Object.keys(parsed.logFiles ?? {}),
      });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import JSON bundle');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-bold text-white flex items-center gap-2">
          <Cloud className="w-5 h-5 text-indigo-400" />
          Google Drive Sync (Option 1 JSON/JSONL)
        </h2>
        <p className="text-sm text-slate-400 mt-0.5">
          Syncs plain <code className="text-slate-200">things.json</code>,{' '}
          <code className="text-slate-200">triggers.json</code>,{' '}
          <code className="text-slate-200">tasks.json</code>, and conflict-free per-device{' '}
          <code className="text-slate-200">logs/YYYY-{trackerRepository.getClientId()}.jsonl</code>.
        </p>
      </div>

      <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-4 text-xs text-emerald-200 flex items-start gap-3">
        <Shield className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <div className="font-semibold text-emerald-300">
            Isolated Drive Permission ({DRIVE_FILE_SCOPE})
          </div>
          <p className="text-emerald-200/80">
            This app only requests Google&apos;s per-file <code>drive.file</code> scope. It can only read or update the <code>LifeTracker/</code> folder it creates—it can never list, view, or delete any other files on your Google Drive.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Mode A: PC Local Google Drive Folder */}
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
          <div className="flex items-center gap-2 text-white font-semibold text-sm">
            <FolderSync className="w-4 h-4 text-indigo-400" />
            PC: Sync Local Google Drive Folder
          </div>
          <p className="text-xs text-slate-400">
            On Desktop Chrome/Edge with Google Drive for Desktop, pick your{' '}
            <code className="text-slate-200">My Drive\LifeTracker</code> folder directly—zero OAuth setup required.
          </p>
          <button
            type="button"
            disabled={busy || !supportsLocalFolderSync()}
            onClick={handleLocalFolderSync}
            className="w-full py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-sm font-medium text-white transition"
          >
            {supportsLocalFolderSync()
              ? busy
                ? 'Syncing...'
                : 'Pick LifeTracker Folder & Sync'
              : 'Available on Desktop Chrome / Edge'}
          </button>
        </div>

        {/* Mode B: Phone & PC Google Drive API */}
        <form
          onSubmit={handleGoogleDriveSync}
          className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-3"
        >
          <div className="flex items-center gap-2 text-white font-semibold text-sm">
            <Cloud className="w-4 h-4 text-cyan-400" />
            Phone & PC: Google Drive API (drive.file)
          </div>
          <p className="text-xs text-slate-400">
            Works on iPhone, Android, and PC browsers. Paste your Google Cloud OAuth Web Client ID once to sync directly with <code>My Drive/LifeTracker/</code>.
          </p>
          <input
            type="text"
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
            placeholder="xxxx.apps.googleusercontent.com"
            className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-500"
          />
          <button
            type="submit"
            disabled={busy || !clientId.trim()}
            className="w-full py-2.5 px-4 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-40 text-sm font-medium text-white transition"
          >
            {busy ? 'Syncing...' : 'Sign In & Sync Google Drive'}
          </button>
        </form>
      </div>

      {/* Dedicated Google Calendar Sync */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-white font-semibold text-sm">
              <Calendar className="w-4 h-4 text-violet-400" />
              Dedicated Google Calendar (&quot;Life &amp; Maintenance&quot;)
            </div>
            <p className="text-xs text-slate-400">
              Uses <code className="text-slate-300">{CALENDAR_APP_CREATED_SCOPE}</code>—never touches your personal calendar. Paste an existing Calendar ID once and sync Drive to share it across PC &amp; Phone.
            </p>
          </div>
          <button
            type="button"
            disabled={busy || !clientId.trim()}
            onClick={handleCalendarSync}
            className="shrink-0 px-4 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-40 text-xs font-semibold text-white transition"
          >
            {busy ? 'Syncing...' : 'Sync Calendar Events'}
          </button>
        </div>
        <input
          type="text"
          value={calendarIdInput}
          onChange={(e) => setCalendarIdInput(e.target.value)}
          placeholder="Calendar ID (auto-filled or paste ...@group.calendar.google.com)"
          className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs font-mono text-slate-200 focus:outline-none focus:border-violet-500"
        />
      </div>

      {calSummary && (
        <div className="rounded-xl border border-violet-500/40 bg-violet-500/10 p-3 text-xs text-violet-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-violet-400 shrink-0" />
          Calendar &quot;{calSummary.calendarName}&quot; synced: +{calSummary.created} created,{' '}
          {calSummary.updated} updated, -{calSummary.removed} completed/removed.
        </div>
      )}

      {/* Mode C: Portable JSON Export/Import */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="text-xs text-slate-400">
          <div className="text-sm font-semibold text-white">Portable JSON Backup</div>
          Device ID: <code className="text-slate-200">{trackerRepository.getClientId()}</code>
          {lastSyncAt && (
            <> • Last synced: {new Date(lastSyncAt).toLocaleString()}</>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleExportJson}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200"
          >
            <Download className="w-3.5 h-3.5" />
            Export JSON
          </button>
          <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            Import & Merge
            <input
              type="file"
              accept="application/json"
              onChange={handleImportJson}
              className="hidden"
            />
          </label>
        </div>
      </div>

      {summary && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          Synced {summary.things} things, {summary.triggers} triggers, and {summary.logs} logs
          {summary.logFilesWritten.length > 0 && (
            <> ({summary.logFilesWritten.join(', ')})</>
          )}
          .
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">
          {error}
        </div>
      )}
    </div>
  );
}
