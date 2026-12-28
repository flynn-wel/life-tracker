# Project: Offline-First Local Task Manager

## Architecture & Phased Rollout
We are building this in 3 strict phases:
- Phase 1: Desktop-first offline web app (Vite + React + TypeScript + Tailwind CSS + Dexie.js/IndexedDB).
- Phase 2: Mobile-responsive UI & installable offline PWA / Capacitor wrapper.
- Phase 3: Self-hosted local LAN sync server (FastAPI or Node + SQLite).

## Strict Data Layer Rules (Crucial for Phase 3 Compatibility)
1. UI components must NEVER call IndexedDB directly. All reads/writes must go through a centralized `TaskRepository` service.
2. Client-Generated IDs: Every task, project, and tag MUST use `crypto.randomUUID()` at creation time. Never use auto-incrementing integers.
3. Soft Deletes Only: Never permanently delete a record from local storage on user delete. Set `is_deleted: true` and `updated_at: ISO_TIMESTAMP`.
4. Sync Metadata: Every record must include:
   - `id` (UUID string)
   - `updated_at` (ISO 8601 UTC timestamp, updated on every mutation)
   - `is_deleted` (boolean)
   - `sync_status` ('pending' | 'synced' — default to 'pending' on any local create/update/delete)
