import { SkeletonLoader3D } from '@/components/SkeletonLoader3D';
import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import {
  Bell, ShieldAlert, Search, Calendar, Trash2,
  CheckCircle2, X, Sliders, RefreshCw, Volume2, VolumeX, ChevronLeft,
  ChevronRight, AlertTriangle, Settings, FileSpreadsheet, Layers,
  Clock, Check, Send, Monitor, Server, Wrench, Radio, CheckCheck
} from 'lucide-react';
import { apiClient } from '@/lib/api-client';
import { useRealtime } from '@/hooks/useRealtime';

export type SeverityLevel = 'Low' | 'Medium' | 'High' | 'Critical';
export type NotificationStatus = 'Active' | 'Resolved' | 'Muted';
export type CategoryType = 'Hardware' | 'Network' | 'Software' | 'Schedule' | 'System';
export type AlertSource = 'System' | 'Problem Report' | 'Reservation';

export interface NotificationItem {
  id: string;
  dbId?: string;
  source: AlertSource;
  code: string;
  lab: string;
  workstation?: string;
  type: CategoryType;
  notificationTitle: string;
  details: string;
  resolutionNotes?: string;
  lastOccurrence: string;
  timestampMs: number;
  dateIso: string;
  severity: SeverityLevel;
  status: NotificationStatus;
  isRead: boolean;
}

interface NotifVaultState {
  readIds: string[];
  mutedIds: string[];
  deletedIds: string[];
  settings: {
    emailAlerts: boolean;
    pushNotifications: boolean;
    audibleChimes: boolean;
    criticalEscalation: boolean;
    recipientEmail: string;
  };
}

// ============================================================================
// PER-INSTRUCTOR INDEXEDDB VAULT (SURVIVES REFRESH, LOGOUT & RE-LOGIN)
// ============================================================================
const IDB_NAME = 'labtrack_instructor_notif_vault_db';
const IDB_STORE = 'notif_state';

const openNotifVaultDb = (): Promise<IDBDatabase | null> => {
  if (typeof window === 'undefined' || !('indexedDB' in window)) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
};

