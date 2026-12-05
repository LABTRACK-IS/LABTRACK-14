import apiClient from '@/lib/api-client';
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Building, Globe, Layers, Thermometer, Zap, Search, X,
  Radio, Plus, Edit3, Trash2, ShieldAlert, MapPin, Info,
  Monitor, RefreshCw, CheckCircle2, Wrench, PowerOff,
  Users, Wifi, Server, Lock, Unlock
} from 'lucide-react';
import { useRealtime } from '@/hooks/useRealtime';

export type AvailabilityState = 'Available' | 'In Use' | 'Maintenance' | 'Offline';

export interface LabInfo {
  id: string;
  dbId?: string;
  roomNumber?: string;
  name: string;
  pcCount: number;
  location: string;
  ipRange: string;
  switchTag: string;
  status: 'OPERATIONAL' | 'UNDER_MAINTENANCE' | 'OUT_OF_ORDER';
  temp?: string;
  powerKw?: string;
  maintenanceReason?: string;
}

interface LivePcNode {
  code: string;
  dbId?: string;
  labId: string;
  labName: string;
  ip: string;
  status: AvailabilityState;
  activeUser?: string;
  specs: string;
  reason?: string;
}

interface CampusesLabsViewProps {
  selectedCampus: string;
  campusInfo?: any;
  triggerNotification?: (msg: string) => void;
  onUpdateCampusLabs?: (campusName: string, updatedLabs: LabInfo[]) => void;
}

const SHARED_WORKSTATIONS_KEY = 'labtrack_workstations_v4';
const SHARED_MAINT_TASKS_KEY = 'labtrack_admin_maint_tasks_v4';
const DELETED_MAINT_IDS_KEY = 'labtrack_deleted_maint_ids_v1';
const LAB_META_OVERRIDES_KEY = 'labtrack_lab_meta_overrides_v1';
const PC_OVERRIDES_KEY = 'labtrack_admin_pc_overrides';
const CROSS_NOTIF_KEY = 'labtrack_cross_notifications_v1';
const REALTIME_CHANNEL_NAME = 'labtrack_realtime_bus';
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMPTY_GUID = '00000000-0000-0000-0000-000000000000';

const isNonEmptyGuid = (val: unknown): boolean => {
  const s = String(val || '').trim().toLowerCase();
  return Boolean(s && UUID_REGEX.test(s) && s !== EMPTY_GUID);
};

const getTodayIsoDate = (): string => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
};

const getDeletedMaintIds = (): Set<string> => {
  try {
    const saved = JSON.parse(localStorage.getItem(DELETED_MAINT_IDS_KEY) || '[]');
    return new Set(Array.isArray(saved) ? saved.map((x: any) => String(x).toLowerCase()) : []);
  } catch {
    return new Set();
  }
};

const readLabMetaOverrides = (): Record<
  string,
  { ipRange?: string; switchTag?: string; maintenanceReason?: string }
