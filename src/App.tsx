import React, { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  Box,
  CheckSquare,
  Cloud,
  History,
  Moon,
  Plus,
  Sparkles,
} from 'lucide-react';
import { AlertsView } from './components/AlertsView';
import { DriveSyncView } from './components/DriveSyncView';
import { IntakeView } from './components/IntakeView';
import { LogsView } from './components/LogsView';
import { QuickAddModal } from './components/QuickAddModal';
import { TasksView } from './components/TasksView';
import { ThingsView } from './components/ThingsView';
import type {
  EvaluatedPrompt,
  MaintenanceLog,
  Thing,
  Trigger,
} from './domain/types';
import { trackerRepository } from './TrackerRepository';

type NavTab = 'alerts' | 'things' | 'logs' | 'tasks' | 'intake' | 'sync';
type DarkTheme = 'slate' | 'oled';

const PRIMARY_TABS: Array<{
  id: NavTab;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'alerts', label: 'Due & Alerts', shortLabel: 'Alerts', icon: Bell },
  { id: 'things', label: 'Things & Assets', shortLabel: 'Things', icon: Box },
  { id: 'logs', label: 'History Logs', shortLabel: 'Logs', icon: History },
  { id: 'tasks', label: 'Tasks & Projects', shortLabel: 'Tasks', icon: CheckSquare },
];

const UTILITY_TABS: Array<{
  id: NavTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'intake', label: 'Gemini Intake', icon: Sparkles },
  { id: 'sync', label: 'Drive & Calendar', icon: Cloud },
];

