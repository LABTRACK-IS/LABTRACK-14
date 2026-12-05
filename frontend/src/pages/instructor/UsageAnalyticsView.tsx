import React, { useState, useMemo, useEffect, useCallback } from 'react';
import apiClient from '@/lib/api-client';
import {
  Calendar,
  Download,
  RefreshCw,
  AlertTriangle,
  Clock,
  ShieldCheck,
  Activity,
  Settings,
  X,
  UserCheck,
  CheckCircle2,
  BarChart3,
  Radio,
  Monitor,
  Zap,
  Wrench,
  Layers,
} from 'lucide-react';

export interface ChartBarGroup {
  id: string;
  label: string;
  labKey?: 'ComLab 1' | 'ComLab 2' | 'ComLab 3';
  activeHours: number;
  reservations: number;
  incidents: number;
  matchedSessions: RawSession[];
  matchedReservations: RawReservation[];
  matchedIncidents: RawIncident[];
}

export interface AnalyticsTableRow {
  id: string;
  labName: string;
  shortCode: 'ComLab 1' | 'ComLab 2' | 'ComLab 3';
  vlan: string;
  totalPCs: number;
  operationalPCs: number;
  activeNow: number;
  reservations: number;
  approvedReservations: number;
  activeHours: number;
  sessions: number;
  loadPct: number;
  uptimePct: number;
  slaScore: number;
  incidents: number;
  resolvedIncidents: number;
  status: 'Optimal' | 'High Load' | 'Critical SLA';
}

interface RawReservation {
  id: string;
  labKey: 'ComLab 1' | 'ComLab 2' | 'ComLab 3';
  title: string;
  status: string;
  instructorId: string;
  instructorName: string;
  timeLabel: string;
  timestampMs: number;
}

interface RawSession {
  id: string;
  labKey: 'ComLab 1' | 'ComLab 2' | 'ComLab 3';
  studentName: string;
  workstation: string;
  startMs: number;
  durationMinutes: number;
  isActive: boolean;
}

interface RawIncident {
  id: string;
  ticketNo: string;
  labKey: 'ComLab 1' | 'ComLab 2' | 'ComLab 3';
  workstation: string;
  title: string;
  isResolved: boolean;
  priority: string;
  statusLabel: string;
  reporterId: string;
  reporterName: string;
  timestampMs: number;
}

interface RawLabInfo {
  id: string;
  labName: string;
  shortCode: 'ComLab 1' | 'ComLab 2' | 'ComLab 3';
  vlan: string;
  totalPCs: number;
  operationalPCs: number;
}

const COMLAB_SLOTS: Array<{
  shortCode: 'ComLab 1' | 'ComLab 2' | 'ComLab 3';
  vlan: string;
  defaultName: string;
}> = [
  { shortCode: 'ComLab 1', vlan: 'VLAN 101', defaultName: 'ComLab 1 (Networking & ICT)' },
  { shortCode: 'ComLab 2', vlan: 'VLAN 102', defaultName: 'ComLab 2 (Multimedia & Software Eng)' },
  { shortCode: 'ComLab 3', vlan: 'VLAN 103', defaultName: 'ComLab 3 (AI & Cybersecurity Lab)' },
];

const resolveComLabKey = (
  labName?: string | null,
  labId?: string | null,
  labIdMap?: Record<string, 'ComLab 1' | 'ComLab 2' | 'ComLab 3'>
): 'ComLab 1' | 'ComLab 2' | 'ComLab 3' | null => {
  if (labId && labIdMap && labIdMap[String(labId)]) {
    return labIdMap[String(labId)];
  }
  const lower = String(labName || '').toLowerCase().trim();
  if (!lower) return null;
  if (
    lower.includes('comlab 1') ||
    lower.includes('comlab1') ||
    lower.includes('lab 1') ||
    lower.includes('cl-01') ||
    lower.includes('cl1') ||
    lower.includes('networking') ||
    lower.includes('ict')
  ) {
    return 'ComLab 1';
  }
  if (
    lower.includes('comlab 2') ||
    lower.includes('comlab2') ||
    lower.includes('lab 2') ||
    lower.includes('cl-02') ||
    lower.includes('cl2') ||
    lower.includes('multimedia') ||
    lower.includes('graphics')
  ) {
    return 'ComLab 2';
  }
  if (
    lower.includes('comlab 3') ||
    lower.includes('comlab3') ||
    lower.includes('lab 3') ||
    lower.includes('cl-03') ||
    lower.includes('cl3') ||
    lower.includes('engineering') ||
    lower.includes('cyber') ||
    lower.includes('ai ')
  ) {
    return 'ComLab 3';
  }
  return null;
};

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

const isWithinTimeframe = (ms: number, tf: 'Daily' | 'Weekly' | 'Monthly'): boolean => {
  const now = new Date();
  const target = new Date(ms);
  if (tf === 'Daily') {
    return (
      target.getFullYear() === now.getFullYear() &&
      target.getMonth() === now.getMonth() &&
      target.getDate() === now.getDate()
    );
  }
  if (tf === 'Weekly') {
    return ms >= Date.now() - 7 * 24 * 60 * 60 * 1000;
  }
  const sixMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 5, 1).getTime();
  return ms >= sixMonthsAgo;
};

const getNiceAxisMax = (rawMax: number): number => {
  if (rawMax <= 4) return 4;
  if (rawMax <= 10) return 10;
  if (rawMax <= 20) return 20;
  if (rawMax <= 40) return 40;
  if (rawMax <= 100) return Math.ceil(rawMax / 20) * 20;
  return Math.ceil(rawMax / 40) * 40;
};

const minutesToHours = (mins: number): number => {
  if (mins <= 0) return 0;
  const hrs = mins / 60;
  return hrs < 0.1 ? 0.1 : +hrs.toFixed(1);
};

// ============================================================================
// LEVITATING 3D ISOMETRIC TELEMETRY RIG (SMOOTH CONTINUOUS MOTION)
// ============================================================================
const IsometricAnalyticsRig: React.FC<{ isLive: boolean; avgSla: string }> = ({
  isLive,
  avgSla,
}) => (
  <div className="w-20 h-16 shrink-0 relative flex items-center justify-center">
    <div
      className={`absolute inset-1 rounded-full blur-lg pointer-events-none transition-opacity duration-700 ${
        isLive ? 'opacity-45 an-glow-breathe' : 'opacity-20'
      }`}
      style={{ background: 'radial-gradient(circle, #38bdf8 0%, transparent 72%)' }}
    />
    <svg
      viewBox="0 0 140 118"
      className={`w-full h-full drop-shadow-[0_10px_14px_rgba(15,23,42,0.6)] relative z-10 ${
        isLive ? 'an-rig-float' : ''
      }`}
    >
      <defs>
        <linearGradient id="anBlueCoreGrad3D" x1="0" y1="0" x2="1" y2="1">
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
        strokeWidth="1.6"
        strokeDasharray="4 3"
        className={isLive ? 'an-circuit-flow' : ''}
      />

      <g>
        <polygon points="96,18 116,10 131,16 111,24" fill="#334155" stroke="#93c5fd" strokeWidth="0.9" />
        <polygon points="96,18 111,24 111,75 96,69" fill="#0f172a" stroke="#60a5fa" strokeWidth="1.3" />
        <polygon points="111,24 131,16 131,67 111,75" fill="#1e293b" stroke="#3b82f6" strokeWidth="1.1" />

        <g className={isLive ? 'an-fan-spin' : ''} style={{ transformOrigin: '103.5px 37px' }}>
          <circle cx="103.5" cy="37" r="4.8" fill="none" stroke="#93c5fd" strokeWidth="1.5" strokeDasharray="3 2" />
          <line x1="103.5" y1="33" x2="103.5" y2="41" stroke="#93c5fd" strokeWidth="1.2" />
          <line x1="99.5" y1="37" x2="107.5" y2="37" stroke="#93c5fd" strokeWidth="1.2" />
        </g>

        <g
          className={isLive ? 'an-fan-spin' : ''}
          style={{ transformOrigin: '103.5px 55px', animationDuration: '4.4s' }}
        >
          <circle cx="103.5" cy="55" r="4.8" fill="none" stroke="#34d399" strokeWidth="1.5" strokeDasharray="3 2" />
          <line x1="103.5" y1="51" x2="103.5" y2="59" stroke="#34d399" strokeWidth="1.2" />
          <line x1="99.5" y1="55" x2="107.5" y2="55" stroke="#34d399" strokeWidth="1.2" />
        </g>

        <line x1="121" y1="24" x2="121" y2="65" stroke="#60a5fa" strokeWidth="2.4" strokeLinecap="round" />
        <circle cx="121" cy="21" r="2" fill="#ffffff" className={isLive ? 'an-dot-breathe' : ''} />
      </g>

      <g>
        <polygon points="50,79 68,72 78,76 60,83" fill="#475569" />
        <polygon points="58,58 65,56 65,77 58,79" fill="#334155" />
        <polygon points="20,20 84,6 89,9 25,23" fill="#64748b" />
        <polygon points="84,6 89,9 89,53 84,50" fill="#1e293b" />
        <polygon points="20,20 84,6 84,51 20,65" fill="#0f172a" stroke="#bfdbfe" strokeWidth="1.5" />
        <polygon points="23,23 81,10 81,48 23,61" fill="url(#anBlueCoreGrad3D)" />
        <rect
          x="31"
          y="34"
          width="6"
          height="14"
          rx="1"
          fill="#38bdf8"
          className={isLive ? 'an-mini-eq' : ''}
          style={{ transformOrigin: '34px 48px', animationDelay: '0s' }}
        />
        <rect
          x="41"
          y="28"
          width="6"
          height="19"
          rx="1"
          fill="#34d399"
          className={isLive ? 'an-mini-eq' : ''}
          style={{ transformOrigin: '44px 47px', animationDelay: '0.7s' }}
        />
        <rect
          x="51"
          y="23"
          width="6"
          height="22"
          rx="1"
          fill="#fde047"
          className={isLive ? 'an-mini-eq' : ''}
          style={{ transformOrigin: '54px 45px', animationDelay: '1.4s' }}
        />
        <text
          x="55"
          y="53"
          textAnchor="middle"
          fill="#ffffff"
          fontSize="7.8"
          fontWeight="900"
          fontFamily="monospace"
          transform="skewY(-12)"
        >
          {avgSla}% SLA
        </text>
      </g>
    </svg>
  </div>
);

