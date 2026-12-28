import type { EvaluatedPrompt } from '../domain/types';
import { trackerRepository } from '../TrackerRepository';

/**
 * Isolated Google Calendar scope: grants access ONLY to secondary calendars
 * created by this app — never touches or deletes events on your primary personal calendar.
 */
export const CALENDAR_APP_CREATED_SCOPE =
  'https://www.googleapis.com/auth/calendar.app.created';
const CALENDAR_NAME = 'Life & Maintenance';
export const CALENDAR_ID_STORAGE_KEY = 'life_tracker_google_calendar_id';
const CALENDAR_ID_UPDATED_KEY = 'life_tracker_google_calendar_id_updated_at';

export function getSavedCalendarId(): string | null {
  try {
    return localStorage.getItem(CALENDAR_ID_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function getSavedCalendarIdUpdatedAt(): string | null {
  try {
    return localStorage.getItem(CALENDAR_ID_UPDATED_KEY);
  } catch {
    return null;
  }
}

export function saveCalendarId(calendarId: string, updatedAt?: string): void {
  try {
    const trimmed = calendarId.trim();
    if (trimmed) {
      localStorage.setItem(CALENDAR_ID_STORAGE_KEY, trimmed);
      localStorage.setItem(
        CALENDAR_ID_UPDATED_KEY,
        updatedAt ?? new Date().toISOString()
      );
    } else {
      localStorage.removeItem(CALENDAR_ID_STORAGE_KEY);
      localStorage.removeItem(CALENDAR_ID_UPDATED_KEY);
    }
  } catch {
    // ignore
  }
}

export interface CalendarSyncResult {
  calendarId: string;
  calendarName: string;
  created: number;
  updated: number;
  removed: number;
  syncedAt: string;
}

let cachedCalToken: string | null = null;
let cachedCalExpiry = 0;

function loadGsiScript(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (
      (window as unknown as { google?: { accounts?: { oauth2?: unknown } } }).google?.accounts
        ?.oauth2
    ) {
      resolve();
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Failed to load Google Identity Services.'));
    document.head.appendChild(script);
  });
}

async function getCalendarAccessToken(clientId: string): Promise<string> {
  if (cachedCalToken && Date.now() < cachedCalExpiry - 60_000) {
    return cachedCalToken;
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
              callback: (resp: {
                access_token?: string;
                expires_in?: number;
                error?: string;
              }) => void;
            }) => { requestAccessToken: (opts?: { prompt?: string }) => void };
          };
        };
      };
    }).google;

    const tokenClient = googleApi.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: CALENDAR_APP_CREATED_SCOPE,
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(new Error(resp.error ?? 'Google Calendar authorization cancelled.'));
          return;
        }
        cachedCalToken = resp.access_token;
        cachedCalExpiry = Date.now() + (resp.expires_in ?? 3600) * 1000;
        resolve(resp.access_token);
      },
    });

    tokenClient.requestAccessToken({ prompt: '' });
  });
}

