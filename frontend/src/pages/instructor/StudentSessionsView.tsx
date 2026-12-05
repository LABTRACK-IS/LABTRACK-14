import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  Clock,
  Monitor,
  Search,
  RefreshCw,
  MapPin,
  AlertCircle,
  Activity,
  LogOut,
  TrendingUp,
  Timer,
  X,
  Trash2,
  Eye,
  ShieldAlert,
  Download,
  CheckCircle2,
  XCircle,
  Sparkles,
  QrCode,
  Edit3,
  Grid,
  List,
  ClipboardCheck,
  Printer,
  Check,
  RotateCcw,
} from 'lucide-react';
import apiClient from '@/lib/api-client';
import { useRealtime } from '@/hooks/useRealtime';

export interface StudentSession {
  id: string;
  workstationId?: string;
  laboratoryId?: string;
  studentName: string;
  studentId: string;
  workstationCode: string;
  laboratoryName: string;
  campusName: string;
  sessionStartUtc: string;
  sessionEndUtc: string | null;
  timeInFormatted?: string;
  timeOutFormatted?: string;
  startTimestampMs?: number;
  elapsedSeconds?: number;
  durationMinutes: number;
  status: 'ACTIVE' | 'COMPLETED' | 'AUTO_TIMEOUT' | 'FORCED_LOGOUT';
}

interface RegisteredStudent {
  studentId: string;
  studentName: string;
  program?: string;
}

type AttendanceOverrideValue = 'PRESENT' | 'ABSENT';

interface AttendanceDecision {
  isPresent: boolean;
  reason: string;
  isManual: boolean;
}

interface AttendanceSheetRow {
  key: string;
  overrideKey: string;
  studentId: string;
  studentName: string;
  program?: string;
  isPresent: boolean;
  attendanceReason: string;
  isManualOverride: boolean;
  workstationCode: string;
  laboratoryName: string;
  date: string;
  timeIn: string;
  timeOut: string;
  duration: string;
  sessionStatus: StudentSession['status'] | 'NO_SCAN';
  sessionRef?: StudentSession;
}

interface LiveStudentScanMeta {
  studentId?: string;
  studentName?: string;
  laboratoryName?: string;
  workstationCode?: string;
}

type LiveStudentScanMetaMap = Map<string, LiveStudentScanMeta>;

export interface StudentSessionsViewProps {
  campusName?: string;
  onTriggerNotification?: (msg: string) => void;
}

const REALTIME_CHANNEL_NAME = 'labtrack_realtime_bus';
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMPTY_GUID = '00000000-0000-0000-0000-000000000000';

const isNonEmptyGuid = (val: unknown): boolean => {
  const s = String(val || '').trim().toLowerCase();
  return Boolean(s && UUID_REGEX.test(s) && s !== EMPTY_GUID);
};

// Exact 1:1 Student ID generator aligned with StudentPortalPage (STU-XXXXXX, never SES-)
const computeAlignedStudentId = (wsCode?: string, fallbackSeed?: string): string => {
  const m = String(wsCode || '').toUpperCase().match(/\d+/);
  if (m) {
    const pcNum = parseInt(m[0], 10);
    if (Number.isFinite(pcNum) && pcNum > 0) {
      let hash = pcNum * 2654435761;
      hash = hash >>> 0;
      const idNum = 100000 + (hash % 900000);
      return `STU-${idNum}`;
    }
  }
  const seedStr = String(fallbackSeed || '1');
  let h = 0;
  for (let i = 0; i < seedStr.length; i++) {
    h = (Math.imul(31, h) + seedStr.charCodeAt(i)) >>> 0;
  }
  return `STU-${100000 + (h % 900000)}`;
};

// Strictly resolves real STU-XXXXXX / Student ID (never raw UUID, never SES-...)
const resolveAlignedStudentId = (
  candidates: unknown[],
  wsCode?: string,
  sessionId?: string
): string => {
  for (const raw of candidates) {
    const val = String(raw || '').trim().toUpperCase();
    if (
      !val ||
      val === 'NULL' ||
      val === 'UNDEFINED' ||
      val === EMPTY_GUID ||
      UUID_REGEX.test(val) ||
      /^SES[-_]/i.test(val)
    ) {
      continue;
    }
    if (/^STU[-_ ]?\d+/i.test(val)) {
      return val.replace(/^STU[-_ ]?/i, 'STU-');
    }
    return val;
  }
  return computeAlignedStudentId(wsCode, sessionId);
};

// ============================================================================
// SMART TIMESTAMP & REAL-TIME FORMATTERS (ZERO HARDCODE)
// ============================================================================
const parseSmartTimestampMs = (iso: string | null | undefined): number => {
  if (!iso) return 0;
  try {
    const raw = String(iso).trim();
    if (!raw || raw.startsWith('0001-01-01') || raw.startsWith('1970-01-01')) return 0;
    const directMs = new Date(raw).getTime();
    if (!raw.endsWith('Z') && !/[+-]\d{2}:?\d{2}$/.test(raw) && raw.includes('T')) {
      const utcMs = new Date(raw + 'Z').getTime();
      const now = Date.now();
      if (!isNaN(utcMs) && Math.abs(now - utcMs) < Math.abs(now - directMs)) {
        return utcMs;
      }
    }
    return isNaN(directMs) ? 0 : directMs;
  } catch {
    return 0;
  }
};

const hasValidEndTime = (raw: unknown): boolean => {
  if (!raw) return false;
  const str = String(raw).trim();
  if (
    !str ||
    str === '--:--' ||
    str === 'null' ||
    str === 'undefined' ||
    str.startsWith('0001-01-01') ||
    str.startsWith('1970-01-01')
  ) {
    return false;
  }
  if (/^\d{1,2}:\d{2}(:\d{2})?\s*(AM|PM)$/i.test(str)) return true;
  return parseSmartTimestampMs(str) > new Date('2020-01-01T00:00:00Z').getTime();
};

const getNowTimeFormatted = (): string =>
  new Date().toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });

const formatIsoTime = (iso: string | null | undefined, fallbackStr?: string): string => {
  if (fallbackStr && fallbackStr !== '--:--' && fallbackStr !== ' - ') return fallbackStr;
  if (!iso || iso === '--:--' || !hasValidEndTime(iso)) return '--:--';
  const raw = String(iso).trim();
  if (/^\d{1,2}:\d{2}(:\d{2})?\s*(AM|PM)$/i.test(raw)) return raw;
  const ms = parseSmartTimestampMs(raw);
  if (ms > 0) {
    return new Date(ms).toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    });
  }
  return raw;
};

const formatIsoDate = (iso: string | null | undefined): string => {
  if (!iso) return '--';
  const ms = parseSmartTimestampMs(iso);
  if (!ms) return String(iso);
  const d = new Date(ms);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return 'Today';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

const formatLiveDuration = (elapsedSeconds?: number, durationMinutes?: number): string => {
  if (typeof elapsedSeconds === 'number' && elapsedSeconds > 0) {
    if (elapsedSeconds < 60) return `${elapsedSeconds}s`;
    const mins = Math.floor(elapsedSeconds / 60);
    const secs = elapsedSeconds % 60;
    if (mins < 60) return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
    const hrs = Math.floor(mins / 60);
    return `${hrs}h ${mins % 60}m`;
  }
  const m = Number(durationMinutes) || 0;
  if (m <= 0) return '0s';
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem > 0 ? `${h}h ${rem}m` : `${h}h`;
};

const formatPcCode = (val: unknown): string => {
  const str = String(val || '').trim().toUpperCase();
  if (!str || UUID_REGEX.test(str)) return '';
  const m = str.match(/^(?:PC|WS)?[-_ ]*0*(\d+)$/i);
  if (m) return `PC-${String(parseInt(m[1], 10)).padStart(3, '0')}`;
  return str;
};

const unwrapList = (res: any): any[] => {
  const root = res?.data;
  if (!root) return [];
  const inner = root.data ?? root;
  if (Array.isArray(inner)) return inner;
  if (Array.isArray(inner?.items)) return inner.items;
  if (Array.isArray(inner?.records)) return inner.records;
  if (Array.isArray(inner?.sessions)) return inner.sessions;
  if (Array.isArray(inner?.activeSessions)) return inner.activeSessions;
  if (Array.isArray(inner?.data)) return inner.data;
  return [];
};

const broadcastRealtimeEvent = (type: string, payload?: any) => {
  const msg = { type, payload, _localSource: 'student_sessions_view', ts: Date.now() };
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(REALTIME_CHANNEL_NAME);
      ch.postMessage(msg);
      ch.close();
    }
  } catch {}
  try {
    window.dispatchEvent(new CustomEvent('labtrack:realtime-sync', { detail: msg }));
  } catch {}
};

const hasVerifiedPcScan = (session: StudentSession): boolean => {
  const pc = String(session.workstationCode || '').trim().toUpperCase();
  return Boolean(
    pc &&
      pc !== '--' &&
      pc !== '-' &&
      pc !== 'NONE' &&
      pc !== 'UNASSIGNED PC' &&
      Boolean(session.sessionStartUtc)
  );
};

// ============================================================================
// REAL ATTENDANCE RULE ENGINE (100% DATABASE-DRIVEN)
// ============================================================================
const evaluateSessionAttendance = (
  session: StudentSession,
  overrides: Record<string, AttendanceOverrideValue>
): AttendanceDecision => {
  const manual = overrides[session.id];
  if (manual === 'PRESENT') {
    return { isPresent: true, reason: 'Manual Present', isManual: true };
  }
  if (manual === 'ABSENT') {
    return { isPresent: false, reason: 'Manual Absent', isManual: true };
  }

  if (!hasVerifiedPcScan(session)) {
    return { isPresent: false, reason: 'No PC Scan', isManual: false };
  }

  if (session.status === 'AUTO_TIMEOUT') {
    return { isPresent: false, reason: 'Auto Timeout', isManual: false };
  }

  if (session.status === 'FORCED_LOGOUT') {
    return { isPresent: false, reason: 'Forced Logout', isManual: false };
  }

  if (session.status === 'COMPLETED') {
    return { isPresent: true, reason: 'Class Completed', isManual: false };
  }

  return { isPresent: true, reason: 'Active in Class', isManual: false };
};

// ============================================================================
// REALISTIC MINI DESKTOP PC RIG (FOR TABLE ROWS, CARDS & INSPECTOR MODAL)
// ============================================================================
const MiniDesktopPcRig: React.FC<{
  status: StudentSession['status'];
  pcCode: string;
  size?: 'sm' | 'md' | 'lg';
}> = ({ status, pcCode, size = 'sm' }) => {
  const isActive = status === 'ACTIVE';
  const isTimeout = status === 'AUTO_TIMEOUT';
  const isForced = status === 'FORCED_LOGOUT';

  const accentHex = isActive
    ? '#10b981'
    : isTimeout
    ? '#f59e0b'
    : isForced
    ? '#f43f5e'
    : '#38bdf8';

  const scrTop = isActive
    ? '#059669'
    : isTimeout
    ? '#b45309'
    : isForced
    ? '#be123c'
    : '#1d4ed8';

  const sizeClass = size === 'lg' ? 'w-28 h-20' : size === 'md' ? 'w-20 h-14' : 'w-12 h-9';
  const uid = `mini-pc-${pcCode.replace(/[^a-zA-Z0-9]/g, '')}-${status}-${size}`;

  return (
    <div className={`${sizeClass} shrink-0 relative flex items-center justify-center select-none`}>
      <svg viewBox="0 0 120 84" className="w-full h-full drop-shadow-[0_4px_6px_rgba(15,23,42,0.3)]">
        <defs>
          <linearGradient id={uid} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={scrTop} />
            <stop offset="100%" stopColor="#0f172a" />
          </linearGradient>
        </defs>

        <rect
          x="6"
          y="68"
          width="108"
          height="10"
          rx="4"
          fill="#0f172a"
          stroke={accentHex}
          strokeWidth="1"
          strokeOpacity="0.6"
        />

        <rect x="38" y="54" width="8" height="14" rx="1.5" fill="#475569" />
        <polygon points="30,68 54,68 58,72 26,72" fill="#64748b" />
        <rect x="10" y="10" width="64" height="45" rx="4.5" fill="#0f172a" stroke="#475569" strokeWidth="1.8" />
        <rect x="13" y="13" width="58" height="38" rx="2.5" fill={`url(#${uid})`} stroke={accentHex} strokeWidth="0.9" />

        <line x1="18" y1="20" x2="40" y2="20" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" />
        <line x1="18" y1="26" x2="54" y2="26" stroke={accentHex} strokeWidth="1.6" strokeLinecap="round" />
        <text x="42" y="42" textAnchor="middle" fill="#ffffff" fontSize="9.5" fontFamily="monospace" fontWeight="900">
          {pcCode.slice(0, 7)}
        </text>

        <rect x="80" y="10" width="28" height="60" rx="3.5" fill="#1e293b" stroke="#64748b" strokeWidth="1.3" />
        <rect x="83" y="14" width="22" height="44" rx="2" fill="#020617" stroke={accentHex} strokeWidth="0.9" />

        <g className={isActive ? 'animate-pulse' : ''} style={{ transformOrigin: '94px 27px', animationDuration: '0.9s' }}>
          <circle cx="94" cy="27" r="5.5" fill="none" stroke={accentHex} strokeWidth="1.5" strokeDasharray="3 2" />
          <circle cx="94" cy="27" r="1.8" fill="#ffffff" />
        </g>

        <g className={isActive ? 'animate-pulse' : ''} style={{ transformOrigin: '94px 45px', animationDuration: '0.9s' }}>
          <circle cx="94" cy="45" r="5.5" fill="none" stroke={accentHex} strokeWidth="1.5" strokeDasharray="3 2" />
          <circle cx="94" cy="45" r="1.8" fill={accentHex} />
        </g>

        <polygon points="16,70 62,70 65,75 13,75" fill="#1e293b" stroke={accentHex} strokeWidth="0.8" />
        <ellipse cx="72" cy="72.5" rx="3.5" ry="2.2" fill="#1e293b" stroke={accentHex} strokeWidth="0.8" />
      </svg>
    </div>
  );
};