// ============================================================================
// MINI 3D PC ICON FOR COMLAB TABLE ROWS
// ============================================================================
const MiniAnalyticsLabPcIcon: React.FC<{
  shortCode: string;
  status: AnalyticsTableRow['status'];
  isLive?: boolean;
}> = ({ shortCode, status, isLive = true }) => {
  const accentHex =
    status === 'Optimal' ? '#10b981' : status === 'High Load' ? '#38bdf8' : '#f43f5e';
  const topHex =
    status === 'Optimal' ? '#047857' : status === 'High Load' ? '#1d4ed8' : '#be123c';
  const uid = `an-pc-${shortCode.replace(/\s+/g, '')}-${status.replace(/\s+/g, '')}`;
  return (
    <div className="w-11 h-8 shrink-0 relative flex items-center justify-center select-none">
      <svg viewBox="0 0 120 84" className="w-full h-full">
        <defs>
          <linearGradient id={uid} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={topHex} />
            <stop offset="100%" stopColor="#0f172a" />
          </linearGradient>
        </defs>
        <rect x="6" y="68" width="108" height="10" rx="4" fill="#0f172a" stroke={accentHex} strokeWidth="1" strokeOpacity="0.6" />
        <rect x="10" y="10" width="64" height="45" rx="4.5" fill="#0f172a" stroke="#475569" strokeWidth="1.8" />
        <rect x="13" y="13" width="58" height="38" rx="2.5" fill={`url(#${uid})`} stroke={accentHex} strokeWidth="0.9" />
        <text x="42" y="38" textAnchor="middle" fill="#ffffff" fontSize="10" fontFamily="monospace" fontWeight="900">
          {shortCode.replace('ComLab ', 'CL-0')}
        </text>
        <rect x="80" y="10" width="28" height="60" rx="3.5" fill="#1e293b" stroke="#64748b" strokeWidth="1.3" />
        <rect x="83" y="14" width="22" height="44" rx="2" fill="#020617" stroke={accentHex} strokeWidth="0.9" />
        <g className={isLive ? 'an-fan-spin' : ''} style={{ transformOrigin: '94px 27px' }}>
          <circle cx="94" cy="27" r="5" fill="none" stroke={accentHex} strokeWidth="1.5" strokeDasharray="3 2" />
        </g>
        <g className={isLive ? 'an-fan-spin' : ''} style={{ transformOrigin: '94px 45px', animationDuration: '4.4s' }}>
          <circle cx="94" cy="45" r="5" fill="none" stroke={accentHex} strokeWidth="1.5" strokeDasharray="3 2" />
        </g>
      </svg>
    </div>
  );
};