const readNotifVault = async (key: string): Promise<Partial<NotifVaultState> | null> => {
  const db = await openNotifVaultDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve((req.result as Partial<NotifVaultState>) || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
};

const writeNotifVault = async (key: string, data: NotifVaultState): Promise<void> => {
  const db = await openNotifVaultDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(data, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
};

// ============================================================================
// HELPER FORMATTERS & TIMESTAMP PARSERS
// ============================================================================
const parseTimestampMs = (...candidates: Array<string | null | undefined>): number => {
  for (const raw of candidates) {
    if (!raw) continue;
    const str = String(raw).trim();
    const directMs = new Date(str).getTime();
    if (!str.endsWith('Z') && !/[+-]\d{2}:?\d{2}$/.test(str) && str.includes('T')) {
      const utcMs = new Date(`${str}Z`).getTime();
      if (!isNaN(utcMs) && !isNaN(directMs)) {
        const now = Date.now();
        return Math.abs(now - utcMs) < Math.abs(now - directMs) ? utcMs : directMs;
      }
      if (!isNaN(utcMs)) return utcMs;
    }
    if (!isNaN(directMs)) return directMs;
  }
  return Date.now();
};

const formatOccurrenceLabel = (ms: number): string => {
  const d = new Date(ms);
  const datePart = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const timePart = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return `${datePart} | ${timePart}`;
};

const formatRelativeTime = (ms: number): string => {
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
};

const formatLabDisplay = (rawLab: string): { primary: string; secondary: string } => {
  const clean = (rawLab || 'Campus Core').trim();
  const match = clean.match(/^([^(]+)\(([^)]+)\)/);
  if (match) {
    return { primary: match[1].trim(), secondary: match[2].trim() };
  }
  return { primary: clean, secondary: 'JRMSU LabTrack' };
};

const classifyText = (title: string, details: string): { type: CategoryType; severity: SeverityLevel } => {
  const combined = `${title} ${details}`.toLowerCase();

  let type: CategoryType = 'System';
  if (
    combined.includes('network') ||
    combined.includes('lan') ||
    combined.includes('wifi') ||
    combined.includes('ip') ||
    combined.includes('dhcp') ||
    combined.includes('ethernet')
  ) {
    type = 'Network';
  } else if (
    combined.includes('hardware') ||
    combined.includes('monitor') ||
    combined.includes('keyboard') ||
    combined.includes('mouse') ||
    combined.includes('pc-') ||
    combined.includes('gpu') ||
    combined.includes('power') ||
    combined.includes('fault')
  ) {
    type = 'Hardware';
  } else if (
    combined.includes('software') ||
    combined.includes('python') ||
    combined.includes('driver') ||
    combined.includes('os') ||
    combined.includes('install')
  ) {
    type = 'Software';
  } else if (
    combined.includes('reserv') ||
    combined.includes('schedule') ||
    combined.includes('booking') ||
    combined.includes('class')
  ) {
    type = 'Schedule';
  }

  let severity: SeverityLevel = 'Medium';
  if (
    combined.includes('critical') ||
    combined.includes('urgent') ||
    combined.includes('outage') ||
    combined.includes('rejected') ||
    combined.includes('failed') ||
    combined.includes('down')
  ) {
    severity = 'Critical';
  } else if (
    combined.includes('high') ||
    combined.includes('warning') ||
    combined.includes('fault') ||
    combined.includes('flicker') ||
    combined.includes('pending')
  ) {
    severity = 'High';
  } else if (
    combined.includes('approved') ||
    combined.includes('resolved') ||
    combined.includes('completed') ||
    combined.includes('confirmed')
  ) {
    severity = 'Low';
  }

  return { type, severity };
};

const normalizeSeverity = (raw?: string | null, fallback: SeverityLevel = 'Medium'): SeverityLevel => {
  const v = String(raw || '').toLowerCase();
  if (v.includes('crit') || v.includes('urg')) return 'Critical';
  if (v.includes('high')) return 'High';
  if (v.includes('low') || v.includes('info')) return 'Low';
  if (v.includes('med')) return 'Medium';
  return fallback;
};

// ============================================================================
// WEB AUDIO CHIME SYNTHESIZER
// ============================================================================
let sharedNotifAudioCtx: AudioContext | null = null;

const playAlertChime = (type: 'alert' | 'click' | 'delete', enabled = true) => {
  if (!enabled || typeof window === 'undefined') return;
  try {
    if (!sharedNotifAudioCtx) {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioCtx) sharedNotifAudioCtx = new AudioCtx();
    }
    if (!sharedNotifAudioCtx) return;
    if (sharedNotifAudioCtx.state === 'suspended') {
      sharedNotifAudioCtx.resume().catch(() => {});
    }
    const playTone = (freq: number, start: number, dur: number, wave: OscillatorType = 'sine', vol = 0.06) => {
      if (!sharedNotifAudioCtx) return;
      const osc = sharedNotifAudioCtx.createOscillator();
      const gain = sharedNotifAudioCtx.createGain();
      osc.type = wave;
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(vol, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
      osc.connect(gain);
      gain.connect(sharedNotifAudioCtx.destination);
      osc.start(start);
      osc.stop(start + dur);
    };
    const now = sharedNotifAudioCtx.currentTime;
    if (type === 'alert') {
      playTone(587.33, now, 0.1, 'triangle', 0.08);
      playTone(880, now + 0.09, 0.18, 'sine', 0.09);
    } else if (type === 'delete') {
      playTone(300, now, 0.07, 'sawtooth', 0.04);
      playTone(210, now + 0.06, 0.12, 'sawtooth', 0.04);
    } else {
      playTone(720, now, 0.03, 'sine', 0.03);
    }
  } catch {}
};

// ============================================================================
// LEVITATING 3D ISOMETRIC TELEMETRY & ALERT BROADCAST RIG
// ============================================================================
const IsometricNotificationsRig: React.FC<{
  unreadCount: number;
  criticalCount: number;
}> = ({ unreadCount, criticalCount }) => {
  const hasCritical = criticalCount > 0;
  const primaryHex = hasCritical ? '#f43f5e' : '#38bdf8';
  const secondaryHex = hasCritical ? '#be123c' : '#2563eb';
  const accentHex = hasCritical ? '#fde047' : '#34d399';

  return (
    <div className="w-22 h-18 shrink-0 relative flex items-center justify-center">
      <div
        className="absolute inset-1 rounded-full blur-lg opacity-40 pointer-events-none ntf-glow-breathe"
        style={{ background: `radial-gradient(circle, ${primaryHex} 0%, transparent 72%)` }}
      />
      <svg
        viewBox="0 0 140 118"
        className="w-full h-full ntf-rig-float drop-shadow-[0_10px_14px_rgba(15,23,42,0.55)] relative z-10"
      >
        <defs>
          <linearGradient id="ntfBlueCoreGrad3D" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={primaryHex} stopOpacity="0.96" />
            <stop offset="55%" stopColor={secondaryHex} stopOpacity="0.92" />
            <stop offset="100%" stopColor="#0f172a" stopOpacity="0.98" />
          </linearGradient>
        </defs>

        <polygon points="70,106 8,82 70,56 132,82" fill="#1e293b" stroke={primaryHex} strokeWidth="1.6" />
        <polygon points="8,82 70,106 70,115 8,90" fill="#0f172a" />
        <polygon points="132,82 70,106 70,115 132,90" fill="#020617" />

        <polyline
          points="40,82 70,94 104,78"
          fill="none"
          stroke={accentHex}
          strokeWidth="1.6"
          strokeDasharray="4 3"
          className="ntf-circuit-flow"
        />

        <g>
          <polygon points="96,18 116,10 131,16 111,24" fill="#334155" stroke="#93c5fd" strokeWidth="0.9" />
          <polygon points="96,18 111,24 111,75 96,69" fill="#0f172a" stroke={primaryHex} strokeWidth="1.3" />
          <polygon points="111,24 131,16 131,67 111,75" fill="#1e293b" stroke="#3b82f6" strokeWidth="1.1" />
          <g className="ntf-fan-spin" style={{ transformOrigin: '103.5px 37px' }}>
            <circle cx="103.5" cy="37" r="4.8" fill="none" stroke={primaryHex} strokeWidth="1.5" strokeDasharray="3 2" />
            <line x1="103.5" y1="33" x2="103.5" y2="41" stroke={primaryHex} strokeWidth="1.2" />
            <line x1="99.5" y1="37" x2="107.5" y2="37" stroke={primaryHex} strokeWidth="1.2" />
          </g>
          <g className="ntf-fan-spin" style={{ transformOrigin: '103.5px 55px', animationDuration: '4.4s' }}>
            <circle cx="103.5" cy="55" r="4.8" fill="none" stroke={accentHex} strokeWidth="1.5" strokeDasharray="3 2" />
            <line x1="103.5" y1="51" x2="103.5" y2="59" stroke={accentHex} strokeWidth="1.2" />
            <line x1="99.5" y1="55" x2="107.5" y2="55" stroke={accentHex} strokeWidth="1.2" />
          </g>
          <line x1="121" y1="24" x2="121" y2="65" stroke={primaryHex} strokeWidth="2.4" strokeLinecap="round" />
          <circle cx="121" cy="21" r="2.2" fill="#ffffff" className="ntf-dot-breathe" />
        </g>

        <g>
          <polygon points="50,79 68,72 78,76 60,83" fill="#475569" />
          <polygon points="58,58 65,56 65,77 58,79" fill="#334155" />
          <polygon points="20,20 84,6 89,9 25,23" fill="#64748b" />
          <polygon points="84,6 89,9 89,53 84,50" fill="#1e293b" />
          <polygon points="20,20 84,6 84,51 20,65" fill="#0f172a" stroke="#bfdbfe" strokeWidth="1.5" />
          <polygon points="23,23 81,10 81,48 23,61" fill="url(#ntfBlueCoreGrad3D)" />
          <line x1="28" y1="28" x2="54" y2="22" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" />
          <line x1="28" y1="34" x2="70" y2="25" stroke="#dbeafe" strokeWidth="1.6" strokeOpacity="0.9" strokeLinecap="round" />
          <line x1="28" y1="40" x2="60" y2="33" stroke={accentHex} strokeWidth="1.8" strokeLinecap="round" />
          <text
            x="52"
            y="50"
            textAnchor="middle"
            fill="#ffffff"
            fontSize="8"
            fontWeight="900"
            fontFamily="monospace"
            transform="skewY(-12)"
          >
            {unreadCount} UNREAD
          </text>
        </g>

        <polygon points="30,83 74,68 82,73 38,88" fill="#0f172a" stroke={primaryHex} strokeWidth="1.1" />
        <line x1="35" y1="83" x2="73" y2="70" stroke="#dbeafe" strokeWidth="1.6" strokeDasharray="3 2" />
        <ellipse cx="90" cy="74" rx="4.5" ry="3" fill="#0f172a" stroke={accentHex} strokeWidth="1.1" />
      </svg>
    </div>
  );
};

// ============================================================================
// 3D MINI WORKSTATION / NODE RIG FOR ALERT CARDS & LIVE INSPECTOR
// ============================================================================
const MiniPlatformNodeRig: React.FC<{
  severity: SeverityLevel;
  status: NotificationStatus;
  labLabel: string;
  size?: 'sm' | 'lg';
}> = ({ severity, status, labLabel, size = 'sm' }) => {
  const isResolved = status === 'Resolved';
  const isMuted = status === 'Muted';
  const isCrit = severity === 'Critical' && !isResolved;
  const isHigh = severity === 'High' && !isResolved;

  const accentHex = isResolved
    ? '#10b981'
    : isMuted
    ? '#94a3b8'
    : isCrit
    ? '#f43f5e'
    : isHigh
    ? '#f59e0b'
    : '#38bdf8';

  const topHex = isResolved
    ? '#047857'
    : isMuted
    ? '#334155'
    : isCrit
    ? '#be123c'
    : isHigh
    ? '#b45309'
    : '#1d4ed8';

  const lower = labLabel.toLowerCase();
  const shortTag = lower.includes('comlab 1') || lower.includes('lab 1')
    ? 'CL-01'
    : lower.includes('comlab 2') || lower.includes('lab 2')
    ? 'CL-02'
    : lower.includes('comlab 3') || lower.includes('lab 3')
    ? 'CL-03'
    : 'CORE';

  const sizeClass = size === 'lg' ? 'w-26 h-18' : 'w-11 h-8';
  const uid = `ntf-node-${shortTag}-${severity}-${status}-${size}`;

  return (
    <div className={`${sizeClass} shrink-0 relative flex items-center justify-center select-none`}>
      <svg viewBox="0 0 120 84" className="w-full h-full drop-shadow-[0_3px_5px_rgba(15,23,42,0.3)]">
        <defs>
          <linearGradient id={uid} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={topHex} />
            <stop offset="100%" stopColor="#0f172a" />
          </linearGradient>
        </defs>
        <rect x="6" y="68" width="108" height="10" rx="4" fill="#0f172a" stroke={accentHex} strokeWidth="1" strokeOpacity="0.6" />
        <rect x="10" y="10" width="64" height="45" rx="4.5" fill="#0f172a" stroke="#475569" strokeWidth="1.8" />
        <rect x="13" y="13" width="58" height="38" rx="2.5" fill={`url(#${uid})`} stroke={accentHex} strokeWidth="0.9" />
        <line x1="18" y1="20" x2="40" y2="20" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" />
        <line x1="18" y1="26" x2="54" y2="26" stroke={accentHex} strokeWidth="1.6" strokeLinecap="round" />
        <text x="42" y="42" textAnchor="middle" fill="#ffffff" fontSize="9.5" fontFamily="monospace" fontWeight="900">
          {shortTag}
        </text>
        <rect x="80" y="10" width="28" height="60" rx="3.5" fill="#1e293b" stroke="#64748b" strokeWidth="1.3" />
        <rect x="83" y="14" width="22" height="44" rx="2" fill="#020617" stroke={accentHex} strokeWidth="0.9" />
        <g className={!isMuted ? 'ntf-fan-spin' : ''} style={{ transformOrigin: '94px 27px' }}>
          <circle cx="94" cy="27" r="5" fill="none" stroke={accentHex} strokeWidth="1.5" strokeDasharray="3 2" />
        </g>
        <g className={!isMuted ? 'ntf-fan-spin' : ''} style={{ transformOrigin: '94px 45px', animationDuration: '4.4s' }}>
          <circle cx="94" cy="45" r="5" fill="none" stroke={accentHex} strokeWidth="1.5" strokeDasharray="3 2" />
        </g>
      </svg>
    </div>
  );
};

export const NotificationsView: React.FC = () => {
  // Active Instructor Identity from session
  const currentInstructor = useMemo(() => {
    try {
      const raw = sessionStorage.getItem('labtrack_user');
      if (raw) {
        const u = JSON.parse(raw);
        return {
          id: String(u.id || u.userId || '').trim(),
          email: String(u.email || 'instructor@jrmsu.edu.ph').trim().toLowerCase(),
          name: String(
            u.fullName ||
              `${u.firstName || ''} ${u.lastName || ''}`.trim() ||
              u.name ||
              u.email ||
              'Instructor'
          ).trim()
        };
      }
    } catch {}
    return { id: '', email: 'instructor@jrmsu.edu.ph', name: 'Instructor' };
  }, []);

  const vaultKey = `inst_notif_vault:${currentInstructor.email}`;

  // Primary View Tab
  const [activeTab, setActiveTab] = useState<'inbox' | 'settings'>('inbox');

  // Live Notifications State (100% Real Backend Sync — Zero Fake Seeds)
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<Date>(new Date());

  // Persistent Vault Refs (Read / Muted / Deleted IDs)
  const readIdsRef = useRef<Set<string>>(new Set());
  const mutedIdsRef = useRef<Set<string>>(new Set());
  const deletedIdsRef = useRef<Set<string>>(new Set());

  // Filters & Selection
  const [sourceFilter, setSourceFilter] = useState<'ALL' | AlertSource>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'UNREAD' | 'Active' | 'Resolved' | 'Muted'>('ALL');
  const [severityFilter, setSeverityFilter] = useState<'ALL' | SeverityLevel>('ALL');
  const [labFilter, setLabFilter] = useState<'ALL' | 'ComLab 1' | 'ComLab 2' | 'ComLab 3'>('ALL');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [removingIds, setRemovingIds] = useState<string[]>([]);
  const [activeNotifId, setActiveNotifId] = useState<string | null>(null);
  const [deleteConfirmIds, setDeleteConfirmIds] = useState<string[] | null>(null);

  // Pagination
  const [currentPage, setCurrentPage] = useState<number>(1);
  const rowsPerPage = 6;

  // Toast
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Notification Preferences (Persisted in IndexedDB)
  const [settings, setSettings] = useState({
    emailAlerts: true,
    pushNotifications: true,
    audibleChimes: true,
    criticalEscalation: true,
    recipientEmail: currentInstructor.email
  });
  const settingsRef = useRef(settings);
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  }, []);

  const persistVaultNow = useCallback(
    (nextSettings = settingsRef.current) => {
      void writeNotifVault(vaultKey, {
        readIds: Array.from(readIdsRef.current),
        mutedIds: Array.from(mutedIdsRef.current),
        deletedIds: Array.from(deletedIdsRef.current),
        settings: nextSettings
      });
      window.dispatchEvent(new CustomEvent('labtrack:notifications-updated'));
    },
    [vaultKey]
  );

  // ============================================================================
  // UNIFIED LIVE SYNC: BACKEND NOTIFICATIONS + PROBLEM REPORTS + RESERVATIONS
  // Matches exact notifications triggered across LabTrack for the Instructor
  // ============================================================================
  const fetchLiveNotifications = useCallback(
    async (showSpin = false) => {
      try {
        if (showSpin) setIsSyncing(true);

        // Load persisted read/muted/deleted state from IndexedDB first
        const vault = await readNotifVault(vaultKey);
        if (vault) {
          readIdsRef.current = new Set(vault.readIds || []);
          mutedIdsRef.current = new Set(vault.mutedIds || []);
          deletedIdsRef.current = new Set(vault.deletedIds || []);
          if (vault.settings) {
            setSettings((prev) => ({
              ...prev,
              ...vault.settings,
              recipientEmail: vault.settings?.recipientEmail || currentInstructor.email
            }));
          }
        }

        const [notifRes, reportsRes, reservationsRes] = await Promise.allSettled([
          apiClient.get('/api/v1/notifications'),
          apiClient
            .get('/api/v1/problem-reports/mine')
            .catch(() => apiClient.get('/api/v1/problem-reports?pageNumber=1&pageSize=100')),
          apiClient.get('/api/v1/reservations?pageNumber=1&pageSize=100')
        ]);

        const extractItems = (res: PromiseSettledResult<any>): any[] => {
          if (res.status !== 'fulfilled' || !res.value) return [];
          const d = res.value.data?.data ?? res.value.data;
          if (Array.isArray(d)) return d;
          if (Array.isArray(d?.items)) return d.items;
          if (Array.isArray(d?.records)) return d.records;
          return [];
        };

        const apiNotifs = extractItems(notifRes);
        const apiReports = extractItems(reportsRes);
        const apiReservations = extractItems(reservationsRes);

        const unified: NotificationItem[] = [];
        const seenCodes = new Set<string>();

        // 1. Direct Backend Notifications (/api/v1/notifications)
        apiNotifs.forEach((item: any, idx: number) => {
          const rawId = String(item.id || `sys-${idx}`);
          const id = `db:${rawId}`;
          if (deletedIdsRef.current.has(id) || deletedIdsRef.current.has(rawId)) return;

          const title = String(item.title || item.notificationTitle || item.subject || 'System Notification').trim();
          const details = String(item.message || item.details || item.content || item.description || '').trim();
          const inferred = classifyText(title, details);
          const ts = parseTimestampMs(item.createdAtUtc, item.createdAt, item.timestamp);
          const isRead = Boolean(item.isRead) || readIdsRef.current.has(id);
          const isMuted = mutedIdsRef.current.has(id);
          const code = String(item.code || `NTF-${rawId.slice(0, 6).toUpperCase()}`);

          const source: AlertSource =
            inferred.type === 'Schedule'
              ? 'Reservation'
              : inferred.type === 'Hardware' || inferred.type === 'Network'
              ? 'Problem Report'
              : 'System';

          seenCodes.add(code.toLowerCase());
          unified.push({
            id,
            dbId: rawId,
            source,
            code,
            lab: String(item.labName || item.laboratoryName || item.lab || 'Campus Core'),
            workstation: item.workstationNumber || item.workstationCode || undefined,
            type: (item.type as CategoryType) || inferred.type,
            notificationTitle: title,
            details: details || 'System status update received from JRMSU LabTrack.',
            lastOccurrence: formatOccurrenceLabel(ts),
            timestampMs: ts,
            dateIso: new Date(ts).toISOString().split('T')[0],
            severity: normalizeSeverity(item.severity, inferred.severity),
            status: isMuted ? 'Muted' : isRead ? 'Resolved' : 'Active',
            isRead
          });
        });

        // 2. Instructor Problem Reports & Admin Repair Updates (/api/v1/problem-reports/mine)
        apiReports.forEach((rep: any, idx: number) => {
          const rawId = String(rep.id || `rep-${idx}`);
          const id = `report:${rawId}`;
          if (deletedIdsRef.current.has(id)) return;

          const ticketNo = String(rep.ticketNo || `TK-${rawId.slice(0, 6).toUpperCase()}`);
          if (seenCodes.has(ticketNo.toLowerCase())) return;

          const stUpper = String(rep.status || 'OPEN').toUpperCase();
          const isResolved = stUpper === 'RESOLVED' || stUpper === 'CLOSED' || stUpper === 'COMPLETED';
          const isInProgress = stUpper === 'IN_PROGRESS' || stUpper === 'INPROGRESS';
          const ws = String(rep.workstationNumber || rep.workstationCode || rep.workstationId || 'Workstation');
          const labName = String(rep.laboratoryName || rep.labName || 'ComLab 1 (Networking & ICT)');
          const issueTitle = String(rep.title || rep.issueType || 'Workstation Fault Report').trim();
          const desc = String(rep.description || '').trim();
          const notes = String(rep.resolutionNotes || rep.adminNotes || '').trim();
          const ts = parseTimestampMs(rep.updatedAtUtc, rep.resolvedAtUtc, rep.reportedAtUtc, rep.createdAtUtc);

          const statusBanner = isResolved
            ? `Resolved: ${issueTitle}`
            : isInProgress
            ? `Repair In Progress: ${issueTitle}`
            : `Problem Reported: ${issueTitle}`;

          const detailsText = notes
            ? `${desc ? `${desc} — ` : ''}Admin Update: ${notes}`
            : desc || `Workstation ${ws} reported in ${labName} (${stUpper.replace('_', ' ')}).`;

          const inferred = classifyText(issueTitle, detailsText);
          const isRead = readIdsRef.current.has(id) || isResolved;
          const isMuted = mutedIdsRef.current.has(id);

          unified.push({
            id,
            source: 'Problem Report',
            code: ticketNo,
            lab: labName,
            workstation: ws,
            type: inferred.type === 'System' ? 'Hardware' : inferred.type,
            notificationTitle: statusBanner,
            details: detailsText,
            resolutionNotes: notes || undefined,
            lastOccurrence: formatOccurrenceLabel(ts),
            timestampMs: ts,
            dateIso: new Date(ts).toISOString().split('T')[0],
            severity: isResolved ? 'Low' : normalizeSeverity(rep.priority || rep.severity, inferred.severity),
            status: isMuted ? 'Muted' : isResolved ? 'Resolved' : 'Active',
            isRead
          });
        });

        // 3. Instructor Lab Reservation Updates (/api/v1/reservations)
        apiReservations.forEach((resItem: any, idx: number) => {
          const rawId = String(resItem.id || `res-${idx}`);
          const id = `reservation:${rawId}`;
          if (deletedIdsRef.current.has(id)) return;

          // Prioritize this instructor's reservations when identity is present
          const resInstId = String(resItem.instructorId || resItem.userId || resItem.createdByUserId || '').trim();
          const resInstName = String(resItem.instructorName || resItem.requestedByName || '').trim();
          if (
            currentInstructor.id &&
            resInstId &&
            resInstId.toLowerCase() !== currentInstructor.id.toLowerCase() &&
            (!resInstName || !resInstName.toLowerCase().includes(currentInstructor.name.toLowerCase()))
          ) {
            return;
          }

          const stUpper = String(resItem.status || 'PENDING').toUpperCase();
          const labName = String(resItem.laboratoryName || resItem.labName || 'ComLab 1 (Networking & ICT)');
          const courseTitle = String(resItem.title || resItem.purpose || resItem.courseName || 'Lab Session').trim();
          const ts = parseTimestampMs(resItem.updatedAtUtc, resItem.createdAtUtc, resItem.startTimeUtc);
          const timeWindow =
            resItem.startTime && resItem.endTime
              ? `${resItem.startTime} – ${resItem.endTime}`
              : new Date(parseTimestampMs(resItem.startTimeUtc, resItem.reservationDate)).toLocaleString([], {
                  month: 'short',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit'
                });

          const isApproved = stUpper === 'APPROVED' || stUpper === 'CONFIRMED' || stUpper === 'COMPLETED';
          const isRejected = stUpper === 'REJECTED' || stUpper === 'CANCELLED' || stUpper === 'DECLINED';
          const code = `RES-${rawId.slice(0, 6).toUpperCase()}`;

          const title = isApproved
            ? `Reservation Approved: ${courseTitle}`
            : isRejected
            ? `Reservation ${stUpper === 'CANCELLED' ? 'Cancelled' : 'Declined'}: ${courseTitle}`
            : `Reservation Pending Review: ${courseTitle}`;

          const details = `${labName} • Schedule: ${timeWindow}${
            resItem.notes || resItem.remarks ? ` • Note: ${resItem.notes || resItem.remarks}` : ''
          }`;

          const isRead = readIdsRef.current.has(id);
          const isMuted = mutedIdsRef.current.has(id);

          unified.push({
            id,
            source: 'Reservation',
            code,
            lab: labName,
            type: 'Schedule',
            notificationTitle: title,
            details,
            lastOccurrence: formatOccurrenceLabel(ts),
            timestampMs: ts,
            dateIso: new Date(ts).toISOString().split('T')[0],
            severity: isRejected ? 'High' : isApproved ? 'Low' : 'Medium',
            status: isMuted ? 'Muted' : isApproved ? 'Resolved' : 'Active',
            isRead
          });
        });

        // Sort newest first
        unified.sort((a, b) => b.timestampMs - a.timestampMs);

        setNotifications(unified);
        setActiveNotifId((prev) =>
          prev && unified.some((n) => n.id === prev) ? prev : unified[0]?.id || null
        );
        setLastSyncedAt(new Date());
      } catch {
        // Keep last synced list
      } finally {
        setIsLoading(false);
        if (showSpin) setIsSyncing(false);
      }
    },
    [vaultKey, currentInstructor.id, currentInstructor.email, currentInstructor.name]
  );

  useRealtime(undefined, () => void fetchLiveNotifications(false));

  useEffect(() => {
    void fetchLiveNotifications(false);
    const poll = setInterval(() => void fetchLiveNotifications(false), 15000);
    return () => clearInterval(poll);
  }, [fetchLiveNotifications]);

  // Clean up selectedIds when notifications change
  useEffect(() => {
    setSelectedIds((prev) => prev.filter((id) => notifications.some((n) => n.id === id)));
  }, [notifications]);

  // ============================================================================
  // FILTERED LIST & PAGINATION
  // ============================================================================
  const filteredNotifications = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return notifications.filter((item) => {
      if (sourceFilter !== 'ALL' && item.source !== sourceFilter) return false;
      if (statusFilter === 'UNREAD' && item.isRead) return false;
      if (statusFilter !== 'ALL' && statusFilter !== 'UNREAD' && item.status !== statusFilter) return false;
      if (severityFilter !== 'ALL' && item.severity !== severityFilter) return false;
      if (labFilter !== 'ALL' && !item.lab.toLowerCase().includes(labFilter.toLowerCase())) return false;

      if (q) {
        const hay = `${item.code} ${item.notificationTitle} ${item.details} ${item.lab} ${item.workstation || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [notifications, sourceFilter, statusFilter, severityFilter, labFilter, searchTerm]);

  useEffect(() => {
    setCurrentPage(1);
  }, [sourceFilter, statusFilter, severityFilter, labFilter, searchTerm]);

  const totalPages = Math.max(1, Math.ceil(filteredNotifications.length / rowsPerPage));
  const startIndex = (currentPage - 1) * rowsPerPage;
  const paginatedData = filteredNotifications.slice(startIndex, startIndex + rowsPerPage);

  // Live Stats
  const totalCount = notifications.length;
  const unreadCount = notifications.filter((n) => !n.isRead).length;
  const criticalCount = notifications.filter(
    (n) => (n.severity === 'Critical' || n.severity === 'High') && n.status === 'Active'
  ).length;
  const resolvedCount = notifications.filter((n) => n.status === 'Resolved').length;

  const sourceCounts = useMemo(
    () => ({
      ALL: notifications.length,
      System: notifications.filter((n) => n.source === 'System').length,
      'Problem Report': notifications.filter((n) => n.source === 'Problem Report').length,
      Reservation: notifications.filter((n) => n.source === 'Reservation').length
    }),
    [notifications]
  );

  const inspectedNotif = useMemo(() => {
    if (!activeNotifId) return filteredNotifications[0] || null;
    return notifications.find((n) => n.id === activeNotifId) || filteredNotifications[0] || null;
  }, [activeNotifId, notifications, filteredNotifications]);

  // ============================================================================
  // INTERACTIVE ACTIONS (REAL API + PERSISTENT VAULT)
  // ============================================================================
  const handleSelectNotif = (item: NotificationItem) => {
    setActiveNotifId(item.id);
    if (!item.isRead) {
      readIdsRef.current.add(item.id);
      if (item.dbId) {
        apiClient.patch(`/api/v1/notifications/${item.dbId}/read`).catch(() => {});
      }
      setNotifications((prev) =>
        prev.map((n) => (n.id === item.id ? { ...n, isRead: true } : n))
      );
      persistVaultNow();
    }
  };

  const handleToggleRead = (item: NotificationItem) => {
    playAlertChime('click', settings.audibleChimes);
    const nextRead = !item.isRead;
    if (nextRead) {
      readIdsRef.current.add(item.id);
      if (item.dbId) apiClient.patch(`/api/v1/notifications/${item.dbId}/read`).catch(() => {});
    } else {
      readIdsRef.current.delete(item.id);
    }
    setNotifications((prev) =>
      prev.map((n) =>
        n.id === item.id
          ? { ...n, isRead: nextRead, status: nextRead && n.source === 'System' ? 'Resolved' : n.status }
          : n
      )
    );
    persistVaultNow();
    showToast(nextRead ? `Marked ${item.code} as read.` : `Marked ${item.code} as unread.`);
  };

  const handleToggleMute = (item: NotificationItem) => {
    playAlertChime('click', settings.audibleChimes);
    const willMute = item.status !== 'Muted';
    if (willMute) {
      mutedIdsRef.current.add(item.id);
    } else {
      mutedIdsRef.current.delete(item.id);
    }
    setNotifications((prev) =>
      prev.map((n) =>
        n.id === item.id ? { ...n, status: willMute ? 'Muted' : n.isRead ? 'Resolved' : 'Active' } : n
      )
    );
    persistVaultNow();
    showToast(willMute ? `Muted ${item.code}.` : `Unmuted ${item.code}.`);
  };

  const handleMarkAllRead = async () => {
    playAlertChime('click', settings.audibleChimes);
    notifications.forEach((n) => readIdsRef.current.add(n.id));
    apiClient.patch('/api/v1/notifications/read-all').catch(() => {});
    notifications
      .filter((n) => n.dbId && !n.isRead)
      .forEach((n) => {
        apiClient.patch(`/api/v1/notifications/${n.dbId}/read`).catch(() => {});
      });

    setNotifications((prev) =>
      prev.map((n) => ({
        ...n,
        isRead: true,
        status: n.source === 'System' && n.status === 'Active' ? 'Resolved' : n.status
      }))
    );
    persistVaultNow();
    showToast('All notifications marked as read.');
  };

  const handleMarkSelectedRead = () => {
    if (selectedIds.length === 0) return;
    playAlertChime('click', settings.audibleChimes);
    const idSet = new Set(selectedIds);
    notifications
      .filter((n) => idSet.has(n.id))
      .forEach((n) => {
        readIdsRef.current.add(n.id);
        if (n.dbId) apiClient.patch(`/api/v1/notifications/${n.dbId}/read`).catch(() => {});
      });

    setNotifications((prev) =>
      prev.map((n) => (idSet.has(n.id) ? { ...n, isRead: true } : n))
    );
    persistVaultNow();
    showToast(`Marked ${selectedIds.length} notification(s) as read.`);
    setSelectedIds([]);
  };

  const executeDeleteIds = async (idsToRemove: string[]) => {
    if (idsToRemove.length === 0) return;
    playAlertChime('delete', settings.audibleChimes);
    setDeleteConfirmIds(null);
    setRemovingIds((prev) => Array.from(new Set([...prev, ...idsToRemove])));

    const idSet = new Set(idsToRemove);
    notifications
      .filter((n) => idSet.has(n.id))
      .forEach((n) => {
        deletedIdsRef.current.add(n.id);
        if (n.dbId) {
          deletedIdsRef.current.add(n.dbId);
          apiClient.delete(`/api/v1/notifications/${n.dbId}`).catch(() => {});
        }
      });

    persistVaultNow();

    setTimeout(() => {
      setNotifications((prev) => {
        const remaining = prev.filter((n) => !idSet.has(n.id));
        if (activeNotifId && idSet.has(activeNotifId)) {
          setActiveNotifId(remaining[0]?.id || null);
        }
        return remaining;
      });
      setSelectedIds((prev) => prev.filter((id) => !idSet.has(id)));
      setRemovingIds((prev) => prev.filter((id) => !idSet.has(id)));
      showToast(
        idsToRemove.length === 1
          ? 'Notification removed.'
          : `Removed ${idsToRemove.length} notifications.`
      );
    }, 240);
  };

  const handleToggleSelectOne = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id]));
  };

  const handleToggleSelectPage = () => {
    const pageIds = paginatedData.map((n) => n.id);
    const allSelected = pageIds.length > 0 && pageIds.every((id) => selectedIds.includes(id));
    if (allSelected) {
      setSelectedIds((prev) => prev.filter((id) => !pageIds.includes(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...pageIds])));
    }
  };

  const handleExportCSV = () => {
    const headers = ['Code,Source,Laboratory,Workstation,Category,Title,Details,Severity,Status,Timestamp\n'];
    const rows = filteredNotifications
      .map(
        (n) =>
          `"${n.code}","${n.source}","${n.lab}","${n.workstation || '-'}","${n.type}","${n.notificationTitle.replace(/"/g, '""')}","${n.details.replace(/"/g, '""')}","${n.severity}","${n.status}","${n.lastOccurrence}"`
      )
      .join('\n');

    const blob = new Blob([headers + rows], { type: 'text/csv;charset=utf-8;' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `JRMSU_Instructor_Notifications_${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
    showToast('Notifications exported to CSV.');
  };

  const getSeverityBadge = (severity: SeverityLevel) => {
    switch (severity) {
      case 'Critical':
        return 'bg-rose-100 text-rose-800 border-rose-300';
      case 'High':
        return 'bg-amber-100 text-amber-900 border-amber-300';
      case 'Medium':
        return 'bg-blue-100 text-blue-800 border-blue-300';
      case 'Low':
        return 'bg-emerald-100 text-emerald-800 border-emerald-300';
    }
  };

  const getSourceChip = (source: AlertSource) => {
    switch (source) {
      case 'Problem Report':
        return {
          cls: 'bg-rose-50 text-rose-700 border-rose-200',
          icon: Wrench
        };
      case 'Reservation':
        return {
          cls: 'bg-sky-50 text-sky-700 border-sky-200',
          icon: Calendar
        };
      default:
        return {
          cls: 'bg-indigo-50 text-indigo-700 border-indigo-200',
          icon: Server
        };
    }
  };

  const isAllPageSelected =
    paginatedData.length > 0 && paginatedData.every((item) => selectedIds.includes(item.id));

  return (
    <div className="ntf-3d-shell p-4 sm:p-6 rounded-[2.25rem] text-slate-800 font-sans select-none space-y-5 relative">
      {/* 3D DEPTH, SMOOTH MOTION & INTERACTIVE CARD STYLES */}
      <style>{`
        .ntf-3d-shell {
          background: linear-gradient(180deg, #ffffff 0%, #eef2f7 100%);
          border: 2px solid #cbd5e1;
          box-shadow:
            0 12px 0 #94a3b8,
            0 28px 56px -14px rgba(15, 23, 42, 0.24),
            inset 0 2px 0 #ffffff;
        }
        .ntf-panel-3d {
          background: linear-gradient(180deg, #ffffff 0%, #f8fafc 100%);
          border: 2px solid #cbd5e1;
          box-shadow:
            0 8px 0 #cbd5e1,
            0 18px 30px rgba(15, 23, 42, 0.08),
            inset 0 2px 0 #ffffff;
        }
        .ntf-kpi-3d {
          position: relative;
          overflow: hidden;
          transform: perspective(900px) translateZ(0);
          transition: transform 0.28s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.28s ease, filter 0.22s ease;
        }
        .ntf-kpi-3d:hover {
          transform: perspective(900px) translate3d(0, -4px, 10px) rotateX(2deg);
          filter: brightness(1.06);
        }
        .ntf-card-3d {
          transition: transform 0.22s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.22s ease, opacity 0.22s ease, border-color 0.2s ease;
          transform: perspective(900px) translateZ(0);
        }
        .ntf-card-3d:hover {
          transform: perspective(900px) translate3d(0, -2px, 6px);
        }
        .ntf-row-removing {
          opacity: 0 !important;
          transform: translateX(40px) scale(0.92) !important;
          pointer-events: none;
        }
        .ntf-btn-3d {
          box-shadow: 0 4px 0 #1e3a8a, 0 8px 16px rgba(37, 99, 235, 0.25), inset 0 1px 0 rgba(255,255,255,0.3);
          transition: transform 0.16s ease, box-shadow 0.16s ease;
        }
        .ntf-btn-3d:hover {
          transform: translateY(-2px);
          box-shadow: 0 6px 0 #1e3a8a, 0 12px 22px rgba(37, 99, 235, 0.35), inset 0 1px 0 rgba(255,255,255,0.4);
        }
        .ntf-btn-3d:active {
          transform: translateY(2px);
          box-shadow: 0 1px 0 #1e3a8a;
        }
        @keyframes ntfSoftSweep {
          0% { transform: translateX(-140%) skewX(-22deg); }
          55%, 100% { transform: translateX(250%) skewX(-22deg); }
        }
        .ntf-holo-sweep::after {
          content: '';
          position: absolute;
          top: 0;
          left: 0;
          width: 38%;
          height: 100%;
          background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.15), transparent);
          animation: ntfSoftSweep 6.2s ease-in-out infinite;
          pointer-events: none;
        }
        @keyframes ntfRigFloat3D {
          0%, 100% { transform: translateY(0px) rotate(0deg); }
          50% { transform: translateY(-4px) rotate(0.8deg); }
        }
        .ntf-rig-float {
          animation: ntfRigFloat3D 4s ease-in-out infinite;
        }
        @keyframes ntfFanSpin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        .ntf-fan-spin {
          animation: ntfFanSpin 3.6s linear infinite;
        }
        @keyframes ntfCircuitDash {
          to { stroke-dashoffset: -28; }
        }
        .ntf-circuit-flow {
          animation: ntfCircuitDash 2.4s linear infinite;
        }
        @keyframes ntfGlowBreathe {
          0%, 100% { opacity: 0.3; transform: scale(0.95); }
          50% { opacity: 0.58; transform: scale(1.06); }
        }
        .ntf-glow-breathe {
          animation: ntfGlowBreathe 4s ease-in-out infinite;
        }
        @keyframes ntfDotBreathe {
          0%, 100% { opacity: 0.5; }
          50% { opacity: 1; }
        }
        .ntf-dot-breathe {
          animation: ntfDotBreathe 2.6s ease-in-out infinite;
        }
      `}</style>

      {/* TOAST BANNER */}
      {toastMessage && (
        <div className="fixed top-5 right-5 z-50 bg-slate-900 text-white px-4 py-2.5 rounded-2xl shadow-xl border-2 border-blue-400/50 flex items-center gap-2.5">
          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          <span className="text-xs font-mono font-black">{toastMessage}</span>
        </div>
      )}

      {/* =====================================================================
          1. 3D COMMAND HEADER (UNIFIED LIVE CONTROLS)
         ===================================================================== */}
      <div className="ntf-holo-sweep relative overflow-hidden p-5 rounded-3xl bg-gradient-to-r from-slate-900 via-blue-950 to-slate-900 text-white border-2 border-blue-400/45 shadow-[0_9px_0_#0b1224,0_22px_38px_rgba(15,23,42,0.42),inset_0_1px_0_rgba(147,197,253,0.35)] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-center gap-4 relative z-10">
          <IsometricNotificationsRig unreadCount={unreadCount} criticalCount={criticalCount} />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-0.5 bg-emerald-500/20 text-emerald-300 rounded-full font-mono font-black text-[10px] border border-emerald-400/40 flex items-center gap-1.5">
                <Radio className="w-3 h-3 ntf-dot-breathe" />
                <span>LIVE INSTRUCTOR FEED</span>
              </span>
              <span className="px-2.5 py-0.5 bg-blue-500/20 text-sky-200 rounded-full font-mono font-black text-[10px] border border-blue-400/40">
                SYNCED {lastSyncedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-black text-white tracking-tight mt-1">
              Notifications &amp; Alert Center
            </h1>
            <p className="text-xs text-slate-300 font-medium mt-0.5">
              Live system broadcasts, problem report updates, and ComLab 1–3 reservation status for {currentInstructor.name}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 relative z-10 shrink-0">
          <button
            type="button"
            onClick={() => {
              void fetchLiveNotifications(true).then(() => showToast('Synced live notifications.'));
            }}
            className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-sky-300 rounded-xl border border-slate-600 shadow-[0_4px_0_#020617] active:translate-y-0.5 text-xs font-black flex items-center gap-1.5 transition cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
            <span>Sync</span>
          </button>

          <button
            type="button"
            onClick={() => void handleMarkAllRead()}
            disabled={unreadCount === 0}
            className="px-3 py-2 bg-emerald-500/20 hover:bg-emerald-500/30 disabled:opacity-40 text-emerald-300 rounded-xl border border-emerald-400/45 shadow-[0_4px_0_#020617] active:translate-y-0.5 text-xs font-black flex items-center gap-1.5 transition cursor-pointer"
          >
            <CheckCheck className="w-3.5 h-3.5" />
            <span>Mark All Read</span>
          </button>

          <button
            type="button"
            onClick={handleExportCSV}
            disabled={filteredNotifications.length === 0}
            className="ntf-btn-3d px-3.5 py-2 bg-gradient-to-b from-blue-500 to-blue-600 hover:from-blue-400 hover:to-blue-600 disabled:opacity-40 text-white text-xs font-black rounded-xl transition flex items-center gap-1.5 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {/* =====================================================================
          2. 4 EXTRUDED 3D KPI CARDS (CLICK TO FILTER INSTANTLY)
         ===================================================================== */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => {
            setActiveTab('inbox');
            setStatusFilter('ALL');
            setSeverityFilter('ALL');
            setSourceFilter('ALL');
            setLabFilter('ALL');
          }}
          className={`ntf-kpi-3d ntf-holo-sweep text-left p-4 sm:p-5 rounded-3xl bg-gradient-to-br from-slate-900 via-blue-900 to-blue-800 text-white border-2 cursor-pointer flex items-center justify-between gap-2 ${
            statusFilter === 'ALL' && severityFilter === 'ALL' && sourceFilter === 'ALL'
              ? 'border-sky-300 shadow-[0_8px_0_#0f172a,0_16px_26px_rgba(37,99,235,0.35)] ring-2 ring-sky-400/40'
              : 'border-blue-400/50 shadow-[0_7px_0_#0f172a]'
          }`}
        >
          <div className="relative z-10">
            <span className="text-[10px] font-mono font-black text-sky-300 uppercase block">Total Feed</span>
            <p className="text-2xl sm:text-3xl font-black font-mono mt-0.5">{totalCount}</p>
            <span className="text-[10.5px] text-sky-100/80 font-bold">All synced events</span>
          </div>
          <div className="relative z-10 p-3 rounded-2xl bg-white/15 border border-sky-300/40 shadow-[0_4px_0_rgba(2,6,23,0.45)]">
            <Layers className="w-5 h-5 text-sky-200" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('inbox');
            setStatusFilter(statusFilter === 'UNREAD' ? 'ALL' : 'UNREAD');
          }}
          className={`ntf-kpi-3d ntf-holo-sweep text-left p-4 sm:p-5 rounded-3xl bg-gradient-to-br from-blue-700 via-indigo-700 to-slate-900 text-white border-2 cursor-pointer flex items-center justify-between gap-2 ${
            statusFilter === 'UNREAD'
              ? 'border-cyan-300 shadow-[0_8px_0_#1e1b4b,0_16px_26px_rgba(79,70,229,0.4)] ring-2 ring-cyan-300/40'
              : 'border-indigo-400/50 shadow-[0_7px_0_#1e1b4b]'
          }`}
        >
          <div className="relative z-10">
            <span className="text-[10px] font-mono font-black text-cyan-200 uppercase block">Unread</span>
            <p className="text-2xl sm:text-3xl font-black font-mono mt-0.5">{unreadCount}</p>
            <span className="text-[10.5px] text-indigo-100/80 font-bold">Needs review</span>
          </div>
          <div className="relative z-10 p-3 rounded-2xl bg-white/15 border border-cyan-300/40 shadow-[0_4px_0_rgba(15,23,42,0.45)]">
            <Bell className="w-5 h-5 text-cyan-200" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('inbox');
            setSeverityFilter(severityFilter === 'Critical' ? 'ALL' : 'Critical');
          }}
          className={`ntf-kpi-3d ntf-holo-sweep text-left p-4 sm:p-5 rounded-3xl bg-gradient-to-br from-amber-500 via-orange-600 to-rose-800 text-white border-2 cursor-pointer flex items-center justify-between gap-2 ${
            severityFilter === 'Critical'
              ? 'border-amber-200 shadow-[0_8px_0_#7f1d1d,0_16px_26px_rgba(225,29,72,0.4)] ring-2 ring-amber-300/40'
              : 'border-amber-300/55 shadow-[0_7px_0_#7f1d1d]'
          }`}
        >
          <div className="relative z-10">
            <span className="text-[10px] font-mono font-black text-amber-100 uppercase block">High / Urgent</span>
            <p className="text-2xl sm:text-3xl font-black font-mono mt-0.5">{criticalCount}</p>
            <span className="text-[10.5px] text-amber-50/85 font-bold">Active priority alerts</span>
          </div>
          <div className="relative z-10 p-3 rounded-2xl bg-white/15 border border-amber-200/45 shadow-[0_4px_0_rgba(127,29,29,0.5)]">
            <AlertTriangle className="w-5 h-5 text-yellow-200" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('inbox');
            setStatusFilter(statusFilter === 'Resolved' ? 'ALL' : 'Resolved');
          }}
          className={`ntf-kpi-3d ntf-holo-sweep text-left p-4 sm:p-5 rounded-3xl bg-gradient-to-br from-emerald-600 via-teal-700 to-emerald-950 text-white border-2 cursor-pointer flex items-center justify-between gap-2 ${
            statusFilter === 'Resolved'
              ? 'border-emerald-200 shadow-[0_8px_0_#064e3b,0_16px_26px_rgba(6,78,59,0.4)] ring-2 ring-emerald-300/40'
              : 'border-emerald-300/55 shadow-[0_7px_0_#064e3b]'
          }`}
        >
          <div className="relative z-10">
            <span className="text-[10px] font-mono font-black text-emerald-200 uppercase block">Cleared</span>
            <p className="text-2xl sm:text-3xl font-black font-mono mt-0.5">{resolvedCount}</p>
            <span className="text-[10.5px] text-emerald-100/85 font-bold">Approved &amp; resolved</span>
          </div>
          <div className="relative z-10 p-3 rounded-2xl bg-white/15 border border-emerald-200/40 shadow-[0_4px_0_rgba(6,78,59,0.5)]">
            <CheckCircle2 className="w-5 h-5 text-emerald-200" />
          </div>
        </button>
      </div>

      {/* =====================================================================
          3. CLEAN TAB SWITCHER + BULK ACTION STRIP
         ===================================================================== */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-slate-200 pb-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('inbox')}
            className={`px-4 py-2 rounded-2xl text-xs font-black transition cursor-pointer flex items-center gap-2 ${
              activeTab === 'inbox'
                ? 'bg-slate-900 text-sky-300 shadow-[0_4px_0_#0284c7]'
                : 'bg-white text-slate-600 hover:text-slate-900 border-2 border-slate-200'
            }`}
          >
            <Bell className="w-3.5 h-3.5" />
            <span>Live Inbox ({filteredNotifications.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('settings')}
            className={`px-4 py-2 rounded-2xl text-xs font-black transition cursor-pointer flex items-center gap-2 ${
              activeTab === 'settings'
                ? 'bg-slate-900 text-sky-300 shadow-[0_4px_0_#0284c7]'
                : 'bg-white text-slate-600 hover:text-slate-900 border-2 border-slate-200'
            }`}
          >
            <Settings className="w-3.5 h-3.5" />
            <span>Alert Preferences</span>
          </button>
        </div>

        {selectedIds.length > 0 && activeTab === 'inbox' && (
          <div className="flex items-center gap-2">
            <span className="text-xs font-mono font-black text-blue-800 bg-blue-50 px-3 py-1.5 rounded-xl border border-blue-200">
              {selectedIds.length} Selected
            </span>
            <button
              type="button"
              onClick={handleMarkSelectedRead}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black rounded-xl shadow-[0_3px_0_#064e3b] cursor-pointer flex items-center gap-1"
            >
              <Check className="w-3.5 h-3.5" /> Mark Read
            </button>
            <button
              type="button"
              onClick={() => setDeleteConfirmIds([...selectedIds])}
              className="px-3 py-1.5 bg-rose-600 hover:bg-rose-500 text-white text-xs font-black rounded-xl shadow-[0_3px_0_#881337] cursor-pointer flex items-center gap-1"
            >
              <Trash2 className="w-3.5 h-3.5" /> Delete ({selectedIds.length})
            </button>
          </div>
        )}
      </div>

      {/* =====================================================================
          4. TAB 1: 3D SPLIT-PANE LIVE INBOX + 3D DETAIL INSPECTOR
         ===================================================================== */}
      {activeTab === 'inbox' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          {/* LEFT (7 COLS): LIVE INTERACTIVE 3D NOTIFICATION FEED */}
          <div className="lg:col-span-7 ntf-panel-3d rounded-3xl p-4 sm:p-5 flex flex-col justify-between space-y-4">
            <div className="space-y-3.5">
              {/* Source Filter Pills */}
              <div className="flex flex-wrap items-center gap-1.5">
                {(['ALL', 'System', 'Problem Report', 'Reservation'] as const).map((src) => (
                  <button
                    key={src}
                    type="button"
                    onClick={() => setSourceFilter(src)}
                    className={`px-3 py-1.5 rounded-xl font-mono text-[10.5px] font-black transition cursor-pointer ${
                      sourceFilter === src
                        ? 'bg-slate-900 text-sky-300 shadow-[0_3px_0_#0284c7]'
                        : 'bg-slate-100 text-slate-600 border border-slate-200 hover:bg-slate-200'
                    }`}
                  >
                    {src === 'ALL' ? 'All Sources' : src} ({sourceCounts[src]})
                  </button>
                ))}
              </div>

              {/* Search + Compact Lab & Severity Selectors */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[190px]">
                  <Search className="w-3.5 h-3.5 text-blue-600 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="Search alerts, ticket #, PC, or lab..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="w-full bg-slate-50 border-2 border-slate-200 rounded-xl pl-9 pr-3 py-2 text-xs font-bold text-slate-900 focus:outline-none focus:border-blue-500 focus:bg-white"
                  />
                </div>

                <select
                  value={labFilter}
                  onChange={(e) => setLabFilter(e.target.value as any)}
                  className="bg-slate-100 border-2 border-slate-200 rounded-xl px-2.5 py-2 text-xs font-black text-slate-800 outline-none cursor-pointer"
                >
                  <option value="ALL">All Labs</option>
                  <option value="ComLab 1">ComLab 1</option>
                  <option value="ComLab 2">ComLab 2</option>
                  <option value="ComLab 3">ComLab 3</option>
                </select>

                <select
                  value={severityFilter}
                  onChange={(e) => setSeverityFilter(e.target.value as any)}
                  className="bg-slate-100 border-2 border-slate-200 rounded-xl px-2.5 py-2 text-xs font-black text-slate-800 outline-none cursor-pointer"
                >
                  <option value="ALL">All Severity</option>
                  <option value="Critical">Critical</option>
                  <option value="High">High</option>
                  <option value="Medium">Medium</option>
                  <option value="Low">Low</option>
                </select>
              </div>

              {/* Select-All Mini Bar */}
              <div className="flex items-center justify-between text-[11px] font-bold text-slate-500 px-1 pt-1 border-t border-slate-100">
                <label className="flex items-center gap-2 cursor-pointer text-slate-700 font-black">
                  <input
                    type="checkbox"
                    checked={isAllPageSelected}
                    onChange={handleToggleSelectPage}
                    className="w-4 h-4 accent-blue-600 rounded cursor-pointer"
                  />
                  <span>Select Page ({paginatedData.length})</span>
                </label>
                <span className="font-mono text-[10.5px]">
                  Showing {filteredNotifications.length === 0 ? 0 : startIndex + 1}–
                  {Math.min(startIndex + rowsPerPage, filteredNotifications.length)} of{' '}
                  {filteredNotifications.length}
                </span>
              </div>

              {/* 3D Interactive Alert Cards */}
              <div className="space-y-2.5 min-h-[340px]">
                {isLoading ? (
                  <SkeletonLoader3D compact />
                ) : paginatedData.length === 0 ? (
                  <div className="p-10 text-center rounded-2xl bg-slate-50 border-2 border-dashed border-slate-200 text-slate-400 space-y-2">
                    <ShieldAlert className="w-8 h-8 mx-auto text-slate-300" />
                    <p className="text-xs font-black text-slate-700">You&apos;re all caught up</p>
                    <p className="text-[11px] font-medium">
                      No matching notifications found across system alerts, problem reports, or reservations.
                    </p>
                  </div>
                ) : (
                  paginatedData.map((item) => {
                    const isChecked = selectedIds.includes(item.id);
                    const isActive = inspectedNotif?.id === item.id;
                    const isRemoving = removingIds.includes(item.id);
                    const labParts = formatLabDisplay(item.lab);
                    const srcMeta = getSourceChip(item.source);
                    const SourceIcon = srcMeta.icon;

                    return (
                      <div
                        key={item.id}
                        onClick={() => handleSelectNotif(item)}
                        className={`ntf-card-3d p-3.5 rounded-2xl border-2 cursor-pointer flex items-start gap-3 ${
                          isRemoving ? 'ntf-row-removing' : ''
                        } ${
                          isActive
                            ? 'bg-gradient-to-r from-blue-50 via-white to-sky-50 border-blue-500 shadow-[0_5px_0_#93c5fd]'
                            : !item.isRead
                            ? 'bg-white border-sky-300 shadow-[0_4px_0_#bae6fd]'
                            : 'bg-white border-slate-200 hover:border-blue-300 shadow-[0_4px_0_#e2e8f0]'
                        }`}
                      >
                        <div className="pt-1" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => handleToggleSelectOne(item.id)}
                            className="w-4 h-4 accent-blue-600 rounded cursor-pointer"
                          />
                        </div>

                        <div className="p-1 rounded-xl bg-slate-900 border border-slate-700 shrink-0 shadow-[0_3px_0_#020617]">
                          <MiniPlatformNodeRig
                            severity={item.severity}
                            status={item.status}
                            labLabel={item.lab}
                            size="sm"
                          />
                        </div>

                        <div className="flex-1 min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {!item.isRead && (
                                <span className="w-2 h-2 rounded-full bg-blue-600 shrink-0" />
                              )}
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[9.5px] font-mono font-black ${srcMeta.cls}`}
                              >
                                <SourceIcon className="w-3 h-3" />
                                {item.source}
                              </span>
                              <span className="px-1.5 py-0.5 rounded bg-slate-900 text-sky-300 font-mono text-[9.5px] font-black">
                                {item.code}
                              </span>
                            </div>
                            <span className="text-[10px] font-mono font-bold text-slate-400">
                              {formatRelativeTime(item.timestampMs)}
                            </span>
                          </div>

                          <p className="text-xs font-black text-slate-900 leading-snug truncate">
                            {item.notificationTitle}
                          </p>

                          <p className="text-[11px] text-slate-600 font-medium line-clamp-2 leading-relaxed">
                            {item.details}
                          </p>

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <span className="text-[10px] font-mono font-bold text-blue-700 truncate">
                              {labParts.primary}
                              {item.workstation ? ` • ${item.workstation}` : ''}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`px-2 py-0.5 rounded-md text-[9.5px] font-mono font-black border ${getSeverityBadge(
                                  item.severity
                                )}`}
                              >
                                {item.severity}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-md text-[9.5px] font-mono font-black ${
                                  item.status === 'Resolved'
                                    ? 'bg-emerald-600 text-white'
                                    : item.status === 'Muted'
                                    ? 'bg-slate-400 text-white'
                                    : 'bg-blue-600 text-white'
                                }`}
                              >
                                {item.status}
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Pagination Footer */}
            {filteredNotifications.length > rowsPerPage && (
              <div className="flex items-center justify-between pt-3 border-t border-slate-200 text-xs font-bold text-slate-600">
                <span className="font-mono text-[11px]">
                  Page {currentPage} of {totalPages}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    disabled={currentPage === 1}
                    className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-40 border border-slate-300 cursor-pointer flex items-center gap-1"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" /> Prev
                  </button>
                  <button
                    type="button"
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    disabled={currentPage === totalPages}
                    className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-40 border border-slate-300 cursor-pointer flex items-center gap-1"
                  >
                    Next <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* RIGHT (5 COLS): 3D LIVE ALERT INSPECTOR PANEL */}
          <div className="lg:col-span-5 bg-gradient-to-b from-slate-900 via-blue-950 to-slate-900 text-white p-5 sm:p-6 rounded-3xl border-2 border-blue-400/45 shadow-[0_9px_0_#0b1224,0_20px_36px_rgba(15,23,42,0.38),inset_0_1px_0_rgba(147,197,253,0.3)] flex flex-col justify-between space-y-4">
            {inspectedNotif ? (
              <>
                <div className="space-y-4">
                  {/* Inspector Header */}
                  <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-3.5">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="px-2 py-0.5 rounded-md bg-sky-500/20 text-sky-300 border border-sky-400/40 font-mono text-[10px] font-black">
                          {inspectedNotif.code}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-slate-800 text-slate-200 font-mono text-[10px] font-black">
                          {inspectedNotif.source}
                        </span>
                      </div>
                      <h2 className="text-base font-black text-white leading-snug">
                        {inspectedNotif.notificationTitle}
                      </h2>
                    </div>

                    <div className="p-1.5 rounded-2xl bg-slate-950/90 border border-slate-700 shrink-0 shadow-[0_4px_0_#020617]">
                      <MiniPlatformNodeRig
                        severity={inspectedNotif.severity}
                        status={inspectedNotif.status}
                        labLabel={inspectedNotif.lab}
                        size="lg"
                      />
                    </div>
                  </div>

                  {/* Full Diagnostic Message Box */}
                  <div className="p-4 rounded-2xl bg-slate-950/80 border border-slate-800 space-y-2 shadow-inner">
                    <span className="text-[10px] font-mono font-black text-sky-300 uppercase block">
                      Notification Details
                    </span>
                    <p className="text-xs text-slate-200 leading-relaxed font-medium">
                      {inspectedNotif.details}
                    </p>
                  </div>

                  {/* Structured Metadata Grid */}
                  <div className="grid grid-cols-2 gap-2.5 text-xs font-mono">
                    <div className="p-3 rounded-2xl bg-slate-950/75 border border-slate-800">
                      <span className="text-[9.5px] text-slate-400 uppercase block">Laboratory</span>
                      <strong className="text-white text-[11px] block truncate mt-0.5">
                        {formatLabDisplay(inspectedNotif.lab).primary}
                      </strong>
                    </div>

                    <div className="p-3 rounded-2xl bg-slate-950/75 border border-slate-800">
                      <span className="text-[9.5px] text-slate-400 uppercase block">Category</span>
                      <strong className="text-sky-300 text-[11px] block mt-0.5">
                        {inspectedNotif.type}
                        {inspectedNotif.workstation ? ` • ${inspectedNotif.workstation}` : ''}
                      </strong>
                    </div>

                    <div className="p-3 rounded-2xl bg-slate-950/75 border border-slate-800">
                      <span className="text-[9.5px] text-slate-400 uppercase block">Severity &amp; Status</span>
                      <strong className="text-amber-300 text-[11px] block mt-0.5">
                        {inspectedNotif.severity} • {inspectedNotif.status}
                      </strong>
                    </div>

                    <div className="p-3 rounded-2xl bg-slate-950/75 border border-slate-800">
                      <span className="text-[9.5px] text-slate-400 uppercase block">Timestamp</span>
                      <strong className="text-emerald-300 text-[10.5px] flex items-center gap-1 mt-0.5">
                        <Clock className="w-3 h-3 shrink-0" />
                        <span className="truncate">{inspectedNotif.lastOccurrence}</span>
                      </strong>
                    </div>
                  </div>
                </div>

                {/* 1-Click Functional Actions */}
                <div className="pt-3 border-t border-slate-800 grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => handleToggleRead(inspectedNotif)}
                    className="py-2.5 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs shadow-[0_4px_0_#064e3b] active:translate-y-0.5 transition cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>{inspectedNotif.isRead ? 'Unread' : 'Read'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleToggleMute(inspectedNotif)}
                    className="py-2.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-300 border border-slate-700 font-black text-xs shadow-[0_4px_0_#020617] active:translate-y-0.5 transition cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    {inspectedNotif.status === 'Muted' ? (
                      <>
                        <Volume2 className="w-3.5 h-3.5" />
                        <span>Unmute</span>
                      </>
                    ) : (
                      <>
                        <VolumeX className="w-3.5 h-3.5" />
                        <span>Mute</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setDeleteConfirmIds([inspectedNotif.id])}
                    className="py-2.5 px-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-black text-xs shadow-[0_4px_0_#881337] active:translate-y-0.5 transition cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete</span>
                  </button>
                </div>
              </>
            ) : (
              <div className="h-full min-h-[320px] flex flex-col items-center justify-center text-center text-slate-400 space-y-2">
                <Monitor className="w-10 h-10 text-slate-600" />
                <p className="text-sm font-black text-white">No Notification Selected</p>
                <p className="text-xs max-w-xs">
                  Click any notification on the left to inspect its full details and actions.
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* =====================================================================
          5. TAB 2: ALERT PREFERENCES (PERSISTED PER INSTRUCTOR)
         ===================================================================== */}
      {activeTab === 'settings' && (
        <div className="ntf-panel-3d rounded-3xl p-6 sm:p-7 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-slate-100 pb-4">
            <div>
              <span className="text-[10px] font-mono font-black text-blue-600 uppercase block">
                DISPATCH CHANNELS
              </span>
              <h2 className="text-lg font-black text-slate-900 flex items-center gap-2">
                <Sliders className="w-5 h-5 text-blue-600" />
                <span>Instructor Alert Preferences</span>
              </h2>
            </div>

            <button
              type="button"
              onClick={() => {
                playAlertChime('alert', true);
                showToast(`Test notification chime played for ${settings.recipientEmail}.`);
              }}
              className="ntf-btn-3d px-4 py-2.5 bg-blue-600 hover:bg-blue-500 text-white font-black text-xs rounded-2xl flex items-center gap-1.5 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Test Chime</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 text-xs">
            {[
              {
                key: 'emailAlerts',
                badge: 'EMAIL',
                title: 'Email Notification Digest',
                desc: 'Receive reservation approvals and hardware repair updates via institutional email.'
              },
              {
                key: 'pushNotifications',
                badge: 'REAL-TIME',
                title: 'Live Portal Push Alerts',
                desc: 'Show instant banners when Admin updates your tickets or lab bookings.'
              },
              {
                key: 'audibleChimes',
                badge: 'AUDIO',
                title: 'Audible Alert Chimes',
                desc: 'Play a soft chime when new notifications arrive or actions complete.'
              },
              {
                key: 'criticalEscalation',
                badge: 'PRIORITY',
                title: 'Critical Fault Priority Highlight',
                desc: 'Pin critical ComLab hardware outages at the top of your alert feed.'
              }
            ].map((pref) => {
              const isOn = Boolean((settings as any)[pref.key]);
              return (
                <div
                  key={pref.key}
                  onClick={() => {
                    const next = { ...settings, [pref.key]: !isOn };
                    setSettings(next);
                    persistVaultNow(next);
                    playAlertChime('click', next.audibleChimes);
                    showToast(`${pref.title}: ${!isOn ? 'Enabled' : 'Disabled'}.`);
                  }}
                  className={`ntf-card-3d flex items-center justify-between p-4 rounded-2xl border-2 cursor-pointer ${
                    isOn
                      ? 'bg-white border-blue-400 shadow-[0_4px_0_#bfdbfe]'
                      : 'bg-slate-50 border-slate-200 opacity-75'
                  }`}
                >
                  <div className="space-y-1 pr-3">
                    <div className="flex items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded-md font-mono text-[9.5px] font-black ${
                          isOn ? 'bg-blue-600 text-white' : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        {pref.badge}
                      </span>
                      <span className="font-black text-slate-900">{pref.title}</span>
                    </div>
                    <span className="text-slate-500 block text-[11px] font-medium">{pref.desc}</span>
                  </div>

                  <div
                    className={`w-13 h-7 rounded-full p-1 transition-colors flex items-center shrink-0 border ${
                      isOn
                        ? 'bg-emerald-500 border-emerald-600 justify-end'
                        : 'bg-slate-300 border-slate-400 justify-start'
                    }`}
                  >
                    <div className="w-5 h-5 rounded-full bg-white shadow-md flex items-center justify-center">
                      {isOn && <Check className="w-3 h-3 text-emerald-600 stroke-[3]" />}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="p-4 bg-slate-50 rounded-2xl border-2 border-slate-200 space-y-2 text-xs">
            <label className="font-black text-slate-800 block">Instructor Recipient Email</label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="email"
                value={settings.recipientEmail}
                onChange={(e) => setSettings({ ...settings, recipientEmail: e.target.value })}
                className="flex-1 min-w-[220px] bg-white border-2 border-slate-300 rounded-xl p-2.5 font-mono font-bold text-slate-900 focus:outline-none focus:border-blue-600"
              />
              <button
                type="button"
                onClick={() => {
                  persistVaultNow(settings);
                  showToast(`Saved recipient email: ${settings.recipientEmail}`);
                }}
                className="ntf-btn-3d px-5 py-2.5 bg-blue-600 text-white rounded-xl font-black cursor-pointer"
              >
                Save Email
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          6. DELETE CONFIRMATION MODAL
         ===================================================================== */}
      {deleteConfirmIds && deleteConfirmIds.length > 0 && (
        <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-6 w-full max-w-sm border-2 border-rose-400 shadow-[0_12px_0_#9f1239,0_25px_50px_rgba(0,0,0,0.5)] space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-rose-100 text-rose-600 rounded-xl">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <h3 className="text-sm font-black text-slate-900">Remove Notification?</h3>
              </div>
              <button
                type="button"
                onClick={() => setDeleteConfirmIds(null)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600 font-medium leading-relaxed">
              {deleteConfirmIds.length === 1
                ? 'Are you sure you want to remove this notification from your feed?'
                : `Are you sure you want to remove ${deleteConfirmIds.length} selected notifications from your feed?`}
            </p>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setDeleteConfirmIds(null)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-black rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void executeDeleteIds(deleteConfirmIds)}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white text-xs font-black rounded-xl shadow-[0_4px_0_#881337] cursor-pointer flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default NotificationsView;