async function calFetch(token: string, url: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Google Calendar API error (${res.status}): ${text.slice(0, 200)}`);
  }
  return res;
}

async function findOrCreateDedicatedCalendar(token: string): Promise<string> {
  const savedId = getSavedCalendarId();
  if (savedId) {
    try {
      await calFetch(
        token,
        `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(savedId)}`
      );
      return savedId;
    } catch {
      // Calendar may have been deleted; check existing list or recreate below
    }
  }

  // Check if a "Life & Maintenance" calendar already exists before creating a duplicate
  try {
    const listRes = await calFetch(
      token,
      'https://www.googleapis.com/calendar/v3/users/me/calendarList?minAccessRole=owner'
    );
    const listData = (await listRes.json()) as {
      items?: Array<{ id: string; summary?: string; primary?: boolean }>;
    };
    const existing = (listData.items ?? []).find(
      (c) => !c.primary && c.summary === CALENDAR_NAME
    );
    if (existing?.id) {
      saveCalendarId(existing.id);
      return existing.id;
    }
  } catch {
    // Some scopes restrict calendarList; fall back to Drive-synced settings.json or create
  }

  const createRes = await calFetch(
    token,
    'https://www.googleapis.com/calendar/v3/calendars',
    {
      method: 'POST',
      body: JSON.stringify({
        summary: CALENDAR_NAME,
        description:
          'Dedicated maintenance, check-in, and watchlist reminders synced by LifeTracker.',
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      }),
    }
  );
  const created = (await createRes.json()) as { id: string };
  saveCalendarId(created.id);
  return created.id;
}

function nextDayIso(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

function formatEventDescription(prompt: EvaluatedPrompt): string {
  const lines = [
    `Mode: ${prompt.mode.replace('_', ' ')} (${prompt.severity.toUpperCase()})`,
    `Who: ${prompt.who}`,
    `Why: ${prompt.reason}`,
  ];
  if (prompt.how_to.steps.length > 0) {
    lines.push('', 'How-To Steps:');
    prompt.how_to.steps.forEach((step, idx) => {
      lines.push(`${idx + 1}. ${step}`);
    });
  }
  if (prompt.how_to.specs && Object.keys(prompt.how_to.specs).length > 0) {
    lines.push('', 'Specs:');
    for (const [k, v] of Object.entries(prompt.how_to.specs)) {
      lines.push(`- ${k}: ${v}`);
    }
  }
  return lines.join('\n');
}

/**
 * Syncs currently active evaluated prompts into the dedicated "Life & Maintenance"
 * Google Calendar. Creates/updates events for due/stale/watchlist items and deletes
 * events for triggers that have been completed or are no longer due.
 */
export async function syncDedicatedGoogleCalendar(
  clientId: string
): Promise<CalendarSyncResult> {
  if (!clientId.trim()) {
    throw new Error('Enter your Google OAuth Client ID first.');
  }

  const token = await getCalendarAccessToken(clientId.trim());
  const calendarId = await findOrCreateDedicatedCalendar(token);
  const prompts = await trackerRepository.evaluatePrompts({ includeUpcoming: true });

  // List existing LifeTracker-managed events on the dedicated calendar
  const listRes = await calFetch(
    token,
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events?maxResults=250&singleEvents=true`
  );
  const listData = (await listRes.json()) as {
    items?: Array<{
      id: string;
      extendedProperties?: { private?: { lifeTrackerTriggerId?: string } };
    }>;
  };

  const existingByTrigger = new Map<string, string>();
  for (const ev of listData.items ?? []) {
    const trigId = ev.extendedProperties?.private?.lifeTrackerTriggerId;
    if (trigId) {
      existingByTrigger.set(trigId, ev.id);
    }
  }

  const todayIso = new Date().toISOString().slice(0, 10);
  const activeTriggerIds = new Set<string>();
  let created = 0;
  let updated = 0;
  let removed = 0;

  for (const prompt of prompts) {
    activeTriggerIds.add(prompt.trigger_id);
    const eventDate =
      prompt.due_at && prompt.due_at.slice(0, 10) >= todayIso
        ? prompt.due_at.slice(0, 10)
        : todayIso;

    const payload = {
      summary: `[${prompt.severity.toUpperCase()}] ${prompt.headline}`,
      description: formatEventDescription(prompt),
      start: { date: eventDate },
      end: { date: nextDayIso(eventDate) },
      extendedProperties: {
        private: {
          lifeTrackerTriggerId: prompt.trigger_id,
          lifeTrackerThingId: prompt.thing_id,
        },
      },
    };

    const existingEventId = existingByTrigger.get(prompt.trigger_id);
    if (existingEventId) {
      await calFetch(
        token,
        `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(existingEventId)}`,
        { method: 'PATCH', body: JSON.stringify(payload) }
      );
      updated++;
    } else {
      await calFetch(
        token,
        `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`,
        { method: 'POST', body: JSON.stringify(payload) }
      );
      created++;
    }
  }

  // Remove calendar events whose triggers are now completed or no longer due
  for (const [trigId, eventId] of existingByTrigger.entries()) {
    if (!activeTriggerIds.has(trigId)) {
      await calFetch(
        token,
        `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
        { method: 'DELETE' }
      );
      removed++;
    }
  }

  return {
    calendarId,
    calendarName: CALENDAR_NAME,
    created,
    updated,
    removed,
    syncedAt: new Date().toISOString(),
  };
}