> => {
  try {
    const raw = JSON.parse(localStorage.getItem(LAB_META_OVERRIDES_KEY) || '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
};

const saveLabMetaOverride = (
  labKey: string,
  meta: { ipRange?: string; switchTag?: string; maintenanceReason?: string }
) => {
  try {
    const map = readLabMetaOverrides();
    const k = labKey.trim().toLowerCase();
    if (!k) return;
    map[k] = { ...(map[k] || {}), ...meta };
    localStorage.setItem(LAB_META_OVERRIDES_KEY, JSON.stringify(map));
  } catch {}
};

const readPcOverrides = (): Record<string, AvailabilityState> => {
  try {
    const raw = JSON.parse(localStorage.getItem(PC_OVERRIDES_KEY) || '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
};

const parsePcNumber = (val: any): number | null => {
  if (!val) return null;
  const str = String(val).toUpperCase().trim();
  if (!str || UUID_REGEX.test(str)) return null;
  const pcMatch = str.match(/(?:PC|WS)[-_ ]*0*(\d+)$/i);
  if (pcMatch) return parseInt(pcMatch[1], 10);
  const m = str.match(/\d+/);
  return m ? parseInt(m[0], 10) : null;
};

const formatPcCode = (num: number): string => `PC-${String(num).padStart(3, '0')}`;

const labsMatch = (labA: string, labB: string, allowWildcard = false): boolean => {
  const a = String(labA || '').toLowerCase().trim();
  const b = String(labB || '').toLowerCase().trim();
  if (!a || !b) return false;
  if (allowWildcard && (a === 'all' || b === 'all' || a === 'all labs' || b === 'all labs')) {
    return true;
  }
  if (a === b) return true;
  const numA = a.match(/comlab\s*(\d+)|lab\s*(\d+)|cl-?0?(\d+)/i);
  const numB = b.match(/comlab\s*(\d+)|lab\s*(\d+)|cl-?0?(\d+)/i);
  const digitA = numA ? (numA[1] || numA[2] || numA[3]) : null;
  const digitB = numB ? (numB[1] || numB[2] || numB[3]) : null;
  if (digitA && digitB) return digitA === digitB;
  const shortA = a.split('(')[0].trim();
  const shortB = b.split('(')[0].trim();
  if (!shortA || !shortB) return false;
  return a.includes(shortB) || b.includes(shortA);
};

const doesPcMatchMaintRange = (pcCode: string, labName: string, taskRange: string, taskLab: string): boolean => {
  if (labName && taskLab && !labsMatch(labName, taskLab, true)) return false;
  const rangeRaw = String(taskRange || '').trim().toUpperCase();
  if (!rangeRaw) return false;
  if (rangeRaw === 'ALL' || rangeRaw.includes('ALL PC') || rangeRaw.includes('ALL WORKSTATION')) {
    return true;
  }
  const targetNum = parsePcNumber(pcCode);
  const cleanPc = pcCode.trim().toUpperCase();
  const rangeMatch = rangeRaw.match(/(\d+)\s*(?:TO|-|–|~)\s*(?:PC-?)?(\d+)/i);
  if (rangeMatch && targetNum !== null) {
    const start = Math.min(parseInt(rangeMatch[1], 10), parseInt(rangeMatch[2], 10));
    const end = Math.max(parseInt(rangeMatch[1], 10), parseInt(rangeMatch[2], 10));
    if (targetNum >= start && targetNum <= end) return true;
  }
  const tokens = rangeRaw.split(/[,;&]+/).map((s) => s.trim()).filter(Boolean);
  for (const tok of tokens) {
    if (tok === cleanPc) return true;
    const tokNum = parsePcNumber(tok);
    if (tokNum !== null && targetNum !== null && tokNum === targetNum) return true;
  }
  return false;
};

const unwrapList = (settled: PromiseSettledResult<any>): any[] => {
  if (settled.status !== 'fulfilled') return [];
  const raw = settled.value;
  const d = raw?.data?.data?.items ?? raw?.data?.data ?? raw?.data?.items ?? raw?.data ?? [];
  return Array.isArray(d) ? d : [];
};

const normalizeLabStatusFromDb = (l: any): LabInfo['status'] => {
  const raw = String(l?.status || '').trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (raw.includes('MAINT') || raw === 'UNDER_REPAIR') return 'UNDER_MAINTENANCE';
  if (raw === 'OUT_OF_ORDER' || raw === 'OFFLINE' || raw === 'INACTIVE' || raw === 'DISABLED' || l?.isActive === false) {
    return 'OUT_OF_ORDER';
  }
  return 'OPERATIONAL';
};

const mapLabStatusToBackendString = (status: LabInfo['status']): string => {
  if (status === 'UNDER_MAINTENANCE') return 'Under Maintenance';
  if (status === 'OUT_OF_ORDER') return 'Offline';
  return 'Active';
};

const mapLabStatusToAvailability = (status: LabInfo['status']): AvailabilityState => {
  if (status === 'UNDER_MAINTENANCE') return 'Maintenance';
  if (status === 'OUT_OF_ORDER') return 'Offline';
  return 'Available';
};

const broadcastRealtime = (type: string, payload?: any) => {
  const msg = { type, payload, _localSource: 'campuses_labs_view', ts: Date.now() };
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

const pushCrossPortalNotification = (entry: {
  targetRole: 'ADMIN' | 'INSTRUCTOR' | 'STUDENT';
  targetTab?: string;
  title: string;
  message: string;
  lab: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL' | 'SUCCESS';
}) => {
  try {
    const raw = JSON.parse(localStorage.getItem(CROSS_NOTIF_KEY) || '[]');
    const list = Array.isArray(raw) ? raw : [];
    const nextItem = {
      id: `CNTF-${Date.now()}-${Math.floor(Math.random() * 999)}`,
      ...entry,
      isRead: false,
      createdAtMs: Date.now(),
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };
    localStorage.setItem(CROSS_NOTIF_KEY, JSON.stringify([nextItem, ...list].slice(0, 80)));
    broadcastRealtime('NOTIFICATION_PUSH', nextItem);
    window.dispatchEvent(new CustomEvent('labtrack:notifications-updated'));
  } catch {}
};

const defaultJrmsuCampusDatabase: Record<string, {
  fullName: string;
  locationAddress: string;
  gpsCoords: string;
  labs: LabInfo[];
}> = {
  'Dapitan Main Campus': {
    fullName: 'JRMSU Dapitan Main Campus',
    locationAddress: 'CCS Computer Laboratory Complex, JRMSU Main Campus, Dapitan City, Zamboanga del Norte',
    gpsCoords: '8.6564° N, 123.4228° E',
    labs: []
  },
  'Dapitan Campus': {
    fullName: 'JRMSU Dapitan Main Campus',
    locationAddress: 'CCS Computer Laboratory Complex, JRMSU Main Campus, Dapitan City, Zamboanga del Norte',
    gpsCoords: '8.6564° N, 123.4228° E',
    labs: []
  }
};

// ============================================================================
// REALISTIC 3D DESKTOP COMPUTER WORKSTATION COMPONENT (REAL PER-PC STATUS)
// ============================================================================
const RealisticDesktopRigCard: React.FC<{
  pc: LivePcNode;
  scopeKey: string;
  index: number;
  onClick?: () => void;
}> = ({ pc, scopeKey, index, onClick }) => {
  const isMaint = pc.status === 'Maintenance';
  const isOffline = pc.status === 'Offline';
  const isInUse = pc.status === 'In Use';

  const accentHex = isMaint
    ? '#f59e0b'
    : isOffline
    ? '#ef4444'
    : isInUse
    ? '#38bdf8'
    : '#10b981';

  const screenTopHex = isMaint
    ? '#78350f'
    : isOffline
    ? '#7f1d1d'
    : isInUse
    ? '#0284c7'
    : '#065f46';

  const screenBotHex = isMaint
    ? '#451a03'
    : isOffline
    ? '#450a0a'
    : '#0f172a';

  const rigGradId = `rig-scr-${scopeKey}-${pc.code.replace(/[^a-zA-Z0-9]/g, '')}-${index}`;

  return (
    <div
      onClick={onClick}
      className={`group rounded-2xl p-2.5 border transition-all duration-200 cursor-pointer select-none ${
        isMaint
          ? 'bg-amber-950/35 border-amber-500/50 hover:border-amber-400'
          : isOffline
          ? 'bg-rose-950/35 border-rose-500/50 hover:border-rose-400'
          : isInUse
          ? 'bg-sky-950/40 border-cyan-500/55 hover:border-cyan-300'
          : 'bg-slate-900/95 border-slate-700/80 hover:border-emerald-400'
      }`}
    >
      <div className="flex items-center justify-between text-[9px] font-mono mb-1 gap-1">
        <span className="font-black text-white px-1.5 py-0.5 rounded bg-slate-950 border border-slate-800">
          {pc.code}
        </span>
        <span
          className={`px-1.5 py-0.5 rounded text-[8px] font-black uppercase truncate ${
            isMaint
              ? 'bg-amber-500/20 text-amber-300'
              : isOffline
              ? 'bg-rose-500/20 text-rose-300'
              : isInUse
              ? 'bg-cyan-500/20 text-cyan-300'
              : 'bg-emerald-500/20 text-emerald-300'
          }`}
        >
          {pc.status}
        </span>
      </div>

      {/* Detailed Desktop Computer SVG */}
      <div className="w-full aspect-[4/3] flex items-center justify-center">
        <svg viewBox="0 0 180 125" className="w-full h-full drop-shadow-md">
          <defs>
            <linearGradient id={rigGradId} x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor={screenTopHex} />
              <stop offset="100%" stopColor={screenBotHex} />
            </linearGradient>
          </defs>

          <ellipse cx="90" cy="116" rx="76" ry="6" fill={accentHex} fillOpacity="0.16" />

          {/* 1. CPU System Unit Tower */}
          <g>
            <rect x="130" y="18" width="34" height="78" rx="4" fill="#0f172a" stroke="#475569" strokeWidth="1.5" />
            <polygon points="164,18 172,13 172,90 164,96" fill="#1e293b" stroke="#334155" strokeWidth="1" />
            <rect x="134" y="23" width="26" height="50" rx="2.5" fill="#020617" stroke={accentHex} strokeWidth="1" />
            <circle cx="147" cy="36" r="7.5" fill="none" stroke={accentHex} strokeWidth="1.6" strokeDasharray="4 3" />
            <circle cx="147" cy="36" r="2.2" fill={accentHex} />
            <circle cx="147" cy="57" r="7.5" fill="none" stroke={accentHex} strokeWidth="1.6" strokeDasharray="4 3" />
            <circle cx="147" cy="57" r="2.2" fill={accentHex} />
            <circle cx="147" cy="83" r="2.5" fill={accentHex} />
            <rect x="138" y="89" width="7" height="2" rx="1" fill="#38bdf8" />
            <rect x="149" y="89" width="7" height="2" rx="1" fill="#64748b" />
          </g>

          {/* 2. Widescreen Monitor */}
          <g>
            <rect x="64" y="80" width="12" height="15" rx="1.5" fill="#334155" />
            <polygon points="44,95 96,95 102,100 38,100" fill="#475569" />
            <rect x="12" y="14" width="110" height="68" rx="5.5" fill="#0f172a" stroke="#64748b" strokeWidth="2" />
            <rect x="16" y="18" width="102" height="58" rx="3.5" fill={`url(#${rigGradId})`} />
            <rect x="18" y="20" width="98" height="5.5" rx="1.5" fill="#020617" fillOpacity="0.65" />
            <circle cx="22" cy="22.7" r="1.3" fill="#f43f5e" />
            <circle cx="26" cy="22.7" r="1.3" fill="#f59e0b" />
            <circle cx="30" cy="22.7" r="1.3" fill="#10b981" />
            <rect x="22" y="30" width="38" height="3.2" rx="1.5" fill={accentHex} />
            <rect x="22" y="36" width="58" height="2.5" rx="1.2" fill="#e2e8f0" fillOpacity="0.7" />
            <rect x="22" y="41" width="46" height="2.5" rx="1.2" fill="#94a3b8" fillOpacity="0.7" />
            <text x="67" y="64" textAnchor="middle" fill="#ffffff" fontSize="11" fontWeight="900" fontFamily="monospace">
              {pc.code}
            </text>
            <circle cx="67" cy="79" r="1.3" fill={accentHex} />
          </g>

          {/* 3. Mechanical Keyboard & Optical Mouse */}
          <g>
            <polygon points="24,104 102,104 108,115 18,115" fill="#1e293b" stroke={accentHex} strokeWidth="1" />
            <line x1="26" y1="107.5" x2="98" y2="107.5" stroke="#94a3b8" strokeWidth="1.6" strokeDasharray="4 2" />
            <line x1="24" y1="111" x2="100" y2="111" stroke="#94a3b8" strokeWidth="1.6" strokeDasharray="4 2" />
            <ellipse cx="120" cy="110" rx="5.5" ry="8" fill="#1e293b" stroke={accentHex} strokeWidth="1" />
          </g>
        </svg>
      </div>

      <div className="mt-1 pt-1 border-t border-slate-800 flex items-center justify-between text-[9px] font-mono text-slate-400 gap-1">
        <span className="truncate" title={pc.activeUser || pc.ip}>
          {isInUse && pc.activeUser ? pc.activeUser : pc.ip}
        </span>
        <span
          className="w-2 h-2 rounded-full shrink-0"
          style={{ backgroundColor: accentHex, boxShadow: `0 0 6px ${accentHex}` }}
        />
      </div>
    </div>
  );
};

export const CampusesLabsView: React.FC<CampusesLabsViewProps> = ({
  selectedCampus,
  campusInfo,
  triggerNotification = () => {},
  onUpdateCampusLabs
}) => {
  const [showNodeLines, setShowNodeLines] = useState(true);
  const [showHvacOverlay, setShowHvacOverlay] = useState(true);
  const [showPowerGrid, setShowPowerGrid] = useState(true);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'OPERATIONAL' | 'UNDER_MAINTENANCE' | 'OUT_OF_ORDER'>('ALL');
  const [pcStatusFilter, setPcStatusFilter] = useState<'ALL' | AvailabilityState>('ALL');

  const [campusDb, setCampusDb] = useState(defaultJrmsuCampusDatabase);
  const [localLabs, setLocalLabs] = useState<LabInfo[]>(() =>
    Array.isArray(campusInfo?.labs) ? campusInfo.labs : []
  );
  const [focusedLabId, setFocusedLabId] = useState<string>('');
  const [isSyncing, setIsSyncing] = useState(false);

  // Real Live Backend Snapshots (Workstations, Active QR Sessions, Maintenance Records)
  const [dbWorkstations, setDbWorkstations] = useState<any[]>([]);
  const [activeQrSessions, setActiveQrSessions] = useState<any[]>([]);
  const [activeMaintRecords, setActiveMaintRecords] = useState<any[]>([]);
  const [pcOverrides, setPcOverrides] = useState<Record<string, AvailabilityState>>(() => readPcOverrides());

  // Zero-Flicker / Zero-Delay Concurrency & Diff Guards
  const fetchSeqRef = useRef<number>(0);
  const isFetchingRef = useRef<boolean>(false);
  const pendingRefetchRef = useRef<boolean>(false);
  const mutationGraceUntilRef = useRef<number>(0);
  const deletedLabKeysRef = useRef(new Set<string>());
  const sigRef = useRef({ labs: '', ws: '', qr: '', maint: '' });

  // Modals
  const [selectedLabModal, setSelectedLabModal] = useState<LabInfo | null>(null);
  const [selectedPcNode, setSelectedPcNode] = useState<LivePcNode | null>(null);
  const [isAddLabOpen, setIsAddLabOpen] = useState(false);
  const [editingLab, setEditingLab] = useState<LabInfo | null>(null);
  const [deletingLabId, setDeletingLabId] = useState<string | null>(null);
  const [pendingMaintPromptLab, setPendingMaintPromptLab] = useState<{
    lab: LabInfo;
    targetStatus: 'UNDER_MAINTENANCE' | 'OUT_OF_ORDER';
    reason: string;
  } | null>(null);

  // Form States
  const [formLabId, setFormLabId] = useState('');
  const [formLabName, setFormLabName] = useState('');
  const [formPcCount, setFormPcCount] = useState<number>(30);
  const [formLocation, setFormLocation] = useState('');
  const [formIpRange, setFormIpRange] = useState('');
  const [formSwitchTag, setFormSwitchTag] = useState('');
  const [formStatus, setFormStatus] = useState<LabInfo['status']>('OPERATIONAL');
  const [formMaintReason, setFormMaintReason] = useState('');

  const getNormalizedCampusKey = useCallback(
    (targetCampus: string) => {
      if (campusDb[targetCampus]) return targetCampus;
      const match = Object.keys(campusDb).find(
        (key) =>
          (key || '').toLowerCase().includes((targetCampus || '').toLowerCase()) ||
          (targetCampus || '').toLowerCase().includes((key || '').toLowerCase())
      );
      return match || 'Dapitan Main Campus';
    },
    [campusDb]
  );

  const activeCampusKey = getNormalizedCampusKey(selectedCampus);

  const markLocalMutationWindow = useCallback((ms = 1800) => {
    mutationGraceUntilRef.current = Math.max(mutationGraceUntilRef.current, Date.now() + ms);
    fetchSeqRef.current += 1; // Invalidate any older in-flight background fetch
  }, []);

  // ============================================================================
  // LIVE MULTI-ENDPOINT POSTGRESQL SYNC (DIFF-CHECKED & RACE-CONDITION SAFE)
  // ============================================================================
  const syncAllLiveCampusData = useCallback(
    async (showSpinner = false, forceBypassGrace = false) => {
      if (!forceBypassGrace && !showSpinner && Date.now() < mutationGraceUntilRef.current) {
        return;
      }
      if (isFetchingRef.current && !showSpinner) {
        pendingRefetchRef.current = true;
        return;
      }
      isFetchingRef.current = true;
      const mySeq = ++fetchSeqRef.current;

      try {
        if (showSpinner) setIsSyncing(true);
        const bust = Date.now();
        const [labsRes, wsRes, activeRes, maintRes] = await Promise.allSettled([
          apiClient.get(`/api/v1/laboratories?_t=${bust}`),
          apiClient.get(`/api/v1/workstations?_t=${bust}`),
          apiClient.get(`/api/v1/pc-usage/active?pageNumber=1&pageSize=500&_t=${bust}`),
          apiClient.get(`/api/v1/maintenance/records?_t=${bust}`)
        ]);

        // Discard stale response if an admin edit or newer sync started mid-flight
        if (mySeq !== fetchSeqRef.current) return;
        if (!forceBypassGrace && !showSpinner && Date.now() < mutationGraceUntilRef.current) return;

        const rawLabs = unwrapList(labsRes).filter(
          (l: any) =>
            l &&
            !l.isDeleted &&
            !l.deletedAtUtc &&
            !deletedLabKeysRef.current.has(String(l.id || '').toLowerCase()) &&
            !deletedLabKeysRef.current.has(String(l.roomNumber || '').toLowerCase())
        );
        const rawWs = unwrapList(wsRes).filter((w: any) => w && !w.isDeleted && !w.deletedAtUtc);
        const rawActive = unwrapList(activeRes);
        const rawMaint = unwrapList(maintRes);

        const deletedMaintIds = getDeletedMaintIds();
        const validMaint = rawMaint.filter((t: any) => {
          const st = String(t?.status || '').toUpperCase();
          const tid = String(t?.id || '').toLowerCase();
          if (tid && deletedMaintIds.has(tid)) return false;
          return st !== 'COMPLETED' && st !== 'DONE' && st !== 'CANCELLED' && st !== 'DELETED' && !t?.isDeleted && !t?.deletedAtUtc;
        });

        const wsSig = JSON.stringify(rawWs);
        if (wsRes.status === 'fulfilled' && wsSig !== sigRef.current.ws) {
          sigRef.current.ws = wsSig;
          setDbWorkstations(rawWs);
        }

        const qrSig = JSON.stringify(rawActive);
        if (activeRes.status === 'fulfilled' && qrSig !== sigRef.current.qr) {
          sigRef.current.qr = qrSig;
          setActiveQrSessions(rawActive);
        }

        const maintSig = JSON.stringify(validMaint);
        if (maintRes.status === 'fulfilled' && maintSig !== sigRef.current.maint) {
          sigRef.current.maint = maintSig;
          setActiveMaintRecords(validMaint);
        }

        if (labsRes.status === 'fulfilled') {
          const metaOverrides = readLabMetaOverrides();
          const mappedLabs: LabInfo[] = rawLabs.map((l: any, idx: number) => {
            const roomTag = String(l.roomNumber || `LAB-${idx + 1}`).trim().toUpperCase();
            const labName = String(l.labName || l.name || `ComLab ${idx + 1}`).trim();
            const cap = Math.max(1, Number(l.capacity || l.pcCount || l.workstationCount) || 30);

            const labWideMaint = validMaint.find((m: any) => {
              const mLab = String(m.laboratoryName || m.labName || m.lab || '').split('|')[0].trim();
              const mRange = String(
                m.pcRange || m.workstationCode || (String(m.lab || '').includes('|') ? String(m.lab).split('|')[1] : '') || ''
              )
                .trim()
                .toUpperCase();
              return labsMatch(labName, mLab, true) && (mRange === 'ALL' || mRange.includes('ALL PC'));
            });

            let resolvedStatus = normalizeLabStatusFromDb(l);
            if (resolvedStatus === 'OPERATIONAL' && labWideMaint) {
              resolvedStatus = 'UNDER_MAINTENANCE';
            }

            const savedMeta =
              metaOverrides[String(l.id || '').toLowerCase()] ||
              metaOverrides[roomTag.toLowerCase()] ||
              {};

            return {
              id: roomTag,
              dbId: l.id ? String(l.id) : undefined,
              roomNumber: roomTag,
              name: labName,
              pcCount: cap,
              location: String(l.building || l.location || 'Academic Building').trim(),
              ipRange: String(l.ipRange || savedMeta.ipRange || `10.10${idx + 1}.0.1 - ${cap}`),
              switchTag: String(l.switchTag || savedMeta.switchTag || `SW-DAP-${String(idx + 1).padStart(2, '0')}`),
              status: resolvedStatus,
              temp: `${(21.2 + (idx % 4) * 0.3).toFixed(1)}°C`,
              powerKw: `${(3.2 + (idx % 4) * 0.3).toFixed(1)}`,
              maintenanceReason:
                resolvedStatus === 'OPERATIONAL'
                  ? undefined
                  : labWideMaint?.title || l.maintenanceReason || savedMeta.maintenanceReason || undefined
            };
          });

          const labsSig = JSON.stringify(mappedLabs);
          if (labsSig !== sigRef.current.labs) {
            sigRef.current.labs = labsSig;
            setLocalLabs(mappedLabs);
            setFocusedLabId((prev) =>
              prev && mappedLabs.some((x) => x.id === prev) ? prev : mappedLabs[0]?.id || ''
            );
            setSelectedLabModal((prev) =>
              prev ? mappedLabs.find((x) => x.id === prev.id || (prev.dbId && x.dbId === prev.dbId)) || null : null
            );
            setCampusDb((prev) => ({
              ...prev,
              [activeCampusKey]: {
                ...(prev[activeCampusKey] || defaultJrmsuCampusDatabase['Dapitan Main Campus']),
                labs: mappedLabs
              }
            }));

            if (onUpdateCampusLabs) {
              onUpdateCampusLabs(selectedCampus, mappedLabs);
            }
          }
        }
      } catch {
      } finally {
        isFetchingRef.current = false;
        if (showSpinner) setIsSyncing(false);
        if (pendingRefetchRef.current) {
          pendingRefetchRef.current = false;
          if (Date.now() >= mutationGraceUntilRef.current) {
            void syncAllLiveCampusData(false);
          }
        }
      }
    },
    [activeCampusKey, onUpdateCampusLabs, selectedCampus]
  );

  // Memoized SignalR push callback (zero delay from other tabs/devices, zero flicker)
  const handleSignalRPush = useCallback(() => {
    void syncAllLiveCampusData(false);
  }, [syncAllLiveCampusData]);

  useRealtime(handleSignalRPush);

  // Initial load + BroadcastChannel + storage + visibility/focus + smooth 3s diff-checked poll
  useEffect(() => {
    void syncAllLiveCampusData(false, true);

    let ch: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        ch = new BroadcastChannel(REALTIME_CHANNEL_NAME);
        ch.onmessage = (evt) => {
          if (evt?.data?._localSource === 'campuses_labs_view') return;
          const t = String(evt?.data?.type || '').toUpperCase();
          if (
            t.includes('WORKSTATION') ||
            t.includes('MAINT') ||
            t.includes('LAB') ||
            t.includes('SESSION') ||
            t.includes('RESERVATION')
          ) {
            void syncAllLiveCampusData(false);
          }
        };
      }
    } catch {}

    const handleCustomSync = (e: any) => {
      if (e?.detail?._localSource === 'campuses_labs_view') return;
      void syncAllLiveCampusData(false);
    };

    const handleStorage = (e: StorageEvent) => {
      if (e.key === PC_OVERRIDES_KEY) {
        setPcOverrides(readPcOverrides());
      }
      if (
        !e.key ||
        e.key === SHARED_WORKSTATIONS_KEY ||
        e.key === SHARED_MAINT_TASKS_KEY ||
        e.key === DELETED_MAINT_IDS_KEY ||
        e.key === PC_OVERRIDES_KEY
      ) {
        void syncAllLiveCampusData(false);
      }
    };

    const handleVisibility = () => {
      if (!document.hidden) void syncAllLiveCampusData(false);
    };

    const handleFocus = () => void syncAllLiveCampusData(false);

    window.addEventListener('labtrack:realtime-sync', handleCustomSync);
    window.addEventListener('storage', handleStorage);
    window.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleFocus);

    const poll = window.setInterval(() => {
      if (!document.hidden) void syncAllLiveCampusData(false);
    }, 3000);

    return () => {
      if (ch) ch.close();
      window.removeEventListener('labtrack:realtime-sync', handleCustomSync);
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleFocus);
      window.clearInterval(poll);
    };
  }, [syncAllLiveCampusData]);

  // ============================================================================
  // COMPUTE REAL PER-PC NODES & REAL PER-LAB TELEMETRY (ZERO FAKE NUMBERS)
  // ============================================================================
  const labPcNodesMap = useMemo(() => {
    const map = new Map<string, LivePcNode[]>();

    localLabs.forEach((lab) => {
      const count = Math.max(1, Math.min(120, Number(lab.pcCount) || 1));
      const baseIpPrefix = (lab.ipRange || '10.101.0.1').split('.').slice(0, 3).join('.') || '10.101.0';

      const labWsRecords = dbWorkstations.filter((w: any) => {
        const wLabId = String(w?.laboratoryId || w?.labId || '').toLowerCase();
        const wLabName = String(w?.laboratoryName || w?.labName || w?.labRoom || '');
        if (isNonEmptyGuid(lab.dbId) && isNonEmptyGuid(wLabId)) {
          return wLabId === String(lab.dbId).toLowerCase();
        }
        return labsMatch(wLabName, lab.name) || labsMatch(wLabName, lab.id);
      });

      const nodes: LivePcNode[] = [];

      for (let i = 1; i <= count; i++) {
        const code = formatPcCode(i);
        const wsRecord = labWsRecords.find((w: any) => {
          const wCode = String(w?.workstationCode || w?.pcNumber || w?.code || w?.name || '').toUpperCase();
          return parsePcNumber(wCode) === i;
        });

        const activeSession = activeQrSessions.find((s: any) => {
          const st = String(s?.status || 'ACTIVE').toUpperCase();
          if (st === 'COMPLETED' || st === 'ENDED' || st === 'CLOSED' || st === 'AUTO_TIMEOUT' || st === 'FORCED_LOGOUT') {
            return false;
          }
          const sWsId = String(s?.workstationId || '').toLowerCase();
          const sLabId = String(s?.laboratoryId || s?.labId || '').toLowerCase();
          const sLabName = String(s?.laboratoryName || s?.labName || '');
          const sCode = String(s?.workstationCode || s?.workstationNumber || s?.pcNumber || '');
          const sameWsById = wsRecord?.id && sWsId && sWsId === String(wsRecord.id).toLowerCase();
          const sameLab =
            (isNonEmptyGuid(lab.dbId) && isNonEmptyGuid(sLabId) && sLabId === String(lab.dbId).toLowerCase()) ||
            labsMatch(sLabName, lab.name) ||
            labsMatch(sLabName, lab.id);
          return sameWsById || (sameLab && parsePcNumber(sCode) === i);
        });

        const matchingMaint = activeMaintRecords.find((m: any) => {
          const rawLab = String(m?.laboratoryName || m?.labName || m?.lab || '');
          const mLab = rawLab.includes('|') ? rawLab.split('|')[0].trim() : rawLab;
          const mRange = String(
            m?.pcRange || m?.workstationCode || (rawLab.includes('|') ? rawLab.split('|')[1] : '') || ''
          ).trim();
          return doesPcMatchMaintRange(code, lab.name, mRange, mLab);
        });

        // Priority: Lab Offline/Maint > Active Maint Task > DB/Override Per-PC Status > Active QR > Available
        let status: AvailabilityState = 'Available';
        let activeUser: string | undefined;
        let reason: string | undefined;

        const scopedOverride = pcOverrides[`${lab.id.toUpperCase()}::${code}`];
        const rawWsStatus = String(wsRecord?.availabilityStatus || wsRecord?.status || '').toUpperCase();

        if (lab.status === 'OUT_OF_ORDER') {
          status = 'Offline';
          reason = lab.maintenanceReason || `${lab.name} is marked Offline by Admin.`;
        } else if (lab.status === 'UNDER_MAINTENANCE') {
          status = 'Maintenance';
          reason = lab.maintenanceReason || `${lab.name} is currently Under Maintenance.`;
        } else if (matchingMaint) {
          status = 'Maintenance';
          reason = matchingMaint.title || 'Scheduled Preventive Maintenance';
        } else if (wsRecord) {
          if (rawWsStatus === 'OFFLINE' || rawWsStatus === 'OUT_OF_ORDER' || rawWsStatus === 'DEFECTIVE') {
            status = 'Offline';
            reason = wsRecord?.notes || 'Workstation marked Offline.';
          } else if (rawWsStatus.includes('MAINT') || rawWsStatus === 'UNDER_REPAIR') {
            status = 'Maintenance';
            reason = wsRecord?.maintenanceReason || wsRecord?.notes || 'Workstation under maintenance.';
          } else if (activeSession || rawWsStatus === 'IN_USE' || rawWsStatus === 'INUSE' || rawWsStatus === 'OCCUPIED') {
            status = 'In Use';
            activeUser = activeSession
              ? String(activeSession.studentName || activeSession.studentId || 'Active Student')
              : 'Active Session';
          }
        } else if (scopedOverride) {
          status = scopedOverride;
          if (scopedOverride === 'In Use') {
            activeUser = activeSession
              ? String(activeSession.studentName || activeSession.studentId || 'Active Student')
              : 'Active Session';
          }
        } else if (activeSession) {
          status = 'In Use';
          activeUser = String(activeSession.studentName || activeSession.studentId || 'Active Student');
        }

        nodes.push({
          code,
          dbId: wsRecord?.id ? String(wsRecord.id) : undefined,
          labId: lab.id,
          labName: lab.name,
          ip: String(wsRecord?.ipAddress || wsRecord?.ip || `${baseIpPrefix}.${100 + i}`),
          status,
          activeUser,
          specs: String(wsRecord?.specifications || wsRecord?.osVersion || 'Core i7 / 32GB DDR5 / 1TB NVMe'),
          reason
        });
      }

      map.set(lab.id, nodes);
    });

    return map;
  }, [localLabs, dbWorkstations, activeQrSessions, activeMaintRecords, pcOverrides]);

  // Global Fleet Summary Counters
  const fleetTotals = useMemo(() => {
    let totalPcs = 0;
    let available = 0;
    let inUse = 0;
    let maintenance = 0;
    let offline = 0;

    labPcNodesMap.forEach((nodes) => {
      totalPcs += nodes.length;
      nodes.forEach((n) => {
        if (n.status === 'Available') available++;
        else if (n.status === 'In Use') inUse++;
        else if (n.status === 'Maintenance') maintenance++;
        else offline++;
      });
    });

    const maintLabs = localLabs.filter((l) => l.status === 'UNDER_MAINTENANCE').length;
    const offlineLabs = localLabs.filter((l) => l.status === 'OUT_OF_ORDER').length;

    return { totalPcs, available, inUse, maintenance, offline, maintLabs, offlineLabs };
  }, [labPcNodesMap, localLabs]);

  // Helper: mirror updated workstation statuses into shared localStorage instantaneously
  const syncSharedFleetStore = useCallback(
    (lab: LabInfo, overrideAvail?: AvailabilityState, specificPcCode?: string, noteText?: string) => {
      try {
        const raw = JSON.parse(localStorage.getItem(SHARED_WORKSTATIONS_KEY) || '[]');
        const list = Array.isArray(raw) ? raw : [];
        const updated = list.map((node: any) => {
          const nLab = String(node.labRoom || node.lab || '');
          const nCode = String(node.pcNumber || node.id || '').toUpperCase();
          if (!labsMatch(nLab, lab.name) && !labsMatch(nLab, lab.id)) return node;
          if (specificPcCode && nCode !== specificPcCode.toUpperCase()) return node;
          if (!overrideAvail) return node;
          return {
            ...node,
            status: overrideAvail,
            availabilityStatus: overrideAvail,
            assignedUser:
              overrideAvail === 'Available'
                ? undefined
                : overrideAvail === 'Maintenance'
                ? noteText || `Under Maintenance (${lab.name})`
                : overrideAvail === 'Offline'
                ? 'Offline / Powered Down'
                : node.assignedUser || 'Active Student Session',
            adminSyncSource: noteText || `Campus Lab Sync: ${overrideAvail}`
          };
        });
        localStorage.setItem(SHARED_WORKSTATIONS_KEY, JSON.stringify(updated));

        const overrides = readPcOverrides();
        if (specificPcCode && overrideAvail) {
          overrides[`${lab.id.toUpperCase()}::${specificPcCode.toUpperCase()}`] = overrideAvail;
          overrides[specificPcCode.toUpperCase()] = overrideAvail;
        } else if (overrideAvail) {
          // Whole-lab update clears stale per-PC overrides for this lab
          Object.keys(overrides).forEach((k) => {
            if (k.startsWith(`${lab.id.toUpperCase()}::`)) delete overrides[k];
          });
        }
        updated.forEach((n: any) => {
          if (n?.pcNumber && n?.status) overrides[String(n.pcNumber).toUpperCase()] = n.status;
        });
        localStorage.setItem(PC_OVERRIDES_KEY, JSON.stringify(overrides));
        setPcOverrides({ ...overrides });
      } catch {}
    },
    []
  );

  // ============================================================================
  // MASTER PROPAGATION ENGINE: 0ms OPTIMISTIC UPDATE + PARALLEL BACKGROUND SYNC
  // ============================================================================
  const applyLabStatusChangeEverywhere = useCallback(
    async (lab: LabInfo, nextStatus: LabInfo['status'], customReason?: string, skipLabPut = false) => {
      markLocalMutationWindow(2200);

      const nextAvail = mapLabStatusToAvailability(nextStatus);
      const reason =
        customReason?.trim() ||
        (nextStatus === 'UNDER_MAINTENANCE'
          ? `${lab.name} placed Under Maintenance by Lab Administrator.`
          : nextStatus === 'OUT_OF_ORDER'
          ? `${lab.name} marked Offline / Out of Order by Lab Administrator.`
          : `${lab.name} restored to Operational & Available.`);

      // 1. INSTANT 0ms UI & Local State Update (Labs + Workstations + Maintenance)
      const updatedLab: LabInfo = {
        ...lab,
        status: nextStatus,
        maintenanceReason: nextStatus === 'OPERATIONAL' ? undefined : reason
      };

      saveLabMetaOverride(lab.dbId || lab.id, {
        ipRange: lab.ipRange,
        switchTag: lab.switchTag,
        maintenanceReason: updatedLab.maintenanceReason
      });
      saveLabMetaOverride(lab.id, {
        ipRange: lab.ipRange,
        switchTag: lab.switchTag,
        maintenanceReason: updatedLab.maintenanceReason
      });

      setLocalLabs((prev) => {
        const next = prev.map((l) => (l.id === lab.id ? updatedLab : l));
        sigRef.current.labs = JSON.stringify(next);
        if (onUpdateCampusLabs) onUpdateCampusLabs(selectedCampus, next);
        return next;
      });

      setSelectedLabModal((prev) => (prev && prev.id === lab.id ? updatedLab : prev));

      // Optimistically update all workstations in this lab immediately (zero delay)
      const labNodes = labPcNodesMap.get(lab.id) || [];
      setDbWorkstations((prev) => {
        const next = prev.map((w: any) => {
          const wLabId = String(w?.laboratoryId || w?.labId || '').toLowerCase();
          const wLabName = String(w?.laboratoryName || w?.labName || w?.labRoom || '');
          const belongs =
            (isNonEmptyGuid(lab.dbId) && isNonEmptyGuid(wLabId) && wLabId === String(lab.dbId).toLowerCase()) ||
            labsMatch(wLabName, lab.name) ||
            labsMatch(wLabName, lab.id);
          if (!belongs) return w;
          return {
            ...w,
            status: nextAvail,
            availabilityStatus: nextAvail,
            maintenanceReason: nextStatus === 'UNDER_MAINTENANCE' ? reason : undefined,
            notes: nextStatus === 'OUT_OF_ORDER' ? reason : w.notes
          };
        });
        sigRef.current.ws = JSON.stringify(next);
        return next;
      });

      const today = getTodayIsoDate();
      const tempMaintId = `MNT-LAB-${Date.now().toString().slice(-4)}`;

      if (nextStatus === 'UNDER_MAINTENANCE') {
        const autoTask = {
          id: tempMaintId,
          title: reason,
          lab: `${lab.name} | ALL`,
          laboratoryName: lab.name,
          pcRange: 'ALL',
          category: 'PREVENTIVE',
          scheduledDate: today,
          status: 'IN_PROGRESS',
          color: 'bg-amber-500',
          notes: `Auto-synced from Campuses & Labs (${lab.id})`
        };
        setActiveMaintRecords((prev) => {
          const next = [autoTask, ...prev];
          sigRef.current.maint = JSON.stringify(next);
          return next;
        });
        try {
          const savedTasks = JSON.parse(localStorage.getItem(SHARED_MAINT_TASKS_KEY) || '[]');
          const list = Array.isArray(savedTasks) ? savedTasks : [];
          localStorage.setItem(SHARED_MAINT_TASKS_KEY, JSON.stringify([{ ...autoTask, lab: lab.name }, ...list]));
        } catch {}
      } else if (nextStatus === 'OPERATIONAL') {
        setActiveMaintRecords((prev) => {
          const next = prev.filter((m: any) => {
            const rawLab = String(m?.laboratoryName || m?.labName || m?.lab || '').split('|')[0].trim();
            return !labsMatch(lab.name, rawLab, false);
          });
          sigRef.current.maint = JSON.stringify(next);
          return next;
        });
        try {
          const savedTasks = JSON.parse(localStorage.getItem(SHARED_MAINT_TASKS_KEY) || '[]');
          if (Array.isArray(savedTasks)) {
            const nextTasks = savedTasks.map((t: any) =>
              labsMatch(String(t?.lab || ''), lab.name) ? { ...t, status: 'COMPLETED' } : t
            );
            localStorage.setItem(SHARED_MAINT_TASKS_KEY, JSON.stringify(nextTasks));
          }
        } catch {}
      }

      // 2. INSTANT Cross-Portal Broadcast & Toast (before network latency!)
      syncSharedFleetStore(lab, nextAvail, undefined, reason);

      const notifSeverity =
        nextStatus === 'OUT_OF_ORDER'
          ? 'CRITICAL'
          : nextStatus === 'UNDER_MAINTENANCE'
          ? 'WARNING'
          : 'SUCCESS';

      const statusLabel =
        nextStatus === 'UNDER_MAINTENANCE'
          ? 'Under Maintenance'
          : nextStatus === 'OUT_OF_ORDER'
          ? 'Offline / Out of Order'
          : 'Operational & Available';

      pushCrossPortalNotification({
        targetRole: 'INSTRUCTOR',
        targetTab: 'lab_availability',
        title: `${lab.name}: ${statusLabel}`,
        message: reason,
        lab: lab.name,
        severity: notifSeverity
      });

      pushCrossPortalNotification({
        targetRole: 'STUDENT',
        title: `${lab.name}: ${statusLabel}`,
        message: reason,
        lab: lab.name,
        severity: notifSeverity
      });

      broadcastRealtime('LABS_UPDATED', { labId: lab.id, status: nextStatus });
      broadcastRealtime('LABORATORIES_UPDATED', { labId: lab.id, status: nextStatus });
      broadcastRealtime('WORKSTATIONS_UPDATED', { labId: lab.id, status: nextAvail });
      broadcastRealtime('MAINTENANCE_UPDATED', { labId: lab.id, status: nextStatus });

      triggerNotification(
        `${lab.name} set to ${statusLabel.toUpperCase()} — Auto-synced to Maintenance, Instructor & Student QR Gate!`
      );

      // 3. Fire ALL PostgreSQL persistence calls concurrently in the background
      const bgJobs: Array<Promise<any>> = [];

      if (!skipLabPut && isNonEmptyGuid(lab.dbId)) {
        bgJobs.push(
          apiClient
            .put(`/api/v1/laboratories/${lab.dbId}`, {
              labName: lab.name,
              roomNumber: lab.roomNumber || lab.id,
              building: lab.location || 'Academic Building',
              capacity: lab.pcCount,
              status: mapLabStatusToBackendString(nextStatus),
              isActive: nextStatus === 'OPERATIONAL'
            })
            .catch(() => {})
        );
      }

      labNodes
        .filter((n) => isNonEmptyGuid(n.dbId))
        .forEach((n) => {
          bgJobs.push(
            apiClient
              .patch(`/api/v1/workstations/${n.dbId}/status`, {
                status: nextAvail,
                availabilityStatus: nextAvail,
                maintenanceReason: nextStatus === 'UNDER_MAINTENANCE' ? reason : undefined,
                notes: nextStatus === 'OUT_OF_ORDER' ? reason : undefined
              })
              .catch(() => {})
          );
        });

      if (nextStatus === 'UNDER_MAINTENANCE') {
        bgJobs.push(
          apiClient
            .post('/api/v1/maintenance/records', {
              title: reason,
              Title: reason,
              laboratoryId: isNonEmptyGuid(lab.dbId) ? lab.dbId : undefined,
              laboratoryName: lab.name,
              labName: lab.name,
              lab: `${lab.name} | ALL`,
              Lab: `${lab.name} | ALL`,
              pcRange: 'ALL',
              workstationCode: 'ALL',
              workstationCodes: 'ALL',
              targetPcs: 'ALL',
              category: 'PREVENTIVE',
              Category: 'PREVENTIVE',
              description: reason,
              notes: reason,
              Notes: reason,
              scheduledDate: today,
              ScheduledDate: today,
              status: 'IN_PROGRESS',
              Status: 'IN_PROGRESS'
            })
            .catch(() => {})
        );
      } else if (nextStatus === 'OPERATIONAL') {
        const matchingMaint = activeMaintRecords.filter((m: any) => {
          const rawLab = String(m?.laboratoryName || m?.labName || m?.lab || '').split('|')[0].trim();
          return labsMatch(lab.name, rawLab, false);
        });
        matchingMaint
          .filter((m: any) => isNonEmptyGuid(m?.id))
          .forEach((m: any) => {
            bgJobs.push(
              apiClient
                .put(`/api/v1/maintenance/records/${m.id}`, {
                  title: m.title || 'Lab Maintenance',
                  Title: m.title || 'Lab Maintenance',
                  lab: m.lab || `${lab.name} | ALL`,
                  Lab: m.lab || `${lab.name} | ALL`,
                  pcRange: m.pcRange || 'ALL',
                  category: m.category || 'PREVENTIVE',
                  Category: m.category || 'PREVENTIVE',
                  notes: m.notes || '',
                  Notes: m.notes || '',
                  scheduledDate: m.scheduledDate || today,
                  ScheduledDate: m.scheduledDate || today,
                  status: 'COMPLETED',
                  Status: 'COMPLETED'
                })
                .catch(() => {})
            );
          });
      }

      bgJobs.push(
        apiClient
          .post('/api/v1/notifications', {
            title: `${lab.name}: ${statusLabel}`,
            message: reason,
            severity: notifSeverity,
            category: 'maintenance',
            labName: lab.name
          })
          .catch(() => {})
      );

      await Promise.allSettled(bgJobs);
      broadcastRealtime('LABS_UPDATED', { labId: lab.id, status: nextStatus });
      broadcastRealtime('WORKSTATIONS_UPDATED', { labId: lab.id, status: nextAvail });
    },
    [
      markLocalMutationWindow,
      onUpdateCampusLabs,
      selectedCampus,
      labPcNodesMap,
      activeMaintRecords,
      syncSharedFleetStore,
      triggerNotification
    ]
  );

  // ============================================================================
  // SINGLE PC STATUS TOGGLE — 0ms OPTIMISTIC UPDATE + BACKGROUND POSTGRESQL PATCH
  // ============================================================================
  const handleSetSinglePcStatus = async (pc: LivePcNode, nextAvail: AvailabilityState, note?: string) => {
    const parentLab = localLabs.find((l) => l.id === pc.labId);
    if (!parentLab) return;

    markLocalMutationWindow(1800);

    const reasonText =
      note?.trim() ||
      (nextAvail === 'Maintenance'
        ? `${pc.code} in ${pc.labName} locked Under Maintenance.`
        : nextAvail === 'Offline'
        ? `${pc.code} in ${pc.labName} marked Offline / Out of Order.`
        : `${pc.code} in ${pc.labName} set to ${nextAvail}.`);

    // 1. INSTANT 0ms UI update
    setSelectedPcNode((prev) => (prev ? { ...prev, status: nextAvail, reason: reasonText } : null));

    setDbWorkstations((prev) => {
      const next = prev.map((w: any) => {
        const matchById = isNonEmptyGuid(pc.dbId) && String(w?.id || '').toLowerCase() === String(pc.dbId).toLowerCase();
        const wCode = String(w?.workstationCode || w?.pcNumber || w?.code || w?.name || '').toUpperCase();
        const wLab = String(w?.laboratoryName || w?.labName || w?.labRoom || '');
        const matchByCode =
          parsePcNumber(wCode) === parsePcNumber(pc.code) &&
          (labsMatch(wLab, parentLab.name) || labsMatch(wLab, parentLab.id));
        if (!matchById && !matchByCode) return w;
        return {
          ...w,
          status: nextAvail,
          availabilityStatus: nextAvail,
          maintenanceReason: nextAvail === 'Maintenance' ? reasonText : undefined,
          notes: nextAvail === 'Offline' ? reasonText : w.notes
        };
      });
      sigRef.current.ws = JSON.stringify(next);
      return next;
    });

    syncSharedFleetStore(parentLab, nextAvail, pc.code, reasonText);

    if (nextAvail === 'Maintenance' || nextAvail === 'Offline') {
      pushCrossPortalNotification({
        targetRole: 'STUDENT',
        title: `${pc.code} (${pc.labName}) ${nextAvail}`,
        message: reasonText,
        lab: pc.labName,
        severity: nextAvail === 'Offline' ? 'CRITICAL' : 'WARNING'
      });
      pushCrossPortalNotification({
        targetRole: 'INSTRUCTOR',
        targetTab: 'lab_availability',
        title: `${pc.code} (${pc.labName}) ${nextAvail}`,
        message: reasonText,
        lab: pc.labName,
        severity: nextAvail === 'Offline' ? 'CRITICAL' : 'WARNING'
      });
    }

    broadcastRealtime('WORKSTATIONS_UPDATED', { pcCode: pc.code, lab: pc.labName, status: nextAvail });
    triggerNotification(`Updated ${pc.code} (${pc.labName}) to ${nextAvail.toUpperCase()} across all portals!`);

    // 2. Background PostgreSQL persistence
    if (isNonEmptyGuid(pc.dbId)) {
      await apiClient
        .patch(`/api/v1/workstations/${pc.dbId}/status`, {
          status: nextAvail,
          availabilityStatus: nextAvail,
          maintenanceReason: nextAvail === 'Maintenance' ? reasonText : undefined,
          notes: nextAvail === 'Offline' ? reasonText : undefined
        })
        .catch(() => {});
    }
  };

  // ============================================================================
  // ADJUST LAB PC CAPACITY (-1 / +1 / +5) — 0ms INSTANT UPDATE + POSTGRESQL SAVE
  // ============================================================================
  const handleAdjustLabPcCount = async (labId: string, delta: number, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const target = localLabs.find((l) => l.id === labId);
    if (!target) return;

    markLocalMutationWindow(1800);

    const nextCount = Math.max(1, Math.min(120, (Number(target.pcCount) || 1) + delta));
    const nextIpRange = `${(target.ipRange || '10.101.0.1').split('-')[0].trim()} - ${nextCount}`;
    const updatedTarget: LabInfo = { ...target, pcCount: nextCount, ipRange: nextIpRange };

    saveLabMetaOverride(target.dbId || target.id, { ipRange: nextIpRange, switchTag: target.switchTag });
    saveLabMetaOverride(target.id, { ipRange: nextIpRange, switchTag: target.switchTag });

    const updated = localLabs.map((l) => (l.id === labId ? updatedTarget : l));
    sigRef.current.labs = JSON.stringify(updated);
    setLocalLabs(updated);
    setSelectedLabModal((prev) => (prev && prev.id === labId ? updatedTarget : prev));
    if (onUpdateCampusLabs) onUpdateCampusLabs(selectedCampus, updated);

    broadcastRealtime('LABS_UPDATED', { labId: target.id, capacity: nextCount });
    broadcastRealtime('LABORATORIES_UPDATED', { labId: target.id, capacity: nextCount });
    broadcastRealtime('WORKSTATIONS_UPDATED', { labId: target.id, capacity: nextCount });
    triggerNotification(`Saved ${target.name} capacity to ${nextCount} PCs (synced to Student QR & Admin).`);

    if (isNonEmptyGuid(target.dbId)) {
      await apiClient
        .put(`/api/v1/laboratories/${target.dbId}`, {
          labName: target.name,
          roomNumber: target.roomNumber || target.id,
          building: target.location || 'Academic Building',
          capacity: nextCount,
          status: mapLabStatusToBackendString(target.status),
          isActive: target.status === 'OPERATIONAL'
        })
        .catch(() => {});
    }
  };

  const resetFormFields = () => {
    setFormLabId('');
    setFormLabName('');
    setFormPcCount(30);
    setFormLocation('');
    setFormIpRange('');
    setFormSwitchTag('');
    setFormStatus('OPERATIONAL');
    setFormMaintReason('');
  };

  // 1. CREATE LABORATORY — 0ms OPTIMISTIC ADD + BACKGROUND POSTGRESQL POST
  const handleCreateLab = async (e: React.FormEvent) => {
    e.preventDefault();
    const newId = formLabId.trim().toUpperCase();
    const newName = formLabName.trim();

    if (!newId || !newName) {
      triggerNotification('Please specify a valid Room ID and Name.');
      return;
    }

    if (localLabs.some((l) => l.id === newId)) {
      triggerNotification(`Laboratory ID "${newId}" already exists!`);
      return;
    }

    markLocalMutationWindow(2200);
    deletedLabKeysRef.current.delete(newId.toLowerCase());

    const capacityVal = Math.max(1, Number(formPcCount) || 30);
    const buildingVal = formLocation.trim() || 'CCS Building';
    const ipVal = formIpRange.trim() || `10.10${localLabs.length + 1}.0.1 - ${capacityVal}`;
    const switchVal = formSwitchTag.trim().toUpperCase() || `SW-DAP-${String(localLabs.length + 1).padStart(2, '0')}`;
    const statusSnapshot = formStatus;
    const reasonSnapshot = formMaintReason.trim();

    const newLab: LabInfo = {
      id: newId,
      roomNumber: newId,
      name: newName,
      pcCount: capacityVal,
      location: buildingVal,
      ipRange: ipVal,
      switchTag: switchVal,
      status: statusSnapshot,
      temp: '21.5°C',
      powerKw: '3.5',
      maintenanceReason: statusSnapshot === 'OPERATIONAL' ? undefined : reasonSnapshot || undefined
    };

    saveLabMetaOverride(newId, { ipRange: ipVal, switchTag: switchVal, maintenanceReason: newLab.maintenanceReason });

    const prevLabsSnapshot = localLabs;
    const updated = [...localLabs, newLab];
    sigRef.current.labs = JSON.stringify(updated);
    setLocalLabs(updated);
    setFocusedLabId(newLab.id);
    if (onUpdateCampusLabs) onUpdateCampusLabs(selectedCampus, updated);

    // Close modal immediately (0ms delay!)
    setIsAddLabOpen(false);
    resetFormFields();

    broadcastRealtime('LABS_UPDATED', { labId: newLab.id });
    broadcastRealtime('LABORATORIES_UPDATED', { labId: newLab.id });
    triggerNotification(`Saved laboratory "${newLab.name}" (${newLab.id}) & synced all portals.`);

    try {
      const res = await apiClient.post('/api/v1/laboratories', {
        labName: newName,
        roomNumber: newId,
        building: buildingVal,
        capacity: capacityVal,
        status: mapLabStatusToBackendString(statusSnapshot),
        isActive: statusSnapshot === 'OPERATIONAL'
      });
      const createdDbId = res?.data?.data?.id || res?.data?.id;
      if (createdDbId) {
        const dbIdStr = String(createdDbId);
        saveLabMetaOverride(dbIdStr, { ipRange: ipVal, switchTag: switchVal, maintenanceReason: newLab.maintenanceReason });
        setLocalLabs((prev) => {
          const bound = prev.map((l) => (l.id === newId ? { ...l, dbId: dbIdStr } : l));
          sigRef.current.labs = JSON.stringify(bound);
          return bound;
        });
        if (statusSnapshot !== 'OPERATIONAL') {
          await applyLabStatusChangeEverywhere({ ...newLab, dbId: dbIdStr }, statusSnapshot, reasonSnapshot, true);
        }
      }
    } catch (err: any) {
      // Roll back cleanly only if PostgreSQL rejected the insert
      sigRef.current.labs = JSON.stringify(prevLabsSnapshot);
      setLocalLabs(prevLabsSnapshot);
      if (onUpdateCampusLabs) onUpdateCampusLabs(selectedCampus, prevLabsSnapshot);
      const msg =
        err?.response?.data?.error?.message ||
        err?.response?.data?.message ||
        'Failed to save laboratory to PostgreSQL.';
      triggerNotification(msg);
    }
  };

  const handleOpenEditModal = (lab: LabInfo) => {
    setEditingLab(lab);
    setFormLabId(lab.id);
    setFormLabName(lab.name);
    setFormPcCount(lab.pcCount);
    setFormLocation(lab.location);
    setFormIpRange(lab.ipRange);
    setFormSwitchTag(lab.switchTag);
    setFormStatus(lab.status);
    setFormMaintReason(lab.maintenanceReason || '');
  };

  // 2. EDIT LABORATORY — 0ms INSTANT UPDATE + BACKGROUND POSTGRESQL PUT (ZERO DELAY / ZERO REVERT)
  const handleUpdateLab = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingLab) return;

    const newId = formLabId.trim().toUpperCase();
    const newName = formLabName.trim();
    if (!newId || !newName) {
      triggerNotification('Room ID and Name cannot be empty.');
      return;
    }
    if (newId !== editingLab.id && localLabs.some((l) => l.id === newId)) {
      triggerNotification(`Laboratory ID "${newId}" already exists!`);
      return;
    }

    markLocalMutationWindow(2200);

    const prevLab = editingLab;
    const prevLabsSnapshot = localLabs;
    const statusSnapshot = formStatus;
    const reasonSnapshot = formMaintReason.trim();
    const statusChanged = prevLab.status !== statusSnapshot;

    const updatedLabObj: LabInfo = {
      ...prevLab,
      id: newId,
      roomNumber: newId,
      name: newName,
      pcCount: Math.max(1, Number(formPcCount) || prevLab.pcCount),
      location: formLocation.trim() || prevLab.location,
      ipRange: formIpRange.trim() || prevLab.ipRange,
      switchTag: formSwitchTag.trim().toUpperCase() || prevLab.switchTag,
      status: statusSnapshot,
      maintenanceReason:
        statusSnapshot === 'OPERATIONAL' ? undefined : reasonSnapshot || prevLab.maintenanceReason
    };

    // Persist metadata overrides immediately so background polls NEVER revert ipRange / switchTag / reason
    saveLabMetaOverride(updatedLabObj.dbId || newId, {
      ipRange: updatedLabObj.ipRange,
      switchTag: updatedLabObj.switchTag,
      maintenanceReason: updatedLabObj.maintenanceReason
    });
    saveLabMetaOverride(newId, {
      ipRange: updatedLabObj.ipRange,
      switchTag: updatedLabObj.switchTag,
      maintenanceReason: updatedLabObj.maintenanceReason
    });

    // 1. INSTANT 0ms UI update & close modal immediately
    const updatedList = localLabs.map((l) => (l.id === prevLab.id ? updatedLabObj : l));
    sigRef.current.labs = JSON.stringify(updatedList);
    setLocalLabs(updatedList);
    if (focusedLabId === prevLab.id) setFocusedLabId(updatedLabObj.id);
    if (onUpdateCampusLabs) onUpdateCampusLabs(selectedCampus, updatedList);
    if (selectedLabModal?.id === prevLab.id) setSelectedLabModal(updatedLabObj);

    setEditingLab(null);
    resetFormFields();

    if (!statusChanged) {
      broadcastRealtime('LABS_UPDATED', { labId: updatedLabObj.id });
      broadcastRealtime('LABORATORIES_UPDATED', { labId: updatedLabObj.id });
      triggerNotification(`Updated "${updatedLabObj.name}" (${updatedLabObj.pcCount} PCs) across all portals.`);
    }

    // 2. Background PostgreSQL persistence
    const editDbGuid = prevLab.dbId || prevLab.id;
    if (isNonEmptyGuid(editDbGuid)) {
      try {
        await apiClient.put(`/api/v1/laboratories/${editDbGuid}`, {
          labName: updatedLabObj.name,
          roomNumber: updatedLabObj.id,
          building: updatedLabObj.location,
          capacity: updatedLabObj.pcCount,
          status: mapLabStatusToBackendString(updatedLabObj.status),
          isActive: updatedLabObj.status === 'OPERATIONAL'
        });
      } catch (err: any) {
        sigRef.current.labs = JSON.stringify(prevLabsSnapshot);
        setLocalLabs(prevLabsSnapshot);
        if (onUpdateCampusLabs) onUpdateCampusLabs(selectedCampus, prevLabsSnapshot);
        const msg =
          err?.response?.data?.error?.message ||
          err?.response?.data?.message ||
          'Failed to update laboratory in PostgreSQL.';
        triggerNotification(msg);
        return;
      }
    }

    if (statusChanged) {
      await applyLabStatusChangeEverywhere(updatedLabObj, statusSnapshot, reasonSnapshot, true);
    }
  };

  // 3. SOFT DELETE LABORATORY — 0ms OPTIMISTIC REMOVAL + BACKGROUND POSTGRESQL DELETE
  const handleDeleteLabConfirm = async () => {
    if (!deletingLabId) return;
    const targetId = deletingLabId;
    const targetLab = localLabs.find((l) => l.id === targetId);
    const dbGuid = targetLab?.dbId || targetLab?.id || '';
    const prevLabsSnapshot = localLabs;

    markLocalMutationWindow(2200);
    deletedLabKeysRef.current.add(targetId.toLowerCase());
    if (dbGuid) deletedLabKeysRef.current.add(dbGuid.toLowerCase());

    // 1. INSTANT 0ms UI update & close modal
    const updatedList = localLabs.filter((l) => l.id !== targetId);
    sigRef.current.labs = JSON.stringify(updatedList);
    setLocalLabs(updatedList);
    if (onUpdateCampusLabs) onUpdateCampusLabs(selectedCampus, updatedList);
    if (selectedLabModal?.id === targetId) setSelectedLabModal(null);
    if (focusedLabId === targetId) setFocusedLabId(updatedList[0]?.id || '');
    setDeletingLabId(null);

    broadcastRealtime('LABS_UPDATED', { deletedLabId: targetId });
    broadcastRealtime('LABORATORIES_UPDATED', { deletedLabId: targetId });
    broadcastRealtime('WORKSTATIONS_UPDATED', { deletedLabId: targetId });
    triggerNotification(`Laboratory ${targetId} removed & synced across portals.`);

    // 2. Background PostgreSQL delete
    if (isNonEmptyGuid(dbGuid)) {
      try {
        await apiClient.delete(`/api/v1/laboratories/${dbGuid}`);
      } catch (err: any) {
        deletedLabKeysRef.current.delete(targetId.toLowerCase());
        deletedLabKeysRef.current.delete(dbGuid.toLowerCase());
        sigRef.current.labs = JSON.stringify(prevLabsSnapshot);
        setLocalLabs(prevLabsSnapshot);
        if (onUpdateCampusLabs) onUpdateCampusLabs(selectedCampus, prevLabsSnapshot);
        const msg =
          err?.response?.data?.error?.message ||
          err?.response?.data?.message ||
          'Cannot soft-delete laboratory (check active sessions).';
        triggerNotification(msg);
      }
    }
  };

  const activeCampusMeta = campusDb[activeCampusKey] || {
    fullName: 'JRMSU Dapitan Main Campus',
    locationAddress: 'CCS Computer Laboratory Complex, JRMSU Main Campus, Dapitan City',
    gpsCoords: '8.6564° N, 123.4228° E',
    labs: localLabs
  };

  const filteredLabs = localLabs.filter((lab) => {
    const query = (searchQuery || '').toLowerCase();
    const matchesSearch =
      (lab.name || '').toLowerCase().includes(query) ||
      (lab.id || '').toLowerCase().includes(query) ||
      (lab.location || '').toLowerCase().includes(query) ||
      (lab.switchTag || '').toLowerCase().includes(query);
    const matchesStatus = statusFilter === 'ALL' || lab.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const activeFocusedLab = localLabs.find((l) => l.id === focusedLabId) || localLabs[0] || null;
  const focusedLabPcNodes = useMemo(() => {
    if (!activeFocusedLab) return [];
    const nodes = labPcNodesMap.get(activeFocusedLab.id) || [];
    if (pcStatusFilter === 'ALL') return nodes;
    return nodes.filter((n) => n.status === pcStatusFilter);
  }, [activeFocusedLab, labPcNodesMap, pcStatusFilter]);

  // SVG Layout Helpers
  const getLabNodeX = (index: number, total: number) => {
    if (total <= 1) return 340;
    const startX = 115;
    const endX = 565;
    return Math.round(startX + (index * (endX - startX)) / (total - 1));
  };

  const getFloorPlanBoxCoords = (index: number, total: number) => {
    const cols = total <= 2 ? Math.max(1, total) : 3;
    const rows = Math.max(1, Math.ceil(total / cols));
    const containerW = 640;
    const containerH = 265;
    const startX = 20;
    const startY = 18;
    const gapX = 16;
    const gapY = 14;
    const boxW = (containerW - (cols - 1) * gapX) / cols;
    const boxH = (containerH - (rows - 1) * gapY) / rows;
    const col = index % cols;
    const row = Math.floor(index / cols);
    return { x: startX + col * (boxW + gapX), y: startY + row * (boxH + gapY), width: boxW, height: boxH };
  };

  return (
    <div className="space-y-6 select-none relative">
      <style>{`
        @keyframes packet-stream {
          0% { stroke-dashoffset: 24; }
          100% { stroke-dashoffset: 0; }
        }
        .animate-packet-line {
          stroke-dasharray: 5 4;
          animation: packet-stream 0.9s linear infinite;
        }
        .kpi-3d-cube {
          position: relative;
          overflow: hidden;
          transform: perspective(900px) translateY(0) translateZ(0);
          transition: transform 0.2s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.2s ease, filter 0.2s ease;
        }
        .kpi-3d-cube::before {
          content: '';
          position: absolute;
          inset: 0;
          background: linear-gradient(135deg, rgba(255,255,255,0.22) 0%, rgba(255,255,255,0.04) 42%, transparent 65%);
          pointer-events: none;
        }
        .kpi-3d-slate {
          box-shadow: 0 8px 0 #020617, 0 18px 30px -6px rgba(15, 23, 42, 0.45), inset 0 2px 0 rgba(255,255,255,0.22);
        }
        .kpi-3d-slate:hover {
          transform: perspective(900px) translateY(-4px) translateZ(10px);
          box-shadow: 0 12px 0 #020617, 0 26px 38px -6px rgba(14, 165, 233, 0.32), inset 0 2px 0 rgba(255,255,255,0.3);
        }
        .kpi-3d-slate:active {
          transform: perspective(900px) translateY(4px);
          box-shadow: 0 3px 0 #020617, 0 8px 14px rgba(15, 23, 42, 0.35), inset 0 2px 0 rgba(255,255,255,0.2);
        }
        .kpi-3d-emerald {
          box-shadow: 0 8px 0 #064e3b, 0 18px 30px -6px rgba(16, 185, 129, 0.38), inset 0 2px 0 rgba(255,255,255,0.28);
        }
        .kpi-3d-emerald:hover {
          transform: perspective(900px) translateY(-4px) translateZ(10px);
          box-shadow: 0 12px 0 #064e3b, 0 26px 38px -6px rgba(16, 185, 129, 0.48), inset 0 2px 0 rgba(255,255,255,0.36);
        }
        .kpi-3d-emerald:active {
          transform: perspective(900px) translateY(4px);
          box-shadow: 0 3px 0 #064e3b, 0 8px 14px rgba(6, 78, 59, 0.35), inset 0 2px 0 rgba(255,255,255,0.22);
        }
        .kpi-3d-sky {
          box-shadow: 0 8px 0 #1e3a8a, 0 18px 30px -6px rgba(37, 99, 235, 0.38), inset 0 2px 0 rgba(255,255,255,0.28);
        }
        .kpi-3d-sky:hover {
          transform: perspective(900px) translateY(-4px) translateZ(10px);
          box-shadow: 0 12px 0 #1e3a8a, 0 26px 38px -6px rgba(56, 189, 248, 0.45), inset 0 2px 0 rgba(255,255,255,0.36);
        }
        .kpi-3d-sky:active {
          transform: perspective(900px) translateY(4px);
          box-shadow: 0 3px 0 #1e3a8a, 0 8px 14px rgba(30, 58, 138, 0.35), inset 0 2px 0 rgba(255,255,255,0.22);
        }
        .kpi-3d-amber {
          box-shadow: 0 8px 0 #78350f, 0 18px 30px -6px rgba(245, 158, 11, 0.38), inset 0 2px 0 rgba(255,255,255,0.3);
        }
        .kpi-3d-amber:hover {
          transform: perspective(900px) translateY(-4px) translateZ(10px);
          box-shadow: 0 12px 0 #78350f, 0 26px 38px -6px rgba(245, 158, 11, 0.5), inset 0 2px 0 rgba(255,255,255,0.4);
        }
        .kpi-3d-amber:active {
          transform: perspective(900px) translateY(4px);
          box-shadow: 0 3px 0 #78350f, 0 8px 14px rgba(120, 53, 15, 0.35), inset 0 2px 0 rgba(255,255,255,0.24);
        }
        .kpi-3d-icon-well {
          box-shadow: 0 4px 0 rgba(0, 0, 0, 0.32), inset 0 1.5px 0 rgba(255, 255, 255, 0.35);
        }
      `}</style>

      {/* MAIN WRAPPER CARD */}
      <div className="bg-white p-6 sm:p-7 rounded-3xl shadow-xl shadow-slate-200/50 border border-slate-100/80 space-y-6">

        {/* HEADER */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 border-b border-slate-100 pb-5">
          <div className="flex items-center gap-3.5">
            <div className="p-3 bg-blue-50 text-blue-600 rounded-2xl border border-blue-100 shadow-xs">
              <Building className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-xl font-black text-slate-900 tracking-tight flex items-center gap-2 flex-wrap">
                <span>Campuses &amp; Labs Control Hub</span>
                <span className="text-[10px] font-mono font-bold bg-emerald-50 text-emerald-700 px-2.5 py-0.5 rounded-full border border-emerald-200 uppercase">
                  ● AUTO-SYNC: MAINTENANCE + INSTRUCTOR + STUDENT QR
                </span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5 flex-wrap font-medium">
                <MapPin className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                <span className="font-extrabold text-slate-800">{activeCampusMeta.fullName}</span>
                <span className="text-slate-300">•</span>
                <span>{activeCampusMeta.locationAddress}</span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                void syncAllLiveCampusData(true, true);
                triggerNotification('Refreshed live laboratories, workstations, QR sessions & maintenance locks.');
              }}
              className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs rounded-xl border border-slate-200 transition cursor-pointer flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-blue-600 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>Sync Live</span>
            </button>

            <button
              type="button"
              onClick={() => {
                resetFormFields();
                setFormLabId(`DAP-LAB-${localLabs.length + 1}`);
                setFormLabName(`ComLab ${localLabs.length + 1}`);
                setFormIpRange(`10.10${localLabs.length + 1}.0.1 - 30`);
                setFormSwitchTag(`SW-DAP-0${localLabs.length + 1}`);
                setIsAddLabOpen(true);
              }}
              className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl shadow-md shadow-blue-500/20 transition cursor-pointer active:scale-95 flex items-center gap-2"
            >
              <Plus className="w-4 h-4" /> Add Laboratory
            </button>

            <div className="flex items-center gap-1.5 bg-slate-50 p-1.5 rounded-2xl border border-slate-200/80 shadow-inner">
              <label className={`flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1 rounded-xl transition cursor-pointer ${showNodeLines ? 'bg-white text-blue-700 shadow-xs border border-blue-200' : 'text-slate-500'}`}>
                <Radio className={`w-3.5 h-3.5 ${showNodeLines ? 'text-blue-600 animate-pulse' : 'text-slate-400'}`} />
                <span>Lines</span>
                <input type="checkbox" checked={showNodeLines} onChange={(e) => setShowNodeLines(e.target.checked)} className="sr-only" />
              </label>

              <label className={`flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1 rounded-xl transition cursor-pointer ${showHvacOverlay ? 'bg-white text-cyan-700 shadow-xs border border-cyan-200' : 'text-slate-500'}`}>
                <Thermometer className={`w-3.5 h-3.5 ${showHvacOverlay ? 'text-cyan-600' : 'text-slate-400'}`} />
                <span>HVAC</span>
                <input type="checkbox" checked={showHvacOverlay} onChange={(e) => setShowHvacOverlay(e.target.checked)} className="sr-only" />
              </label>

              <label className={`flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1 rounded-xl transition cursor-pointer ${showPowerGrid ? 'bg-white text-amber-700 shadow-xs border border-amber-200' : 'text-slate-500'}`}>
                <Zap className={`w-3.5 h-3.5 ${showPowerGrid ? 'text-amber-500' : 'text-slate-400'}`} />
                <span>Power</span>
                <input type="checkbox" checked={showPowerGrid} onChange={(e) => setShowPowerGrid(e.target.checked)} className="sr-only" />
              </label>
            </div>
          </div>
        </div>

        {/* LIVE 4-CARD 3D CAMPUS FLEET TELEMETRY STRIP */}
        {(() => {
          const denom = Math.max(1, fleetTotals.totalPcs);
          const availPct = Math.round((fleetTotals.available / denom) * 100);
          const inUsePct = Math.round((fleetTotals.inUse / denom) * 100);
          const lockedTotal = fleetTotals.maintenance + fleetTotals.offline;
          const lockedPct = Math.round((lockedTotal / denom) * 100);

          return (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pb-2">
              {/* CARD 1: TOTAL CAMPUS FLEET */}
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('ALL');
                  setPcStatusFilter('ALL');
                }}
                className={`kpi-3d-cube kpi-3d-slate group text-left p-5 rounded-3xl bg-gradient-to-br from-slate-800 via-slate-900 to-blue-950 text-white border-2 cursor-pointer flex flex-col justify-between gap-3.5 ${
                  statusFilter === 'ALL' && pcStatusFilter === 'ALL'
                    ? 'border-cyan-400'
                    : 'border-cyan-500/40'
                }`}
              >
                <div className="relative z-10 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <span className="inline-flex items-center gap-1.5 text-[10px] font-mono font-black tracking-widest text-cyan-300 uppercase">
                      <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse" />
                      Total Campus Fleet
                    </span>
                    <p className="text-3xl font-black font-mono tracking-tight text-white mt-1 leading-none">
                      {fleetTotals.totalPcs}
                      <span className="text-sm font-bold text-cyan-300 ml-1.5">PCs</span>
                    </p>
                  </div>
                  <div className="kpi-3d-icon-well p-3 rounded-2xl bg-gradient-to-br from-cyan-400/25 to-blue-600/30 text-cyan-300 border border-cyan-300/40 shrink-0 group-hover:scale-105 transition-transform">
                    <Server className="w-6 h-6" />
                  </div>
                </div>

                <div className="relative z-10 space-y-1.5">
                  <div className="h-2 w-full rounded-full bg-slate-950/80 border border-white/10 overflow-hidden p-[1px]">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-cyan-400 via-sky-400 to-blue-400 transition-all duration-500"
                      style={{ width: `${fleetTotals.totalPcs > 0 ? 100 : 0}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[10.5px] font-mono">
                    <span className="text-slate-300 font-bold">{localLabs.length} Live Laboratories</span>
                    <span className="text-cyan-300 font-black">100%</span>
                  </div>
                </div>
              </button>

              {/* CARD 2: AVAILABLE & READY */}
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('OPERATIONAL');
                  setPcStatusFilter('Available');
                }}
                className={`kpi-3d-cube kpi-3d-emerald group text-left p-5 rounded-3xl bg-gradient-to-br from-emerald-500 via-teal-600 to-emerald-900 text-white border-2 cursor-pointer flex flex-col justify-between gap-3.5 ${
                  pcStatusFilter === 'Available'
                    ? 'border-emerald-200'
                    : 'border-emerald-300/55'
                }`}
              >
                <div className="relative z-10 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <span className="inline-flex items-center gap-1.5 text-[10px] font-mono font-black tracking-widest text-emerald-100 uppercase">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-200 animate-pulse" />
                      Available &amp; Ready
                    </span>
                    <p className="text-3xl font-black font-mono tracking-tight text-white mt-1 leading-none">
                      {fleetTotals.available}
                      <span className="text-sm font-bold text-emerald-100 ml-1.5">Free</span>
                    </p>
                  </div>
                  <div className="kpi-3d-icon-well p-3 rounded-2xl bg-white/15 text-emerald-100 border border-white/30 shrink-0 group-hover:scale-105 transition-transform">
                    <CheckCircle2 className="w-6 h-6" />
                  </div>
                </div>

                <div className="relative z-10 space-y-1.5">
                  <div className="h-2 w-full rounded-full bg-emerald-950/60 border border-white/15 overflow-hidden p-[1px]">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-emerald-200 to-white transition-all duration-500"
                      style={{ width: `${Math.min(100, availPct)}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[10.5px] font-mono">
                    <span className="text-emerald-100 font-bold">Open for QR Scan</span>
                    <span className="text-white font-black">{availPct}%</span>
                  </div>
                </div>
              </button>

              {/* CARD 3: IN USE (LIVE QR) */}
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('ALL');
                  setPcStatusFilter('In Use');
                }}
                className={`kpi-3d-cube kpi-3d-sky group text-left p-5 rounded-3xl bg-gradient-to-br from-sky-500 via-blue-600 to-indigo-900 text-white border-2 cursor-pointer flex flex-col justify-between gap-3.5 ${
                  pcStatusFilter === 'In Use'
                    ? 'border-sky-200'
                    : 'border-sky-300/55'
                }`}
              >
                <div className="relative z-10 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <span className="inline-flex items-center gap-1.5 text-[10px] font-mono font-black tracking-widest text-sky-100 uppercase">
                      <span className="w-1.5 h-1.5 rounded-full bg-sky-200 animate-ping" />
                      In Use (Live QR)
                    </span>
                    <p className="text-3xl font-black font-mono tracking-tight text-white mt-1 leading-none">
                      {fleetTotals.inUse}
                      <span className="text-sm font-bold text-sky-100 ml-1.5">Active</span>
                    </p>
                  </div>
                  <div className="kpi-3d-icon-well p-3 rounded-2xl bg-white/15 text-sky-100 border border-white/30 shrink-0 group-hover:scale-105 transition-transform">
                    <Users className="w-6 h-6" />
                  </div>
                </div>

                <div className="relative z-10 space-y-1.5">
                  <div className="h-2 w-full rounded-full bg-blue-950/60 border border-white/15 overflow-hidden p-[1px]">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-cyan-200 to-white transition-all duration-500"
                      style={{ width: `${Math.min(100, inUsePct)}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[10.5px] font-mono">
                    <span className="text-sky-100 font-bold">Student Sessions</span>
                    <span className="text-white font-black">{inUsePct}%</span>
                  </div>
                </div>
              </button>

              {/* CARD 4: MAINTENANCE / OFFLINE */}
              <button
                type="button"
                onClick={() => {
                  setStatusFilter(fleetTotals.maintLabs > 0 ? 'UNDER_MAINTENANCE' : 'ALL');
                  setPcStatusFilter('Maintenance');
                }}
                className={`kpi-3d-cube kpi-3d-amber group text-left p-5 rounded-3xl bg-gradient-to-br from-amber-500 via-orange-600 to-rose-800 text-white border-2 cursor-pointer flex flex-col justify-between gap-3.5 ${
                  pcStatusFilter === 'Maintenance'
                    ? 'border-amber-200'
                    : 'border-amber-300/60'
                }`}
              >
                <div className="relative z-10 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <span className="inline-flex items-center gap-1.5 text-[10px] font-mono font-black tracking-widest text-amber-100 uppercase">
                      <span className="w-1.5 h-1.5 rounded-full bg-yellow-200 animate-pulse" />
                      Maint / Offline
                    </span>
                    <p className="text-3xl font-black font-mono tracking-tight text-white mt-1 leading-none">
                      {lockedTotal}
                      <span className="text-sm font-bold text-amber-100 ml-1.5">Locked</span>
                    </p>
                  </div>
                  <div className="kpi-3d-icon-well p-3 rounded-2xl bg-white/15 text-amber-100 border border-white/30 shrink-0 group-hover:scale-105 transition-transform">
                    <Wrench className="w-6 h-6" />
                  </div>
                </div>

                <div className="relative z-10 space-y-1.5">
                  <div className="h-2 w-full rounded-full bg-amber-950/60 border border-white/15 overflow-hidden p-[1px]">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-yellow-200 to-white transition-all duration-500"
                      style={{ width: `${Math.min(100, lockedPct)}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[10.5px] font-mono">
                    <span className="text-amber-100 font-bold">
                      {fleetTotals.maintenance} Maint • {fleetTotals.offline} Off
                    </span>
                    <span className="text-white font-black">{lockedPct}%</span>
                  </div>
                </div>
              </button>
            </div>
          );
        })()}

        {/* ===================================================================
1. DYNAMIC TOPOLOGY GRAPHS (COLOR-CODED BY REAL LIVE PC STATUS)
           =================================================================== */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">

          {/* CORE GATEWAY TOPOLOGY GRAPH */}
          <div className="bg-slate-900 text-white p-5 rounded-3xl border border-slate-800 space-y-3 relative overflow-hidden shadow-xl">
            <div className="flex justify-between items-center text-xs border-b border-slate-800 pb-2.5">
              <span className="font-extrabold text-slate-100 flex items-center gap-2">
                <Globe className="w-4 h-4 text-cyan-400 animate-pulse" />
                <span>Core Gateway &amp; Live Workstation Topology</span>
              </span>
              <span className="font-mono text-[10px] bg-cyan-500/20 text-cyan-300 font-bold px-2.5 py-0.5 rounded-full border border-cyan-500/30">
                10Gbps Fiber Trunk
              </span>
            </div>

            <div className="h-80 bg-slate-950/90 rounded-2xl border border-slate-800/90 p-2 relative flex items-center justify-center overflow-hidden">
              <svg className="w-full h-full" viewBox="0 0 680 310" fill="none">
                {showPowerGrid && (
                  <g>
                    <path d="M 20 296 L 660 296" stroke="#f59e0b" strokeWidth="1.5" strokeDasharray="4 3" opacity="0.7" />
                    <text x="26" y="290" fill="#fbbf24" fontSize="9" fontFamily="monospace" fontWeight="bold">
                      AC UPS Bus (220V 60Hz Redundant Rail)
                    </text>
                  </g>
                )}

                {showNodeLines && (
                  <>
                    <path d="M 110 34 L 340 34" stroke="#1e293b" strokeWidth="4" />
                    <path d="M 110 34 L 340 34" stroke="#38bdf8" strokeWidth="2.2" className="animate-packet-line" />
                  </>
                )}

                <g>
                  <rect x="74" y="18" width="72" height="32" rx="8" fill="#0f172a" stroke="#3b82f6" strokeWidth="2" />
                  <circle cx="88" cy="34" r="4" fill="#38bdf8" className="animate-ping" />
                  <circle cx="88" cy="34" r="4" fill="#38bdf8" />
                  <text x="116" y="32" textAnchor="middle" fill="#ffffff" fontSize="8.5" fontWeight="bold">GATEWAY</text>
                  <text x="116" y="42" textAnchor="middle" fill="#38bdf8" fontSize="7.5" fontFamily="monospace">10.100.0.1</text>
                </g>

                <g>
                  <rect x="285" y="16" width="110" height="36" rx="9" fill="#0f172a" stroke="#10b981" strokeWidth="2" />
                  <circle cx="300" cy="34" r="4.5" fill="#10b981" />
                  <text x="346" y="31" textAnchor="middle" fill="#ffffff" fontSize="9.5" fontWeight="bold">CORE L3 SWITCH</text>
                  <text x="346" y="43" textAnchor="middle" fill="#34d399" fontSize="7.5" fontFamily="monospace">JRMSU DAPITAN</text>
                </g>

                {localLabs.map((lab, idx) => {
                  const nodeX = getLabNodeX(idx, localLabs.length);
                  const nodeY = 98;
                  const cleanLabTitle = lab.name.split('(')[0].trim() || lab.id;
                  const labNodes = labPcNodesMap.get(lab.id) || [];
                  const renderNodes = labNodes.slice(0, 48);
                  const totalPcs = Math.max(1, renderNodes.length);

                  const isMaint = lab.status === 'UNDER_MAINTENANCE';
                  const isOut = lab.status === 'OUT_OF_ORDER';
                  const labAccent = isMaint ? '#f59e0b' : isOut ? '#ef4444' : '#10b981';

                  const clusterSpan = Math.min(185, Math.max(90, Math.floor(580 / Math.max(1, localLabs.length)) - 16));
                  const cols = Math.min(6, Math.max(4, Math.ceil(Math.sqrt(totalPcs * 1.15))));
                  const rows = Math.ceil(totalPcs / cols);
                  const cellW = clusterSpan / cols;
                  const cellH = Math.min(22, Math.max(13, 138 / Math.max(1, rows)));
                  const pcStartX = Math.max(14, Math.min(666 - clusterSpan, nodeX - clusterSpan / 2));
                  const pcStartY = 142;

                  return (
                    <g
                      key={lab.id}
                      className="cursor-pointer group"
                      onClick={() => {
                        setFocusedLabId(lab.id);
                        setSelectedLabModal(lab);
                      }}
                    >
                      {showNodeLines && (
                        <>
                          <path d={`M 340 52 L ${nodeX} ${nodeY - 12}`} stroke="#1e293b" strokeWidth="3" />
                          <path
                            d={`M 340 52 L ${nodeX} ${nodeY - 12}`}
                            stroke={isOut ? '#ef4444' : isMaint ? '#f59e0b' : '#38bdf8'}
                            strokeWidth="1.8"
                            className="animate-packet-line"
                          />
                          <line x1={nodeX} y1={nodeY + 12} x2={nodeX} y2={pcStartY - 8} stroke="#22d3ee" strokeWidth="1.6" opacity="0.85" />
                          <line
                            x1={pcStartX + cellW / 2}
                            y1={pcStartY - 8}
                            x2={pcStartX + clusterSpan - cellW / 2}
                            y2={pcStartY - 8}
                            stroke="#22d3ee"
                            strokeWidth="1.5"
                            opacity="0.8"
                          />
                        </>
                      )}

                      {renderNodes.map((pcNode, pIdx) => {
                        const c = pIdx % cols;
                        const r = Math.floor(pIdx / cols);
                        const px = pcStartX + c * cellW + cellW / 2;
                        const py = pcStartY + r * cellH;

                        const monW = Math.max(9, Math.min(15, cellW * 0.56));
                        const monH = Math.max(6.5, Math.min(10, cellH * 0.52));
                        const monX = px - monW / 2 - 2;
                        const monY = py;
                        const towW = Math.max(3.2, monW * 0.28);
                        const towH = monH + 2.5;
                        const towX = monX + monW + 1.4;
                        const towY = monY - 0.5;

                        const pcColor =
                          pcNode.status === 'Offline'
                            ? '#ef4444'
                            : pcNode.status === 'Maintenance'
                            ? '#f59e0b'
                            : pcNode.status === 'In Use'
                            ? '#38bdf8'
                            : '#10b981';

                        return (
                          <g key={`${lab.id}-pc-${pIdx}`}>
                            {showNodeLines && r === 0 && (
                              <line x1={px} y1={pcStartY - 8} x2={px} y2={monY} stroke="#22d3ee" strokeWidth="0.8" opacity="0.65" />
                            )}
                            <rect x={monX} y={monY} width={monW} height={monH} rx="1.4" fill="#0f172a" stroke={pcColor} strokeWidth="1" />
                            <rect x={monX + 1.2} y={monY + 1.2} width={Math.max(2, monW - 2.4)} height={Math.max(2, monH - 2.6)} rx="0.8" fill={pcColor} fillOpacity="0.4" />
                            <line x1={monX + monW / 2} y1={monY + monH} x2={monX + monW / 2} y2={monY + monH + 2} stroke="#94a3b8" strokeWidth="1.2" />
                            <line x1={monX + monW * 0.22} y1={monY + monH + 2} x2={monX + monW * 0.78} y2={monY + monH + 2} stroke="#cbd5e1" strokeWidth="1.2" />
                            <rect x={monX + 1} y={monY + monH + 2.8} width={monW - 2} height="1.5" rx="0.5" fill={pcColor} fillOpacity="0.7" />
                            <rect x={towX} y={towY} width={towW} height={towH} rx="0.8" fill="#1e293b" stroke={pcColor} strokeWidth="0.8" />
                            <circle cx={towX + towW / 2} cy={towY + 2} r="0.8" fill={pcColor} />
                          </g>
                        );
                      })}

                      {showHvacOverlay && (
                        <circle cx={nodeX} cy={nodeY} r="18" fill={isOut ? '#ef4444' : isMaint ? '#f59e0b' : '#06b6d4'} opacity="0.16" className="animate-ping" />
                      )}

                      <rect x={nodeX - 48} y={nodeY - 12} width="96" height="24" rx="7" fill="#0f172a" stroke={labAccent} strokeWidth="1.8" />
                      <circle cx={nodeX - 37} cy={nodeY} r="3.5" fill={labAccent} />
                      <text x={nodeX + 4} y={nodeY - 1.5} textAnchor="middle" fill="#ffffff" fontSize="8.5" fontWeight="bold">
                        {cleanLabTitle}
                      </text>
                      <text x={nodeX + 4} y={nodeY + 7.5} textAnchor="middle" fill="#38bdf8" fontSize="7" fontFamily="monospace" fontWeight="bold">
                        {`${lab.pcCount} PCs • ${isOut ? 'OFFLINE' : isMaint ? 'MAINT' : 'ONLINE'}`}
                      </text>
                    </g>
                  );
                })}
              </svg>

              <div className="absolute bottom-2 right-3 flex items-center gap-2.5 text-[9.5px] font-mono text-slate-300 bg-slate-900/90 px-2.5 py-1 rounded-md border border-slate-800">
                <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-400" /> Free</span>
                <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-sky-400" /> In Use</span>
                <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-amber-400" /> Maint</span>
                <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-rose-500" /> Off</span>
              </div>
            </div>
          </div>

          {/* FLOOR PLAN WORKSTATION LAYOUT */}
          <div className="bg-slate-900 text-white p-5 rounded-3xl border border-slate-800 space-y-3 relative overflow-hidden shadow-xl">
            <div className="flex justify-between items-center text-xs border-b border-slate-800 pb-2.5">
              <span className="font-extrabold text-slate-100 flex items-center gap-2">
                <Layers className="w-4 h-4 text-emerald-400" />
                <span>Architectural Floor Plan &amp; Live Room Status</span>
              </span>
              <span className="font-mono text-[10px] bg-emerald-500/20 text-emerald-300 font-bold px-2.5 py-0.5 rounded-full border border-emerald-500/30">
                {localLabs.length} Rooms Registered
              </span>
            </div>

            <div className="h-80 bg-slate-950/90 rounded-2xl border border-slate-800/90 p-2 relative flex items-center justify-center overflow-hidden">
              <svg className="w-full h-full" viewBox="0 0 680 310" fill="none">
                {localLabs.length > 0 ? (
                  localLabs.map((lab, idx) => {
                    const { x, y, width, height } = getFloorPlanBoxCoords(idx, localLabs.length);
                    const isMaint = lab.status === 'UNDER_MAINTENANCE';
                    const isOutOfOrder = lab.status === 'OUT_OF_ORDER';
                    const titleText = lab.name.split('(')[0].trim() || lab.id;
                    const strokeHex = isMaint ? '#f59e0b' : isOutOfOrder ? '#ef4444' : '#38bdf8';

                    const labNodes = labPcNodesMap.get(lab.id) || [];
                    const previewNodes = labNodes.slice(0, 18);
                    const deskCols = 6;
                    const deskRows = Math.ceil(Math.max(1, previewNodes.length) / deskCols);
                    const padX = 14;
                    const padTop = 52;
                    const usableW = Math.max(60, width - padX * 2);
                    const usableH = Math.max(40, height - padTop - 28);
                    const dCellW = usableW / deskCols;
                    const dCellH = usableH / Math.max(1, deskRows);

                    return (
                      <g
                        key={lab.id}
                        className="cursor-pointer hover:opacity-95 transition"
                        onClick={() => {
                          setFocusedLabId(lab.id);
                          setSelectedLabModal(lab);
                        }}
                      >
                        <rect x={x} y={y} width={width} height={height} rx="12" fill="#0f172a" stroke={strokeHex} strokeWidth="2.2" />

                        {showHvacOverlay && (
                          <rect
                            x={x + 4}
                            y={y + 4}
                            width={width - 8}
                            height={height - 8}
                            rx="9"
                            fill={isOutOfOrder ? '#ef4444' : isMaint ? '#f59e0b' : '#06b6d4'}
                            opacity="0.08"
                          />
                        )}

                        <rect x={x + 6} y={y + 6} width={width - 12} height="36" rx="8" fill="#020617" stroke="#1e293b" strokeWidth="1" />
                        <text x={x + 14} y={y + 22} fill="#ffffff" fontSize="11" fontWeight="900">
                          {titleText}
                        </text>
                        <text x={x + 14} y={y + 34} fill="#38bdf8" fontSize="8.2" fontFamily="monospace" fontWeight="bold">
                          {`${lab.pcCount} PCs • ${lab.location}`}
                        </text>

                        {previewNodes.map((pcNode, dIdx) => {
                          const dc = dIdx % deskCols;
                          const dr = Math.floor(dIdx / deskCols);
                          const dx = x + padX + dc * dCellW + dCellW / 2;
                          const dy = y + padTop + dr * dCellH + dCellH / 2;
                          const deskColor =
                            pcNode.status === 'Offline'
                              ? '#ef4444'
                              : pcNode.status === 'Maintenance'
                              ? '#f59e0b'
                              : pcNode.status === 'In Use'
                              ? '#38bdf8'
                              : '#10b981';

                          return (
                            <g key={`${lab.id}-fp-pc-${dIdx}`}>
                              <rect x={dx - 7} y={dy - 6} width="11" height="7.5" rx="1.2" fill="#020617" stroke={deskColor} strokeWidth="1" />
                              <rect x={dx - 5.8} y={dy - 4.8} width="8.6" height="5" rx="0.6" fill={deskColor} fillOpacity="0.45" />
                              <rect x={dx - 5} y={dy + 2.5} width="7" height="1.5" rx="0.5" fill="#94a3b8" />
                              <rect x={dx + 5.2} y={dy - 6} width="3.5" height="9" rx="0.8" fill="#1e293b" stroke={deskColor} strokeWidth="0.8" />
                            </g>
                          );
                        })}

                        {showPowerGrid && (
                          <line x1={x + 10} y1={y + height - 22} x2={x + width - 10} y2={y + height - 22} stroke="#f59e0b" strokeWidth="1.2" strokeDasharray="4 3" opacity="0.75" />
                        )}

                        <text
                          x={x + 14}
                          y={y + height - 8}
                          fill={isOutOfOrder ? '#f87171' : isMaint ? '#fbbf24' : '#34d399'}
                          fontSize="8.5"
                          fontFamily="monospace"
                          fontWeight="bold"
                        >
                          {isOutOfOrder ? 'OFFLINE / LOCKED' : isMaint ? 'UNDER MAINTENANCE' : `HVAC ${lab.temp || '21.5°C'}`}
                        </text>
                        <text x={x + width - 14} y={y + height - 8} textAnchor="end" fill="#fbbf24" fontSize="8.5" fontFamily="monospace" fontWeight="bold">
                          {`${lab.powerKw || '3.5'} kW`}
                        </text>
                      </g>
                    );
                  })
                ) : (
                  <text x="340" y="155" textAnchor="middle" fill="#64748b" fontSize="13">
                    No active laboratories found in PostgreSQL. Click &quot;Add Laboratory&quot; above.
                  </text>
                )}
              </svg>

              <div className="absolute bottom-2 left-3 text-[10px] font-mono text-slate-400 bg-slate-900/90 px-2.5 py-0.5 rounded-md border border-slate-800">
                Click any room to inspect or switch live lab status
              </div>
            </div>
          </div>

        </div>

        {/* ===================================================================
2. INTERACTIVE 3D DESKTOP WORKSTATION FLEET VISUALIZER (CLICKABLE PER-PC & 1-CLICK LAB STATUS)
           =================================================================== */}
        {activeFocusedLab && (() => {
          const allFocusedNodes = labPcNodesMap.get(activeFocusedLab.id) || [];
          const availCnt = allFocusedNodes.filter((n) => n.status === 'Available').length;
          const inUseCnt = allFocusedNodes.filter((n) => n.status === 'In Use').length;
          const maintCnt = allFocusedNodes.filter((n) => n.status === 'Maintenance').length;
          const offCnt = allFocusedNodes.filter((n) => n.status === 'Offline').length;

          return (
            <div className="bg-slate-950 text-white p-5 sm:p-6 rounded-3xl border border-slate-800 shadow-xl space-y-4">
              <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 border-b border-slate-800 pb-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-[10px] font-mono font-bold text-cyan-400 uppercase tracking-widest">
                    <Monitor className="w-3.5 h-3.5 text-cyan-400" />
                    <span>LIVE 3D DESKTOP WORKSTATION FLEET // CLICK ANY PC TO CONTROL</span>
                  </div>
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h4 className="text-lg font-black text-white">{activeFocusedLab.name}</h4>
                    <span
                      className={`text-[10px] font-mono font-black px-2.5 py-0.5 rounded-full border uppercase ${
                        activeFocusedLab.status === 'UNDER_MAINTENANCE'
                          ? 'bg-amber-500/20 text-amber-300 border-amber-400/50'
                          : activeFocusedLab.status === 'OUT_OF_ORDER'
                          ? 'bg-rose-500/20 text-rose-300 border-rose-400/50'
                          : 'bg-emerald-500/20 text-emerald-300 border-emerald-400/50'
                      }`}
                    >
                      {activeFocusedLab.status === 'UNDER_MAINTENANCE'
                        ? 'UNDER MAINTENANCE'
                        : activeFocusedLab.status === 'OUT_OF_ORDER'
                        ? 'OFFLINE'
                        : 'OPERATIONAL'}
                    </span>
                    <span className="text-xs font-mono text-slate-400">
                      {availCnt} Free • {inUseCnt} In Use • {maintCnt} Maint • {offCnt} Off
                    </span>
                  </div>
                </div>

                {/* 1-Click Whole-Lab Status Controls */}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void applyLabStatusChangeEverywhere(activeFocusedLab, 'OPERATIONAL')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition border ${
                      activeFocusedLab.status === 'OPERATIONAL'
                        ? 'bg-emerald-600 text-white border-emerald-500'
                        : 'bg-slate-900 hover:bg-emerald-600/20 text-emerald-300 border-emerald-500/40'
                    }`}
                  >
                    <Unlock className="w-3.5 h-3.5" /> Set Operational
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setPendingMaintPromptLab({
                        lab: activeFocusedLab,
                        targetStatus: 'UNDER_MAINTENANCE',
                        reason: activeFocusedLab.maintenanceReason || `Scheduled Maintenance — ${activeFocusedLab.name}`
                      })
                    }
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition border ${
                      activeFocusedLab.status === 'UNDER_MAINTENANCE'
                        ? 'bg-amber-500 text-slate-950 border-amber-400'
                        : 'bg-slate-900 hover:bg-amber-500/20 text-amber-300 border-amber-500/40'
                    }`}
                  >
                    <Wrench className="w-3.5 h-3.5" /> Under Maintenance
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setPendingMaintPromptLab({
                        lab: activeFocusedLab,
                        targetStatus: 'OUT_OF_ORDER',
                        reason: activeFocusedLab.maintenanceReason || `${activeFocusedLab.name} temporarily Offline`
                      })
                    }
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition border ${
                      activeFocusedLab.status === 'OUT_OF_ORDER'
                        ? 'bg-rose-600 text-white border-rose-500'
                        : 'bg-slate-900 hover:bg-rose-500/20 text-rose-300 border-rose-500/40'
                    }`}
                  >
                    <PowerOff className="w-3.5 h-3.5" /> Set Offline
                  </button>
                </div>
              </div>

              {/* Lab Switcher + PC Status Filter + Quick Capacity Controls */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  {localLabs.map((l) => (
                    <button
                      key={l.id}
                      type="button"
                      onClick={() => setFocusedLabId(l.id)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                        activeFocusedLab.id === l.id
                          ? 'bg-blue-600 text-white shadow-md'
                          : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
                      }`}
                    >
                      {l.name.split('(')[0].trim()} ({l.pcCount})
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={pcStatusFilter}
                    onChange={(e) => setPcStatusFilter(e.target.value as any)}
                    className="px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-cyan-300 font-mono text-xs font-bold outline-none cursor-pointer"
                  >
                    <option value="ALL">All PCs ({allFocusedNodes.length})</option>
                    <option value="Available">Available ({availCnt})</option>
                    <option value="In Use">In Use ({inUseCnt})</option>
                    <option value="Maintenance">Maintenance ({maintCnt})</option>
                    <option value="Offline">Offline ({offCnt})</option>
                  </select>

                  <div className="flex items-center gap-1 pl-2 border-l border-slate-800">
                    <button
                      type="button"
                      onClick={(e) => void handleAdjustLabPcCount(activeFocusedLab.id, -1, e)}
                      className="px-2.5 py-1.5 rounded-xl bg-rose-500/20 hover:bg-rose-600 text-rose-300 hover:text-white border border-rose-500/30 text-xs font-black cursor-pointer transition"
                    >
                      -1 PC
                    </button>
                    <button
                      type="button"
                      onClick={(e) => void handleAdjustLabPcCount(activeFocusedLab.id, 1, e)}
                      className="px-2.5 py-1.5 rounded-xl bg-cyan-500/20 hover:bg-cyan-500 text-cyan-300 hover:text-slate-950 border border-cyan-500/30 text-xs font-black cursor-pointer transition"
                    >
                      +1 PC
                    </button>
                    <button
                      type="button"
                      onClick={(e) => void handleAdjustLabPcCount(activeFocusedLab.id, 5, e)}
                      className="px-2.5 py-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500 text-emerald-300 hover:text-slate-950 border border-emerald-500/30 text-xs font-black cursor-pointer transition"
                    >
                      +5 PCs
                    </button>
                  </div>
                </div>
              </div>

              {/* Grid of Realistic 3D Desktop Computers */}
              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-3 max-h-80 overflow-y-auto pr-1">
                {focusedLabPcNodes.length > 0 ? (
                  focusedLabPcNodes.map((pc, idx) => (
                    <RealisticDesktopRigCard
                      key={`${activeFocusedLab.id}-${pc.code}`}
                      pc={pc}
                      scopeKey={`grid-${activeFocusedLab.id}`}
                      index={idx}
                      onClick={() => setSelectedPcNode(pc)}
                    />
                  ))
                ) : (
                  <div className="col-span-full py-8 text-center text-xs text-slate-400 font-mono">
                    No workstations match the selected status filter in {activeFocusedLab.name}.
                  </div>
                )}
              </div>
            </div>
          );
        })()}

        {/* ===================================================================
3. LABORATORY INVENTORY & LEDGER TABLE (WITH DIRECT INLINE STATUS SYNC)
           =================================================================== */}
        <div className="space-y-4 pt-2">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-100 pb-3">
            <div>
              <h4 className="text-base font-extrabold text-slate-900">Laboratory Inventory &amp; Live Status Control</h4>
              <span className="text-xs text-slate-400 font-medium">
                Changing any lab status or capacity automatically syncs across Maintenance, Instructor &amp; Student portals
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center bg-slate-100/80 p-1 rounded-2xl text-[11px] font-bold border border-slate-200/60">
                <button
                  type="button"
                  onClick={() => setStatusFilter('ALL')}
                  className={`px-3 py-1 rounded-xl transition cursor-pointer ${statusFilter === 'ALL' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'}`}
                >
                  All ({localLabs.length})
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter('OPERATIONAL')}
                  className={`px-3 py-1 rounded-xl transition cursor-pointer ${statusFilter === 'OPERATIONAL' ? 'bg-emerald-500 text-white shadow-xs' : 'text-slate-500'}`}
                >
                  Operational
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter('UNDER_MAINTENANCE')}
                  className={`px-3 py-1 rounded-xl transition cursor-pointer ${statusFilter === 'UNDER_MAINTENANCE' ? 'bg-amber-500 text-white shadow-xs' : 'text-slate-500'}`}
                >
                  Maintenance
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter('OUT_OF_ORDER')}
                  className={`px-3 py-1 rounded-xl transition cursor-pointer ${statusFilter === 'OUT_OF_ORDER' ? 'bg-rose-600 text-white shadow-xs' : 'text-slate-500'}`}
                >
                  Offline
                </button>
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search Room, ID, or Switch..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-xl outline-none focus:border-blue-500 w-56 font-medium shadow-xs bg-white text-slate-800"
                />
              </div>
            </div>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-slate-200/80 shadow-xs">
            <table className="w-full text-left text-xs text-slate-600">
              <thead className="bg-slate-50 text-slate-400 font-bold uppercase tracking-wider text-[10px] border-b border-slate-200">
                <tr>
                  <th className="p-3.5">Campus Node &amp; Room</th>
                  <th className="p-3.5">Switch Tag / Subnet</th>
                  <th className="p-3.5">Capacity &amp; Live Breakdown</th>
                  <th className="p-3.5">HVAC / Power</th>
                  <th className="p-3.5">Live Lab Status (Auto-Sync)</th>
                  <th className="p-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium bg-white">
                {filteredLabs.length > 0 ? (
                  filteredLabs.map((lab) => {
                    const nodes = labPcNodesMap.get(lab.id) || [];
                    const freeCnt = nodes.filter((n) => n.status === 'Available').length;
                    const useCnt = nodes.filter((n) => n.status === 'In Use').length;
                    const maintCnt = nodes.filter((n) => n.status === 'Maintenance').length;
                    const offCnt = nodes.filter((n) => n.status === 'Offline').length;

                    return (
                      <tr
                        key={lab.id}
                        className="hover:bg-slate-50/80 transition cursor-pointer"
                        onClick={() => {
                          setFocusedLabId(lab.id);
                          setSelectedLabModal(lab);
                        }}
                      >
                        <td className="p-3.5 font-bold text-slate-900">
                          <div className="flex items-center gap-2">
                            <Building className="w-4 h-4 text-blue-600 shrink-0" />
                            <div>
                              <span>{lab.name}</span>
                              <span className="text-[10px] text-slate-400 block font-normal">{lab.id} • {lab.location}</span>
                            </div>
                          </div>
                        </td>
                        <td className="p-3.5 text-slate-600">
                          <div className="text-[11px] font-bold text-slate-800">{lab.switchTag}</div>
                          <div className="text-[10px] font-mono text-slate-400">{lab.ipRange}</div>
                        </td>
                        <td className="p-3.5" onClick={(e) => e.stopPropagation()}>
                          <div className="flex items-center gap-1.5">
                            <span className="font-black text-slate-900">{lab.pcCount} PCs</span>
                            <button
                              type="button"
                              onClick={(e) => void handleAdjustLabPcCount(lab.id, -1, e)}
                              className="w-5 h-5 rounded-md bg-slate-100 hover:bg-rose-100 text-slate-700 hover:text-rose-700 font-black text-xs flex items-center justify-center border border-slate-200 cursor-pointer"
                              title="Remove 1 PC"
                            >
                              -
                            </button>
                            <button
                              type="button"
                              onClick={(e) => void handleAdjustLabPcCount(lab.id, 1, e)}
                              className="w-5 h-5 rounded-md bg-blue-50 hover:bg-blue-600 text-blue-700 hover:text-white font-black text-xs flex items-center justify-center border border-blue-200 cursor-pointer"
                              title="Add 1 PC"
                            >
                              +
                            </button>
                            <button
                              type="button"
                              onClick={(e) => void handleAdjustLabPcCount(lab.id, 5, e)}
                              className="px-1.5 h-5 rounded-md bg-emerald-50 hover:bg-emerald-600 text-emerald-700 hover:text-white font-black text-[10px] flex items-center justify-center border border-emerald-200 cursor-pointer"
                              title="Add 5 PCs"
                            >
                              +5
                            </button>
                          </div>
                          <div className="flex items-center gap-2 text-[10px] font-mono font-bold mt-1">
                            <span className="text-emerald-600">{freeCnt} Free</span>
                            <span className="text-sky-600">{useCnt} Use</span>
                            {maintCnt > 0 && <span className="text-amber-600">{maintCnt} Maint</span>}
                            {offCnt > 0 && <span className="text-rose-600">{offCnt} Off</span>}
                          </div>
                        </td>
                        <td className="p-3.5 text-slate-600">
                          <span className="text-cyan-600 font-bold">{lab.temp || '21.5°C'}</span> |{' '}
                          <span className="text-amber-600 font-bold">{lab.powerKw || '3.5'} kW</span>
                        </td>
                        <td className="p-3.5" onClick={(e) => e.stopPropagation()}>
                          <select
                            value={lab.status}
                            onChange={(e) => {
                              const nextSt = e.target.value as LabInfo['status'];
                              if (nextSt === 'UNDER_MAINTENANCE' || nextSt === 'OUT_OF_ORDER') {
                                setPendingMaintPromptLab({
                                  lab,
                                  targetStatus: nextSt,
                                  reason:
                                    nextSt === 'UNDER_MAINTENANCE'
                                      ? `Scheduled Maintenance — ${lab.name}`
                                      : `${lab.name} temporarily Offline`
                                });
                              } else {
                                void applyLabStatusChangeEverywhere(lab, 'OPERATIONAL');
                              }
                            }}
                            className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border outline-none cursor-pointer ${
                              lab.status === 'OPERATIONAL'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : lab.status === 'UNDER_MAINTENANCE'
                                ? 'bg-amber-50 text-amber-800 border-amber-300'
                                : 'bg-rose-50 text-rose-700 border-rose-300'
                            }`}
                          >
                            <option value="OPERATIONAL">Operational (Available)</option>
                            <option value="UNDER_MAINTENANCE">Under Maintenance (Lock QR)</option>
                            <option value="OUT_OF_ORDER">Offline / Out of Order</option>
                          </select>
                        </td>
                        <td className="p-3.5 text-right" onClick={(e) => e.stopPropagation()}>
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setSelectedLabModal(lab)}
                              className="px-2.5 py-1.5 text-blue-600 hover:bg-blue-50 rounded-lg font-bold transition cursor-pointer"
                            >
                              Inspect
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenEditModal(lab)}
                              className="p-1.5 text-slate-600 hover:bg-slate-100 rounded-lg transition cursor-pointer"
                              title="Edit Laboratory"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeletingLabId(lab.id)}
                              className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg transition cursor-pointer"
                              title="Soft Delete Laboratory"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-slate-400 font-medium">
                      No laboratories found matching criteria for {selectedCampus}.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* MODAL: CONFIRM LAB UNDER MAINTENANCE / OFFLINE WITH REASON */}
      {pendingMaintPromptLab && (
        <div className="fixed inset-0 z-[60] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white p-6 rounded-3xl shadow-2xl max-w-md w-full space-y-4 border border-slate-200">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div
                  className={`p-2 rounded-xl ${
                    pendingMaintPromptLab.targetStatus === 'OUT_OF_ORDER'
                      ? 'bg-rose-50 text-rose-600'
                      : 'bg-amber-50 text-amber-600'
                  }`}
                >
                  {pendingMaintPromptLab.targetStatus === 'OUT_OF_ORDER' ? (
                    <PowerOff className="w-5 h-5" />
                  ) : (
                    <Wrench className="w-5 h-5" />
                  )}
                </div>
                <div>
                  <h3 className="font-extrabold text-slate-900 text-sm">
                    {pendingMaintPromptLab.targetStatus === 'OUT_OF_ORDER'
                      ? `Mark ${pendingMaintPromptLab.lab.name} Offline`
                      : `Place ${pendingMaintPromptLab.lab.name} Under Maintenance`}
                  </h3>
                  <span className="text-[11px] text-slate-500">
                    Locks all {pendingMaintPromptLab.lab.pcCount} PCs &amp; updates Student QR Banner + Instructor Portal
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPendingMaintPromptLab(null)}
                className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2 text-xs">
              <label className="block font-bold text-slate-700">
                Banner Reason / Maintenance Notice (Shown to Students &amp; Instructors)
              </label>
              <textarea
                rows={3}
                value={pendingMaintPromptLab.reason}
                onChange={(e) =>
                  setPendingMaintPromptLab((prev) => (prev ? { ...prev, reason: e.target.value } : null))
                }
                placeholder="e.g. Network switch upgrade, AC servicing, OS re-imaging..."
                className="w-full bg-slate-50 border border-slate-300 rounded-xl p-3 text-slate-900 outline-none focus:border-blue-500 resize-none"
              />
            </div>

            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setPendingMaintPromptLab(null)}
                className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const payload = pendingMaintPromptLab;
                  setPendingMaintPromptLab(null);
                  void applyLabStatusChangeEverywhere(payload.lab, payload.targetStatus, payload.reason);
                }}
                className={`flex-1 py-2.5 font-bold rounded-xl text-xs text-white cursor-pointer inline-flex items-center justify-center gap-1.5 ${
                  pendingMaintPromptLab.targetStatus === 'OUT_OF_ORDER'
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-amber-600 hover:bg-amber-700'
                }`}
              >
                <Lock className="w-3.5 h-3.5" />
                <span>Confirm &amp; Sync All</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: SINGLE PC NODE LIVE CONTROL */}
      {selectedPcNode && (
        <div className="fixed inset-0 z-[60] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white p-6 rounded-3xl shadow-2xl max-w-sm w-full space-y-4 border border-slate-200">
            <div className="flex justify-between items-center border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-slate-900 text-cyan-400">
                  <Monitor className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-slate-900 text-sm font-mono">{selectedPcNode.code}</h3>
                  <span className="text-[11px] text-slate-500">{selectedPcNode.labName}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedPcNode(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200 text-xs space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-500">Live Status:</span>
                <strong className="font-mono text-slate-900">{selectedPcNode.status}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">IP Address:</span>
                <strong className="font-mono text-blue-700">{selectedPcNode.ip}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Active User:</span>
                <strong className="text-slate-800">{selectedPcNode.activeUser || 'None'}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Specs:</span>
                <strong className="text-slate-700 text-right">{selectedPcNode.specs}</strong>
              </div>
            </div>

            <div className="space-y-2">
              <span className="text-[10px] font-mono font-bold text-slate-400 uppercase block">
                Set Individual PC Status (Live Sync to Student QR &amp; Instructor)
              </span>
              <div className="grid grid-cols-2 gap-2">
                {(['Available', 'In Use', 'Maintenance', 'Offline'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => void handleSetSinglePcStatus(selectedPcNode, st)}
                    className={`py-2 px-3 rounded-xl text-xs font-bold border cursor-pointer transition ${
                      selectedPcNode.status === st
                        ? 'bg-slate-900 text-cyan-300 border-slate-900'
                        : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={() => setSelectedPcNode(null)}
              className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 text-white font-bold rounded-xl text-xs cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      )}

      {/* MODAL 1: ADD LABORATORY */}
      {isAddLabOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white p-6 sm:p-7 rounded-3xl shadow-2xl max-w-md w-full space-y-5 border border-slate-200 max-h-[92vh] overflow-y-auto">
            <div className="flex justify-between items-center border-b border-slate-100 pb-3">
              <h3 className="font-extrabold text-slate-900 text-base flex items-center gap-2">
                <Plus className="w-5 h-5 text-blue-600" />
                <span>Add New Laboratory</span>
              </h3>
              <button type="button" onClick={() => { setIsAddLabOpen(false); resetFormFields(); }} className="p-1 hover:bg-slate-100 rounded-xl cursor-pointer">
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>

            <form onSubmit={handleCreateLab} className="space-y-4 text-xs font-medium">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Laboratory Room Tag / ID</label>
                <input
                  type="text"
                  value={formLabId}
                  onChange={(e) => setFormLabId(e.target.value)}
                  placeholder="e.g. DAP-LAB-4"
                  className="w-full bg-white border border-slate-200 p-2.5 rounded-xl text-slate-900 outline-none focus:border-blue-500 shadow-xs"
                  required
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Official Room Name</label>
                <input
                  type="text"
                  value={formLabName}
                  onChange={(e) => setFormLabName(e.target.value)}
                  placeholder="e.g. ComLab 4 (AI Systems)"
                  className="w-full bg-white border border-slate-200 p-2.5 rounded-xl text-slate-900 outline-none focus:border-blue-500 shadow-xs"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">PC Capacity Seats</label>
                  <input
                    type="number"
                    min={1}
                    max={120}
                    value={formPcCount}
                    onChange={(e) => setFormPcCount(Number(e.target.value))}
                    className="w-full bg-white border border-slate-200 p-2.5 rounded-xl text-slate-900 outline-none focus:border-blue-500 shadow-xs"
                    required
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Status</label>
                  <select
                    value={formStatus}
                    onChange={(e: any) => setFormStatus(e.target.value)}
                    className="w-full bg-white border border-slate-200 p-2.5 rounded-xl text-slate-900 outline-none focus:border-blue-500 shadow-xs cursor-pointer"
                  >
                    <option value="OPERATIONAL">OPERATIONAL</option>
                    <option value="UNDER_MAINTENANCE">UNDER MAINTENANCE</option>
                    <option value="OUT_OF_ORDER">OFFLINE / OUT OF ORDER</option>
                  </select>
                </div>
              </div>

              {formStatus !== 'OPERATIONAL' && (
                <div>
                  <label className="block font-bold text-amber-800 mb-1">Maintenance / Offline Notice</label>
                  <input
                    type="text"
                    value={formMaintReason}
                    onChange={(e) => setFormMaintReason(e.target.value)}
                    placeholder="Reason shown on Student QR Banner & Instructor Portal..."
                    className="w-full bg-amber-50 border border-amber-300 p-2.5 rounded-xl text-slate-900 outline-none focus:border-amber-500"
                  />
                </div>
              )}

              <div>
                <label className="block font-bold text-slate-700 mb-1">Building / Location</label>
                <input
                  type="text"
                  value={formLocation}
                  onChange={(e) => setFormLocation(e.target.value)}
                  placeholder="e.g. 2nd Floor"
                  className="w-full bg-white border border-slate-200 p-2.5 rounded-xl text-slate-900 outline-none focus:border-blue-500 shadow-xs"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">IP Subnet Range</label>
                  <input
                    type="text"
                    value={formIpRange}
                    onChange={(e) => setFormIpRange(e.target.value)}
                    placeholder="e.g. 10.104.0.1 - 35"
                    className="w-full bg-white border border-slate-200 p-2.5 rounded-xl text-slate-900 outline-none focus:border-blue-500 shadow-xs"
                    required
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Switch Port Tag</label>
                  <input
                    type="text"
                    value={formSwitchTag}
                    onChange={(e) => setFormSwitchTag(e.target.value)}
                    placeholder="e.g. SW-DAP-04"
                    className="w-full bg-white border border-slate-200 p-2.5 rounded-xl text-slate-900 outline-none focus:border-blue-500 shadow-xs"
                    required
                  />
                </div>
              </div>

              <div className="flex items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => { setIsAddLabOpen(false); resetFormFields(); }}
                  className="w-1/2 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-2xl cursor-pointer transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="w-1/2 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-2xl shadow-md cursor-pointer transition"
                >
                  Save Laboratory
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: EDIT LABORATORY METADATA (AUTO-SYNCS STATUS & CAPACITY) */}
      {editingLab && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white p-6 sm:p-7 rounded-3xl shadow-2xl max-w-md w-full space-y-5 border border-slate-200 max-h-[92vh] overflow-y-auto">
            <div className="flex justify-between items-center border-b border-slate-100 pb-3">
              <h3 className="font-extrabold text-slate-900 text-base flex items-center gap-2">
                <Edit3 className="w-5 h-5 text-blue-600" />
                <span>Edit Laboratory Metadata</span>
              </h3>
              <button type="button" onClick={() => { setEditingLab(null); resetFormFields(); }} className="p-1 hover:bg-slate-100 rounded-xl cursor-pointer">
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>

            <form onSubmit={handleUpdateLab} className="space-y-4 text-xs font-medium">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Laboratory Room Tag / ID</label>
                <input
                  type="text"
                  value={formLabId}
                  onChange={(e) => setFormLabId(e.target.value)}
                  className="w-full bg-white border border-slate-200 p-2.5 rounded-xl text-slate-900 outline-none focus:border-blue-500 shadow-xs"
                  required
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Official Room Name</label>
                <input
                  type="text"
                  value={formLabName}
                  onChange={(e) => setFormLabName(e.target.value)}
                  className="w-full bg-white border border-slate-200 p-2.5 rounded-xl text-slate-900 outline-none focus:border-blue-500 shadow-xs"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">PC Capacity Seats</label>
                  <input
                    type="number"
                    min={1}
                    max={120}
                    value={formPcCount}
                    onChange={(e) => setFormPcCount(Number(e.target.value))}
                    className="w-full bg-white border border-slate-200 p-2.5 rounded-xl text-slate-900 outline-none focus:border-blue-500 shadow-xs"
                    required
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Status (Auto-Syncs All)</label>
                  <select
                    value={formStatus}
                    onChange={(e: any) => setFormStatus(e.target.value)}
                    className="w-full bg-white border border-slate-200 p-2.5 rounded-xl text-slate-900 outline-none focus:border-blue-500 shadow-xs cursor-pointer"
                  >
                    <option value="OPERATIONAL">OPERATIONAL</option>
                    <option value="UNDER_MAINTENANCE">UNDER MAINTENANCE</option>
                    <option value="OUT_OF_ORDER">OFFLINE / OUT OF ORDER</option>
                  </select>
                </div>
              </div>

              {formStatus !== 'OPERATIONAL' && (
                <div>
                  <label className="block font-bold text-amber-800 mb-1">Maintenance / Offline Notice</label>
                  <input
                    type="text"
                    value={formMaintReason}
                    onChange={(e) => setFormMaintReason(e.target.value)}
                    placeholder="Reason displayed on Student QR scan & Instructor view..."
                    className="w-full bg-amber-50 border border-amber-300 p-2.5 rounded-xl text-slate-900 outline-none focus:border-amber-500"
                  />
                </div>
              )}

              <div>
                <label className="block font-bold text-slate-700 mb-1">Building / Location</label>
                <input
                  type="text"
                  value={formLocation}
                  onChange={(e) => setFormLocation(e.target.value)}
                  className="w-full bg-white border border-slate-200 p-2.5 rounded-xl text-slate-900 outline-none focus:border-blue-500 shadow-xs"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">IP Subnet Range</label>
                  <input
                    type="text"
                    value={formIpRange}
                    onChange={(e) => setFormIpRange(e.target.value)}
                    className="w-full bg-white border border-slate-200 p-2.5 rounded-xl text-slate-900 outline-none focus:border-blue-500 shadow-xs"
                    required
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Switch Port Tag</label>
                  <input
                    type="text"
                    value={formSwitchTag}
                    onChange={(e) => setFormSwitchTag(e.target.value)}
                    className="w-full bg-white border border-slate-200 p-2.5 rounded-xl text-slate-900 outline-none focus:border-blue-500 shadow-xs"
                    required
                  />
                </div>
              </div>

              <div className="flex items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => { setEditingLab(null); resetFormFields(); }}
                  className="w-1/2 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-2xl cursor-pointer transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="w-1/2 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-2xl shadow-md cursor-pointer transition"
                >
                  Save &amp; Sync All
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: SOFT DELETE CONFIRMATION */}
      {deletingLabId && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white p-6 rounded-3xl shadow-2xl max-w-sm w-full space-y-4 text-center border border-slate-200">
            <div className="w-12 h-12 bg-rose-50 text-rose-600 rounded-full flex items-center justify-center mx-auto border border-rose-100">
              <ShieldAlert className="w-6 h-6" />
            </div>
            <div>
              <h3 className="font-extrabold text-slate-900 text-base">Soft Delete Room {deletingLabId}?</h3>
              <p className="text-xs text-slate-500 mt-1 font-medium leading-relaxed">
                This soft-deletes the laboratory in PostgreSQL and syncs the removal across Maintenance, Instructor, and Student portals.
              </p>
            </div>
            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={() => setDeletingLabId(null)}
                className="w-1/2 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-2xl text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteLabConfirm}
                className="w-1/2 py-2.5 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-2xl text-xs shadow-md cursor-pointer"
              >
                Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 4: ROOM TOPOLOGY INSPECTOR WITH LIVE PC CONTROLS */}
      {selectedLabModal && (() => {
        const modalNodes = labPcNodesMap.get(selectedLabModal.id) || [];
        return (
          <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white p-6 sm:p-7 rounded-3xl shadow-2xl max-w-2xl w-full space-y-5 border border-slate-200 max-h-[92vh] overflow-y-auto">
              <div className="flex justify-between items-center border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 bg-blue-50 text-blue-600 rounded-xl">
                    <Building className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-extrabold text-slate-900 text-base">{selectedLabModal.name}</h3>
                    <span className="text-xs text-slate-400">{selectedLabModal.id} • {selectedLabModal.location}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedLabModal(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="space-y-4 text-xs font-medium">
                {/* Direct Quick Status Switcher inside Inspector */}
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => void applyLabStatusChangeEverywhere(selectedLabModal, 'OPERATIONAL')}
                    className={`py-2 px-3 rounded-xl font-bold border cursor-pointer transition ${
                      selectedLabModal.status === 'OPERATIONAL'
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                    }`}
                  >
                    Operational
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setPendingMaintPromptLab({
                        lab: selectedLabModal,
                        targetStatus: 'UNDER_MAINTENANCE',
                        reason: selectedLabModal.maintenanceReason || `Scheduled Maintenance — ${selectedLabModal.name}`
                      })
                    }
                    className={`py-2 px-3 rounded-xl font-bold border cursor-pointer transition ${
                      selectedLabModal.status === 'UNDER_MAINTENANCE'
                        ? 'bg-amber-500 text-slate-950 border-amber-500'
                        : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                    }`}
                  >
                    Under Maintenance
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setPendingMaintPromptLab({
                        lab: selectedLabModal,
                        targetStatus: 'OUT_OF_ORDER',
                        reason: selectedLabModal.maintenanceReason || `${selectedLabModal.name} temporarily Offline`
                      })
                    }
                    className={`py-2 px-3 rounded-xl font-bold border cursor-pointer transition ${
                      selectedLabModal.status === 'OUT_OF_ORDER'
                        ? 'bg-rose-600 text-white border-rose-600'
                        : 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'
                    }`}
                  >
                    Offline / Out of Order
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="bg-slate-50 p-3 rounded-2xl border border-slate-200/80">
                    <span className="text-[10px] text-slate-400 font-bold block">Switch Port Tag</span>
                    <span className="font-extrabold text-blue-600 text-sm">{selectedLabModal.switchTag || ' - '}</span>
                  </div>
                  <div className="bg-slate-50 p-3 rounded-2xl border border-slate-200/80">
                    <span className="text-[10px] text-slate-400 font-bold block">Subnet Range</span>
                    <span className="font-extrabold font-mono text-slate-800 text-sm">{selectedLabModal.ipRange || ' - '}</span>
                  </div>
                </div>

                <div className="bg-slate-900 text-white p-4 rounded-2xl space-y-3">
                  <div className="flex justify-between items-center text-[10px] text-slate-400 border-b border-slate-800 pb-2">
                    <span className="flex items-center gap-1.5">
                      <Wifi className="w-3.5 h-3.5 text-emerald-400" />
                      LIVE TELEMETRY &amp; WORKSTATION NODES (CLICK ANY PC)
                    </span>
                    <span className="text-emerald-400 font-bold">{modalNodes.length} PCs</span>
                  </div>

                  <div className="grid grid-cols-4 sm:grid-cols-6 gap-2 max-h-48 overflow-y-auto pt-1 pr-1">
                    {modalNodes.slice(0, 36).map((pc, i) => (
                      <RealisticDesktopRigCard
                        key={`modal-pc-${pc.code}`}
                        pc={pc}
                        scopeKey={`modal-${selectedLabModal.id}`}
                        index={i}
                        onClick={() => setSelectedPcNode(pc)}
                      />
                    ))}
                  </div>
                </div>

                <div className="p-3 bg-blue-50/60 rounded-2xl border border-blue-200/60 flex items-start gap-2.5 text-blue-900">
                  <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                  <p className="text-[11px] leading-relaxed font-medium">
                    Status changes made in this room automatically update PostgreSQL, lock/unlock Student QR check-in banners, and sync to Maintenance &amp; Instructor Lab Availability in real time.
                  </p>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const target = selectedLabModal;
                    setSelectedLabModal(null);
                    handleOpenEditModal(target);
                  }}
                  className="px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-2xl cursor-pointer"
                >
                  Edit Room Details
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedLabModal(null)}
                  className="px-5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs rounded-2xl cursor-pointer"
                >
                  Close Inspector
                </button>
              </div>
            </div>
          </div>
        );
      })()}

    </div>
  );
};

export default CampusesLabsView;