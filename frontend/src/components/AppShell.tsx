import React, { useEffect, useState } from 'react';
import {
  Activity,
  Bell,
  Building2,
  LogOut,
  Menu,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest, flushPendingMutations, getPendingMutationCount, getToken } from '../services/api';
import { Badge, fmtDate } from './ui';
import type { NotificationItem } from '../types';

export interface NavItem {
  id: string;
  label: string;
  icon: React.ReactNode;
  badge?: number | string;
}

export function AppShell({
  portalTitle,
  portalSubtitle,
  navItems,
  activeTab,
  onTabChange,
  onRefresh,
  children,
}: {
  portalTitle: string;
  portalSubtitle: string;
  navItems: NavItem[];
  activeTab: string;
  onTabChange: (id: string) => void;
  onRefresh?: () => void;
  children: React.ReactNode;
}) {
  const { user, hospital, logout } = useAuth();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [pendingMutations, setPendingMutations] = useState(getPendingMutationCount());

  const loadNotifications = async () => {
    try {
      const res = await apiRequest('/api/notifications');
      setNotifications(res.notifications || []);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadNotifications();
    const token = getToken();
    if (!token) return;
    let es: EventSource | null = null;
    let refreshTimer: number | null = null;
    let lastSeq = Number(localStorage.getItem('medisense_sync_seq') || '0');

    const refreshFromCatchUp = async () => {
      try {
        const res = await apiRequest(`/api/sync/events?afterSeq=${lastSeq}&limit=200`);
        lastSeq = Number(res.latestSeq || lastSeq);
        localStorage.setItem('medisense_sync_seq', String(lastSeq));
        if (Array.isArray(res.events) && res.events.length > 0) {
          onRefresh?.();
        }
      } catch {
        // The next retry and refresh preserve the persisted database state.
      }
    };

    refreshTimer = window.setInterval(refreshFromCatchUp, 10_000);
    const retryTimer = window.setInterval(async () => {
      const flushed = await flushPendingMutations();
      setPendingMutations(getPendingMutationCount());
      if (flushed > 0) onRefresh?.();
    }, 15_000);
    refreshFromCatchUp();

    try {
      es = new EventSource(`/api/notifications/stream?token=${encodeURIComponent(token)}`);
      es.addEventListener('notification', (ev: MessageEvent) => {
        try {
          const item = JSON.parse(ev.data);
          setNotifications((prev) => [item, ...prev].slice(0, 40));
        } catch {
          // ignore
        }
      });
      es.addEventListener('domain_event', (ev: MessageEvent) => {
        try {
          const event = JSON.parse(ev.data);
          if (Number(event.seq) > lastSeq) {
            lastSeq = Number(event.seq);
            localStorage.setItem('medisense_sync_seq', String(lastSeq));
          }
          onRefresh?.();
        } catch {
          onRefresh?.();
        }
      });
    } catch {
      // fallback to manual refresh
    }
    return () => {
      es?.close();
      if (refreshTimer !== null) window.clearInterval(refreshTimer);
      window.clearInterval(retryTimer);
    };
  }, []);

  const unreadCount = notifications.filter((n) => !n.is_read).length;

  const markRead = async (id: string) => {
    try {
      await apiRequest(`/api/notifications/${id}/read`, { method: 'POST' });
      setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: true } : n)));
    } catch {
      // ignore
    }
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white border-r border-slate-200/80">
      <div className="px-5 py-5 border-b border-slate-100">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl med-gradient flex items-center justify-center text-white shadow-sm">
            <Activity className="w-5 h-5" />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-900 tracking-tight leading-tight">MediSense AI</p>
            <p className="text-[11px] text-brand-600 font-medium leading-tight">{portalTitle}</p>
          </div>
        </div>
        {hospital && (
          <div className="mt-3.5 px-3 py-2 rounded-xl bg-sky-50/80 border border-sky-100">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-brand-800">
              <Building2 className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{hospital.name}</span>
            </div>
            <div className="flex items-center gap-1.5 mt-1 text-[10px] text-slate-500">
              <ShieldCheck className="w-3 h-3 text-emerald-600 shrink-0" />
              <span>Isolated DB · {hospital.code}</span>
            </div>
          </div>
        )}
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-1">
        {navItems.map((item) => {
          const active = item.id === activeTab;
          return (
            <button
              key={item.id}
              onClick={() => {
                onTabChange(item.id);
                setSidebarOpen(false);
              }}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-xs font-medium transition ${
                active
                  ? 'bg-brand-50 text-brand-700 border border-brand-100 shadow-xs'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 border border-transparent'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <span className={active ? 'text-brand-600' : 'text-slate-400'}>{item.icon}</span>
                <span>{item.label}</span>
              </span>
              {item.badge !== undefined && Number(item.badge) > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-brand-600 text-white text-[10px] font-semibold">
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="p-3 border-t border-slate-100">
        <div className="px-3 py-2 rounded-xl bg-slate-50 mb-2">
          <p className="text-xs font-semibold text-slate-900 truncate">{user?.fullName}</p>
          <p className="text-[11px] text-slate-500 capitalize">{user?.role} · {user?.email}</p>
        </div>
        <button
          onClick={logout}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-medium text-rose-600 hover:bg-rose-50 transition"
        >
          <LogOut className="w-3.5 h-3.5" />
          Sign Out
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50/60">
      {/* Desktop sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">{sidebarContent}</aside>

      {/* Mobile sidebar drawer */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-900/40" onClick={() => setSidebarOpen(false)} />
          <div className="relative w-64 max-w-[82vw] h-full z-10">{sidebarContent}</div>
        </div>
      )}

      {/* Main area */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 bg-white/90 backdrop-blur border-b border-slate-200/80 px-4 lg:px-7 py-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-base font-bold text-slate-900 truncate">{portalTitle}</h1>
                {hospital?.isDemo && <Badge tone="indigo">DEMO DATA</Badge>}
              </div>
              <p className="text-xs text-slate-500 truncate">{portalSubtitle}</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {pendingMutations > 0 && (
              <Badge tone="amber">{pendingMutations} pending sync</Badge>
            )}
            {onRefresh && (
              <button
                onClick={onRefresh}
                className="p-2 rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 transition"
                title="Refresh data"
              >
                <RefreshCw className="w-4 h-4" />
              </button>
            )}
            <button
              onClick={() => {
                setNotifOpen((v) => !v);
                loadNotifications();
              }}
              className="relative p-2 rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 transition"
              title="Notifications"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-7 max-w-[1440px] w-full mx-auto space-y-6">
          {children}
        </main>
      </div>

      {/* Persistent Notifications Drawer */}
      {notifOpen && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div className="fixed inset-0 bg-slate-900/20" onClick={() => setNotifOpen(false)} />
          <div className="relative z-10 w-full max-w-sm bg-white h-full border-l border-slate-200 shadow-2xl flex flex-col">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Notifications</h3>
                <p className="text-[11px] text-slate-500">Hospital-isolated real-time events</p>
              </div>
              <button onClick={() => setNotifOpen(false)} className="p-1.5 rounded-lg hover:bg-slate-100">
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {notifications.length === 0 ? (
                <p className="p-6 text-center text-xs text-slate-400">No notifications yet.</p>
              ) : (
                notifications.map((n) => (
                  <button
                    key={n.id}
                    onClick={() => markRead(n.id)}
                    className={`w-full text-left px-5 py-3.5 hover:bg-slate-50 transition ${n.is_read ? 'opacity-70' : 'bg-sky-50/40'}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900">{n.title}</span>
                      <Badge tone={n.severity === 'critical' ? 'red' : n.severity === 'warning' ? 'amber' : n.severity === 'success' ? 'green' : 'blue'}>
                        {n.category}
                      </Badge>
                    </div>
                    <p className="text-xs text-slate-600 mt-1">{n.message}</p>
                    <p className="text-[10px] text-slate-400 mt-1.5">{fmtDate(n.created_at)}</p>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