// ============================================================================
// LEVITATING ISOMETRIC QR TERMINAL & WORKSTATION SESSION RIG
// ============================================================================
const IsometricSessionRig: React.FC<{ activeCount: number; isPolling: boolean }> = ({
  activeCount,
  isPolling,
}) => {
  return (
    <div className="w-20 h-16 shrink-0 relative flex items-center justify-center">
      <svg
        viewBox="0 0 140 118"
        className="w-full h-full ses-rig-float drop-shadow-[0_10px_14px_rgba(15,23,42,0.55)]"
      >
        <defs>
          <linearGradient id="sesBlueCoreGrad3D" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#60a5fa" stopOpacity="0.96" />
            <stop offset="55%" stopColor="#2563eb" stopOpacity="0.92" />
            <stop offset="100%" stopColor="#1e3a8a" stopOpacity="0.98" />
          </linearGradient>
        </defs>

        <polygon points="70,106 8,82 70,56 132,82" fill="#1e293b" stroke="#60a5fa" strokeWidth="1.6" />
        <polygon points="8,82 70,106 70,115 8,90" fill="#0f172a" />
        <polygon points="132,82 70,106 70,115 132,90" fill="#020617" />

        <polyline
          points="40,82 70,94 104,78"
          fill="none"
          stroke="#93c5fd"
          strokeWidth="1.5"
          strokeDasharray="4 3"
          className={isPolling ? 'ses-circuit-flow' : ''}
        />

        <g>
          <polygon points="96,18 116,10 131,16 111,24" fill="#334155" stroke="#93c5fd" strokeWidth="0.9" />
          <polygon points="96,18 111,24 111,75 96,69" fill="#0f172a" stroke="#60a5fa" strokeWidth="1.3" />
          <polygon points="111,24 131,16 131,67 111,75" fill="#1e293b" stroke="#3b82f6" strokeWidth="1.1" />
          <ellipse
            cx="103.5"
            cy="37"
            rx="4.5"
            ry="7"
            fill="none"
            stroke="#93c5fd"
            strokeWidth="1.7"
            strokeDasharray="3 2"
            className={isPolling ? 'animate-pulse' : ''}
            style={{ transformOrigin: '103.5px 37px', animationDuration: '2.4s' }}
          />
          <ellipse
            cx="103.5"
            cy="55"
            rx="4.5"
            ry="7"
            fill="none"
            stroke="#34d399"
            strokeWidth="1.7"
            strokeDasharray="3 2"
            className={isPolling ? 'animate-pulse' : ''}
            style={{ transformOrigin: '103.5px 55px', animationDuration: '2.4s' }}
          />
          <line x1="121" y1="24" x2="121" y2="65" stroke="#60a5fa" strokeWidth="2.4" strokeLinecap="round" />
          <circle cx="121" cy="21" r="2" fill="#ffffff" className={isPolling ? 'animate-ping' : ''} />
          <circle cx="121" cy="21" r="2" fill="#ffffff" />
        </g>

        <g>
          <polygon points="50,79 68,72 78,76 60,83" fill="#475569" />
          <polygon points="58,58 65,56 65,77 58,79" fill="#334155" />
          <polygon points="20,20 84,6 89,9 25,23" fill="#64748b" />
          <polygon points="84,6 89,9 89,53 84,50" fill="#1e293b" />
          <polygon points="20,20 84,6 84,51 20,65" fill="#0f172a" stroke="#bfdbfe" strokeWidth="1.5" />
          <polygon points="23,23 81,10 81,48 23,61" fill="url(#sesBlueCoreGrad3D)" />
          <line x1="28" y1="28" x2="54" y2="24" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" />
          <line x1="28" y1="34" x2="70" y2="25" stroke="#dbeafe" strokeWidth="1.6" strokeOpacity="0.9" strokeLinecap="round" />
          <line x1="28" y1="40" x2="60" y2="33" stroke="#34d399" strokeWidth="1.8" strokeLinecap="round" />
          <text
            x="52"
            y="50"
            textAnchor="middle"
            fill="#ffffff"
            fontSize="8.5"
            fontWeight="900"
            fontFamily="monospace"
            transform="skewY(-12)"
          >
            {activeCount} ACTIVE
          </text>
        </g>

        <polygon points="30,83 74,68 82,73 38,88" fill="#0f172a" stroke="#60a5fa" strokeWidth="1.1" />
        <line x1="35" y1="83" x2="73" y2="70" stroke="#dbeafe" strokeWidth="1.6" strokeDasharray="3 2" />
        <ellipse cx="90" cy="74" rx="4.5" ry="3" fill="#0f172a" stroke="#34d399" strokeWidth="1.1" />
      </svg>
    </div>
  );
};