export const UsageAnalyticsView: React.FC = () => {
  // Active Instructor identity
  const currentInstructor = useMemo(() => {
    try {
      const raw = sessionStorage.getItem('labtrack_user');
      if (raw) {
        const u = JSON.parse(raw);
        return {
          id: String(u.id || u.userId || '').trim(),
          name: String(
            u.fullName ||
              `${u.firstName || ''} ${u.lastName || ''}`.trim() ||
              u.name ||
              u.email ||
              'Instructor'
          ).trim(),
        };
      }
    } catch {}
    return { id: '', name: 'Instructor' };
  }, []);

  // Unified Filter & Selection States
  const [timeframe, setTimeframe] = useState<'Daily' | 'Weekly' | 'Monthly'>('Weekly');
  const [selectedLabFilter, setSelectedLabFilter] = useState<'All' | 'ComLab 1' | 'ComLab 2' | 'ComLab 3'>('All');
  const [instructorScope, setInstructorScope] = useState<'ALL_CAMPUS' | 'MY_CLASSES'>('ALL_CAMPUS');
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [drillTab, setDrillTab] = useState<'sessions' | 'reservations' | 'incidents'>('sessions');
  const [hoveredBar, setHoveredBar] = useState<{
    groupIdx: number;
    barType: 'hours' | 'res' | 'maint';
  } | null>(null);
  const [liveToast, setLiveToast] = useState<string | null>(null);

  // Series Visibility Toggles
  const [showActiveHours, setShowActiveHours] = useState<boolean>(true);
  const [showReservations, setShowReservations] = useState<boolean>(true);
  const [showIncidents, setShowIncidents] = useState<boolean>(true);

  // Live Sync & Telemetry State
  const [isLiveTelemetry, setIsLiveTelemetry] = useState<boolean>(true);
  const [isLoadingData, setIsLoadingData] = useState<boolean>(false);
  const [apiLatencyMs, setApiLatencyMs] = useState<number>(0);
  const [liveNowMs, setLiveNowMs] = useState<number>(() => Date.now());
  const [lastSyncedAt, setLastSyncedAt] = useState<Date>(new Date());

  // SLA Config Modal
  const [isEditModalOpen, setIsEditModalOpen] = useState<boolean>(false);
  const [targetSlaThreshold, setTargetSlaThreshold] = useState<number>(95.0);

  // 100% Real Datasets from Backend APIs
  const [rawLabs, setRawLabs] = useState<RawLabInfo[]>(() =>
    COMLAB_SLOTS.map((slot, idx) => ({
      id: `LAB-${idx + 1}`,
      labName: slot.defaultName,
      shortCode: slot.shortCode,
      vlan: slot.vlan,
      totalPCs: 0,
      operationalPCs: 0,
    }))
  );
  const [rawReservations, setRawReservations] = useState<RawReservation[]>([]);
  const [rawSessions, setRawSessions] = useState<RawSession[]>([]);
  const [rawIncidents, setRawIncidents] = useState<RawIncident[]>([]);

  const showToast = useCallback((msg: string) => {
    setLiveToast(msg);
    setTimeout(() => setLiveToast(null), 3000);
  }, []);

  useEffect(() => {
    setSelectedGroupId(null);
  }, [timeframe, selectedLabFilter, instructorScope]);

  useEffect(() => {
    if (!isLiveTelemetry) return;
    const t = setInterval(() => setLiveNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, [isLiveTelemetry]);

  // ============================================================================
  // LIVE BACKEND SYNC
  // ============================================================================
  const fetchRealSystemAnalytics = useCallback(async (showSpinner = false) => {
    try {
      if (showSpinner) setIsLoadingData(true);
      const t0 = performance.now();

      const [labsRes, assetsRes, reservationsRes, activeSesRes, historySesRes, reportsRes] =
        await Promise.allSettled([
          apiClient.get('/api/v1/laboratories'),
          apiClient.get('/api/v1/assets', { params: { pageNumber: 1, pageSize: 300 } }),
          apiClient.get('/api/v1/reservations', { params: { pageNumber: 1, pageSize: 200 } }),
          apiClient.get('/api/v1/pc-usage/active', { params: { pageNumber: 1, pageSize: 200 } }),
          apiClient.get('/api/v1/pc-usage/history', { params: { pageNumber: 1, pageSize: 200 } }),
          apiClient.get('/api/v1/problem-reports', { params: { pageNumber: 1, pageSize: 200 } }),
        ]);

      setApiLatencyMs(Math.max(1, Math.round(performance.now() - t0)));

      const extractItems = (res: PromiseSettledResult<any>): any[] => {
        if (res.status !== 'fulfilled' || !res.value) return [];
        const d = res.value.data?.data ?? res.value.data;
        if (Array.isArray(d)) return d;
        if (Array.isArray(d?.items)) return d.items;
        if (Array.isArray(d?.records)) return d.records;
        return [];
      };

      const labItems = extractItems(labsRes);
      const assetItems = extractItems(assetsRes);
      const reservationItems = extractItems(reservationsRes);
      const activeSesItems = extractItems(activeSesRes);
      const historySesItems = extractItems(historySesRes);
      const reportItems = extractItems(reportsRes);

      // 1. Laboratories & Assets
      const labIdToKey: Record<string, 'ComLab 1' | 'ComLab 2' | 'ComLab 3'> = {};
      const resolvedLabs: RawLabInfo[] = COMLAB_SLOTS.map((slot, idx) => {
        const apiLab =
          labItems.find((l: any) => resolveComLabKey(l.name) === slot.shortCode) || labItems[idx];

        if (apiLab?.id) labIdToKey[String(apiLab.id)] = slot.shortCode;

        const labAssets = assetItems.filter((a: any) => {
          if (apiLab?.id && String(a.laboratoryId) === String(apiLab.id)) return true;
          return resolveComLabKey(a.laboratoryName || a.labRoom) === slot.shortCode;
        });

        const totalPCs = labAssets.length > 0 ? labAssets.length : Number(apiLab?.capacity) || 0;
        const operationalPCs =
          labAssets.length > 0
            ? labAssets.filter((a: any) => {
                const st = String(a.status || '').toUpperCase();
                return (
                  st === 'OPERATIONAL' ||
                  st === 'ACTIVE' ||
                  st === 'AVAILABLE' ||
                  st === 'INUSE' ||
                  st === 'IN_USE'
                );
              }).length
            : totalPCs;

        return {
          id: String(apiLab?.id || `LAB-${idx + 1}`),
          labName: String(apiLab?.name || slot.defaultName),
          shortCode: slot.shortCode,
          vlan: slot.vlan,
          totalPCs,
          operationalPCs,
        };
      });
      setRawLabs(resolvedLabs);

      // 2. Reservations
      const parsedReservations: RawReservation[] = [];
      reservationItems.forEach((r: any, idx: number) => {
        const labKey = resolveComLabKey(
          r.laboratoryName || r.labName || r.roomName,
          r.laboratoryId,
          labIdToKey
        );
        if (!labKey) return;
        const ts = parseTimestampMs(
          r.startTimeUtc,
          r.reservationDate,
          r.date,
          r.createdAtUtc,
          r.createdAt
        );
        parsedReservations.push({
          id: String(r.id || `RES-${idx + 1}`),
          labKey,
          title: String(r.title || r.purpose || r.courseName || 'Scheduled Lab Session').trim(),
          status: String(r.status || 'PENDING').toUpperCase(),
          instructorId: String(r.instructorId || r.userId || r.createdByUserId || '').trim(),
          instructorName: String(
            r.instructorName || r.requestedByName || r.facultyName || 'Faculty'
          ).trim(),
          timeLabel:
            r.startTime && r.endTime
              ? `${r.startTime} – ${r.endTime}`
              : new Date(ts).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
          timestampMs: ts,
        });
      });
      setRawReservations(parsedReservations);

      // 3. PC Usage Sessions (Active + History deduplicated)
      const sessionMap = new Map<string, RawSession>();
      [...historySesItems, ...activeSesItems].forEach((s: any, idx: number) => {
        const labKey = resolveComLabKey(
          s.laboratoryName || s.labName || s.labRoom,
          s.laboratoryId,
          labIdToKey
        );
        if (!labKey) return;
        const id = String(s.id || s.sessionId || `SES-${idx + 1}`);
        const startMs = parseTimestampMs(s.sessionStartUtc, s.startTimeUtc, s.startedAt, s.createdAtUtc);
        const endIso = s.sessionEndUtc || s.endTimeUtc || s.endedAt || null;
        const statusUpper = String(s.status || (endIso ? 'COMPLETED' : 'ACTIVE')).toUpperCase();
        const isActive = statusUpper === 'ACTIVE' || statusUpper === 'IN_SESSION' || statusUpper === 'RUNNING';

        let durationMinutes = Number(s.durationMinutes) || 0;
        if (durationMinutes <= 0) {
          const endMs = endIso ? parseTimestampMs(endIso) : Date.now();
          durationMinutes = endMs > startMs ? Math.max(1, Math.round((endMs - startMs) / 60000)) : 1;
        }

        sessionMap.set(id, {
          id,
          labKey,
          studentName: String(s.studentName || s.userName || s.fullName || 'Student User').trim(),
          workstation: String(
            s.workstationCode || s.workstationNumber || s.pcNumber || s.workstationName || 'PC'
          ).toUpperCase(),
          startMs,
          durationMinutes,
          isActive,
        });
      });
      setRawSessions(Array.from(sessionMap.values()));

      // 4. Problem Reports / Incidents
      const parsedIncidents: RawIncident[] = [];
      reportItems.forEach((rep: any, idx: number) => {
        const labKey = resolveComLabKey(rep.laboratoryName || rep.labName, rep.laboratoryId, labIdToKey);
        if (!labKey) return;
        const stUpper = String(rep.status || 'OPEN').toUpperCase();
        const isResolved = stUpper === 'RESOLVED' || stUpper === 'CLOSED' || stUpper === 'COMPLETED';
        parsedIncidents.push({
          id: String(rep.id || `INC-${idx + 1}`),
          ticketNo: String(rep.ticketNo || `TK-${String(rep.id || idx + 1).slice(0, 6).toUpperCase()}`),
          labKey,
          workstation: String(
            rep.workstationNumber || rep.workstationId || rep.assetTag || 'Workstation'
          ).toUpperCase(),
          title: String(rep.title || rep.description || 'Hardware / Software Fault').trim(),
          isResolved,
          priority: String(rep.priority || rep.severity || 'MEDIUM').toUpperCase(),
          statusLabel: stUpper.replace('_', ' '),
          reporterId: String(rep.reportedByUserId || rep.reporterId || rep.userId || '').trim(),
          reporterName: String(rep.reportedByName || rep.reporterName || rep.facultyName || 'Reporter').trim(),
          timestampMs: parseTimestampMs(rep.reportedAt, rep.reportedAtUtc, rep.createdAtUtc, rep.createdAt),
        });
      });
      setRawIncidents(parsedIncidents);

      setLastSyncedAt(new Date());
    } catch {
      // Keep last synced data
    } finally {
      if (showSpinner) setIsLoadingData(false);
    }
  }, []);

  useEffect(() => {
    void fetchRealSystemAnalytics(true);
    if (!isLiveTelemetry) return;
    const poll = setInterval(() => void fetchRealSystemAnalytics(false), 8000);
    return () => clearInterval(poll);
  }, [isLiveTelemetry, fetchRealSystemAnalytics]);

  const liveMinuteBucket = Math.floor(liveNowMs / 15000);

  const getRealSessionMinutes = useCallback(
    (s: RawSession) => {
      if (s.isActive && s.startMs > 0) {
        const elapsedMins = Math.max(1, Math.round((Date.now() - s.startMs) / 60000));
        return Math.max(s.durationMinutes, elapsedMins);
      }
      return s.durationMinutes;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [liveMinuteBucket]
  );

  // Scoped datasets
  const scopedReservations = useMemo(() => {
    return rawReservations.filter((r) => {
      if (!isWithinTimeframe(r.timestampMs, timeframe)) return false;
      if (instructorScope === 'MY_CLASSES') {
        const matchId =
          currentInstructor.id && r.instructorId.toLowerCase() === currentInstructor.id.toLowerCase();
        const matchName =
          currentInstructor.name &&
          r.instructorName.toLowerCase().includes(currentInstructor.name.toLowerCase());
        return Boolean(matchId || matchName);
      }
      return true;
    });
  }, [rawReservations, timeframe, instructorScope, currentInstructor]);

  const scopedSessions = useMemo(
    () => rawSessions.filter((s) => isWithinTimeframe(s.startMs, timeframe)),
    [rawSessions, timeframe]
  );

  const scopedIncidents = useMemo(() => {
    return rawIncidents.filter((inc) => {
      if (!isWithinTimeframe(inc.timestampMs, timeframe)) return false;
      if (instructorScope === 'MY_CLASSES') {
        const matchId =
          currentInstructor.id && inc.reporterId.toLowerCase() === currentInstructor.id.toLowerCase();
        const matchName =
          currentInstructor.name &&
          inc.reporterName.toLowerCase().includes(currentInstructor.name.toLowerCase());
        return Boolean(matchId || matchName);
      }
      return true;
    });
  }, [rawIncidents, timeframe, instructorScope, currentInstructor]);

  // ============================================================================
  // COMLAB 1–3 RESOURCE TABLE DATA
  // ============================================================================
  const tableData: AnalyticsTableRow[] = useMemo(() => {
    return rawLabs.map((lab) => {
      const labRes = scopedReservations.filter((r) => r.labKey === lab.shortCode);
      const labSes = scopedSessions.filter((s) => s.labKey === lab.shortCode);
      const labInc = scopedIncidents.filter((i) => i.labKey === lab.shortCode);

      const approvedReservations = labRes.filter(
        (r) => r.status === 'APPROVED' || r.status === 'CONFIRMED' || r.status === 'COMPLETED'
      ).length;

      const totalMinutes = labSes.reduce((acc, s) => acc + getRealSessionMinutes(s), 0);
      const activeHours = minutesToHours(totalMinutes);
      const activeNow = labSes.filter((s) => s.isActive).length;

      const openIncidents = labInc.filter((i) => !i.isResolved).length;
      const resolvedIncidents = labInc.filter((i) => i.isResolved).length;

      let slaScore = 100;
      if (labInc.length > 0) {
        slaScore = +((resolvedIncidents / labInc.length) * 100).toFixed(1);
      } else if (lab.totalPCs > 0) {
        slaScore = +((lab.operationalPCs / lab.totalPCs) * 100).toFixed(1);
      }

      const loadPct =
        lab.totalPCs > 0 ? Math.min(100, Math.round((activeNow / lab.totalPCs) * 100)) : 0;
      const uptimePct =
        lab.totalPCs > 0 ? +((lab.operationalPCs / lab.totalPCs) * 100).toFixed(1) : 100;

      const status: AnalyticsTableRow['status'] =
        slaScore < targetSlaThreshold || openIncidents >= 3
          ? 'Critical SLA'
          : loadPct >= 75 || openIncidents >= 1
          ? 'High Load'
          : 'Optimal';

      return {
        id: lab.id,
        labName: lab.labName,
        shortCode: lab.shortCode,
        vlan: lab.vlan,
        totalPCs: lab.totalPCs,
        operationalPCs: lab.operationalPCs,
        activeNow,
        reservations: labRes.length,
        approvedReservations,
        activeHours,
        sessions: labSes.length,
        loadPct,
        uptimePct,
        slaScore,
        incidents: openIncidents,
        resolvedIncidents,
        status,
      };
    });
  }, [rawLabs, scopedReservations, scopedSessions, scopedIncidents, targetSlaThreshold, getRealSessionMinutes]);

  const filteredTableData = useMemo(() => {
    if (selectedLabFilter === 'All') return tableData;
    return tableData.filter((row) => row.shortCode === selectedLabFilter);
  }, [tableData, selectedLabFilter]);

  // ============================================================================
  // EXACT REAL CHART DATA (INCLUDES REAL RECORDS FOR CLICK DRILL-DOWN)
  // ============================================================================
  const chartData: ChartBarGroup[] = useMemo(() => {
    const filterByLab = <T extends { labKey: 'ComLab 1' | 'ComLab 2' | 'ComLab 3' }>(list: T[]) =>
      selectedLabFilter === 'All' ? list : list.filter((item) => item.labKey === selectedLabFilter);

    const labSes = filterByLab(scopedSessions);
    const labRes = filterByLab(scopedReservations);
    const labInc = filterByLab(scopedIncidents);

    if (timeframe === 'Daily') {
      const slots = [
        { id: 'slot-8', label: '8 AM', startHr: 0, endHr: 9 },
        { id: 'slot-10', label: '10 AM', startHr: 10, endHr: 11 },
        { id: 'slot-12', label: '12 PM', startHr: 12, endHr: 13 },
        { id: 'slot-14', label: '2 PM', startHr: 14, endHr: 15 },
        { id: 'slot-16', label: '4 PM', startHr: 16, endHr: 17 },
        { id: 'slot-18', label: '6 PM+', startHr: 18, endHr: 23 },
      ];
      return slots.map((slot) => {
        const inSlot = (ms: number) => {
          const hr = new Date(ms).getHours();
          return hr >= slot.startHr && hr <= slot.endHr;
        };
        const matchedSessions = labSes.filter((s) => inSlot(s.startMs));
        const matchedReservations = labRes.filter((r) => inSlot(r.timestampMs));
        const matchedIncidents = labInc.filter((i) => !i.isResolved && inSlot(i.timestampMs));
        const mins = matchedSessions.reduce((sum, s) => sum + getRealSessionMinutes(s), 0);
        return {
          id: slot.id,
          label: slot.label,
          activeHours: minutesToHours(mins),
          reservations: matchedReservations.length,
          incidents: matchedIncidents.length,
          matchedSessions,
          matchedReservations,
          matchedIncidents,
        };
      });
    }

    if (timeframe === 'Monthly') {
      const now = new Date();
      const months = Array.from({ length: 6 }, (_, offset) => {
        const d = new Date(now.getFullYear(), now.getMonth() - (5 - offset), 1);
        return {
          id: `mo-${d.getFullYear()}-${d.getMonth()}`,
          year: d.getFullYear(),
          month: d.getMonth(),
          label: d.toLocaleDateString('en-US', { month: 'short' }),
        };
      });
      return months.map((m) => {
        const inMonth = (ms: number) => {
          const d = new Date(ms);
          return d.getFullYear() === m.year && d.getMonth() === m.month;
        };
        const matchedSessions = labSes.filter((s) => inMonth(s.startMs));
        const matchedReservations = labRes.filter((r) => inMonth(r.timestampMs));
        const matchedIncidents = labInc.filter((i) => !i.isResolved && inMonth(i.timestampMs));
        const mins = matchedSessions.reduce((sum, s) => sum + getRealSessionMinutes(s), 0);
        return {
          id: m.id,
          label: m.label,
          activeHours: minutesToHours(mins),
          reservations: matchedReservations.length,
          incidents: matchedIncidents.length,
          matchedSessions,
          matchedReservations,
          matchedIncidents,
        };
      });
    }

    return filteredTableData.map((row) => {
      const matchedSessions = scopedSessions.filter((s) => s.labKey === row.shortCode);
      const matchedReservations = scopedReservations.filter((r) => r.labKey === row.shortCode);
      const matchedIncidents = scopedIncidents.filter((i) => !i.isResolved && i.labKey === row.shortCode);
      return {
        id: row.shortCode,
        label: row.shortCode,
        labKey: row.shortCode,
        activeHours: row.activeHours,
        reservations: row.reservations,
        incidents: row.incidents,
        matchedSessions,
        matchedReservations,
        matchedIncidents,
      };
    });
  }, [timeframe, selectedLabFilter, scopedSessions, scopedReservations, scopedIncidents, filteredTableData, getRealSessionMinutes]);

  const maxYValue = useMemo(() => {
    let highest = 0;
    chartData.forEach((g) => {
      if (showActiveHours) highest = Math.max(highest, g.activeHours);
      if (showReservations) highest = Math.max(highest, g.reservations);
      if (showIncidents) highest = Math.max(highest, g.incidents);
    });
    return getNiceAxisMax(highest);
  }, [chartData, showActiveHours, showReservations, showIncidents]);

  // Interactive Drill-Down Context
  const drillContext = useMemo(() => {
    if (selectedGroupId) {
      const found = chartData.find((g) => g.id === selectedGroupId);
      if (found) {
        return {
          title: `${found.label} (${timeframe})`,
          isFocused: true,
          sessions: found.matchedSessions,
          reservations: found.matchedReservations,
          incidents: found.matchedIncidents,
        };
      }
    }

    const filterByLab = <T extends { labKey: 'ComLab 1' | 'ComLab 2' | 'ComLab 3' }>(list: T[]) =>
      selectedLabFilter === 'All' ? list : list.filter((item) => item.labKey === selectedLabFilter);

    return {
      title: `${selectedLabFilter === 'All' ? 'All ComLabs (CL 1–3)' : selectedLabFilter} • ${timeframe}`,
      isFocused: selectedLabFilter !== 'All',
      sessions: filterByLab(scopedSessions),
      reservations: filterByLab(scopedReservations),
      incidents: filterByLab(scopedIncidents).filter((i) => !i.isResolved),
    };
  }, [selectedGroupId, chartData, timeframe, selectedLabFilter, scopedSessions, scopedReservations, scopedIncidents]);

  // Summary KPIs
  const liveSummaryMetrics = useMemo(() => {
    const activeRows = filteredTableData.length > 0 ? filteredTableData : tableData;
    const totalRes = activeRows.reduce((acc, r) => acc + r.reservations, 0);
    const approvedRes = activeRows.reduce((acc, r) => acc + r.approvedReservations, 0);
    const totalActive = +activeRows.reduce((acc, r) => acc + r.activeHours, 0).toFixed(1);
    const totalSessions = activeRows.reduce((acc, r) => acc + r.sessions, 0);
    const activeNow = activeRows.reduce((acc, r) => acc + r.activeNow, 0);
    const totalIncidents = activeRows.reduce((acc, r) => acc + r.incidents, 0);
    const resolvedIncidents = activeRows.reduce((acc, r) => acc + r.resolvedIncidents, 0);
    const totalPCs = activeRows.reduce((acc, r) => acc + r.totalPCs, 0);
    const operationalPCs = activeRows.reduce((acc, r) => acc + r.operationalPCs, 0);

    const meanSla =
      activeRows.length > 0
        ? activeRows.reduce((acc, r) => acc + r.slaScore, 0) / activeRows.length
        : 100;

    return {
      totalRes,
      approvedRes,
      totalActive,
      totalSessions,
      activeNow,
      totalIncidents,
      resolvedIncidents,
      totalPCs,
      operationalPCs,
      avgSla: meanSla.toFixed(1),
    };
  }, [filteredTableData, tableData]);

  const handleBarClick = (group: ChartBarGroup, tab: 'sessions' | 'reservations' | 'incidents') => {
    setSelectedGroupId((prev) => (prev === group.id && drillTab === tab ? null : group.id));
    setDrillTab(tab);
  };

  const handleRefresh = () => {
    void fetchRealSystemAnalytics(true).then(() => {
      showToast('Live telemetry synced.');
    });
  };

  const handleSaveSlaSettings = (e: React.FormEvent) => {
    e.preventDefault();
    const clamped = Math.min(100, Math.max(50, Number(targetSlaThreshold) || 95));
    setTargetSlaThreshold(clamped);
    setIsEditModalOpen(false);
    showToast(`SLA target updated to ${clamped}%.`);
  };

  const handleExport = () => {
    const csvContent =
      'data:text/csv;charset=utf-8,' +
      [
        'Lab Name,Short Code,Total PCs,Operational PCs,Active Now,Reservations,Approved Reservations,Active Hours,Student Sessions,SLA Score,Open Incidents,Hardware Uptime,Status',
      ]
        .concat(
          filteredTableData.map(
            (e) =>
              `"${e.labName}","${e.shortCode}",${e.totalPCs},${e.operationalPCs},${e.activeNow},${e.reservations},${e.approvedReservations},${e.activeHours},${e.sessions},${e.slaScore}%,${e.incidents},"${e.uptimePct}%","${e.status}"`
          )
        )
        .join('\n');
    const link = document.createElement('a');
    link.setAttribute('href', encodeURI(csvContent));
    link.setAttribute(
      'download',
      `JRMSU_Usage_Analytics_${timeframe}_${new Date().toISOString().split('T')[0]}.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast(`Exported ComLab 1–3 (${timeframe}) CSV.`);
  };

  return (
    <div className="an-3d-shell p-4 sm:p-6 rounded-[2.25rem] text-slate-800 font-sans select-none space-y-5 relative">
      {/* 3D EXTRUDED DEPTH + SMOOTH CONTINUOUS MOTION ACROSS ALL BARS */}
      <style>{`
        .an-3d-shell {
          background: linear-gradient(180deg, #ffffff 0%, #eef2f7 100%);
          border: 2px solid #cbd5e1;
          box-shadow:
            0 12px 0 #94a3b8,
            0 28px 56px -14px rgba(15, 23, 42, 0.24),
            inset 0 2px 0 #ffffff;
        }
        .an-panel-3d {
          background: linear-gradient(180deg, #ffffff 0%, #f8fafc 100%);
          border: 2px solid #cbd5e1;
          box-shadow:
            0 8px 0 #cbd5e1,
            0 18px 30px rgba(15, 23, 42, 0.08),
            inset 0 2px 0 #ffffff;
          transition: transform 0.35s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.35s ease;
        }
        .an-panel-3d:hover {
          transform: translateY(-2px);
          box-shadow:
            0 10px 0 #cbd5e1,
            0 22px 36px rgba(15, 23, 42, 0.11),
            inset 0 2px 0 #ffffff;
        }
        .an-kpi-3d {
          position: relative;
          overflow: hidden;
          transform: perspective(900px) translateZ(0);
          transform-style: preserve-3d;
          transition:
            transform 0.32s cubic-bezier(0.22, 1, 0.36, 1),
            box-shadow 0.32s ease,
            filter 0.25s ease;
        }
        .an-kpi-3d:hover {
          transform: perspective(900px) translate3d(0, -5px, 12px) rotateX(2.5deg);
          filter: brightness(1.06);
        }
        .an-kpi-3d:active {
          transform: perspective(900px) translate3d(0, 2px, 0) scale(0.99);
        }
        @keyframes anSoftSweep {
          0% { transform: translateX(-140%) skewX(-22deg); }
          55%, 100% { transform: translateX(250%) skewX(-22deg); }
        }
        .an-holo-sweep::after {
          content: '';
          position: absolute;
          top: 0;
          left: 0;
          width: 40%;
          height: 100%;
          background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.16), transparent);
          animation: anSoftSweep 6.2s ease-in-out infinite;
          pointer-events: none;
        }
        .an-btn-3d {
          box-shadow: 0 4px 0 #1e3a8a, 0 8px 16px rgba(37, 99, 235, 0.28), inset 0 1px 0 rgba(255,255,255,0.3);
          transition: transform 0.18s ease, box-shadow 0.18s ease;
        }
        .an-btn-3d:hover {
          transform: translateY(-2px);
          box-shadow: 0 6px 0 #1e3a8a, 0 12px 22px rgba(37, 99, 235, 0.36), inset 0 1px 0 rgba(255,255,255,0.4);
        }
        .an-btn-3d:active {
          transform: translateY(2px);
          box-shadow: 0 1px 0 #1e3a8a;
        }
        /* Smooth, gentle wave + upward energy flow on ALL 3D telemetry bars */
        @keyframes anBarWaveActiveSmooth {
          0%, 100% { transform: scaleY(0.92); filter: brightness(0.96); }
          50% { transform: scaleY(1.06); filter: brightness(1.16); }
        }
        @keyframes anBarWaveStandbySmooth {
          0%, 100% { transform: scaleY(0.76); opacity: 0.68; }
          50% { transform: scaleY(1.22); opacity: 1; }
        }
        @keyframes anEnergyRiseSmooth {
          0% { background-position: 0 0, 0% 100%; }
          100% { background-position: 0 -28px, 0% 0%; }
        }
        .an-bar-3d {
          transform-origin: bottom center;
          will-change: transform, height, filter;
          background-size: 28px 28px, 100% 200%;
          box-shadow:
            inset -4px 0 0 rgba(2, 6, 23, 0.32),
            inset 2px 0 0 rgba(255, 255, 255, 0.24);
          transition: height 700ms cubic-bezier(0.22, 1, 0.36, 1), filter 220ms ease;
        }
        .an-bar-live-active {
          animation:
            anBarWaveActiveSmooth 3.4s ease-in-out infinite,
            anEnergyRiseSmooth 3.2s linear infinite;
        }
        .an-bar-live-standby {
          animation:
            anBarWaveStandbySmooth 3.6s ease-in-out infinite,
            anEnergyRiseSmooth 4s linear infinite;
        }
        .an-bar-3d:hover {
          filter: brightness(1.25) !important;
        }
        @keyframes anGaugeFlowSmooth {
          0% { background-position: 0 0; }
          100% { background-position: 24px 0; }
        }
        .an-gauge-live {
          background-size: 24px 24px;
          animation: anGaugeFlowSmooth 3s linear infinite;
        }
        @keyframes anHeartbeatWaveSmooth {
          0% { stroke-dashoffset: 240; }
          100% { stroke-dashoffset: 0; }
        }
        .an-ecg-flow {
          stroke-dasharray: 240;
          animation: anHeartbeatWaveSmooth 4.2s linear infinite;
        }
        @keyframes anRigFloatSmooth {
          0%, 100% { transform: translateY(0px) rotate(0deg); }
          50% { transform: translateY(-4px) rotate(0.8deg); }
        }
        .an-rig-float {
          animation: anRigFloatSmooth 4.2s ease-in-out infinite;
        }
        @keyframes anIconFloatSmooth {
          0%, 100% { transform: translateY(0px); }
          50% { transform: translateY(-2.5px); }
        }
        .an-icon-float {
          animation: anIconFloatSmooth 3.8s ease-in-out infinite;
        }
        @keyframes anFanSpinSmooth {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        .an-fan-spin {
          animation: anFanSpinSmooth 3.8s linear infinite;
        }
        @keyframes anMiniEqSmooth {
          0%, 100% { transform: scaleY(0.82); }
          50% { transform: scaleY(1.12); }
        }
        .an-mini-eq {
          animation: anMiniEqSmooth 3.2s ease-in-out infinite;
        }
        @keyframes anCircuitDashSmooth {
          to { stroke-dashoffset: -28; }
        }
        .an-circuit-flow {
          animation: anCircuitDashSmooth 2.6s linear infinite;
        }
        @keyframes anLaserScanSmooth {
          0%, 100% { top: 10%; opacity: 0.16; }
          50% { top: 85%; opacity: 0.58; }
        }
        .an-laser-line {
          animation: anLaserScanSmooth 5.5s ease-in-out infinite;
        }
        @keyframes anGlowBreathe {
          0%, 100% { opacity: 0.32; transform: scale(0.95); }
          50% { opacity: 0.6; transform: scale(1.06); }
        }
        .an-glow-breathe {
          animation: anGlowBreathe 4.2s ease-in-out infinite;
        }
        @keyframes anDotBreathe {
          0%, 100% { opacity: 0.5; }
          50% { opacity: 1; }
        }
        .an-dot-breathe {
          animation: anDotBreathe 2.8s ease-in-out infinite;
        }
      `}</style>

      {/* TOAST BANNER */}
      {liveToast && (
        <div className="fixed top-5 right-5 z-50 bg-slate-900 text-white px-4 py-2.5 rounded-2xl shadow-xl border-2 border-blue-400/50 flex items-center gap-2.5">
          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          <span className="text-xs font-mono font-black">{liveToast}</span>
        </div>
      )}

      {/* =====================================================================
          1. UNIFIED 3D COMMAND HEADER + INTEGRATED FILTER STRIP
         ===================================================================== */}
      <div className="an-holo-sweep relative overflow-hidden p-5 rounded-3xl bg-gradient-to-r from-slate-900 via-blue-950 to-slate-900 text-white border-2 border-blue-400/45 shadow-[0_9px_0_#0b1224,0_22px_38px_rgba(15,23,42,0.42),inset_0_1px_0_rgba(147,197,253,0.35)] space-y-4">
        <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4 relative z-10">
          <div className="flex items-center gap-3.5">
            <IsometricAnalyticsRig isLive={isLiveTelemetry} avgSla={liveSummaryMetrics.avgSla} />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-0.5 bg-emerald-500/20 text-emerald-300 rounded-full font-mono font-black text-[10px] border border-emerald-400/40 flex items-center gap-1.5">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      isLiveTelemetry ? 'bg-emerald-400 an-dot-breathe' : 'bg-slate-400'
                    }`}
                  />
                  <span>LIVE TELEMETRY</span>
                </span>
                <span className="px-2.5 py-0.5 bg-blue-500/20 text-sky-200 rounded-full font-mono font-black text-[10px] border border-blue-400/40 flex items-center gap-1">
                  <UserCheck className="w-3 h-3" />
                  <span>{currentInstructor.name}</span>
                </span>
                <span className="px-2.5 py-0.5 bg-slate-950/75 text-amber-300 rounded-full font-mono font-black text-[10px] border border-slate-700 flex items-center gap-1">
                  <Zap className="w-3 h-3" />
                  <span>{apiLatencyMs}ms</span>
                </span>
              </div>
              <h2 className="text-xl sm:text-2xl font-black text-white tracking-tight mt-1">
                Usage Analytics &amp; SLA Performance
              </h2>
              <p className="text-xs text-slate-300 font-medium">
                ComLab 1–3 real-time utilization, reservations &amp; incident telemetry •{' '}
                {new Date(liveNowMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setIsLiveTelemetry(!isLiveTelemetry);
                showToast(!isLiveTelemetry ? 'Live telemetry resumed.' : 'Live telemetry paused.');
              }}
              className={`px-3 py-2 rounded-xl text-xs font-mono font-black transition flex items-center gap-1.5 cursor-pointer border shadow-[0_4px_0_#020617] active:translate-y-0.5 ${
                isLiveTelemetry
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/50'
                  : 'bg-slate-800 text-slate-400 border-slate-700'
              }`}
            >
              <Radio className={`w-3.5 h-3.5 ${isLiveTelemetry ? 'an-dot-breathe' : ''}`} />
              <span>{isLiveTelemetry ? 'LIVE' : 'PAUSED'}</span>
            </button>

            <button
              type="button"
              onClick={handleRefresh}
              className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-sky-300 rounded-xl border border-slate-600 shadow-[0_4px_0_#020617] active:translate-y-0.5 text-xs font-black flex items-center gap-1.5 transition cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingData ? 'animate-spin' : ''}`} />
              <span>Sync</span>
            </button>

            <button
              type="button"
              onClick={handleExport}
              className="an-btn-3d px-3.5 py-2 bg-gradient-to-b from-blue-500 to-blue-600 hover:from-blue-400 hover:to-blue-600 text-white text-xs font-black rounded-xl transition flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
          </div>
        </div>

        {/* Integrated Filter Strip */}
        <div className="pt-3 border-t border-white/15 flex flex-wrap items-center justify-between gap-2.5 relative z-10">
          <div className="flex flex-wrap items-center gap-1 bg-slate-950/75 p-1 rounded-xl border border-slate-700 shadow-inner">
            {(['All', 'ComLab 1', 'ComLab 2', 'ComLab 3'] as const).map((labOpt) => (
              <button
                key={labOpt}
                type="button"
                onClick={() => setSelectedLabFilter(labOpt)}
                className={`px-3 py-1 rounded-lg font-mono text-[11px] font-black transition cursor-pointer ${
                  selectedLabFilter === labOpt
                    ? 'bg-sky-400 text-slate-950 shadow-[0_2px_0_#0369a1]'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {labOpt === 'All' ? 'All Labs' : labOpt}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center bg-slate-950/75 p-1 rounded-xl border border-slate-700 text-[11px] font-black shadow-inner">
              <button
                type="button"
                onClick={() => setInstructorScope('ALL_CAMPUS')}
                className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                  instructorScope === 'ALL_CAMPUS'
                    ? 'bg-emerald-400 text-slate-950 shadow-[0_2px_0_#065f46]'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                All Campus
              </button>
              <button
                type="button"
                onClick={() => setInstructorScope('MY_CLASSES')}
                className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                  instructorScope === 'MY_CLASSES'
                    ? 'bg-emerald-400 text-slate-950 shadow-[0_2px_0_#065f46]'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                My Classes
              </button>
            </div>

            <div className="flex items-center bg-slate-950/75 p-1 rounded-xl border border-slate-700 text-[11px] font-black shadow-inner">
              {(['Daily', 'Weekly', 'Monthly'] as const).map((tf) => (
                <button
                  key={tf}
                  type="button"
                  onClick={() => setTimeframe(tf)}
                  className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                    timeframe === tf
                      ? 'bg-blue-600 text-white shadow-[0_2px_0_#1e3a8a]'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {tf}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setIsEditModalOpen(true)}
              className="px-2.5 py-1.5 bg-slate-950/85 hover:bg-slate-800 text-amber-300 rounded-xl border border-slate-700 shadow-[0_3px_0_#020617] text-[11px] font-mono font-black flex items-center gap-1 transition cursor-pointer"
              title="Configure SLA Target"
            >
              <Settings className="w-3.5 h-3.5" />
              <span>SLA {targetSlaThreshold}%</span>
            </button>
          </div>
        </div>
      </div>

      {/* =====================================================================
          2. UPGRADED 3D EXTRUDED 4-METRIC KPI CARDS
         ===================================================================== */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => {
            setShowActiveHours(true);
            setDrillTab('sessions');
          }}
          className={`an-kpi-3d an-holo-sweep text-left p-4 sm:p-5 rounded-3xl bg-gradient-to-br from-slate-900 via-blue-900 to-blue-800 text-white border-2 cursor-pointer flex items-center justify-between gap-2 ${
            drillTab === 'sessions'
              ? 'border-sky-300 shadow-[0_8px_0_#0f172a,0_16px_28px_rgba(37,99,235,0.38),inset_0_1px_0_rgba(255,255,255,0.3)] ring-2 ring-sky-400/40'
              : 'border-blue-400/50 shadow-[0_7px_0_#0f172a,0_14px_24px_rgba(15,23,42,0.22),inset_0_1px_0_rgba(255,255,255,0.22)]'
          }`}
        >
          <div className="relative z-10 min-w-0">
            <span className="text-[10px] font-mono font-black text-sky-300 uppercase tracking-wider block">
              Active Hours
            </span>
            <p className="text-2xl sm:text-3xl font-black font-mono text-white mt-0.5 drop-shadow-[0_2px_4px_rgba(0,0,0,0.4)]">
              {liveSummaryMetrics.totalActive}h
            </p>
            <span className="text-[10.5px] text-sky-100/85 font-bold block truncate mt-0.5">
              {liveSummaryMetrics.activeNow} live • {liveSummaryMetrics.totalSessions} sessions
            </span>
          </div>
          <div
            className={`relative z-10 p-3 rounded-2xl bg-white/15 border border-sky-300/40 shadow-[0_4px_0_rgba(2,6,23,0.45),inset_0_1px_0_rgba(255,255,255,0.35)] shrink-0 ${
              isLiveTelemetry ? 'an-icon-float' : ''
            }`}
          >
            <Clock className="w-5 h-5 text-sky-200" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setShowReservations(true);
            setDrillTab('reservations');
          }}
          className={`an-kpi-3d an-holo-sweep text-left p-4 sm:p-5 rounded-3xl bg-gradient-to-br from-blue-700 via-indigo-700 to-slate-900 text-white border-2 cursor-pointer flex items-center justify-between gap-2 ${
            drillTab === 'reservations'
              ? 'border-cyan-300 shadow-[0_8px_0_#1e1b4b,0_16px_28px_rgba(79,70,229,0.4),inset_0_1px_0_rgba(255,255,255,0.3)] ring-2 ring-cyan-300/40'
              : 'border-indigo-400/50 shadow-[0_7px_0_#1e1b4b,0_14px_24px_rgba(15,23,42,0.22),inset_0_1px_0_rgba(255,255,255,0.22)]'
          }`}
        >
          <div className="relative z-10 min-w-0">
            <span className="text-[10px] font-mono font-black text-cyan-200 uppercase tracking-wider block">
              Reservations
            </span>
            <p className="text-2xl sm:text-3xl font-black font-mono text-white mt-0.5 drop-shadow-[0_2px_4px_rgba(0,0,0,0.4)]">
              {liveSummaryMetrics.totalRes}
            </p>
            <span className="text-[10.5px] text-indigo-100/85 font-bold block truncate mt-0.5">
              {liveSummaryMetrics.approvedRes} approved ({timeframe})
            </span>
          </div>
          <div
            className={`relative z-10 p-3 rounded-2xl bg-white/15 border border-cyan-300/40 shadow-[0_4px_0_rgba(15,23,42,0.45),inset_0_1px_0_rgba(255,255,255,0.35)] shrink-0 ${
              isLiveTelemetry ? 'an-icon-float' : ''
            }`}
            style={{ animationDelay: '0.6s' }}
          >
            <Calendar className="w-5 h-5 text-cyan-200" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => setIsEditModalOpen(true)}
          className="an-kpi-3d an-holo-sweep text-left p-4 sm:p-5 rounded-3xl bg-gradient-to-br from-emerald-600 via-teal-700 to-emerald-950 text-white border-2 border-emerald-300/55 shadow-[0_7px_0_#064e3b,0_14px_24px_rgba(6,78,59,0.28),inset_0_1px_0_rgba(255,255,255,0.28)] cursor-pointer flex items-center justify-between gap-2"
        >
          <div className="relative z-10 min-w-0">
            <span className="text-[10px] font-mono font-black text-emerald-200 uppercase tracking-wider block">
              SLA Compliance
            </span>
            <p className="text-2xl sm:text-3xl font-black font-mono text-white mt-0.5 drop-shadow-[0_2px_4px_rgba(0,0,0,0.4)]">
              {liveSummaryMetrics.avgSla}%
            </p>
            <span className="text-[10.5px] text-emerald-100/85 font-bold block truncate mt-0.5">
              {liveSummaryMetrics.operationalPCs}/{liveSummaryMetrics.totalPCs} PCs ready
            </span>
          </div>
          <div
            className={`relative z-10 p-3 rounded-2xl bg-white/15 border border-emerald-200/40 shadow-[0_4px_0_rgba(6,78,59,0.5),inset_0_1px_0_rgba(255,255,255,0.35)] shrink-0 ${
              isLiveTelemetry ? 'an-icon-float' : ''
            }`}
            style={{ animationDelay: '1.2s' }}
          >
            <ShieldCheck className="w-5 h-5 text-emerald-200" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setShowIncidents(true);
            setDrillTab('incidents');
          }}
          className={`an-kpi-3d an-holo-sweep text-left p-4 sm:p-5 rounded-3xl bg-gradient-to-br from-amber-500 via-orange-600 to-rose-800 text-white border-2 cursor-pointer flex items-center justify-between gap-2 ${
            drillTab === 'incidents'
              ? 'border-amber-200 shadow-[0_8px_0_#7f1d1d,0_16px_28px_rgba(225,29,72,0.4),inset_0_1px_0_rgba(255,255,255,0.32)] ring-2 ring-amber-300/40'
              : 'border-amber-300/55 shadow-[0_7px_0_#7f1d1d,0_14px_24px_rgba(127,29,29,0.28),inset_0_1px_0_rgba(255,255,255,0.25)]'
          }`}
        >
          <div className="relative z-10 min-w-0">
            <span className="text-[10px] font-mono font-black text-amber-100 uppercase tracking-wider block">
              Open Alerts
            </span>
            <p className="text-2xl sm:text-3xl font-black font-mono text-white mt-0.5 drop-shadow-[0_2px_4px_rgba(0,0,0,0.4)]">
              {liveSummaryMetrics.totalIncidents}
            </p>
            <span className="text-[10.5px] text-amber-50/90 font-bold block truncate mt-0.5">
              {liveSummaryMetrics.resolvedIncidents} resolved ({timeframe})
            </span>
          </div>
          <div
            className={`relative z-10 p-3 rounded-2xl bg-white/15 border border-amber-200/45 shadow-[0_4px_0_rgba(127,29,29,0.5),inset_0_1px_0_rgba(255,255,255,0.35)] shrink-0 ${
              isLiveTelemetry ? 'an-icon-float' : ''
            }`}
            style={{ animationDelay: '1.8s' }}
          >
            <AlertTriangle className="w-5 h-5 text-yellow-200" />
          </div>
        </button>
      </div>

      {/* =====================================================================
          3. MAIN ANALYTICAL SPLIT: ALL-BARS-MOVING 3D CHART + LIVE DRILL-DOWN
         ===================================================================== */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* LEFT (8 COLS): 3D BAR CHART WHERE EVERY BAR SMOOTHLY MOVES */}
        <div className="lg:col-span-8 an-panel-3d p-5 rounded-3xl flex flex-col justify-between space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 pb-3">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-slate-900 text-sky-300 shadow-[0_3px_0_#020617]">
                <BarChart3 className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-black text-slate-900 leading-tight">
                  {timeframe} Telemetry Breakdown
                </h3>
                <p className="text-[10.5px] text-slate-500 font-semibold">
                  Click any bar to inspect its real sessions, bookings, or open alerts
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-black">
              <button
                type="button"
                onClick={() => setShowActiveHours(!showActiveHours)}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-xl border-2 transition cursor-pointer ${
                  showActiveHours
                    ? 'bg-blue-50 border-blue-300 text-blue-800 shadow-[0_2px_0_#93c5fd]'
                    : 'bg-slate-100 border-slate-200 text-slate-400'
                }`}
              >
                <span className="w-2.5 h-2.5 rounded-xs bg-[#2563eb]" />
                <span>Hours</span>
              </button>

              <button
                type="button"
                onClick={() => setShowReservations(!showReservations)}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-xl border-2 transition cursor-pointer ${
                  showReservations
                    ? 'bg-sky-50 border-sky-300 text-sky-800 shadow-[0_2px_0_#7dd3fc]'
                    : 'bg-slate-100 border-slate-200 text-slate-400'
                }`}
              >
                <span className="w-2.5 h-2.5 rounded-xs bg-[#38bdf8]" />
                <span>Bookings</span>
              </button>

              <button
                type="button"
                onClick={() => setShowIncidents(!showIncidents)}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-xl border-2 transition cursor-pointer ${
                  showIncidents
                    ? 'bg-rose-50 border-rose-300 text-rose-800 shadow-[0_2px_0_#fda4af]'
                    : 'bg-slate-100 border-slate-200 text-slate-400'
                }`}
              >
                <span className="w-2.5 h-2.5 rounded-xs bg-[#f43f5e]" />
                <span>Alerts</span>
              </button>
            </div>
          </div>

          {/* 3D TELEMETRY BAR CHART (FIXED-HEIGHT TRACK SO ALL BARS MOVE SMOOTHLY) */}
          <div className="h-[300px] bg-slate-950 rounded-2xl border-2 border-slate-800 px-4 pt-7 pb-4 flex items-end relative overflow-hidden shadow-[inset_0_4px_14px_rgba(0,0,0,0.65)]">
            {isLiveTelemetry && (
              <div className="an-laser-line absolute left-0 right-0 h-0.5 bg-gradient-to-r from-transparent via-sky-400/65 to-transparent pointer-events-none z-20" />
            )}

            {/* Dynamic Real Y-Axis Gridlines */}
            <div className="absolute inset-x-4 top-10 bottom-11 flex flex-col justify-between text-[10px] font-mono font-bold text-slate-500 pointer-events-none">
              {[1, 0.75, 0.5, 0.25, 0].map((ratio) => (
                <div key={ratio} className="flex items-center gap-2">
                  <span className="w-7 text-right">{Math.round(maxYValue * ratio)}</span>
                  <div className={`w-full border-b ${ratio === 0 ? 'border-slate-700' : 'border-slate-800/85'}`} />
                </div>
              ))}
            </div>

            {/* Grouped Smoothly Moving 3D Bars */}
            <div className="w-full pl-9 pr-2 flex justify-around items-end relative z-10">
              {chartData.map((group, idx) => {
                const isActiveH = group.activeHours > 0;
                const isActiveR = group.reservations > 0;
                const isActiveI = group.incidents > 0;

                const h1 = isActiveH
                  ? Math.min(96, Math.max(22, (group.activeHours / maxYValue) * 92))
                  : 14;
                const h2 = isActiveR
                  ? Math.min(96, Math.max(22, (group.reservations / maxYValue) * 92))
                  : 14;
                const h3 = isActiveI
                  ? Math.min(96, Math.max(22, (group.incidents / maxYValue) * 92))
                  : 14;

                const isWideMode = chartData.length <= 3;
                const barWidth = isWideMode ? 'w-9 sm:w-11' : 'w-4 sm:w-5.5';
                const isGroupSelected = selectedGroupId === group.id;

                return (
                  <div
                    key={group.id}
                    className={`flex flex-col items-center px-2 py-1 rounded-xl transition ${
                      isGroupSelected ? 'bg-white/5 ring-1 ring-sky-400/45' : ''
                    }`}
                  >
                    <div
                      className={`flex items-end ${
                        isWideMode ? 'gap-2.5 sm:gap-4' : 'gap-1 sm:gap-1.5'
                      }`}
                    >
                      {showActiveHours && (
                        <div
                          onClick={() => handleBarClick(group, 'sessions')}
                          onMouseEnter={() => setHoveredBar({ groupIdx: idx, barType: 'hours' })}
                          onMouseLeave={() => setHoveredBar(null)}
                          className="flex flex-col items-center relative cursor-pointer"
                        >
                          <span className="text-[9.5px] font-mono font-black text-sky-300 mb-1">
                            {group.activeHours}
                          </span>
                          {/* Recessed 3D Telemetry Channel */}
                          <div
                            className={`${barWidth} h-[196px] rounded-t-md bg-slate-900/55 border border-slate-800/80 flex items-end overflow-hidden p-[1px]`}
                          >
                            <div
                              style={{
                                height: `${h1}%`,
                                animationDelay: `${idx * 0.45}s`,
                                backgroundImage: isActiveH
                                  ? 'repeating-linear-gradient(-45deg, rgba(255,255,255,0.22) 0 6px, transparent 6px 12px), linear-gradient(0deg, #1e3a8a, #2563eb, #38bdf8)'
                                  : 'repeating-linear-gradient(-45deg, rgba(147,197,253,0.18) 0 6px, transparent 6px 12px), linear-gradient(0deg, #0f172a, #1e3a8a, #3b82f6)',
                              }}
                              className={`w-full an-bar-3d rounded-t-sm border-t-2 ${
                                isActiveH
                                  ? `border-sky-200 shadow-[0_0_14px_rgba(37,99,235,0.55)] ${
                                      isLiveTelemetry ? 'an-bar-live-active' : ''
                                    }`
                                  : `border-sky-400/75 ${isLiveTelemetry ? 'an-bar-live-standby' : ''}`
                              }`}
                            />
                          </div>
                          {hoveredBar?.groupIdx === idx && hoveredBar?.barType === 'hours' && (
                            <div className="absolute -top-7 left-1/2 -translate-x-1/2 bg-white text-slate-950 text-[10px] font-mono font-black px-2 py-0.5 rounded-lg shadow-lg z-30 whitespace-nowrap border border-blue-400">
                              {group.activeHours} hrs ({group.matchedSessions.length} ses)
                            </div>
                          )}
                        </div>
                      )}

                      {showReservations && (
                        <div
                          onClick={() => handleBarClick(group, 'reservations')}
                          onMouseEnter={() => setHoveredBar({ groupIdx: idx, barType: 'res' })}
                          onMouseLeave={() => setHoveredBar(null)}
                          className="flex flex-col items-center relative cursor-pointer"
                        >
                          <span className="text-[9.5px] font-mono font-black text-cyan-200 mb-1">
                            {group.reservations}
                          </span>
                          <div
                            className={`${barWidth} h-[196px] rounded-t-md bg-slate-900/55 border border-slate-800/80 flex items-end overflow-hidden p-[1px]`}
                          >
                            <div
                              style={{
                                height: `${h2}%`,
                                animationDelay: `${idx * 0.45 + 0.55}s`,
                                backgroundImage: isActiveR
                                  ? 'repeating-linear-gradient(-45deg, rgba(255,255,255,0.24) 0 6px, transparent 6px 12px), linear-gradient(0deg, #0369a1, #06b6d4, #6ee7b7)'
                                  : 'repeating-linear-gradient(-45deg, rgba(103,232,249,0.18) 0 6px, transparent 6px 12px), linear-gradient(0deg, #0f172a, #155e75, #22d3ee)',
                              }}
                              className={`w-full an-bar-3d rounded-t-sm border-t-2 ${
                                isActiveR
                                  ? `border-white shadow-[0_0_14px_rgba(56,189,248,0.55)] ${
                                      isLiveTelemetry ? 'an-bar-live-active' : ''
                                    }`
                                  : `border-cyan-300/75 ${isLiveTelemetry ? 'an-bar-live-standby' : ''}`
                              }`}
                            />
                          </div>
                          {hoveredBar?.groupIdx === idx && hoveredBar?.barType === 'res' && (
                            <div className="absolute -top-7 left-1/2 -translate-x-1/2 bg-white text-slate-950 text-[10px] font-mono font-black px-2 py-0.5 rounded-lg shadow-lg z-30 whitespace-nowrap border border-sky-400">
                              {group.reservations} Booking(s)
                            </div>
                          )}
                        </div>
                      )}

                      {showIncidents && (
                        <div
                          onClick={() => handleBarClick(group, 'incidents')}
                          onMouseEnter={() => setHoveredBar({ groupIdx: idx, barType: 'maint' })}
                          onMouseLeave={() => setHoveredBar(null)}
                          className="flex flex-col items-center relative cursor-pointer"
                        >
                          <span className="text-[9.5px] font-mono font-black text-rose-300 mb-1">
                            {group.incidents}
                          </span>
                          <div
                            className={`${barWidth} h-[196px] rounded-t-md bg-slate-900/55 border border-slate-800/80 flex items-end overflow-hidden p-[1px]`}
                          >
                            <div
                              style={{
                                height: `${h3}%`,
                                animationDelay: `${idx * 0.45 + 1.1}s`,
                                backgroundImage: isActiveI
                                  ? 'repeating-linear-gradient(-45deg, rgba(255,255,255,0.22) 0 6px, transparent 6px 12px), linear-gradient(0deg, #9f1239, #f43f5e, #fcd34d)'
                                  : 'repeating-linear-gradient(-45deg, rgba(253,164,175,0.18) 0 6px, transparent 6px 12px), linear-gradient(0deg, #0f172a, #881337, #fb7185)',
                              }}
                              className={`w-full an-bar-3d rounded-t-sm border-t-2 ${
                                isActiveI
                                  ? `border-amber-200 shadow-[0_0_14px_rgba(244,63,94,0.55)] ${
                                      isLiveTelemetry ? 'an-bar-live-active' : ''
                                    }`
                                  : `border-rose-300/70 ${isLiveTelemetry ? 'an-bar-live-standby' : ''}`
                              }`}
                            />
                          </div>
                          {hoveredBar?.groupIdx === idx && hoveredBar?.barType === 'maint' && (
                            <div className="absolute -top-7 left-1/2 -translate-x-1/2 bg-white text-slate-950 text-[10px] font-mono font-black px-2 py-0.5 rounded-lg shadow-lg z-30 whitespace-nowrap border border-rose-400">
                              {group.incidents} Open Alert(s)
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => setSelectedGroupId(isGroupSelected ? null : group.id)}
                      className={`text-[11px] font-mono font-black mt-2 cursor-pointer transition ${
                        isGroupSelected ? 'text-white underline' : 'text-sky-300 hover:text-white'
                      }`}
                    >
                      {group.label}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* SMOOTH LIVE TELEMETRY HEARTBEAT SIGNAL STRIP */}
          <div className="bg-slate-900 text-white rounded-2xl px-4 py-2.5 border border-slate-800 shadow-[0_4px_0_#020617] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Activity className={`w-4 h-4 text-emerald-400 ${isLiveTelemetry ? 'an-dot-breathe' : ''}`} />
              <span className="text-[10px] font-mono font-black text-sky-300 uppercase">
                Live Signal
              </span>
              <svg viewBox="0 0 180 24" className="w-32 sm:w-44 h-5 overflow-visible">
                <polyline
                  points="0,12 24,12 34,4 44,20 54,12 88,12 98,5 108,19 118,12 152,12 160,6 168,18 180,12"
                  fill="none"
                  stroke="#34d399"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className={isLiveTelemetry ? 'an-ecg-flow' : 'opacity-40'}
                />
              </svg>
            </div>
            <div className="flex items-center gap-3 text-[10.5px] font-mono font-bold text-slate-300">
              <span>
                Ping: <strong className="text-emerald-300">{apiLatencyMs}ms</strong>
              </span>
              <span>
                Last Sync:{' '}
                <strong className="text-sky-300">
                  {lastSyncedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                </strong>
              </span>
            </div>
          </div>
        </div>

        {/* RIGHT (4 COLS): 3D INTERACTIVE LIVE DRILL-DOWN INSPECTOR */}
        <div className="lg:col-span-4 bg-gradient-to-b from-slate-900 via-blue-950 to-slate-900 text-white p-5 rounded-3xl border-2 border-blue-400/45 shadow-[0_9px_0_#0b1224,0_20px_36px_rgba(15,23,42,0.38),inset_0_1px_0_rgba(147,197,253,0.3)] flex flex-col justify-between space-y-3.5">
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-2 border-b border-slate-800 pb-3">
              <div className="min-w-0">
                <span className="text-[10px] font-mono font-black text-sky-300 uppercase flex items-center gap-1">
                  <Layers className="w-3 h-3" /> Live Drill-Down
                </span>
                <h3 className="font-black text-white text-sm truncate mt-0.5">{drillContext.title}</h3>
              </div>
              {selectedGroupId && (
                <button
                  type="button"
                  onClick={() => setSelectedGroupId(null)}
                  className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-300 text-[10px] font-mono font-black cursor-pointer shrink-0"
                >
                  Reset
                </button>
              )}
            </div>

            {/* Drill-Down Category Tabs */}
            <div className="grid grid-cols-3 gap-1 bg-slate-950/85 p-1 rounded-xl border border-slate-800 text-[10px] font-mono font-black shadow-inner">
              <button
                type="button"
                onClick={() => setDrillTab('sessions')}
                className={`py-1.5 rounded-lg transition cursor-pointer ${
                  drillTab === 'sessions'
                    ? 'bg-blue-600 text-white shadow-[0_2px_0_#1e3a8a]'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Sessions ({drillContext.sessions.length})
              </button>
              <button
                type="button"
                onClick={() => setDrillTab('reservations')}
                className={`py-1.5 rounded-lg transition cursor-pointer ${
                  drillTab === 'reservations'
                    ? 'bg-sky-400 text-slate-950 shadow-[0_2px_0_#0369a1]'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Bookings ({drillContext.reservations.length})
              </button>
              <button
                type="button"
                onClick={() => setDrillTab('incidents')}
                className={`py-1.5 rounded-lg transition cursor-pointer ${
                  drillTab === 'incidents'
                    ? 'bg-rose-500 text-white shadow-[0_2px_0_#881337]'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Alerts ({drillContext.incidents.length})
              </button>
            </div>

            {/* Live Record Feed */}
            <div className="space-y-2 max-h-[250px] overflow-y-auto pr-1">
              {drillTab === 'sessions' && (
                drillContext.sessions.length > 0 ? (
                  drillContext.sessions.slice(0, 8).map((s) => (
                    <div
                      key={s.id}
                      className="p-2.5 rounded-xl bg-slate-950/80 border border-slate-800 hover:border-blue-500/50 transition flex items-center justify-between gap-2 text-xs shadow-[0_3px_0_#020617]"
                    >
                      <div className="min-w-0">
                        <p className="font-black text-white truncate">{s.studentName}</p>
                        <span className="text-[10px] font-mono text-sky-300 block">
                          {s.workstation} • {s.labKey}
                        </span>
                      </div>
                      <div className="text-right shrink-0 font-mono">
                        <span
                          className={`text-[9.5px] font-black px-1.5 py-0.5 rounded ${
                            s.isActive
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : 'bg-slate-800 text-slate-300'
                          }`}
                        >
                          {s.isActive ? 'LIVE' : 'DONE'}
                        </span>
                        <span className="block text-[10px] text-slate-400 mt-0.5">
                          {getRealSessionMinutes(s)}m
                        </span>
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="p-6 text-center rounded-2xl bg-slate-950/60 border border-dashed border-slate-800 text-slate-400 space-y-1">
                    <Monitor className="w-6 h-6 mx-auto text-slate-600" />
                    <p className="text-xs font-bold">No workstation sessions in this range.</p>
                  </div>
                )
              )}

              {drillTab === 'reservations' && (
                drillContext.reservations.length > 0 ? (
                  drillContext.reservations.slice(0, 8).map((r) => (
                    <div
                      key={r.id}
                      className="p-2.5 rounded-xl bg-slate-950/80 border border-slate-800 hover:border-sky-500/50 transition flex items-center justify-between gap-2 text-xs shadow-[0_3px_0_#020617]"
                    >
                      <div className="min-w-0">
                        <p className="font-black text-white truncate">{r.title}</p>
                        <span className="text-[10px] font-mono text-sky-300 block truncate">
                          {r.labKey} • {r.timeLabel}
                        </span>
                      </div>
                      <span
                        className={`text-[9.5px] font-mono font-black px-2 py-0.5 rounded shrink-0 ${
                          r.status === 'APPROVED' || r.status === 'CONFIRMED'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-amber-500/20 text-amber-300'
                        }`}
                      >
                        {r.status}
                      </span>
                    </div>
                  ))
                ) : (
                  <div className="p-6 text-center rounded-2xl bg-slate-950/60 border border-dashed border-slate-800 text-slate-400 space-y-1">
                    <Calendar className="w-6 h-6 mx-auto text-slate-600" />
                    <p className="text-xs font-bold">No reservations in this range.</p>
                  </div>
                )
              )}

              {drillTab === 'incidents' && (
                drillContext.incidents.length > 0 ? (
                  drillContext.incidents.slice(0, 8).map((inc) => (
                    <div
                      key={inc.id}
                      className="p-2.5 rounded-xl bg-slate-950/80 border border-slate-800 hover:border-rose-500/50 transition flex items-center justify-between gap-2 text-xs shadow-[0_3px_0_#020617]"
                    >
                      <div className="min-w-0">
                        <p className="font-black text-white truncate">{inc.title}</p>
                        <span className="text-[10px] font-mono text-rose-300 block truncate">
                          {inc.workstation} • {inc.labKey}
                        </span>
                      </div>
                      <span className="text-[9.5px] font-mono font-black px-2 py-0.5 rounded bg-rose-500/25 text-rose-200 border border-rose-400/40 shrink-0">
                        {inc.priority}
                      </span>
                    </div>
                  ))
                ) : (
                  <div className="p-6 text-center rounded-2xl bg-slate-950/60 border border-dashed border-slate-800 text-slate-400 space-y-1">
                    <Wrench className="w-6 h-6 mx-auto text-emerald-500/70" />
                    <p className="text-xs font-bold text-emerald-300">Zero open incidents in this range.</p>
                  </div>
                )
              )}
            </div>
          </div>

          {/* SLA Status Footer */}
          <button
            type="button"
            onClick={() => setIsEditModalOpen(true)}
            className={`w-full p-3 rounded-2xl border flex items-center justify-between text-xs font-black cursor-pointer transition hover:brightness-110 shadow-[0_4px_0_rgba(2,6,23,0.5)] ${
              Number(liveSummaryMetrics.avgSla) >= targetSlaThreshold
                ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-300'
                : 'bg-rose-500/20 border-rose-400/40 text-rose-200'
            }`}
          >
            <span className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4" />
              SLA Target ({targetSlaThreshold}%)
            </span>
            <span className="font-mono font-black text-sm text-white">{liveSummaryMetrics.avgSla}%</span>
          </button>
        </div>
      </div>

      {/* =====================================================================
          4. SINGLE CLEAN COMLAB 1–3 RESOURCE MATRIX
         ===================================================================== */}
      <div className="an-panel-3d p-5 rounded-3xl space-y-3.5">
        <div className="flex flex-wrap justify-between items-center gap-2 border-b border-slate-200 pb-3">
          <div>
            <h3 className="font-black text-slate-900 text-base">ComLab 1–3 Resource Matrix</h3>
            <p className="text-[11px] text-slate-500 font-semibold">
              Click any laboratory row to filter the chart and inspect its live records
            </p>
          </div>
          <div className="flex items-center gap-2 text-[10px] font-mono font-black">
            <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200">
              ● Optimal
            </span>
            <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200">
              ● High Load
            </span>
            <span className="px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 border border-rose-200">
              ● Critical SLA
            </span>
          </div>
        </div>

        <div className="overflow-x-auto rounded-2xl border-2 border-slate-200">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-900 text-sky-300 font-mono text-[10px] font-black uppercase tracking-wider">
                <th className="py-3 px-4">Laboratory</th>
                <th className="py-3 px-4 text-center">Live Occupancy</th>
                <th className="py-3 px-4 text-center">Ready PCs</th>
                <th className="py-3 px-4 text-center">Bookings</th>
                <th className="py-3 px-4 text-center">Active Hrs</th>
                <th className="py-3 px-4 text-center">SLA</th>
                <th className="py-3 px-4 text-center">Alerts</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 font-semibold text-slate-700 bg-white">
              {filteredTableData.map((row) => {
                const isSelected = selectedLabFilter === row.shortCode;
                return (
                  <tr
                    key={row.id}
                    onClick={() => setSelectedLabFilter(isSelected ? 'All' : row.shortCode)}
                    className={`transition cursor-pointer ${
                      isSelected ? 'bg-blue-50/90' : 'hover:bg-slate-50'
                    }`}
                  >
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-3">
                        <div className="p-1 rounded-xl bg-slate-900 border border-slate-700 shadow-[0_3px_0_#020617]">
                          <MiniAnalyticsLabPcIcon shortCode={row.shortCode} status={row.status} isLive={isLiveTelemetry} />
                        </div>
                        <div>
                          <span className="block text-xs font-black text-slate-900">{row.labName}</span>
                          <span className="text-[10px] font-mono text-blue-600 font-bold">
                            {row.vlan} • {row.status}
                          </span>
                        </div>
                      </div>
                    </td>

                    <td className="py-3 px-4">
                      <div className="w-28 mx-auto space-y-1 font-mono text-[10px]">
                        <div className="flex justify-between font-black text-slate-700">
                          <span>{row.activeNow} live</span>
                          <span>{row.loadPct}%</span>
                        </div>
                        <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-700 ${
                              isLiveTelemetry ? 'an-gauge-live' : ''
                            }`}
                            style={{
                              width: `${Math.max(8, row.loadPct)}%`,
                              backgroundImage:
                                'repeating-linear-gradient(-45deg, rgba(255,255,255,0.28) 0 5px, transparent 5px 10px), linear-gradient(90deg, #2563eb, #38bdf8)',
                            }}
                          />
                        </div>
                      </div>
                    </td>

                    <td className="py-3 px-4 font-mono font-black text-center text-slate-900">
                      {row.operationalPCs}/{row.totalPCs}
                      <span className="block text-[9.5px] text-emerald-600">{row.uptimePct}%</span>
                    </td>

                    <td className="py-3 px-4 font-mono font-black text-center text-slate-900">
                      {row.reservations}
                    </td>

                    <td className="py-3 px-4 font-mono font-black text-center text-blue-700">
                      {row.activeHours} hrs
                    </td>

                    <td className="py-3 px-4 font-mono text-center">
                      <span
                        className={`px-2 py-0.5 rounded-lg text-[10px] font-black border ${
                          row.slaScore >= targetSlaThreshold
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-rose-50 text-rose-700 border-rose-200'
                        }`}
                      >
                        {row.slaScore}%
                      </span>
                    </td>

                    <td className="py-3 px-4 font-mono text-center">
                      <span
                        className={`px-2 py-0.5 rounded-lg font-black ${
                          row.incidents === 0
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-rose-50 text-rose-700 border border-rose-200'
                        }`}
                      >
                        {row.incidents}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* SLA TARGET CONFIGURATION MODAL */}
      {isEditModalOpen && (
        <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveSlaSettings}
            className="bg-white rounded-3xl p-6 w-full max-w-md border-2 border-blue-400 shadow-[0_12px_0_#1e3a8a,0_25px_50px_rgba(0,0,0,0.5)] space-y-4"
          >
            <div className="flex justify-between items-center border-b border-slate-200 pb-3">
              <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
                <Settings className="w-5 h-5 text-blue-600" />
                <span>Configure ComLab 1–3 SLA Target</span>
              </h3>
              <button
                type="button"
                onClick={() => setIsEditModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs font-bold text-slate-700">
              <div>
                <label className="block mb-1">Target SLA Threshold (%)</label>
                <input
                  type="number"
                  step="0.1"
                  min={50}
                  max={100}
                  value={targetSlaThreshold}
                  onChange={(e) => setTargetSlaThreshold(parseFloat(e.target.value) || 95)}
                  className="w-full bg-slate-50 p-2.5 rounded-xl border-2 border-slate-300 text-slate-900 font-mono font-black focus:outline-none focus:border-blue-600"
                />
                <p className="text-[10.5px] text-slate-500 mt-1 font-medium">
                  Labs below this threshold are flagged as Critical SLA.
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setIsEditModalOpen(false)}
                className="px-4 py-2 bg-slate-100 text-slate-700 rounded-xl text-xs font-black cursor-pointer hover:bg-slate-200 transition"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="an-btn-3d px-5 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-black cursor-pointer transition"
              >
                Save Target
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export default UsageAnalyticsView;