export function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('alerts');
  const [darkTheme, setDarkTheme] = useState<DarkTheme>(() => {
    try {
      return localStorage.getItem('life_tracker_dark_theme') === 'oled' ? 'oled' : 'slate';
    } catch {
      return 'slate';
    }
  });
  const [quickAddOpen, setQuickAddOpen] = useState(false);

  const [things, setThings] = useState<Thing[]>([]);
  const [triggers, setTriggers] = useState<Trigger[]>([]);
  const [logs, setLogs] = useState<MaintenanceLog[]>([]);
  const [prompts, setPrompts] = useState<EvaluatedPrompt[]>([]);

  const loadTrackerData = useCallback(async () => {
    const [allThings, allTriggers, allLogs, evaluated] = await Promise.all([
      trackerRepository.getAllThings(false),
      trackerRepository.getAllTriggers(false),
      trackerRepository.getAllLogs(false),
      trackerRepository.evaluatePrompts(),
    ]);
    setThings(allThings);
    setTriggers(allTriggers);
    setLogs(allLogs);
    setPrompts(evaluated);
  }, []);

  useEffect(() => {
    void loadTrackerData();
  }, [loadTrackerData]);

  const toggleDarkTheme = () => {
    const next: DarkTheme = darkTheme === 'slate' ? 'oled' : 'slate';
    setDarkTheme(next);
    try {
      localStorage.setItem('life_tracker_dark_theme', next);
    } catch {
      // ignore
    }
  };

  const urgentCount = prompts.filter(
    (p) => p.severity === 'overdue' || p.severity === 'stale' || p.severity === 'due'
  ).length;

  const isOled = darkTheme === 'oled';
  const rootBg = isOled ? 'bg-black' : 'bg-slate-950';
  const chromeBg = isOled ? 'bg-zinc-950/95 border-zinc-800/80' : 'bg-slate-900/60 border-slate-800';
  const mobileBarBg = isOled ? 'bg-black/95 border-zinc-800/90' : 'bg-slate-950/95 border-slate-800';

  return (
    <div className={`min-h-screen ${rootBg} text-slate-100 flex flex-col md:flex-row transition-colors`}>
      {/* Desktop Sidebar */}
      <aside className={`hidden md:flex md:w-64 shrink-0 border-r ${chromeBg} p-5 flex-col justify-between`}>
        <div className="space-y-6">
          <div className="flex items-start justify-between">
            <div>
              <h1 className="text-lg font-bold tracking-tight text-white">
                LifeTracker
              </h1>
              <p className="text-xs text-slate-400 mt-0.5">
                Things • Logs • Triggers • Tasks
              </p>
            </div>
            <button
              type="button"
              onClick={toggleDarkTheme}
              title={`Theme: ${isOled ? 'OLED Black' : 'Midnight Slate'} (click to switch)`}
              className="p-1.5 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-300"
            >
              <Moon className="w-3.5 h-3.5" />
            </button>
          </div>

          <nav className="space-y-1">
            {[...PRIMARY_TABS, ...UTILITY_TABS].map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm transition ${
                    isActive
                      ? 'bg-indigo-600/20 text-indigo-300 font-semibold'
                      : 'text-slate-300 hover:bg-slate-800/80'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="w-4 h-4" />
                    {item.label}
                  </span>
                  {item.id === 'alerts' && urgentCount > 0 && (
                    <span className="text-xs px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 font-semibold">
                      {urgentCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="text-[11px] text-slate-500 border-t border-slate-800 pt-3 flex items-center justify-between">
          <span>{isOled ? 'OLED Black' : 'Midnight Slate'}</span>
          <span>Offline-First PWA</span>
        </div>
      </aside>

      {/* Mobile Top Header (includes Gemini & Sync quick icon buttons) */}
      <header className={`md:hidden sticky top-0 z-20 border-b ${mobileBarBg} backdrop-blur px-4 py-3 flex items-center justify-between`}>
        <div>
          <h1 className="text-base font-bold text-white leading-tight">LifeTracker</h1>
          <p className="text-[11px] text-slate-400">
            {urgentCount > 0 ? `${urgentCount} item${urgentCount === 1 ? '' : 's'} need attention` : 'All caught up'}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('intake')}
            title="Gemini Intake"
            className={`p-2 rounded-xl transition ${
              activeTab === 'intake'
                ? 'bg-indigo-600/25 text-indigo-300'
                : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <Sparkles className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('sync')}
            title="Drive & Calendar Sync"
            className={`p-2 rounded-xl transition ${
              activeTab === 'sync'
                ? 'bg-indigo-600/25 text-indigo-300'
                : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <Cloud className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={toggleDarkTheme}
            title={`Switch dark mode (${isOled ? 'OLED Black' : 'Midnight Slate'})`}
            className="p-2 rounded-xl bg-slate-900 text-slate-300 hover:bg-slate-800"
          >
            <Moon className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-4xl w-full mx-auto px-4 py-5 pb-28 md:py-8 md:px-8">
        {activeTab === 'alerts' && (
          <AlertsView
            prompts={prompts}
            thingCount={things.length}
            onRefresh={loadTrackerData}
          />
        )}
        {activeTab === 'things' && (
          <ThingsView
            things={things}
            triggers={triggers}
            logs={logs}
            onRefresh={loadTrackerData}
          />
        )}
        {activeTab === 'logs' && (
          <LogsView things={things} logs={logs} onRefresh={loadTrackerData} />
        )}
        {activeTab === 'tasks' && <TasksView />}
        {activeTab === 'intake' && (
          <IntakeView things={things} onRefresh={loadTrackerData} />
        )}
        {activeTab === 'sync' && <DriveSyncView onRefresh={loadTrackerData} />}
      </main>

      {/* One-Tap Floating Quick-Add Button */}
      <button
        type="button"
        onClick={() => setQuickAddOpen(true)}
        title="Quick Log or Add Task"
        className="fixed bottom-20 right-4 md:bottom-6 md:right-6 z-30 w-13 h-13 rounded-full bg-indigo-600 hover:bg-indigo-500 active:scale-95 text-white shadow-lg shadow-indigo-950/60 flex items-center justify-center transition"
      >
        <Plus className="w-6 h-6" />
      </button>

      <QuickAddModal
        open={quickAddOpen}
        things={things}
        onClose={() => setQuickAddOpen(false)}
        onSaved={loadTrackerData}
      />

      {/* Spacious 4-Tab Mobile Bottom Navigation */}
      <nav className={`md:hidden fixed bottom-0 inset-x-0 z-20 border-t ${mobileBarBg} backdrop-blur grid grid-cols-4 px-2 py-2`}>
        {PRIMARY_TABS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`relative flex flex-col items-center justify-center py-1 rounded-xl text-xs transition ${
                isActive ? 'text-indigo-400 font-semibold' : 'text-slate-400'
              }`}
            >
              <Icon className="w-5 h-5 mb-0.5" />
              <span>{item.shortLabel}</span>
              {item.id === 'alerts' && urgentCount > 0 && (
                <span className="absolute top-0.5 right-6 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-[10px] font-bold text-white flex items-center justify-center">
                  {urgentCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>
    </div>
  );
}

export default App;