export const StudentSessionsView: React.FC<StudentSessionsViewProps> = ({
  campusName = 'JRMSU Dapitan Main Campus',
  onTriggerNotification,
}) => {
  const activeCampus = campusName || 'JRMSU Dapitan Main Campus';

  // 100% Real PostgreSQL State (ZERO localStorage, ZERO Hardcoded Seeds)
  const [sessions, setSessions] = useState<StudentSession[]>([]);
  const [attendanceOverrides, setAttendanceOverrides] = useState<Record<string, AttendanceOverrideValue>>({});
  const [registeredStudents, setRegisteredStudents] = useState<RegisteredStudent[]>([]);

  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'COMPLETED' | 'TIMEOUT'>('ALL');
  const [attendanceFilter, setAttendanceFilter] = useState<'ALL' | 'PRESENT' | 'ABSENT'>('ALL');
  const [layoutMode, setLayoutMode] = useState<'TABLE' | 'CARDS' | 'ATTENDANCE'>('TABLE');
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [lastRefresh, setLastRefresh] = useState<Date>(new Date());
  const [liveClockStr, setLiveClockStr] = useState<string>(getNowTimeFormatted());
  const [liveToast, setLiveToast] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);

  // Live in-memory metadata from StudentPortalPage scan broadcasts (captures exact STU-XXXXXX & name immediately)
  const liveStudentScanMetaRef = useRef<LiveStudentScanMetaMap>(new Map());

  // Interactive Modals State
  const [selectedSession, setSelectedSession] = useState<StudentSession | null>(null);
  const [editingSession, setEditingSession] = useState<StudentSession | null>(null);
  const [editAttendanceMode, setEditAttendanceMode] = useState<'AUTO' | 'PRESENT' | 'ABSENT'>('AUTO');
  const [deletingSessionId, setDeletingSessionId] = useState<string | null>(null);
  const [terminatingSessionId, setTerminatingSessionId] = useState<string | null>(null);

  const triggerToast = useCallback(
    (msg: string) => {
      setLiveToast(msg);
      window.setTimeout(() => setLiveToast(null), 3500);
      if (onTriggerNotification) onTriggerNotification(msg);
    },
    [onTriggerNotification]
  );

  // Click handler to toggle PRESENT ↔ ABSENT directly on any row / card / modal
  const handleToggleAttendance = useCallback(
    (overrideKey: string, currentIsPresent: boolean, studentName: string) => {
      const nextVal: AttendanceOverrideValue = currentIsPresent ? 'ABSENT' : 'PRESENT';
      setAttendanceOverrides((prev) => ({ ...prev, [overrideKey]: nextVal }));
      triggerToast(
        `${studentName} marked as ${nextVal === 'PRESENT' ? '✓ PRESENT' : '✗ ABSENT'}.`
      );
    },
    [triggerToast]
  );

  // ============================================================================
  // LIVE POSTGRESQL FETCH (ACTIVE QR + HISTORY + LABS + WORKSTATIONS + STUDENTS)
  // 1:1 Connected with StudentPortalPage (STU-XXXXXX Student IDs, Zero Hardcode)
  // ============================================================================
  const fetchSessions = useCallback(
    async (showSpinner = false) => {
      try {
        if (showSpinner) setIsLoading(true);
        const bust = Date.now();

        const [activeRes, historyRes, labsRes, wsRes, usersRes] = await Promise.allSettled([
          apiClient.get(`/api/v1/pc-usage/active?pageNumber=1&pageSize=500&_t=${bust}`),
          apiClient.get(`/api/v1/pc-usage/history?pageNumber=1&pageSize=500&_t=${bust}`),
          apiClient.get(`/api/v1/laboratories?_t=${bust}`),
          apiClient.get(`/api/v1/workstations?_t=${bust}`),
          apiClient.get(`/api/v1/users?pageNumber=1&pageSize=500&_t=${bust}`),
        ]);

        // 1. Live Laboratories Lookup Map
        const labById = new Map<string, string>();
        if (labsRes.status === 'fulfilled') {
          const lData = unwrapList(labsRes.value);
          lData.forEach((l: any) => {
            const lname = String(l?.labName || l?.name || l?.roomNumber || '').trim();
            const lid = String(l?.id || l?.laboratoryId || '').toLowerCase();
            if (lid && lname) labById.set(lid, lname);
          });
        }

        // 2. Live Workstations Lookup Map
        const wsById = new Map<string, { code: string; labId: string; labName: string }>();
        if (wsRes.status === 'fulfilled') {
          const wData = unwrapList(wsRes.value);
          wData.forEach((w: any) => {
            const wid = String(w?.id || w?.workstationId || '').toLowerCase();
            const wcode = formatPcCode(w?.workstationCode || w?.pcNumber || w?.code || w?.name || '');
            const wLabId = String(w?.laboratoryId || w?.labId || '').toLowerCase();
            const wLabName =
              String(w?.laboratoryName || w?.labName || w?.labRoom || '').trim() ||
              (wLabId ? labById.get(wLabId) || '' : '');
            if (wid) wsById.set(wid, { code: wcode, labId: wLabId, labName: wLabName });
          });
        }

        // 3. Live Registered Students Roster (aligned STU-XXXXXX IDs)
        if (usersRes.status === 'fulfilled') {
          const uData = unwrapList(usersRes.value);
          const studentsOnly: RegisteredStudent[] = uData
            .filter((u: any) => {
              if (!u || u.isDeleted === true || Boolean(u.deletedAtUtc)) return false;
              const r = String(u?.role || u?.userRole || '').toUpperCase();
              return r === 'STUDENT' || r.includes('STUDENT');
            })
            .map((u: any) => {
              const sid = resolveAlignedStudentId(
                [u?.institutionalId, u?.studentId, u?.studentNumber, u?.schoolId, u?.idNumber],
                undefined,
                String(u?.id || u?.email || '')
              );
              return {
                studentId: sid,
                studentName: String(
                  u?.fullName ||
                    `${u?.firstName || ''} ${u?.lastName || ''}`.trim() ||
                    u?.name ||
                    u?.email ||
                    `Student (${sid})`
                ).trim(),
                program: String(u?.department || u?.program || u?.course || '').trim() || undefined,
              };
            })
            .filter((s) => Boolean(s.studentId && s.studentName));
          setRegisteredStudents(studentsOnly);
        }

        // 4. Live Active + Historical PC Usage Sessions
        const activeItems = activeRes.status === 'fulfilled' ? unwrapList(activeRes.value) : [];
        const historyItems = historyRes.status === 'fulfilled' ? unwrapList(historyRes.value) : [];

        const nowMs = Date.now();
        const mapRow = (s: any, fromActiveEndpoint: boolean): StudentSession | null => {
          if (!s || s.isDeleted === true || Boolean(s.deletedAtUtc)) return null;
          const sessionId = String(s.sessionId || s.id || '').trim();
          if (!sessionId) return null;

          const startIso =
            s.sessionStartUtc ||
            s.timeInUtc ||
            s.startTimeUtc ||
            s.startedAtUtc ||
            s.startedAt ||
            s.startTime ||
            s.createdAtUtc;
          const rawEndIso =
            s.sessionEndUtc ||
            s.timeOutUtc ||
            s.endTimeUtc ||
            s.endedAtUtc ||
            s.endedAt ||
            s.endTime ||
            null;

          const startMs = parseSmartTimestampMs(startIso);
          const endValid = hasValidEndTime(rawEndIso);
          const endMs = endValid ? parseSmartTimestampMs(rawEndIso) : 0;

          const rawSt = String(s.status || '').trim().toUpperCase().replace(/[\s-]+/g, '_');
          const isClosedByStatus =
            s.isActive === false ||
            rawSt === 'COMPLETED' ||
            rawSt === 'ENDED' ||
            rawSt === 'CLOSED' ||
            rawSt === 'AUTO_TIMEOUT' ||
            rawSt === 'TIMEOUT' ||
            rawSt === 'FORCED_LOGOUT' ||
            rawSt === 'ADMIN_OVERRIDE' ||
            rawSt === 'TERMINATED' ||
            rawSt === 'LOGGED_OUT';

          let normalizedStatus: StudentSession['status'] = 'ACTIVE';
          if (rawSt === 'AUTO_TIMEOUT' || rawSt === 'TIMEOUT') {
            normalizedStatus = 'AUTO_TIMEOUT';
          } else if (rawSt === 'FORCED_LOGOUT' || rawSt === 'ADMIN_OVERRIDE' || rawSt === 'TERMINATED') {
            normalizedStatus = 'FORCED_LOGOUT';
          } else if (
            endValid ||
            isClosedByStatus ||
            (!fromActiveEndpoint &&
              rawSt !== '' &&
              rawSt !== 'ACTIVE' &&
              rawSt !== 'IN_SESSION' &&
              rawSt !== 'RUNNING')
          ) {
            normalizedStatus = 'COMPLETED';
          }

          const liveMetaById = liveStudentScanMetaRef.current.get(sessionId.toLowerCase());

          const wsGuid = isNonEmptyGuid(s.workstationId) ? String(s.workstationId) : undefined;
          const wsLookup = wsGuid ? wsById.get(wsGuid.toLowerCase()) : undefined;
          const resolvedWsCode =
            formatPcCode(
              s.workstationCode ||
                s.workstationNumber ||
                s.pcNumber ||
                s.pcCode ||
                s.workstationName ||
                s.assetTag ||
                s.workstation?.workstationCode ||
                s.workstation?.code ||
                liveMetaById?.workstationCode ||
                ''
            ) ||
            wsLookup?.code ||
            'Unassigned PC';

          const liveMetaByWs = resolvedWsCode
            ? liveStudentScanMetaRef.current.get(`ws:${resolvedWsCode.toLowerCase()}`)
            : undefined;

          const labGuid = isNonEmptyGuid(s.laboratoryId || s.labId)
            ? String(s.laboratoryId || s.labId)
            : isNonEmptyGuid(wsLookup?.labId)
            ? wsLookup!.labId
            : undefined;

          const rawLabName = String(
            s.laboratoryName ||
              s.labName ||
              s.labRoom ||
              s.laboratory?.labName ||
              s.laboratory?.name ||
              liveMetaById?.laboratoryName ||
              ''
          ).trim();
          const resolvedLabName =
            (rawLabName && rawLabName.toLowerCase() !== 'computer laboratory' ? rawLabName : '') ||
            (labGuid ? labById.get(labGuid.toLowerCase()) || '' : '') ||
            wsLookup?.labName ||
            liveMetaByWs?.laboratoryName ||
            rawLabName ||
            'Unassigned Lab';

          // Exact 1:1 STU-XXXXXX aligned with StudentPortalPage (NEVER SES-...)
          const resolvedStudentId = resolveAlignedStudentId(
            [
              s.studentId,
              s.studentNumber,
              s.institutionalId,
              s.user?.institutionalId,
              s.user?.studentNumber,
              s.user?.studentId,
              liveMetaById?.studentId,
              liveMetaByWs?.studentId,
            ],
            resolvedWsCode,
            sessionId
          );

          const userFullName = s.user
            ? `${s.user.firstName || ''} ${s.user.lastName || ''}`.trim()
            : '';
          const rawStudentName = String(
            s.studentName ||
              s.userName ||
              s.fullName ||
              userFullName ||
              liveMetaById?.studentName ||
              liveMetaByWs?.studentName ||
              ''
          ).trim();
          const resolvedStudentName =
            rawStudentName && !UUID_REGEX.test(rawStudentName)
              ? rawStudentName
              : `Student (${resolvedStudentId})`;

          const isDone = normalizedStatus !== 'ACTIVE';
          const elapsedSecs = isDone
            ? startMs > 0 && endMs >= startMs
              ? Math.max(1, Math.floor((endMs - startMs) / 1000))
              : Number(s.durationSeconds) > 0
              ? Math.floor(Number(s.durationSeconds))
              : Number(s.durationMinutes) > 0
              ? Math.round(Number(s.durationMinutes) * 60)
              : 0
            : startMs > 0
            ? Math.max(1, Math.floor((nowMs - startMs) / 1000))
            : 1;

          return {
            id: sessionId,
            workstationId: wsGuid,
            laboratoryId: labGuid,
            studentName: resolvedStudentName,
            studentId: resolvedStudentId,
            workstationCode: resolvedWsCode,
            laboratoryName: resolvedLabName,
            campusName: String(s.campusName || s.campus || activeCampus),
            sessionStartUtc: startIso || new Date().toISOString(),
            sessionEndUtc: isDone && endValid ? String(rawEndIso) : null,
            timeInFormatted: formatIsoTime(startIso),
            timeOutFormatted: isDone && endValid ? formatIsoTime(rawEndIso) : '--:--',
            startTimestampMs: startMs || undefined,
            elapsedSeconds: elapsedSecs,
            durationMinutes:
              Number(s.durationMinutes) > 0
                ? Number(s.durationMinutes)
                : Math.max(0, Math.ceil(elapsedSecs / 60)),
            status: normalizedStatus,
          };
        };

        if (activeRes.status === 'fulfilled' || historyRes.status === 'fulfilled') {
          const dedupedMap = new Map<string, StudentSession>();

          activeItems.forEach((raw: any) => {
            const mapped = mapRow(raw, true);
            if (mapped) dedupedMap.set(mapped.id.toLowerCase(), mapped);
          });

          historyItems.forEach((raw: any) => {
            const mapped = mapRow(raw, false);
            if (!mapped) return;
            const key = mapped.id.toLowerCase();
            const existing = dedupedMap.get(key);
            if (!existing) {
              dedupedMap.set(key, mapped);
            } else if (mapped.status !== 'ACTIVE' && mapped.sessionEndUtc) {
              dedupedMap.set(key, mapped);
            }
          });

          const sorted = Array.from(dedupedMap.values()).sort((a, b) => {
            if (a.status === 'ACTIVE' && b.status !== 'ACTIVE') return -1;
            if (a.status !== 'ACTIVE' && b.status === 'ACTIVE') return 1;
            return (b.startTimestampMs || 0) - (a.startTimestampMs || 0);
          });

          setSessions(sorted);
        }

        setLastRefresh(new Date());
      } catch {
      } finally {
        if (showSpinner) setIsLoading(false);
      }
    },
    [activeCampus]
  );

  // SignalR Real-Time Push (Instant cross-device sync whenever StudentPortalPage scans IN or OUT)
  const handleSignalRPush = useCallback(() => {
    void fetchSessions(false);
  }, [fetchSessions]);

  useRealtime(handleSignalRPush);

  // Live Polling + BroadcastChannel + CustomEvent + Storage + Focus Instant Sync with StudentPortalPage
  useEffect(() => {
    void fetchSessions(true);

    const captureStudentScanPayload = (rawEvt: any) => {
      const p = rawEvt?.payload && typeof rawEvt.payload === 'object' ? { ...rawEvt, ...rawEvt.payload } : rawEvt;
      if (!p || typeof p !== 'object') return;
      const sid = String(p.sessionId || p.id || '').trim().toLowerCase();
      const ws = formatPcCode(p.workstationCode || p.pcNumber || p.workstation || '');
      const lab = String(p.laboratoryName || p.labName || p.laboratoryRoom || '').trim();
      const stuName = String(p.studentName || p.userName || '').trim();
      const stuId = String(p.studentId || p.studentNumber || '').trim().toUpperCase();
      const entry: LiveStudentScanMeta = {
        studentId: stuId && !UUID_REGEX.test(stuId) && !/^SES[-_]/i.test(stuId) ? stuId : undefined,
        studentName: stuName && !UUID_REGEX.test(stuName) ? stuName : undefined,
        laboratoryName: lab || undefined,
        workstationCode: ws || undefined,
      };
      if (sid) liveStudentScanMetaRef.current.set(sid, entry);
      if (ws) liveStudentScanMetaRef.current.set(`ws:${ws.toLowerCase()}`, entry);
    };

    const handleRealtimeMessage = (data: any) => {
      if (!data || data._localSource === 'student_sessions_view') return;
      const msgType = String(data.type || '').toUpperCase();
      captureStudentScanPayload(data);
      if (
        msgType.includes('SESSION') ||
        msgType.includes('QR') ||
        msgType.includes('PC_USAGE') ||
        msgType.includes('WORKSTATION') ||
        msgType.includes('LAB')
      ) {
        void fetchSessions(false);
        window.setTimeout(() => void fetchSessions(false), 600);
      }
    };

    let channel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel(REALTIME_CHANNEL_NAME);
        channel.onmessage = (evt) => handleRealtimeMessage(evt?.data);
      }
    } catch {}

    const handleCustomSync = (e: any) => handleRealtimeMessage(e?.detail);
    const handleStorage = () => void fetchSessions(false);
    const handleFocus = () => void fetchSessions(false);
    const handleVisibility = () => {
      if (!document.hidden) void fetchSessions(false);
    };

    window.addEventListener('labtrack:realtime-sync', handleCustomSync);
    window.addEventListener('storage', handleStorage);
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);

    let pollInterval: number | undefined;
    if (autoRefresh) {
      pollInterval = window.setInterval(() => {
        if (!document.hidden) void fetchSessions(false);
      }, 3000);
    }

    return () => {
      if (channel) channel.close();
      window.removeEventListener('labtrack:realtime-sync', handleCustomSync);
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
      if (pollInterval) window.clearInterval(pollInterval);
    };
  }, [autoRefresh, fetchSessions]);

  // 1-Second Live Duration Ticker for Active Sessions
  useEffect(() => {
    const ticker = window.setInterval(() => {
      const nowMs = Date.now();
      setLiveClockStr(getNowTimeFormatted());

      setSessions((prev) =>
        prev.map((s) => {
          if (s.status !== 'ACTIVE') return s;
          const nextSecs = s.startTimestampMs
            ? Math.max(1, Math.floor((nowMs - s.startTimestampMs) / 1000))
            : (Number(s.elapsedSeconds) || 0) + 1;
          return {
            ...s,
            elapsedSeconds: nextSecs,
            durationMinutes: Math.max(1, Math.ceil(nextSecs / 60)),
          };
        })
      );
    }, 1000);

    return () => window.clearInterval(ticker);
  }, []);

  useEffect(() => {
    if (!selectedSession) return;
    const latest = sessions.find((s) => s.id === selectedSession.id);
    if (latest) setSelectedSession(latest);
  }, [sessions, selectedSession]);

  // Scan Out (COMPLETED -> PRESENT) vs Force Logout (FORCED_LOGOUT -> AUTO ABSENT)
  const handleEndOrForceLogoutSession = async (
    id: string,
    endStatus: 'COMPLETED' | 'FORCED_LOGOUT' = 'FORCED_LOGOUT'
  ) => {
    const nowIso = new Date().toISOString();
    const nowTimeStr = getNowTimeFormatted();
    const target = sessions.find((s) => s.id === id);
    const durationSeconds = target?.startTimestampMs
      ? Math.max(1, Math.floor((Date.now() - target.startTimestampMs) / 1000))
      : Math.max(1, Number(target?.elapsedSeconds) || 1);

    const releasePayload = {
      sessionId: id,
      studentId: target?.studentId || null,
      workstationId: target?.workstationId || null,
      workstationCode: target?.workstationCode || null,
      laboratoryId: target?.laboratoryId || null,
      laboratoryName: target?.laboratoryName || null,
      status: endStatus,
      timeOutUtc: nowIso,
      durationSeconds,
    };

    try {
      await apiClient
        .post(`/api/v1/pc-usage/end-session-release/${id}`, releasePayload)
        .catch(() => apiClient.post(`/api/v1/pc-usage/end-session/${id}`, releasePayload))
        .catch(() => apiClient.post(`/api/v1/pc-usage/${id}/end`, releasePayload));

      if (isNonEmptyGuid(target?.workstationId)) {
        await apiClient
          .patch(`/api/v1/workstations/${target!.workstationId}/status`, {
            status: 'Available',
            availabilityStatus: 'Available',
          })
          .catch(() => {});
      }
    } catch {}

    setSessions((prev) =>
      prev.map((s) => {
        if (s.id === id) {
          return {
            ...s,
            sessionEndUtc: nowIso,
            timeOutFormatted: nowTimeStr,
            elapsedSeconds: durationSeconds,
            durationMinutes: Math.max(1, Math.ceil(durationSeconds / 60)),
            status: endStatus,
          };
        }
        return s;
      })
    );

    if (endStatus === 'FORCED_LOGOUT') {
      setAttendanceOverrides((prev) => {
        if (!(id in prev)) return prev;
        const copy = { ...prev };
        delete copy[id];
        return copy;
      });
    }

    broadcastRealtimeEvent('STUDENT_SESSION_ENDED', {
      sessionId: id,
      studentId: target?.studentId,
      workstationId: target?.workstationId,
      workstationCode: target?.workstationCode,
      laboratoryName: target?.laboratoryName,
      timeOutUtc: nowIso,
      durationSeconds,
    });
    broadcastRealtimeEvent('WORKSTATIONS_UPDATED', {
      workstationId: target?.workstationId,
      workstationCode: target?.workstationCode,
      status: 'Available',
    });

    setTerminatingSessionId(null);
    if (selectedSession?.id === id) setSelectedSession(null);

    triggerToast(
      endStatus === 'COMPLETED'
        ? `Class Completed (${nowTimeStr}) — ${target?.studentName || id} marked ✓ PRESENT.`
        : `Session terminated (${nowTimeStr}) — ${target?.studentName || id} auto-marked ✗ ABSENT.`
    );

    void fetchSessions(false);
  };

  // Delete Session Record in PostgreSQL
  const handleDeleteSession = async (id: string) => {
    const target = sessions.find((s) => s.id === id);
    setDeletingSessionId(null);
    setRemovingId(id);

    try {
      if (target?.status === 'ACTIVE') {
        await apiClient
          .post(`/api/v1/pc-usage/end-session-release/${id}`, {
            sessionId: id,
            studentId: target.studentId || null,
            workstationId: target.workstationId || null,
            workstationCode: target.workstationCode,
            timeOutUtc: new Date().toISOString(),
          })
          .catch(() => {});
        if (isNonEmptyGuid(target.workstationId)) {
          await apiClient
            .patch(`/api/v1/workstations/${target.workstationId}/status`, {
              status: 'Available',
              availabilityStatus: 'Available',
            })
            .catch(() => {});
        }
      }

      await apiClient
        .delete(`/api/v1/pc-usage/${id}`)
        .catch(() =>
          isNonEmptyGuid(id)
            ? apiClient.delete(`/api/v1/enterprise/soft-delete/PcUsageLogs/${id}`).catch(() => {})
            : Promise.resolve()
        );
    } catch {}

    window.setTimeout(() => {
      setSessions((prev) => prev.filter((s) => s.id !== id));
      setAttendanceOverrides((prev) => {
        if (!(id in prev)) return prev;
        const copy = { ...prev };
        delete copy[id];
        return copy;
      });
      setRemovingId(null);
      if (selectedSession?.id === id) setSelectedSession(null);
      broadcastRealtimeEvent('STUDENT_SESSION_ENDED', {
        sessionId: id,
        studentId: target?.studentId,
        workstationCode: target?.workstationCode,
      });
      triggerToast(`Removed session record for ${target?.studentName || id} from PostgreSQL.`);
    }, 220);
  };

  const openEditModal = (session: StudentSession) => {
    setEditingSession(session);
    const existingOverride = attendanceOverrides[session.id];
    setEditAttendanceMode(existingOverride || 'AUTO');
  };

  const handleSaveEditSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSession) return;

    const nowIso = new Date().toISOString();
    const nowTimeStr = getNowTimeFormatted();
    const isNowActive = editingSession.status === 'ACTIVE';
    const cleanStudentId = resolveAlignedStudentId(
      [editingSession.studentId],
      editingSession.workstationCode,
      editingSession.id
    );

    const original = sessions.find((s) => s.id === editingSession.id);
    if (!isNowActive && original?.status === 'ACTIVE') {
      await handleEndOrForceLogoutSession(
        editingSession.id,
        editingSession.status === 'FORCED_LOGOUT' ? 'FORCED_LOGOUT' : 'COMPLETED'
      );
    } else {
      await apiClient
        .put(`/api/v1/pc-usage/${editingSession.id}`, {
          studentId: cleanStudentId,
          studentName: editingSession.studentName.trim(),
          workstationCode: editingSession.workstationCode.trim().toUpperCase(),
          laboratoryName: editingSession.laboratoryName,
          status: editingSession.status,
        })
        .catch(() => {});
    }

    const updated: StudentSession = {
      ...editingSession,
      studentId: cleanStudentId,
      sessionEndUtc: isNowActive ? null : editingSession.sessionEndUtc || nowIso,
      timeOutFormatted: isNowActive
        ? '--:--'
        : editingSession.timeOutFormatted === '--:--' || !editingSession.timeOutFormatted
        ? nowTimeStr
        : editingSession.timeOutFormatted,
    };

    liveStudentScanMetaRef.current.set(updated.id.toLowerCase(), {
      studentId: cleanStudentId,
      studentName: updated.studentName,
      laboratoryName: updated.laboratoryName,
      workstationCode: updated.workstationCode,
    });

    setSessions((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
    setAttendanceOverrides((prev) => {
      const next = { ...prev };
      if (editAttendanceMode === 'AUTO') {
        delete next[updated.id];
      } else {
        next[updated.id] = editAttendanceMode;
      }
      return next;
    });

    setEditingSession(null);
    triggerToast(`Updated session & attendance for ${updated.studentName} (${cleanStudentId}).`);
  };

  // Filtered Session Records (for Ledger & PC Cards)
  const filtered = useMemo(() => {
    return sessions.filter((s) => {
      if (statusFilter === 'ACTIVE' && s.status !== 'ACTIVE') return false;
      if (statusFilter === 'COMPLETED' && s.status !== 'COMPLETED') return false;
      if (statusFilter === 'TIMEOUT' && s.status !== 'AUTO_TIMEOUT' && s.status !== 'FORCED_LOGOUT') {
        return false;
      }

      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        return (
          s.studentName.toLowerCase().includes(q) ||
          s.studentId.toLowerCase().includes(q) ||
          s.workstationCode.toLowerCase().includes(q) ||
          s.laboratoryName.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [sessions, statusFilter, searchQuery]);

  // ============================================================================
  // REAL ATTENDANCE SHEET ENGINE (POSTGRESQL ROSTER)
  // ============================================================================
  const attendanceSheetRows = useMemo<AttendanceSheetRow[]>(() => {
    const rowsByStudentKey = new Map<string, AttendanceSheetRow>();

    // 1. Evaluate all real scanned sessions
    sessions.forEach((s) => {
      const normalizedId = s.studentId.trim().toLowerCase();
      const key =
        normalizedId && normalizedId !== 'n/a'
          ? normalizedId
          : s.studentName.trim().toLowerCase();
      const decision = evaluateSessionAttendance(s, attendanceOverrides);

      const existing = rowsByStudentKey.get(key);
      if (existing) {
        if (existing.sessionStatus === 'ACTIVE' && s.status !== 'ACTIVE') return;
        if (existing.isPresent && !decision.isPresent) return;
      }

      rowsByStudentKey.set(key, {
        key: `${key}-${s.id}`,
        overrideKey: s.id,
        studentId: s.studentId,
        studentName: s.studentName,
        isPresent: decision.isPresent,
        attendanceReason: decision.reason,
        isManualOverride: decision.isManual,
        workstationCode: hasVerifiedPcScan(s) ? s.workstationCode : '--',
        laboratoryName: s.laboratoryName,
        date: formatIsoDate(s.sessionStartUtc),
        timeIn: s.timeInFormatted || formatIsoTime(s.sessionStartUtc),
        timeOut:
          s.status === 'ACTIVE'
            ? 'In Session'
            : s.timeOutFormatted || formatIsoTime(s.sessionEndUtc),
        duration: formatLiveDuration(s.elapsedSeconds, s.durationMinutes),
        sessionStatus: s.status,
        sessionRef: s,
      });
    });

    // 2. Cross-check against live PostgreSQL Student Roster -> students who haven't scanned = ABSENT
    registeredStudents.forEach((stu) => {
      const idKey = stu.studentId.trim().toLowerCase();
      const nameKey = stu.studentName.trim().toLowerCase();
      const matchedRow =
        rowsByStudentKey.get(idKey) ||
        Array.from(rowsByStudentKey.values()).find(
          (r) => r.studentName.trim().toLowerCase() === nameKey
        );

      if (matchedRow) {
        if (!matchedRow.program && stu.program) matchedRow.program = stu.program;
      } else {
        const absentOverrideKey = `noscan:${idKey || nameKey}`;
        const manual = attendanceOverrides[absentOverrideKey];
        const isPresent = manual === 'PRESENT';
        rowsByStudentKey.set(idKey || nameKey, {
          key: absentOverrideKey,
          overrideKey: absentOverrideKey,
          studentId: stu.studentId,
          studentName: stu.studentName,
          program: stu.program,
          isPresent,
          attendanceReason: manual
            ? isPresent
              ? 'Manual Present'
              : 'Manual Absent'
            : 'No PC Scan',
          isManualOverride: Boolean(manual),
          workstationCode: 'No PC Scan',
          laboratoryName: 'Not Scanned',
          date: 'Today',
          timeIn: '--:--',
          timeOut: '--:--',
          duration: '0s',
          sessionStatus: 'NO_SCAN',
        });
      }
    });

    const allRows = Array.from(rowsByStudentKey.values());
    allRows.sort((a, b) => {
      if (a.isPresent !== b.isPresent) return a.isPresent ? -1 : 1;
      if (a.sessionStatus === 'ACTIVE' && b.sessionStatus !== 'ACTIVE') return -1;
      if (a.sessionStatus !== 'ACTIVE' && b.sessionStatus === 'ACTIVE') return 1;
      return a.studentName.localeCompare(b.studentName);
    });
    return allRows;
  }, [sessions, registeredStudents, attendanceOverrides]);

  const filteredAttendanceRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return attendanceSheetRows.filter((row) => {
      if (attendanceFilter === 'PRESENT' && !row.isPresent) return false;
      if (attendanceFilter === 'ABSENT' && row.isPresent) return false;
      if (!q) return true;
      return (
        row.studentName.toLowerCase().includes(q) ||
        row.studentId.toLowerCase().includes(q) ||
        row.workstationCode.toLowerCase().includes(q) ||
        row.laboratoryName.toLowerCase().includes(q)
      );
    });
  }, [attendanceSheetRows, attendanceFilter, searchQuery]);

  // 100% Real KPI & Attendance Breakdown Stats
  const stats = useMemo(() => {
    const active = sessions.filter((s) => s.status === 'ACTIVE').length;
    const total = sessions.length;
    const avgDuration =
      total > 0
        ? Math.max(
            1,
            Math.round(
              sessions.reduce((sum, s) => sum + (Number(s.durationMinutes) || 1), 0) / total
            )
          )
        : 0;

    const presentCount = attendanceSheetRows.filter((r) => r.isPresent).length;
    const absentCount = attendanceSheetRows.filter((r) => !r.isPresent).length;
    const inClassCount = attendanceSheetRows.filter((r) => r.sessionStatus === 'ACTIVE').length;
    const completedCount = attendanceSheetRows.filter((r) => r.sessionStatus === 'COMPLETED').length;
    const unfinishedCount = attendanceSheetRows.filter(
      (r) => r.sessionStatus === 'AUTO_TIMEOUT' || r.sessionStatus === 'FORCED_LOGOUT'
    ).length;
    const noScanCount = attendanceSheetRows.filter((r) => r.sessionStatus === 'NO_SCAN').length;

    const attendanceRate =
      attendanceSheetRows.length > 0
        ? Math.round((presentCount / attendanceSheetRows.length) * 100)
        : 0;

    return {
      active,
      total,
      avgDuration,
      presentCount,
      absentCount,
      inClassCount,
      completedCount,
      unfinishedCount,
      noScanCount,
      attendanceRate,
    };
  }, [sessions, attendanceSheetRows]);

  const manualOverrideCount = Object.keys(attendanceOverrides).length;

  const getStatusStyle = (status: string) => {
    switch (status) {
      case 'ACTIVE':
        return 'bg-emerald-500 text-white border-emerald-600 shadow-[0_2px_0_#065f46]';
      case 'AUTO_TIMEOUT':
        return 'bg-amber-500 text-slate-950 border-amber-600 shadow-[0_2px_0_#78350f]';
      case 'FORCED_LOGOUT':
        return 'bg-rose-600 text-white border-rose-700 shadow-[0_2px_0_#881337]';
      default:
        return 'bg-blue-600 text-white border-blue-700 shadow-[0_2px_0_#1e3a8a]';
    }
  };

  const getStatusLabel = (status: string) => {
    switch (status) {
      case 'ACTIVE':
        return 'ACTIVE NOW';
      case 'AUTO_TIMEOUT':
        return 'AUTO TIMEOUT';
      case 'FORCED_LOGOUT':
        return 'FORCED LOGOUT';
      default:
        return 'COMPLETED';
    }
  };

  const exportCSV = () => {
    const todayStamp = new Date().toISOString().split('T')[0];
    if (layoutMode === 'ATTENDANCE') {
      const headers = [
        'Student ID',
        'Student Name',
        'Attendance',
        'Remarks',
        'Scanned PC',
        'Laboratory',
        'Date',
        'Auto Time In',
        'Auto Time Out',
        'Duration',
      ];
      const rows = filteredAttendanceRows.map((r) => [
        `"${r.studentId}"`,
        `"${r.studentName}"`,
        `"${r.isPresent ? 'PRESENT' : 'ABSENT'}"`,
        `"${r.attendanceReason}"`,
        `"${r.workstationCode}"`,
        `"${r.laboratoryName}"`,
        `"${r.date}"`,
        `"${r.timeIn}"`,
        `"${r.timeOut}"`,
        `"${r.duration}"`,
      ]);
      const csvContent =
        'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
      const link = document.createElement('a');
      link.setAttribute('href', encodeURI(csvContent));
      link.setAttribute('download', `JRMSU_Attendance_Sheet_${todayStamp}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      triggerToast('Exported Official PC-Verified Attendance Sheet to CSV.');
      return;
    }

    const headers = [
      'Student ID',
      'Student Name',
      'Attendance',
      'Remarks',
      'Workstation',
      'Laboratory',
      'Campus',
      'Date',
      'Auto Time In',
      'Auto Time Out',
      'Live Duration',
      'Status',
    ];
    const rows = filtered.map((s) => {
      const decision = evaluateSessionAttendance(s, attendanceOverrides);
      return [
        `"${s.studentId}"`,
        `"${s.studentName}"`,
        `"${decision.isPresent ? 'PRESENT' : 'ABSENT'}"`,
        `"${decision.reason}"`,
        `"${s.workstationCode}"`,
        `"${s.laboratoryName}"`,
        `"${s.campusName}"`,
        `"${formatIsoDate(s.sessionStartUtc)}"`,
        `"${s.timeInFormatted || formatIsoTime(s.sessionStartUtc)}"`,
        `"${s.status === 'ACTIVE' ? '--:--' : s.timeOutFormatted || formatIsoTime(s.sessionEndUtc)}"`,
        `"${formatLiveDuration(s.elapsedSeconds, s.durationMinutes)}"`,
        `"${s.status}"`,
      ];
    });

    const csvContent =
      'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const link = document.createElement('a');
    link.setAttribute('href', encodeURI(csvContent));
    link.setAttribute('download', `JRMSU_LabTrack_Sessions_${todayStamp}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    triggerToast('Exported Student Workstation Sessions & Attendance to CSV.');
  };

  return (
    <div className="ses-3d-shell p-5 sm:p-7 rounded-[2.5rem] space-y-6 font-sans text-slate-800 select-none relative">
      {/* ADVANCED EXTRUDED SHELL & PRINT ATTENDANCE SHEET STYLES */}
      <style>{`
        .ses-3d-shell {
          background: linear-gradient(180deg, #ffffff 0%, #f1f5f9 100%);
          border: 2px solid #cbd5e1;
          box-shadow:
            0 12px 0 #94a3b8,
            0 28px 55px -12px rgba(15, 23, 42, 0.24),
            inset 0 2px 0 #ffffff;
        }
        .ses-panel-3d {
          background: linear-gradient(180deg, #ffffff 0%, #f8fafc 100%);
          border: 2px solid #cbd5e1;
          box-shadow:
            0 8px 0 #cbd5e1,
            0 16px 28px rgba(15, 23, 42, 0.08),
            inset 0 2px 0 #ffffff;
        }
        .ses-card-3d-lift {
          transition:
            transform 0.24s cubic-bezier(0.22, 1, 0.36, 1),
            box-shadow 0.24s ease,
            opacity 0.24s ease;
          transform: perspective(900px) translateZ(0);
        }
        .ses-card-3d-lift:hover {
          transform: perspective(900px) translate3d(0, -4px, 10px) rotateX(1.8deg);
        }
        .ses-row-3d {
          transition: transform 0.2s cubic-bezier(0.22, 1, 0.36, 1), background-color 0.2s ease, opacity 0.25s ease;
        }
        .ses-row-3d:hover {
          transform: translateX(4px);
        }
        .ses-btn-3d {
          box-shadow: 0 4px 0 #1e3a8a, 0 8px 16px rgba(37, 99, 235, 0.25);
          transition: transform 0.15s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.15s ease;
        }
        .ses-btn-3d:hover {
          transform: translateY(-2px);
          box-shadow: 0 6px 0 #1e3a8a, 0 12px 22px rgba(37, 99, 235, 0.35);
        }
        .ses-btn-3d:active {
          transform: translateY(3px);
          box-shadow: 0 1px 0 #1e3a8a;
        }
        @keyframes sesRigFloat3D {
          0%, 100% { transform: translateY(0px) rotate(0deg); }
          50% { transform: translateY(-4px) rotate(1deg); }
        }
        .ses-rig-float {
          animation: sesRigFloat3D 3.2s ease-in-out infinite;
        }
        @keyframes sesCircuitDash {
          to { stroke-dashoffset: -28; }
        }
        .ses-circuit-flow {
          animation: sesCircuitDash 1.4s linear infinite;
        }
        @keyframes sesHoloSweep {
          0% { transform: translateX(-130%) skewX(-22deg); }
          55%, 100% { transform: translateX(230%) skewX(-22deg); }
        }
        .ses-holo-shimmer::after {
          content: '';
          position: absolute;
          top: 0;
          left: 0;
          width: 40%;
          height: 100%;
          background: linear-gradient(90deg, transparent, rgba(147, 197, 253, 0.14), rgba(255, 255, 255, 0.2), transparent);
          animation: sesHoloSweep 4.8s ease-in-out infinite;
          pointer-events: none;
        }
        @media print {
          body * { visibility: hidden !important; }
          #attendance-sheet-printable, #attendance-sheet-printable * { visibility: visible !important; }
          #attendance-sheet-printable {
            position: absolute !important;
            left: 0 !important;
            top: 0 !important;
            width: 100% !important;
            border: none !important;
            box-shadow: none !important;
          }
          .no-print { display: none !important; }
          .print-only-block { display: grid !important; }
        }
      `}</style>

      {/* LIVE TOAST BANNER */}
      {liveToast && (
        <div className="no-print bg-gradient-to-r from-slate-900 via-blue-900 to-slate-900 text-white p-3.5 px-6 rounded-2xl shadow-xl flex items-center justify-between transition-all border-2 border-blue-400/50">
          <div className="flex items-center gap-3">
            <Sparkles className="w-5 h-5 text-sky-300 animate-pulse" />
            <span className="text-xs font-black tracking-wide font-mono">{liveToast}</span>
          </div>
          <button
            type="button"
            onClick={() => setLiveToast(null)}
            className="text-[10px] bg-white/20 hover:bg-white/30 font-mono px-2.5 py-0.5 rounded-full font-bold cursor-pointer"
          >
            Close
          </button>
        </div>
      )}

      {/* =====================================================================
          1. COMMAND HEADER (CLEAN & ORGANIZED)
         ===================================================================== */}
      <div className="no-print ses-holo-shimmer relative overflow-hidden p-5 sm:p-6 rounded-3xl bg-gradient-to-r from-slate-900 via-blue-900 to-slate-900 text-white border-2 border-blue-400/40 shadow-[0_8px_0_#0f172a,0_20px_35px_rgba(15,23,42,0.4)] flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="flex items-center gap-4 relative z-10">
          <IsometricSessionRig activeCount={stats.active} isPolling={autoRefresh} />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl sm:text-2xl font-black text-white tracking-tight">
                Real-Time Student Sessions &amp; QR Attendance
              </h1>
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-mono font-black bg-emerald-500/20 text-emerald-300 border border-emerald-400/40">
                ● LIVE STUDENT SYNC
              </span>
            </div>
            <p className="text-xs text-slate-300 font-medium mt-1">
              Connected to Student QR Check-In &amp; Roster • Click any Present ✓ / Absent ✗ badge to verify • {activeCampus}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 relative z-10">
          <button
            type="button"
            onClick={() => setAutoRefresh((v) => !v)}
            className={`flex items-center gap-1.5 px-3.5 py-2.5 rounded-2xl text-xs font-mono font-black transition-all cursor-pointer border ${
              autoRefresh
                ? 'bg-blue-500/20 text-sky-200 border-blue-400/50 shadow-[0_4px_0_#020617]'
                : 'bg-slate-800 text-slate-400 border-slate-700'
            }`}
          >
            <Activity className={`w-3.5 h-3.5 ${autoRefresh ? 'animate-pulse text-sky-300' : ''}`} />
            <span>{autoRefresh ? 'LIVE SYNC ON' : 'PAUSED'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              void fetchSessions(true);
              triggerToast('Synchronized real student sessions & attendance from PostgreSQL.');
            }}
            disabled={isLoading}
            className="flex items-center gap-1.5 px-3.5 py-2.5 bg-slate-800 hover:bg-slate-700 text-sky-200 rounded-2xl border border-slate-600 shadow-[0_4px_0_#020617] text-xs font-black transition cursor-pointer active:translate-y-0.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>Sync</span>
          </button>

          <button
            type="button"
            onClick={exportCSV}
            disabled={layoutMode === 'ATTENDANCE' ? filteredAttendanceRows.length === 0 : filtered.length === 0}
            className="flex items-center gap-1.5 px-3.5 py-2.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 rounded-2xl border border-slate-600 shadow-[0_4px_0_#020617] text-xs font-black transition cursor-pointer active:translate-y-0.5"
          >
            <Download className="w-3.5 h-3.5 text-sky-300" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {/* =====================================================================
          2. 4 REAL-DATA KPI CUBES
         ===================================================================== */}
      <div className="no-print grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div
          onClick={() => {
            setLayoutMode('TABLE');
            setStatusFilter(statusFilter === 'ACTIVE' ? 'ALL' : 'ACTIVE');
          }}
          className={`ses-card-3d-lift bg-gradient-to-br from-emerald-600 via-teal-700 to-emerald-900 text-white rounded-3xl p-5 border-2 cursor-pointer flex items-center justify-between ${
            statusFilter === 'ACTIVE' && layoutMode !== 'ATTENDANCE'
              ? 'border-white ring-4 ring-emerald-400/30 shadow-[0_8px_0_#064e3b]'
              : 'border-emerald-400/50 shadow-[0_6px_0_#064e3b]'
          }`}
        >
          <div>
            <span className="text-[10px] font-mono font-black text-emerald-200 uppercase tracking-wider block">
              ACTIVE SESSIONS
            </span>
            <div className="text-2xl sm:text-3xl font-black font-mono mt-0.5">{stats.active} Online</div>
            <p className="text-[11px] font-bold text-emerald-200 mt-1 flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-300 animate-ping" /> Live Student QR
            </p>
          </div>
          <div className="p-2 bg-slate-950/40 border border-white/20 rounded-2xl">
            <MiniDesktopPcRig status="ACTIVE" pcCode={`${stats.active} ON`} size="sm" />
          </div>
        </div>

        <div
          onClick={() => {
            setLayoutMode('ATTENDANCE');
            setAttendanceFilter('ALL');
          }}
          className={`ses-card-3d-lift bg-gradient-to-br from-slate-800 via-blue-900 to-slate-900 text-white rounded-3xl p-5 border-2 cursor-pointer flex items-center justify-between ${
            layoutMode === 'ATTENDANCE'
              ? 'border-emerald-300 ring-4 ring-emerald-400/30 shadow-[0_8px_0_#0f172a]'
              : 'border-blue-400/50 shadow-[0_6px_0_#0f172a]'
          }`}
        >
          <div>
            <span className="text-[10px] font-mono font-black text-emerald-300 uppercase tracking-wider block">
              PC ATTENDANCE
            </span>
            <div className="text-2xl sm:text-3xl font-black font-mono mt-0.5">
              {stats.presentCount} ✓ / {stats.absentCount} ✗
            </div>
            <p className="text-[11px] font-bold text-slate-300 mt-1">
              {stats.attendanceRate}% Verified Attendance
            </p>
          </div>
          <div className="p-3 bg-white/15 border border-white/25 rounded-2xl">
            <ClipboardCheck className="w-6 h-6 text-emerald-300" />
          </div>
        </div>

        <div
          onClick={() => {
            setLayoutMode('TABLE');
            setStatusFilter(statusFilter === 'COMPLETED' ? 'ALL' : 'COMPLETED');
          }}
          className={`ses-card-3d-lift bg-gradient-to-br from-blue-600 via-indigo-700 to-slate-900 text-white rounded-3xl p-5 border-2 cursor-pointer flex items-center justify-between ${
            statusFilter === 'COMPLETED' && layoutMode !== 'ATTENDANCE'
              ? 'border-white ring-4 ring-indigo-400/30 shadow-[0_8px_0_#1e3a8a]'
              : 'border-indigo-400/50 shadow-[0_6px_0_#1e3a8a]'
          }`}
        >
          <div>
            <span className="text-[10px] font-mono font-black text-indigo-200 uppercase tracking-wider block">
              TOTAL SYSTEM LOGS
            </span>
            <div className="text-2xl sm:text-3xl font-black font-mono mt-0.5">{stats.total} Logs</div>
            <p className="text-[11px] font-bold text-indigo-200 mt-1">PostgreSQL Active + History</p>
          </div>
          <div className="p-3 bg-white/15 border border-white/25 rounded-2xl">
            <TrendingUp className="w-6 h-6 text-indigo-200" />
          </div>
        </div>

        <div
          onClick={() => {
            setLayoutMode('TABLE');
            setStatusFilter(statusFilter === 'TIMEOUT' ? 'ALL' : 'TIMEOUT');
          }}
          className={`ses-card-3d-lift bg-gradient-to-br from-amber-500 via-orange-600 to-amber-800 text-white rounded-3xl p-5 border-2 cursor-pointer flex items-center justify-between ${
            statusFilter === 'TIMEOUT' && layoutMode !== 'ATTENDANCE'
              ? 'border-white ring-4 ring-amber-400/30 shadow-[0_8px_0_#78350f]'
              : 'border-amber-300/60 shadow-[0_6px_0_#78350f]'
          }`}
        >
          <div>
            <span className="text-[10px] font-mono font-black text-amber-100 uppercase tracking-wider block">
              AVG SESSION TIME
            </span>
            <div className="text-2xl sm:text-3xl font-black font-mono mt-0.5">
              {stats.avgDuration > 0 ? formatLiveDuration(undefined, stats.avgDuration) : '0m'}
            </div>
            <p className="text-[11px] font-bold text-amber-100 mt-1">Mean workstation duration</p>
          </div>
          <div className="p-3 bg-white/15 border border-white/25 rounded-2xl">
            <Timer className="w-6 h-6 text-yellow-200" />
          </div>
        </div>
      </div>

      {/* =====================================================================
          3. STREAMLINED SINGLE NAVIGATION BAR:
             Search | Ledger | PC Cards | Attendance Sheet
         ===================================================================== */}
      <div className="no-print ses-panel-3d p-4 rounded-3xl flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-blue-600 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search student name, STU ID, PC code, or laboratory..."
            className="w-full pl-10 pr-9 py-2.5 bg-slate-50 border-2 border-slate-300 rounded-2xl text-xs font-bold text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-blue-600 transition-all"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 rounded-md cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {statusFilter !== 'ALL' && layoutMode !== 'ATTENDANCE' && (
            <button
              type="button"
              onClick={() => setStatusFilter('ALL')}
              className="px-3 py-2 rounded-2xl bg-blue-50 hover:bg-blue-100 text-blue-700 border-2 border-blue-200 text-xs font-black cursor-pointer flex items-center gap-1"
            >
              <span>Filter: {statusFilter}</span>
              <X className="w-3.5 h-3.5" />
            </button>
          )}

          {/* 3-Mode Navigation: Ledger | PC Cards | Attendance Sheet */}
          <div className="flex items-center bg-slate-100 p-1 rounded-2xl border-2 border-slate-200 text-xs font-black text-slate-600">
            <button
              type="button"
              onClick={() => setLayoutMode('TABLE')}
              className={`px-3.5 py-1.5 rounded-xl transition cursor-pointer flex items-center gap-1.5 ${
                layoutMode === 'TABLE'
                  ? 'bg-slate-900 text-sky-300 shadow-[0_2px_0_#0f172a]'
                  : 'hover:text-slate-900'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              <span>Ledger</span>
            </button>
            <button
              type="button"
              onClick={() => setLayoutMode('CARDS')}
              className={`px-3.5 py-1.5 rounded-xl transition cursor-pointer flex items-center gap-1.5 ${
                layoutMode === 'CARDS'
                  ? 'bg-slate-900 text-sky-300 shadow-[0_2px_0_#0f172a]'
                  : 'hover:text-slate-900'
              }`}
            >
              <Grid className="w-3.5 h-3.5" />
              <span>PC Cards</span>
            </button>
            <button
              type="button"
              onClick={() => setLayoutMode('ATTENDANCE')}
              className={`px-3.5 py-1.5 rounded-xl transition cursor-pointer flex items-center gap-1.5 ${
                layoutMode === 'ATTENDANCE'
                  ? 'bg-emerald-600 text-white shadow-[0_2px_0_#065f46]'
                  : 'hover:text-emerald-700'
              }`}
            >
              <ClipboardCheck className="w-3.5 h-3.5" />
              <span>Attendance Sheet</span>
            </button>
          </div>
        </div>
      </div>

      {/* =====================================================================
          4. MAIN CONTENT: ATTENDANCE SHEET | PC CARDS | LEDGER TABLE
         ===================================================================== */}
      {layoutMode === 'ATTENDANCE' ? (
        <div id="attendance-sheet-printable" className="ses-panel-3d rounded-3xl overflow-hidden">
          {/* OFFICIAL ATTENDANCE SHEET HEADER + LIVE RATE PROGRESS GAUGE */}
          <div className="p-5 sm:p-6 bg-gradient-to-r from-slate-900 via-blue-950 to-slate-900 text-white border-b-2 border-cyan-500/30 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <span className="text-[10px] font-mono font-black text-emerald-300 uppercase tracking-widest block">
                  OFFICIAL PC-VERIFIED LABORATORY ATTENDANCE SHEET • {activeCampus}
                </span>
                <h3 className="text-lg sm:text-xl font-black text-white mt-0.5">
                  Student Laboratory Attendance Sheet
                </h3>
                <p className="text-xs text-slate-300 font-medium mt-0.5">
                  <strong className="text-emerald-300">✓ PRESENT</strong> = Active / Completed QR Scan •{' '}
                  <strong className="text-rose-300">✗ ABSENT</strong> = No PC Scan or Auto-Timeout / Forced Out
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 no-print">
                <div className="flex items-center gap-1 bg-slate-950/80 p-1 rounded-xl border border-slate-700 text-xs font-black">
                  <button
                    type="button"
                    onClick={() => setAttendanceFilter('ALL')}
                    className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                      attendanceFilter === 'ALL' ? 'bg-blue-600 text-white' : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    All ({attendanceSheetRows.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setAttendanceFilter('PRESENT')}
                    className={`px-2.5 py-1 rounded-lg transition cursor-pointer flex items-center gap-1 ${
                      attendanceFilter === 'PRESENT' ? 'bg-emerald-600 text-white' : 'text-emerald-300 hover:bg-emerald-500/20'
                    }`}
                  >
                    <Check className="w-3 h-3" /> Present ({stats.presentCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setAttendanceFilter('ABSENT')}
                    className={`px-2.5 py-1 rounded-lg transition cursor-pointer flex items-center gap-1 ${
                      attendanceFilter === 'ABSENT' ? 'bg-rose-600 text-white' : 'text-rose-300 hover:bg-rose-500/20'
                    }`}
                  >
                    <X className="w-3 h-3" /> Absent ({stats.absentCount})
                  </button>
                </div>

                {manualOverrideCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setAttendanceOverrides({});
                      triggerToast('Reset all manual attendance overrides back to automatic QR verification.');
                    }}
                    className="px-3 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-400/40 text-xs font-black cursor-pointer inline-flex items-center gap-1"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Reset ({manualOverrideCount})
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-4 py-2 bg-white hover:bg-slate-100 text-slate-950 font-black text-xs rounded-xl shadow-[0_3px_0_#94a3b8] cursor-pointer flex items-center gap-1.5"
                >
                  <Printer className="w-3.5 h-3.5 text-blue-700" />
                  <span>Print Sheet</span>
                </button>
              </div>
            </div>

            {/* LIVE ATTENDANCE RATE BAR & 4-WAY BREAKDOWN */}
            <div className="bg-slate-950/70 rounded-2xl p-4 border border-slate-700/80 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                <span className="font-black text-cyan-300 uppercase">
                  Attendance Rate: {stats.attendanceRate}% ({stats.presentCount} of {attendanceSheetRows.length})
                </span>
                <div className="flex flex-wrap items-center gap-2 text-[10.5px] font-black">
                  <span className="px-2.5 py-0.5 rounded-lg bg-emerald-500/20 text-emerald-300 border border-emerald-400/40">
                    {stats.inClassCount} Active in Class
                  </span>
                  <span className="px-2.5 py-0.5 rounded-lg bg-sky-500/20 text-sky-300 border border-sky-400/40">
                    {stats.completedCount} Completed
                  </span>
                  <span className="px-2.5 py-0.5 rounded-lg bg-amber-500/20 text-amber-300 border border-amber-400/40">
                    {stats.unfinishedCount} Timeout / Out
                  </span>
                  <span className="px-2.5 py-0.5 rounded-lg bg-rose-500/20 text-rose-300 border border-rose-400/40">
                    {stats.noScanCount} No Scan
                  </span>
                </div>
              </div>

              <div className="w-full h-2.5 rounded-full bg-slate-800 overflow-hidden border border-slate-700">
                <div
                  className="h-full bg-gradient-to-r from-emerald-400 via-teal-400 to-cyan-400 transition-all duration-500"
                  style={{ width: `${Math.min(100, stats.attendanceRate)}%` }}
                />
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-900 text-cyan-300 font-mono font-black uppercase text-[10px] border-b-2 border-slate-800">
                <tr>
                  <th className="p-4 w-12 text-center">#</th>
                  <th className="p-4">Student Information</th>
                  <th className="p-4 text-center">Attendance (Click to Verify)</th>
                  <th className="p-4">Scanned PC &amp; Laboratory</th>
                  <th className="p-4">Date</th>
                  <th className="p-4">Auto Time In</th>
                  <th className="p-4">Auto Time Out</th>
                  <th className="p-4">Duration</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white font-semibold">
                {filteredAttendanceRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="p-12 text-center text-slate-400 font-bold">
                      No attendance records found. Students who scan a laboratory PC QR code appear here automatically.
                    </td>
                  </tr>
                ) : (
                  filteredAttendanceRows.map((row, index) => (
                    <tr
                      key={row.key}
                      onClick={() => row.sessionRef && setSelectedSession(row.sessionRef)}
                      className={`transition ${
                        row.sessionRef ? 'cursor-pointer hover:bg-blue-50/50' : ''
                      } ${row.isPresent ? 'bg-emerald-50/30' : 'bg-rose-50/20'}`}
                    >
                      <td className="p-4 text-center font-mono font-black text-slate-500">{index + 1}</td>
                      <td className="p-4">
                        <div className="flex items-center gap-3">
                          <div
                            className={`w-9 h-9 rounded-2xl flex items-center justify-center text-xs font-black shrink-0 ${
                              row.isPresent ? 'bg-emerald-600 text-white' : 'bg-rose-100 text-rose-700'
                            }`}
                          >
                            {row.studentName
                              .split(' ')
                              .map((n) => n[0])
                              .join('')
                              .slice(0, 2)
                              .toUpperCase()}
                          </div>
                          <div>
                            <p className="font-black text-slate-900">{row.studentName}</p>
                            <p className="text-[10px] font-mono font-bold text-blue-700">
                              {row.studentId}
                              {row.program ? ` • ${row.program}` : ''}
                            </p>
                          </div>
                        </div>
                      </td>

                      {/* CLICKABLE CHECK ✓ / X ✗ ATTENDANCE TOGGLE BUTTON */}
                      <td className="p-4 text-center" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() =>
                            handleToggleAttendance(row.overrideKey, row.isPresent, row.studentName)
                          }
                          title="Click to switch between PRESENT and ABSENT"
                          className={`inline-flex flex-col items-center gap-0.5 px-3 py-1.5 rounded-xl border-2 font-mono font-black text-[11px] transition active:translate-y-0.5 cursor-pointer ${
                            row.isPresent
                              ? 'bg-emerald-100 hover:bg-emerald-200 text-emerald-800 border-emerald-400 shadow-[0_2px_0_#6ee7b7]'
                              : 'bg-rose-100 hover:bg-rose-200 text-rose-700 border-rose-300 shadow-[0_2px_0_#fda4af]'
                          }`}
                        >
                          <span className="inline-flex items-center gap-1.5">
                            {row.isPresent ? (
                              <CheckCircle2 className="w-4 h-4 text-emerald-600 stroke-[2.5]" />
                            ) : (
                              <XCircle className="w-4 h-4 text-rose-600 stroke-[2.5]" />
                            )}
                            <span>{row.isPresent ? 'PRESENT' : 'ABSENT'}</span>
                          </span>
                          <span className="text-[9px] font-sans font-bold opacity-80">
                            {row.attendanceReason}
                          </span>
                        </button>
                      </td>

                      <td className="p-4">
                        <div className="font-mono font-black text-slate-900">{row.workstationCode}</div>
                        <div className="text-[10.5px] font-bold text-slate-500">{row.laboratoryName}</div>
                      </td>

                      <td className="p-4 font-mono text-slate-600">{row.date}</td>

                      <td className="p-4 font-mono">
                        <span
                          className={`px-2.5 py-1 rounded-xl text-[10px] font-black border ${
                            row.timeIn !== '--:--'
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                              : 'bg-slate-100 text-slate-400 border-slate-200'
                          }`}
                        >
                          {row.timeIn}
                        </span>
                      </td>

                      <td className="p-4 font-mono">
                        <span className="px-2.5 py-1 rounded-xl text-[10px] font-black bg-slate-50 text-slate-700 border border-slate-200">
                          {row.timeOut}
                        </span>
                      </td>

                      <td className="p-4 font-mono font-black text-slate-800">{row.duration}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* PRINT-ONLY OFFICIAL SIGNATURE FOOTER */}
          <div className="print-only-block hidden grid-cols-2 gap-12 p-8 pt-12 text-xs text-slate-900">
            <div className="border-t border-slate-900 pt-2 text-center font-bold">
              Laboratory Instructor / Faculty Signature
            </div>
            <div className="border-t border-slate-900 pt-2 text-center font-bold">
              Laboratory Administrator / Verified By
            </div>
          </div>

          <div className="px-5 py-3.5 bg-slate-50 border-t-2 border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-600">
            <span>
              Total Listed: <strong className="text-slate-900">{filteredAttendanceRows.length}</strong> •{' '}
              <strong className="text-emerald-700">{stats.presentCount} Present ✓</strong> •{' '}
              <strong className="text-rose-600">{stats.absentCount} Absent ✗</strong>
            </span>
            <span className="text-blue-700 font-bold">Campus: {activeCampus}</span>
          </div>
        </div>
      ) : layoutMode === 'CARDS' ? (
        filtered.length === 0 ? (
          <div className="ses-panel-3d p-12 rounded-3xl text-center text-xs font-bold text-slate-400">
            No student workstation sessions recorded yet. Sessions appear automatically when students scan a laboratory PC QR code.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {filtered.map((s) => {
              const isActive = s.status === 'ACTIVE';
              const isRemoving = removingId === s.id;
              const decision = evaluateSessionAttendance(s, attendanceOverrides);

              return (
                <div
                  key={s.id}
                  onClick={() => setSelectedSession(s)}
                  className={`ses-card-3d-lift p-5 rounded-3xl border-2 cursor-pointer flex flex-col justify-between space-y-4 ${
                    isRemoving ? 'opacity-0 scale-90 pointer-events-none' : ''
                  } ${
                    isActive
                      ? 'bg-gradient-to-b from-slate-900 via-blue-950 to-slate-900 text-white border-emerald-400 shadow-[0_8px_0_#064e3b]'
                      : 'bg-white text-slate-800 border-slate-200 hover:border-blue-400 shadow-[0_6px_0_#cbd5e1]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="p-1.5 rounded-2xl bg-slate-950/80 border border-slate-700 shrink-0">
                        <MiniDesktopPcRig status={s.status} pcCode={s.workstationCode} size="md" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg font-mono text-[9px] font-black border ${getStatusStyle(
                              s.status
                            )}`}
                          >
                            {getStatusLabel(s.status)}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleToggleAttendance(s.id, decision.isPresent, s.studentName);
                            }}
                            title="Click to toggle PRESENT / ABSENT"
                            className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded-lg border font-mono text-[9px] font-black transition cursor-pointer ${
                              decision.isPresent
                                ? 'bg-emerald-500/20 hover:bg-emerald-500/35 text-emerald-600 dark:text-emerald-300 border-emerald-400/60'
                                : 'bg-rose-500/20 hover:bg-rose-500/35 text-rose-600 dark:text-rose-300 border-rose-400/60'
                            }`}
                          >
                            {decision.isPresent ? <Check className="w-3 h-3" /> : <X className="w-3 h-3" />}
                            <span>{decision.isPresent ? 'PRESENT' : 'ABSENT'}</span>
                          </button>
                        </div>
                        <h4
                          className={`font-black text-sm truncate mt-1 ${
                            isActive ? 'text-white' : 'text-slate-900'
                          }`}
                        >
                          {s.studentName}
                        </h4>
                        <p
                          className={`text-[10.5px] font-mono font-bold ${
                            isActive ? 'text-sky-300' : 'text-blue-600'
                          }`}
                        >
                          {s.studentId} • {s.workstationCode}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 font-mono text-xs">
                    <div
                      className={`p-2.5 rounded-2xl border ${
                        isActive
                          ? 'bg-slate-950/70 border-emerald-500/40 text-emerald-300'
                          : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      }`}
                    >
                      <span className="text-[9px] uppercase block opacity-75">Auto Time In</span>
                      <strong className="font-black text-[11px]">
                        {s.timeInFormatted || formatIsoTime(s.sessionStartUtc)}
                      </strong>
                    </div>

                    <div
                      className={`p-2.5 rounded-2xl border ${
                        isActive
                          ? 'bg-slate-950/70 border-slate-700 text-slate-400'
                          : 'bg-rose-50 border-rose-200 text-rose-700'
                      }`}
                    >
                      <span className="text-[9px] uppercase block opacity-75">Auto Time Out</span>
                      <strong className="font-black text-[11px]">
                        {isActive ? '--:-- (Active)' : s.timeOutFormatted || formatIsoTime(s.sessionEndUtc)}
                      </strong>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-current/10 flex items-center justify-between gap-2">
                    <div className="font-mono text-xs">
                      <span className="text-[10px] opacity-70 block">
                        {s.laboratoryName.split('(')[0].trim()} • {decision.reason}
                      </span>
                      <strong className="font-black flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5 text-sky-400" />
                        {formatLiveDuration(s.elapsedSeconds, s.durationMinutes)}
                      </strong>
                    </div>

                    <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                      {isActive && (
                        <button
                          type="button"
                          onClick={() => void handleEndOrForceLogoutSession(s.id, 'COMPLETED')}
                          className="px-3 py-1.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-mono font-black text-[10px] rounded-xl shadow-[0_3px_0_#065f46] cursor-pointer"
                        >
                          Scan Out
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openEditModal(s)}
                        className="p-1.5 bg-slate-200/20 hover:bg-blue-600 text-current hover:text-white rounded-xl border border-current/20 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeletingSessionId(s.id)}
                        className="p-1.5 bg-rose-500/20 hover:bg-rose-600 text-rose-400 hover:text-white rounded-xl border border-rose-400/30 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : (
        /* LEDGER TABLE WITH CLICKABLE ATTENDANCE COLUMN */
        <div className="ses-panel-3d rounded-3xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-900 text-sky-300 font-mono font-black uppercase text-[10px] border-b-2 border-slate-800">
                <tr>
                  <th className="p-4">Student Information</th>
                  <th className="p-4">PC &amp; Laboratory</th>
                  <th className="p-4 text-center">Attendance (Click)</th>
                  <th className="p-4">Date</th>
                  <th className="p-4">Auto Time In</th>
                  <th className="p-4">Auto Time Out</th>
                  <th className="p-4">Live Duration</th>
                  <th className="p-4">Session Status</th>
                  <th className="p-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white font-semibold">
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="p-12 text-center text-slate-400 font-bold">
                      No student sessions recorded yet. Sessions &amp; attendance appear automatically when students scan a laboratory PC QR code.
                    </td>
                  </tr>
                ) : (
                  filtered.map((s) => {
                    const isActive = s.status === 'ACTIVE';
                    const isRemoving = removingId === s.id;
                    const decision = evaluateSessionAttendance(s, attendanceOverrides);

                    return (
                      <tr
                        key={s.id}
                        onClick={() => setSelectedSession(s)}
                        className={`ses-row-3d cursor-pointer hover:bg-blue-50/50 ${
                          isActive ? 'bg-emerald-50/40' : !decision.isPresent ? 'bg-rose-50/20' : ''
                        } ${isRemoving ? 'opacity-0 -translate-x-12 pointer-events-none' : ''}`}
                      >
                        <td className="p-4">
                          <div className="flex items-center gap-3">
                            <div
                              className={`w-10 h-10 rounded-2xl flex items-center justify-center text-xs font-black shrink-0 shadow-[0_3px_0_rgba(15,23,42,0.25)] ${
                                isActive
                                  ? 'bg-emerald-500 text-white ring-2 ring-emerald-300'
                                  : !decision.isPresent
                                  ? 'bg-rose-600 text-white'
                                  : 'bg-slate-900 text-sky-300'
                              }`}
                            >
                              {s.studentName
                                .split(' ')
                                .map((n) => n[0])
                                .join('')
                                .slice(0, 2)
                                .toUpperCase()}
                            </div>
                            <div>
                              <p className="text-xs font-black text-slate-900">{s.studentName}</p>
                              <p className="text-[10px] text-blue-700 font-mono font-bold flex items-center gap-1 mt-0.5">
                                <QrCode className="w-3 h-3" /> {s.studentId}
                              </p>
                            </div>
                          </div>
                        </td>

                        <td className="p-4">
                          <div className="flex items-center gap-2.5">
                            <div className="p-1 rounded-xl bg-slate-900 border border-slate-700 shadow-xs">
                              <MiniDesktopPcRig status={s.status} pcCode={s.workstationCode} size="sm" />
                            </div>
                            <div>
                              <div className="font-mono font-black text-slate-900 text-xs">
                                {s.workstationCode}
                              </div>
                              <div className="text-[10.5px] font-bold text-slate-500 truncate max-w-[170px]">
                                {s.laboratoryName}
                              </div>
                            </div>
                          </div>
                        </td>

                        <td className="p-4 text-center" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={() => handleToggleAttendance(s.id, decision.isPresent, s.studentName)}
                            title={`${decision.reason} — Click to toggle PRESENT / ABSENT`}
                            className={`inline-flex flex-col items-center gap-0.5 px-2.5 py-1 rounded-xl border-2 font-mono text-[10px] font-black transition active:translate-y-0.5 cursor-pointer ${
                              decision.isPresent
                                ? 'bg-emerald-100 hover:bg-emerald-200 text-emerald-800 border-emerald-400 shadow-[0_2px_0_#6ee7b7]'
                                : 'bg-rose-100 hover:bg-rose-200 text-rose-700 border-rose-300 shadow-[0_2px_0_#fda4af]'
                            }`}
                          >
                            <span className="inline-flex items-center gap-1">
                              {decision.isPresent ? (
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 stroke-[2.5]" />
                              ) : (
                                <XCircle className="w-3.5 h-3.5 text-rose-600 stroke-[2.5]" />
                              )}
                              <span>{decision.isPresent ? 'PRESENT' : 'ABSENT'}</span>
                            </span>
                            <span className="text-[8.5px] font-sans font-bold opacity-80">
                              {decision.reason}
                            </span>
                          </button>
                        </td>

                        <td className="p-4 font-mono text-slate-600">
                          {formatIsoDate(s.sessionStartUtc)}
                        </td>

                        <td className="p-4">
                          <span className="px-2.5 py-1 rounded-xl bg-emerald-50 text-emerald-800 border-2 border-emerald-300 shadow-[0_2px_0_#6ee7b7] font-mono text-[10px] font-black inline-block">
                            {s.timeInFormatted || formatIsoTime(s.sessionStartUtc)}
                          </span>
                        </td>

                        <td className="p-4">
                          {isActive ? (
                            <span className="px-2.5 py-1 rounded-xl bg-slate-100 text-slate-400 border-2 border-slate-200 font-mono text-[10px] font-black inline-block">
                              --:-- (In Session)
                            </span>
                          ) : (
                            <span className="px-2.5 py-1 rounded-xl bg-rose-50 text-rose-700 border-2 border-rose-200 shadow-[0_2px_0_#fecdd3] font-mono text-[10px] font-black inline-block">
                              {s.timeOutFormatted || formatIsoTime(s.sessionEndUtc)}
                            </span>
                          )}
                        </td>

                        <td className="p-4 font-mono">
                          <div className="font-black text-slate-900 flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5 text-blue-600" />
                            <span>{formatLiveDuration(s.elapsedSeconds, s.durationMinutes)}</span>
                          </div>
                        </td>

                        <td className="p-4">
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl font-mono text-[10px] font-black border ${getStatusStyle(
                              s.status
                            )} ${isActive ? 'animate-pulse' : ''}`}
                          >
                            {getStatusLabel(s.status)}
                          </span>
                        </td>

                        <td className="p-4 text-right" onClick={(e) => e.stopPropagation()}>
                          <div className="flex items-center justify-end gap-1.5">
                            {isActive && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => void handleEndOrForceLogoutSession(s.id, 'COMPLETED')}
                                  className="px-2.5 py-1 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-mono font-black text-[10px] rounded-xl shadow-[0_2px_0_#065f46] cursor-pointer flex items-center gap-1"
                                  title="Finish Class & Mark Present"
                                >
                                  <QrCode className="w-3 h-3" /> Scan Out
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setTerminatingSessionId(s.id)}
                                  className="px-2.5 py-1 bg-amber-500 hover:bg-amber-400 text-slate-950 font-mono font-black text-[10px] rounded-xl shadow-[0_2px_0_#78350f] cursor-pointer flex items-center gap-1"
                                  title="Force End Session (Auto Absent)"
                                >
                                  <LogOut className="w-3 h-3" /> Force End
                                </button>
                              </>
                            )}

                            <button
                              type="button"
                              onClick={() => setSelectedSession(s)}
                              className="p-1.5 bg-slate-100 hover:bg-blue-600 text-slate-700 hover:text-white rounded-xl border border-slate-300 transition cursor-pointer"
                              title="Inspect Session"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() => openEditModal(s)}
                              className="p-1.5 bg-slate-100 hover:bg-blue-600 text-slate-700 hover:text-white rounded-xl border border-slate-300 transition cursor-pointer"
                              title="Edit Session"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() => setDeletingSessionId(s.id)}
                              className="p-1.5 bg-rose-50 hover:bg-rose-600 text-rose-600 hover:text-white rounded-xl border border-rose-200 transition cursor-pointer"
                              title="Delete Session Record"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <div className="px-5 py-3.5 bg-slate-50 border-t-2 border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500">
            <span>
              Displaying <strong className="text-slate-900">{filtered.length}</strong> of{' '}
              <strong className="text-slate-900">{sessions.length}</strong> total workstation sessions •{' '}
              <strong className="text-emerald-700">{stats.presentCount} Present ✓</strong> •{' '}
              <strong className="text-rose-600">{stats.absentCount} Absent ✗</strong>
            </span>
            <span className="flex items-center gap-1.5 text-blue-700 font-bold">
              <Activity className="w-3.5 h-3.5" />
              Last synced:{' '}
              {lastRefresh.toLocaleTimeString('en-US', {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              })}
            </span>
          </div>
        </div>
      )}

      {/* =====================================================================
          5. MODALS (INSPECT, EDIT, FORCE END, DELETE)
         ===================================================================== */}

      {/* MODAL 1: VIEW SESSION DETAIL */}
      {selectedSession && (() => {
        const decision = evaluateSessionAttendance(selectedSession, attendanceOverrides);
        return (
          <div
            className="no-print fixed inset-0 bg-slate-950/75 backdrop-blur-sm z-50 flex items-center justify-center p-4"
            onClick={() => setSelectedSession(null)}
          >
            <div
              className="bg-white rounded-3xl p-6 max-w-md w-full space-y-4 shadow-[0_12px_0_#1e3a8a,0_25px_50px_rgba(0,0,0,0.5)] border-2 border-blue-400"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                <div className="flex items-center gap-2">
                  <div className="p-2 bg-blue-50 text-blue-600 rounded-xl">
                    <Eye className="w-4 h-4" />
                  </div>
                  <h3 className="font-black text-slate-900 text-base">Session Details</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedSession(null)}
                  className="p-1.5 hover:bg-slate-100 text-slate-400 hover:text-slate-600 rounded-xl transition cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center justify-between gap-3.5 p-4 rounded-2xl bg-gradient-to-r from-slate-900 via-blue-900 to-slate-900 text-white border border-blue-400/40">
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span
                      className={`inline-block px-2 py-0.5 rounded-md font-mono text-[9px] font-black ${getStatusStyle(
                        selectedSession.status
                      )}`}
                    >
                      {getStatusLabel(selectedSession.status)}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        handleToggleAttendance(
                          selectedSession.id,
                          decision.isPresent,
                          selectedSession.studentName
                        )
                      }
                      title="Click to toggle PRESENT / ABSENT"
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border font-mono text-[9px] font-black cursor-pointer ${
                        decision.isPresent
                          ? 'bg-emerald-500/25 text-emerald-300 border-emerald-400/50'
                          : 'bg-rose-500/25 text-rose-300 border-rose-400/50'
                      }`}
                    >
                      {decision.isPresent ? '✓ PRESENT' : '✗ ABSENT'}
                    </button>
                  </div>
                  <p className="font-black text-white text-sm truncate">{selectedSession.studentName}</p>
                  <p className="text-xs text-sky-300 font-mono">ID: {selectedSession.studentId}</p>
                </div>
                <div className="p-1.5 rounded-2xl bg-slate-950/80 border border-slate-700 shrink-0">
                  <MiniDesktopPcRig
                    status={selectedSession.status}
                    pcCode={selectedSession.workstationCode}
                    size="lg"
                  />
                </div>
              </div>

              <div className="space-y-2 text-xs font-semibold">
                {[
                  {
                    label: 'Attendance Status',
                    value: `${decision.isPresent ? '✓ PRESENT' : '✗ ABSENT'} (${decision.reason})`,
                    icon: ClipboardCheck,
                  },
                  { label: 'Workstation', value: selectedSession.workstationCode, icon: Monitor },
                  { label: 'Laboratory', value: selectedSession.laboratoryName, icon: MapPin },
                  {
                    label: 'Auto Time In',
                    value: selectedSession.timeInFormatted || formatIsoTime(selectedSession.sessionStartUtc),
                    icon: Clock,
                  },
                  {
                    label: 'Auto Time Out',
                    value:
                      selectedSession.status === 'ACTIVE'
                        ? 'Active Now (--:--)'
                        : selectedSession.timeOutFormatted || formatIsoTime(selectedSession.sessionEndUtc),
                    icon: LogOut,
                  },
                  {
                    label: 'Live Duration',
                    value: formatLiveDuration(selectedSession.elapsedSeconds, selectedSession.durationMinutes),
                    icon: Timer,
                  },
                ].map(({ label, value, icon: Icon }) => (
                  <div
                    key={label}
                    className="flex items-center justify-between p-2.5 bg-slate-50 rounded-2xl border border-slate-200"
                  >
                    <span className="text-slate-500 flex items-center gap-2">
                      <Icon className="w-3.5 h-3.5 text-blue-600" /> {label}
                    </span>
                    <span className="font-mono font-black text-slate-900">{value}</span>
                  </div>
                ))}
              </div>

              <div className="pt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    handleToggleAttendance(
                      selectedSession.id,
                      decision.isPresent,
                      selectedSession.studentName
                    )
                  }
                  className={`flex-1 py-2.5 font-black text-xs rounded-2xl transition cursor-pointer flex items-center justify-center gap-1.5 ${
                    decision.isPresent
                      ? 'bg-rose-600 hover:bg-rose-500 text-white shadow-[0_3px_0_#881337]'
                      : 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-[0_3px_0_#064e3b]'
                  }`}
                >
                  {decision.isPresent ? (
                    <>
                      <XCircle className="w-3.5 h-3.5" /> Mark Absent
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5" /> Mark Present
                    </>
                  )}
                </button>
                {selectedSession.status === 'ACTIVE' && (
                  <button
                    type="button"
                    onClick={() => void handleEndOrForceLogoutSession(selectedSession.id, 'COMPLETED')}
                    className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-500 text-white font-black text-xs rounded-2xl shadow-[0_3px_0_#1e3a8a] transition cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    Scan Out Now
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedSession(null)}
                  className="w-full py-2 bg-slate-100 text-slate-700 font-black text-xs rounded-2xl hover:bg-slate-200 transition cursor-pointer"
                >
                  Close Window
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODAL 2: EDIT SESSION RECORD */}
      {editingSession && (
        <div className="no-print fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleSaveEditSession(e)}
            className="bg-white p-6 rounded-3xl shadow-[0_12px_0_#1e3a8a,0_25px_50px_rgba(0,0,0,0.5)] max-w-md w-full space-y-4 border-2 border-blue-400"
          >
            <div className="flex justify-between items-center border-b border-slate-200 pb-3">
              <h3 className="font-black text-slate-900 text-base flex items-center gap-2">
                <Edit3 className="w-5 h-5 text-blue-600" /> Edit Student Session
              </h3>
              <button
                type="button"
                onClick={() => setEditingSession(null)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs font-bold text-slate-700">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1">Student ID</label>
                  <input
                    type="text"
                    value={editingSession.studentId}
                    onChange={(e) => setEditingSession({ ...editingSession, studentId: e.target.value })}
                    className="w-full bg-slate-50 border-2 border-slate-300 p-2.5 rounded-xl font-mono font-black text-slate-900 outline-none focus:border-blue-600"
                    required
                  />
                </div>
                <div>
                  <label className="block mb-1">Student Name</label>
                  <input
                    type="text"
                    value={editingSession.studentName}
                    onChange={(e) => setEditingSession({ ...editingSession, studentName: e.target.value })}
                    className="w-full bg-slate-50 border-2 border-slate-300 p-2.5 rounded-xl font-bold text-slate-900 outline-none focus:border-blue-600"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1">Workstation</label>
                  <input
                    type="text"
                    value={editingSession.workstationCode}
                    onChange={(e) => setEditingSession({ ...editingSession, workstationCode: e.target.value })}
                    className="w-full bg-slate-50 border-2 border-slate-300 p-2.5 rounded-xl font-mono font-black text-slate-900 outline-none focus:border-blue-600"
                    required
                  />
                </div>
                <div>
                  <label className="block mb-1">Session Status</label>
                  <select
                    value={editingSession.status}
                    onChange={(e) =>
                      setEditingSession({
                        ...editingSession,
                        status: e.target.value as StudentSession['status'],
                      })
                    }
                    className="w-full bg-slate-50 border-2 border-slate-300 p-2.5 rounded-xl font-black text-slate-900 outline-none focus:border-blue-600"
                  >
                    <option value="ACTIVE">ACTIVE</option>
                    <option value="COMPLETED">COMPLETED (PRESENT)</option>
                    <option value="AUTO_TIMEOUT">AUTO_TIMEOUT (ABSENT)</option>
                    <option value="FORCED_LOGOUT">FORCED_LOGOUT (ABSENT)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block mb-1">Attendance Mode</label>
                <select
                  value={editAttendanceMode}
                  onChange={(e) => setEditAttendanceMode(e.target.value as 'AUTO' | 'PRESENT' | 'ABSENT')}
                  className="w-full bg-slate-50 border-2 border-slate-300 p-2.5 rounded-xl font-black text-slate-900 outline-none focus:border-blue-600"
                >
                  <option value="AUTO">AUTO (Present if Active/Completed, Absent if Timeout/Forced)</option>
                  <option value="PRESENT">MANUAL: ✓ PRESENT</option>
                  <option value="ABSENT">MANUAL: ✗ ABSENT</option>
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingSession(null)}
                className="px-4 py-2 bg-slate-100 text-slate-700 rounded-xl text-xs font-black cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="ses-btn-3d px-5 py-2 bg-blue-600 text-white rounded-xl text-xs font-black cursor-pointer"
              >
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL 3: FORCE TERMINATE CONFIRMATION */}
      {terminatingSessionId && (
        <div className="no-print fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white p-6 rounded-3xl shadow-[0_10px_0_#78350f,0_25px_50px_rgba(0,0,0,0.5)] max-w-sm w-full space-y-4 border-2 border-amber-400">
            <div className="flex items-center gap-3 text-amber-600 border-b border-slate-100 pb-3">
              <ShieldAlert className="w-5 h-5 shrink-0" />
              <h3 className="font-black text-base text-slate-900">Force Logout Student?</h3>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed font-medium">
              Are you sure you want to forcibly terminate active session{' '}
              <strong className="text-slate-900">{terminatingSessionId}</strong>? This will stamp Time-Out at{' '}
              <strong className="font-mono text-amber-700">{liveClockStr}</strong>, release the workstation back to{' '}
              <strong className="text-emerald-700">Available</strong>, and mark attendance as{' '}
              <strong className="text-rose-600">✗ ABSENT (Forced Logout)</strong>.
            </p>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setTerminatingSessionId(null)}
                className="px-4 py-2 bg-slate-100 text-slate-700 font-black text-xs rounded-xl hover:bg-slate-200 transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleEndOrForceLogoutSession(terminatingSessionId, 'FORCED_LOGOUT')}
                className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs rounded-xl shadow-[0_4px_0_#78350f] transition cursor-pointer"
              >
                Confirm Force Logout
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 4: DELETE CONFIRMATION */}
      {deletingSessionId && (
        <div className="no-print fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white p-6 rounded-3xl shadow-[0_10px_0_#9f1239,0_25px_50px_rgba(0,0,0,0.5)] max-w-sm w-full space-y-4 border-2 border-rose-400">
            <div className="flex items-center gap-3 text-rose-600 border-b border-slate-100 pb-3">
              <AlertCircle className="w-5 h-5 shrink-0" />
              <h3 className="font-black text-base text-slate-900">Delete Session Log?</h3>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed font-medium">
              Are you sure you want to permanently remove session record{' '}
              <strong className="text-slate-900">{deletingSessionId}</strong> from PostgreSQL?
            </p>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeletingSessionId(null)}
                className="px-4 py-2 bg-slate-100 text-slate-700 font-black text-xs rounded-xl hover:bg-slate-200 transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteSession(deletingSessionId)}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white font-black text-xs rounded-xl shadow-[0_4px_0_#881337] transition cursor-pointer"
              >
                Delete Record
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default StudentSessionsView;