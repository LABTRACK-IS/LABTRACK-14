import apiClient from '@/lib/api-client';
import React, { useState, useMemo, useEffect, useCallback } from 'react';
import {
  Monitor, Activity, RefreshCw, MapPin,
  CheckCircle2, Wrench, Search, Edit3, X, Server,
  Download, Zap, RotateCcw, Grid, List, Sparkles, Play, LogOut,
  Calendar, ShieldAlert, Cpu, Trash2
} from 'lucide-react';

export interface WorkstationNode {
  id: string;
  dbId?: string;
  pcNumber: string;
  labRoom: string;
  ipAddress: string;
  specs: string;
  status: 'Available' | 'In Use' | 'Maintenance' | 'Offline';
  assignedUser?: string;
  adminSyncSource?: string;
  maintenanceTaskTitle?: string;
  maintenanceDate?: string;
  cpuLoad: number;
  tempC: number;
}

export interface LabPod {
  id: string;
  name: string;
  shortName: string;
  code: string;
  totalSeats: number;
  availableSeats: number;
  inUseSeats: number;
  maintenanceSeats: number;
  offlineSeats: number;
  nodes: WorkstationNode[];
  todayBookingTitle?: string;
  statusBadge: 'Optimal' | 'High Load' | 'Maintenance' | 'Offline';
}

export interface LabAvailabilityViewProps {
  campusName?: string;
  onTriggerNotification?: (msg: string) => void;
}

// Shared Real-Time Sync Keys (1:1 Aligned with Admin MaintenanceView, ReservationsView & StudentPortal)
const SHARED_WORKSTATIONS_KEY = 'labtrack_workstations_v4';
const SHARED_MAINT_TASKS_KEY = 'labtrack_admin_maint_tasks_v4';
const SHARED_RESERVATIONS_KEY = 'labtrack_reservations_shared_v4';
const CROSS_NOTIF_KEY = 'labtrack_cross_notifications_v1';
const REALTIME_CHANNEL_NAME = 'labtrack_realtime_bus';

const getTodayIsoDate = (): string => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
};

const parsePcNumber = (val: string): number | null => {
  const m = String(val || '').match(/\d+/);
  return m ? parseInt(m[0], 10) : null;
};

// Smart PC-Range Matcher (Handles "PC-001", "PC-001 to PC-008", "PC-001, PC-005", "ALL")
const doesPcMatchMaintenanceTask = (
  pcNumber: string,
  nodeLab: string,
  taskPcRange: string,
  taskLab: string
): boolean => {
  const cleanTaskLab = String(taskLab || '').split('(')[0].trim().toLowerCase();
  const cleanNodeLab = String(nodeLab || '').split('(')[0].trim().toLowerCase();

  if (
    cleanTaskLab &&
    cleanTaskLab !== 'all' &&
    cleanTaskLab !== 'all labs' &&
    !cleanNodeLab.includes(cleanTaskLab) &&
    !cleanTaskLab.includes(cleanNodeLab)
  ) {
    return false;
  }

  const rangeRaw = String(taskPcRange || '').trim().toUpperCase();
  if (!rangeRaw) return false;
  if (rangeRaw === 'ALL' || rangeRaw.includes('ALL PC') || rangeRaw.includes('ALL WORKSTATION')) {
    return true;
  }

  const targetNum = parsePcNumber(pcNumber);
  const cleanPc = pcNumber.trim().toUpperCase();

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

const broadcastRealtimeEvent = (type: string, payload?: any) => {
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(REALTIME_CHANNEL_NAME);
      ch.postMessage({ type, payload, ts: Date.now() });
      ch.close();
    }
  } catch {}
  try {
    window.dispatchEvent(new CustomEvent('labtrack:realtime-sync', { detail: { type, payload } }));
  } catch {}
};

const pushCrossRoleNotification = (entry: {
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
    broadcastRealtimeEvent('NOTIFICATION_PUSH', nextItem);
    window.dispatchEvent(new CustomEvent('labtrack:notifications-updated'));
  } catch {}
};

const normalizeRawNode = (raw: any, idx: number): WorkstationNode => {
  const pcCode = String(raw.pcNumber || raw.id || `PC-${String(idx + 1).padStart(3, '0')}`)
    .trim()
    .toUpperCase();
  const labRoom = String(raw.labRoom || raw.lab || 'ComLab 1 (Networking & ICT)').trim();
  const rawSt = String(raw.availabilityStatus || raw.status || 'Available');

  let status: WorkstationNode['status'] = 'Available';
  if (rawSt === 'In Use' || rawSt === 'IN_USE') status = 'In Use';
  else if (rawSt === 'Maintenance' || rawSt === 'UNDER_MAINTENANCE') status = 'Maintenance';
  else if (rawSt === 'Offline' || rawSt === 'OUT_OF_ORDER') status = 'Offline';

  const specs =
    raw.specs ||
    [raw.cpu, raw.ram, raw.storage].filter(Boolean).join(' / ') ||
    'Core i7-13700 / 32GB DDR5 / RTX 4060';

  const tempVal = Number(raw.tempC) || parseInt(String(raw.temp || '38'), 10) || 38;
  const cpuVal =
    typeof raw.cpuLoad === 'number'
      ? raw.cpuLoad
      : status === 'In Use'
      ? 52
      : status === 'Maintenance'
      ? 14
      : status === 'Offline'
      ? 0
      : 8;

  const userStr = String(raw.assignedUser || raw.activeUser || '').trim();
  const cleanUser =
    status === 'Available' || userStr.toLowerCase().includes('available')
      ? undefined
      : userStr || undefined;

  return {
    id: String(raw.id || `ws-${pcCode.toLowerCase()}`),
    dbId: raw.dbId,
    pcNumber: pcCode,
    labRoom,
    ipAddress: String(raw.ipAddress || raw.ip || `10.101.0.${101 + idx}`),
    specs,
    status,
    assignedUser: cleanUser,
    adminSyncSource: raw.adminSyncSource || raw.adminNote || `Admin Fleet: ${status}`,
    cpuLoad: cpuVal,
    tempC: tempVal
  };
};

// Exact same ComLab 1–3 baseline as Admin MaintenanceView (used ONLY if Admin hasn't saved yet)
const FALLBACK_COMLAB_1_TO_3_FLEET: WorkstationNode[] = [];

// ============================================================================
// ISOMETRIC DESKTOP WORKSTATION RIG (EXTRUDED DESK + ANGLED MONITOR + RGB TOWER)
// ============================================================================
const RealisticDesktopPcSetup: React.FC<{
  status: WorkstationNode['status'];
  pcNumber: string;
  cpuLoad: number;
  tempC: number;
  isLive: boolean;
  size?: 'card' | 'hero' | 'modal';
}> = ({ status, pcNumber, cpuLoad, tempC, isLive, size = 'card' }) => {
  const isOffline = status === 'Offline';
  const isInUse = status === 'In Use';
  const isMaint = status === 'Maintenance';

  const accentHex = isOffline
    ? '#ef4444'
    : isInUse
    ? '#38bdf8'
    : isMaint
    ? '#f59e0b'
    : '#10b981';

  const screenTopHex = isOffline
    ? '#1e293b'
    : isInUse
    ? '#2563eb'
    : isMaint
    ? '#d97706'
    : '#059669';

  const screenBottomHex = isOffline
    ? '#020617'
    : isInUse
    ? '#0f172a'
    : isMaint
    ? '#451a03'
    : '#022c22';

  const fanDuration = !isLive || isOffline ? '0s' : isInUse ? '1.4s' : isMaint ? '2.8s' : '3.6s';
  const uid = `iso3d-${pcNumber.replace(/[^a-zA-Z0-9]/g, '')}-${size}-${status.replace(/\s+/g, '')}`;

  const dimensions =
    size === 'hero'
      ? 'w-28 h-22'
      : size === 'modal'
      ? 'w-40 h-32'
      : 'w-full h-26';

  return (
    <div className={`${dimensions} relative flex items-center justify-center select-none`}>
      <div
        className={`absolute bottom-1 left-1/2 -translate-x-1/2 w-3/4 h-5 rounded-full blur-md pointer-events-none transition-opacity duration-500 ${
          isOffline ? 'opacity-25' : 'opacity-60'
        }`}
        style={{ background: `radial-gradient(ellipse, ${accentHex} 0%, transparent 70%)` }}
      />

      <svg
        viewBox="0 0 200 140"
        className={`w-full h-full relative z-10 ${
          size === 'hero' || size === 'modal' ? 'la3d-rig-float' : 'la3d-card-rig'
        } drop-shadow-[0_12px_16px_rgba(2,6,23,0.65)]`}
      >
        <defs>
          <linearGradient id={`scr-${uid}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={screenTopHex} />
            <stop offset="100%" stopColor={screenBottomHex} />
          </linearGradient>
          <linearGradient id={`deskTop-${uid}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#334155" />
            <stop offset="50%" stopColor="#1e293b" />
            <stop offset="100%" stopColor="#0f172a" />
          </linearGradient>
          <linearGradient id={`towerFront-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#334155" />
            <stop offset="100%" stopColor="#0f172a" />
          </linearGradient>
          <linearGradient id={`glassSheen-${uid}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.22" />
            <stop offset="50%" stopColor="#ffffff" stopOpacity="0.04" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* 1. EXTRUDED ISOMETRIC DESK PLATFORM */}
        <g>
          <polygon points="100,134 12,102 100,70 188,102" fill="#020617" fillOpacity="0.55" />
          <polygon
            points="100,122 14,92 100,62 186,92"
            fill={`url(#deskTop-${uid})`}
            stroke={accentHex}
            strokeWidth="1.4"
            strokeOpacity="0.85"
          />
          <polygon points="14,92 100,122 100,132 14,102" fill="#0f172a" stroke="#1e293b" strokeWidth="0.6" />
          <polygon points="186,92 100,122 100,132 186,102" fill="#020617" stroke="#0f172a" strokeWidth="0.6" />
          <polyline
            points="22,97 100,125 178,97"
            fill="none"
            stroke={accentHex}
            strokeWidth="1.6"
            strokeOpacity="0.7"
            strokeLinecap="round"
          />
          <polyline
            points="60,94 100,108 144,92"
            fill="none"
            stroke={accentHex}
            strokeWidth="1.3"
            strokeDasharray="4 3"
            strokeOpacity="0.75"
            className={!isOffline && isLive ? 'la3d-circuit-flow' : ''}
          />
        </g>

        {/* 2. TEMPERED-GLASS SYSTEM UNIT TOWER */}
        <g>
          <polygon points="134,24 158,15 178,22 154,31" fill="#475569" stroke="#94a3b8" strokeWidth="0.9" />
          <polygon points="134,24 154,31 154,94 134,87" fill="#020617" stroke={accentHex} strokeWidth="1.3" />
          <polygon points="154,31 178,22 178,85 154,94" fill={`url(#towerFront-${uid})`} stroke="#475569" strokeWidth="1.1" />
          <line x1="166" y1="30" x2="166" y2="82" stroke={accentHex} strokeWidth="2.6" strokeLinecap="round" />
          <circle cx="166" cy="27" r="2.2" fill="#ffffff" className={!isOffline && isLive ? 'animate-pulse' : ''} />
          <line x1="138" y1="60" x2="150" y2="64" stroke={accentHex} strokeWidth="2.4" strokeLinecap="round" />

          <g className={!isOffline && isLive ? 'ws-fan-spin' : ''} style={{ transformOrigin: '144px 44px', animationDuration: fanDuration }}>
            <circle cx="144" cy="44" r="6" fill="none" stroke={accentHex} strokeWidth="1.6" strokeDasharray="3.2 2" />
            <line x1="144" y1="39" x2="144" y2="49" stroke={accentHex} strokeWidth="1.1" />
            <line x1="139" y1="44" x2="149" y2="44" stroke={accentHex} strokeWidth="1.1" />
            <circle cx="144" cy="44" r="1.8" fill="#ffffff" />
          </g>
          <g className={!isOffline && isLive ? 'ws-fan-spin' : ''} style={{ transformOrigin: '144px 76px', animationDuration: fanDuration }}>
            <circle cx="144" cy="76" r="6" fill="none" stroke={accentHex} strokeWidth="1.6" strokeDasharray="3.2 2" />
            <line x1="144" y1="71" x2="144" y2="81" stroke={accentHex} strokeWidth="1.1" />
            <line x1="139" y1="76" x2="149" y2="76" stroke={accentHex} strokeWidth="1.1" />
            <circle cx="144" cy="76" r="1.8" fill="#ffffff" />
          </g>
        </g>

        {/* 3. ANGLED WIDESCREEN MONITOR */}
        <g>
          <polygon points="70,96 96,87 110,92 84,101" fill="#475569" stroke="#94a3b8" strokeWidth="0.7" />
          <polygon points="70,96 84,101 84,104 70,99" fill="#1e293b" />
          <polygon points="82,70 91,67 91,92 82,95" fill="#334155" />
          <polygon points="91,67 96,69 96,90 91,92" fill="#1e293b" />

          <polygon points="28,28 118,8 125,11 35,31" fill="#64748b" />
          <polygon points="118,8 125,11 125,67 118,64" fill="#1e293b" />

          <polygon points="28,28 118,8 118,65 28,85" fill="#0f172a" stroke="#94a3b8" strokeWidth="1.6" />
          <polygon points="32,31 114,13 114,61 32,79" fill={`url(#scr-${uid})`} stroke={accentHex} strokeWidth="0.9" />
          <polygon points="32,31 76,21 56,74 32,79" fill={`url(#glassSheen-${uid})`} />

          {!isOffline ? (
            <g>
              <g transform="translate(36, 36) skewY(-12.5)">
                <rect x="0" y="0" width="72" height="7" rx="1.5" fill="#020617" fillOpacity="0.55" />
                <circle cx="4" cy="3.5" r="1.3" fill="#f43f5e" />
                <circle cx="8" cy="3.5" r="1.3" fill="#fbbf24" />
                <circle cx="12" cy="3.5" r="1.3" fill="#10b981" />
                <text x="69" y="5.2" textAnchor="end" fill="#f8fafc" fontSize="5.4" fontFamily="monospace" fontWeight="900">
                  {pcNumber}
                </text>

                <line x1="2" y1="14" x2="34" y2="14" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" />
                <line x1="2" y1="20" x2="44" y2="20" stroke={accentHex} strokeWidth="1.7" strokeLinecap="round" />
                <line x1="2" y1="26" x2="28" y2="26" stroke="#cbd5e1" strokeWidth="1.4" strokeLinecap="round" />

                <rect x="46" y="10" width="26" height="22" rx="2.5" fill="#020617" fillOpacity="0.65" stroke={accentHex} strokeWidth="0.6" />
                <text x="59" y="20" textAnchor="middle" fill="#ffffff" fontSize="7.6" fontFamily="monospace" fontWeight="900">
                  {Math.round(cpuLoad)}%
                </text>
                <text x="59" y="28" textAnchor="middle" fill={accentHex} fontSize="5.4" fontFamily="monospace" fontWeight="900">
                  {tempC}°C
                </text>

                <text x="2" y="38" fill="#ffffff" fontSize="6" fontFamily="monospace" fontWeight="900">
                  {isMaint ? 'MAINTENANCE' : isInUse ? 'IN SESSION' : 'READY / FREE'}
                </text>
              </g>
            </g>
          ) : (
            <text
              x="73"
              y="51"
              textAnchor="middle"
              fill="#94a3b8"
              fontSize="8.5"
              fontFamily="monospace"
              fontWeight="900"
              transform="skewY(-12.5)"
            >
              OFFLINE
            </text>
          )}

          <circle cx="113" cy="64" r="1.6" fill={isOffline ? '#ef4444' : '#34d399'} />
        </g>

        {/* 4. MECHANICAL KEYBOARD & MOUSE */}
        <g>
          <polygon points="44,98 102,79 114,85 56,104" fill="#1e293b" stroke={accentHex} strokeWidth="1.1" />
          <polygon points="44,98 56,104 56,107 44,101" fill="#020617" />
          <polygon points="114,85 56,104 56,107 114,88" fill="#0f172a" />
          <line x1="52" y1="98" x2="102" y2="82" stroke="#e2e8f0" strokeWidth="1.6" strokeDasharray="3.2 2" />
          <line x1="56" y1="101" x2="106" y2="85" stroke={accentHex} strokeWidth="1.5" strokeDasharray="4 2" />

          <ellipse cx="122" cy="89" rx="6" ry="3.8" fill="#0f172a" stroke={accentHex} strokeWidth="1.1" />
          <line x1="120" y1="87.5" x2="124" y2="86.5" stroke="#ffffff" strokeWidth="1.2" strokeLinecap="round" />
        </g>
      </svg>
    </div>
  );
};

// ============================================================================
// HOLOGRAPHIC LAB CLUSTER POD DIORAMA
// ============================================================================
const RealisticLabClusterPodVisual: React.FC<{
  pod: LabPod;
  liveTick: number;
}> = ({ pod, liveTick }) => {
  const allNodes = pod.nodes;
  const total = allNodes.length;
  const gridColsClass =
    total <= 4
      ? 'grid-cols-4 gap-2'
      : total <= 12
        ? 'grid-cols-6 gap-2'
        : total <= 20
          ? 'grid-cols-5 gap-1.5'
          : total <= 30
            ? 'grid-cols-6 gap-1.5'
            : 'grid-cols-8 gap-1';

  const monitorHeightClass =
    total <= 12 ? 'h-6 p-1' : total <= 25 ? 'h-5 p-0.5' : 'h-4 p-0.5';

  const standSizeClass = total <= 12 ? 'w-2 h-1' : 'w-1.5 h-0.5';

  return (
    <div className="min-h-[158px] bg-gradient-to-br from-slate-950 via-blue-950 to-slate-900 rounded-2xl p-3 flex flex-col justify-between relative overflow-hidden text-white border-2 border-blue-400/45 shadow-[inset_0_4px_18px_rgba(2,6,23,0.85)] space-y-2">
      <div
        className="absolute inset-x-0 bottom-0 h-24 opacity-25 pointer-events-none"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(56,189,248,0.45) 1px, transparent 1px), linear-gradient(to bottom, rgba(56,189,248,0.45) 1px, transparent 1px)',
          backgroundSize: '16px 16px',
          transform: 'perspective(260px) rotateX(48deg)',
          transformOrigin: 'bottom center'
        }}
      />

      <div className="la3d-pod-scan absolute left-0 right-0 h-0.5 bg-gradient-to-r from-transparent via-sky-400/75 to-transparent pointer-events-none z-20" />

      <div className="flex justify-between items-center text-[10px] font-mono text-slate-300 relative z-10">
        <span className="flex items-center gap-1.5 font-black text-sky-300">
          <Server className="w-3.5 h-3.5 text-sky-400" /> {pod.code}
        </span>
        <span className="px-2 py-0.5 rounded-lg bg-emerald-500/20 border border-emerald-400/45 text-emerald-300 font-black shadow-[0_2px_0_rgba(2,6,23,0.6)]">
          {pod.availableSeats} / {pod.totalSeats} Free
        </span>
      </div>

      {total === 0 ? (
        <div className="relative z-10 py-6 text-center text-[10px] font-mono text-slate-400">
          No PCs configured in Campus Labs
        </div>
      ) : (
        <div className={`grid ${gridColsClass} relative z-10 py-1 max-h-44 overflow-y-auto pr-0.5`}>
          {allNodes.map((node, idx) => {
            const isAvail = node.status === 'Available';
            const isInUse = node.status === 'In Use';
            const isMaint = node.status === 'Maintenance';
            const pulseOn = (idx + Math.floor(liveTick)) % 2 === 0;

            return (
              <div
                key={node.id}
                className="flex flex-col items-center"
                title={`${node.pcNumber}: ${node.status}${
                  node.maintenanceTaskTitle ? ` (${node.maintenanceTaskTitle})` : ''
                }`}
              >
                <div
                  className={`w-full ${monitorHeightClass} rounded-md border flex flex-col justify-between transition-all duration-300 ${
                    isInUse
                      ? 'bg-gradient-to-b from-blue-500 to-blue-900 border-sky-300 shadow-[0_3px_0_#1e3a8a,0_0_8px_rgba(56,189,248,0.55)]'
                      : isAvail
                        ? 'bg-gradient-to-b from-emerald-500/35 to-emerald-950 border-emerald-400 shadow-[0_3px_0_#064e3b]'
                        : isMaint
                          ? 'bg-gradient-to-b from-amber-500/40 to-amber-950 border-amber-400 shadow-[0_3px_0_#78350f]'
                          : 'bg-gradient-to-b from-rose-900/60 to-slate-950 border-rose-500/70 shadow-[0_3px_0_#4c0519] opacity-65'
                  }`}
                >
                  <div className="w-2/3 h-0.5 bg-white/85 rounded-full" />
                  <div
                    className={`w-full h-1 rounded-xs ${
                      isInUse
                        ? pulseOn
                          ? 'bg-sky-200'
                          : 'bg-blue-300'
                        : isAvail
                          ? 'bg-emerald-300'
                          : isMaint
                            ? 'bg-amber-300'
                            : 'bg-rose-500'
                    }`}
                  />
                </div>
                <div className={`${standSizeClass} bg-slate-400 rounded-b-xs mt-0.5`} />
              </div>
            );
          })}
        </div>
      )}

      <div className="flex items-center justify-between pt-1.5 border-t border-white/10 relative z-10 gap-2">
        <p className="text-[11px] font-black text-white truncate">{pod.name}</p>
        <span className="text-[9px] font-mono text-sky-300 font-black shrink-0">
          {pod.totalSeats} PCs
        </span>
      </div>
    </div>
  );
};

export const LabAvailabilityView: React.FC<LabAvailabilityViewProps> = ({
  campusName = 'JRMSU Dapitan Main Campus',
  onTriggerNotification
}) => {
  const activeCampus = campusName || 'JRMSU Dapitan Main Campus';

  // Filter & Layout States
  const [selectedLab, setSelectedLab] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('All');
  const [onlyAvailableToggle, setOnlyAvailableToggle] = useState<boolean>(false);
  const [viewMode, setViewMode] = useState<'Matrix' | 'Table'>('Matrix');
  const [liveToast, setLiveToast] = useState<string | null>(null);
  const [lastAdminSync, setLastAdminSync] = useState<string>(
    new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  );

  // Smooth Display-Only Telemetry Ticker
  const [isLiveTelemetry, setIsLiveTelemetry] = useState<boolean>(true);
  const [liveTick, setLiveTick] = useState<number>(0);
  const [rebootingId, setRebootingId] = useState<string | null>(null);

  // Inspect / Edit / Delete Modal State
  const [inspectNode, setInspectNode] = useState<WorkstationNode | null>(null);
  const [isEditingNode, setIsEditingNode] = useState<boolean>(false);
  const [nodeToDelete, setNodeToDelete] = useState<WorkstationNode | null>(null);
  const [assignStudentName, setAssignStudentName] = useState<string>('');
  const [isLoadingData, setIsLoadingData] = useState<boolean>(false);

  // Authoritative Admin-Synced Workstations & Maintenance Tasks & Reservations
  const [baseNodes, setBaseNodes] = useState<WorkstationNode[]>([]);
  const [apiLabs, setApiLabs] = useState<any[]>([]);

  const [todayReservations, setTodayReservations] = useState<any[]>([]);

  const triggerToast = useCallback(
    (msg: string) => {
      setLiveToast(msg);
      setTimeout(() => setLiveToast(null), 3500);
      if (onTriggerNotification) onTriggerNotification(msg);
    },
    [onTriggerNotification]
  );

  const persistNodesToAdminShared = useCallback((nextNodes: WorkstationNode[]) => {
    try {
      localStorage.setItem(SHARED_WORKSTATIONS_KEY, JSON.stringify(nextNodes));
      const overrides: Record<string, WorkstationNode['status']> = {};
      nextNodes.forEach((n) => {
        overrides[n.pcNumber.toUpperCase()] = n.status;
      });
      localStorage.setItem('labtrack_admin_pc_overrides', JSON.stringify(overrides));
    } catch {}
    broadcastRealtimeEvent('WORKSTATIONS_UPDATED', { count: nextNodes.length });
  }, []);

  // ============================================================================
  // 100% REAL-TIME ADMIN RECONCILIATION ENGINE
  // ============================================================================
  const syncWithAdminPortal = useCallback(async (showSpinner = false) => {
    try {
      if (showSpinner) setIsLoadingData(true);
      const bust = Date.now();

      const [labsRes, wsRes, maintRes, ticketsRes, resvRes, activeApiRes] = await Promise.allSettled([
        apiClient.get(`/api/v1/laboratories?_t=${bust}`),
        apiClient.get(`/api/v1/workstations?_t=${bust}`),
        apiClient.get(`/api/v1/maintenance/records?_t=${bust}`),
        apiClient.get(`/api/v1/problem-reports?_t=${bust}`),
        apiClient.get(`/api/v1/reservations?_t=${bust}`),
        apiClient.get(`/api/v1/pc-usage/active?pageNumber=1&pageSize=100&_t=${bust}`)
      ]);

      const unwrapList = (settled: PromiseSettledResult<any>): any[] => {
        if (settled.status !== 'fulfilled') return [];
        const raw = settled.value;
        const d =
          raw?.data?.data?.items ??
          raw?.data?.data ??
          raw?.data?.items ??
          raw?.data ??
          raw;
        return Array.isArray(d) ? d : [];
      };

      const dbLabs = unwrapList(labsRes);
      const dbWorkstations = unwrapList(wsRes);
      const dbMaint = unwrapList(maintRes);
      const dbTickets = unwrapList(ticketsRes);
      const dbReservations = unwrapList(resvRes);
      const apiActiveList = unwrapList(activeApiRes);

      setApiLabs(dbLabs);

      const labById = new Map<string, any>();
      dbLabs.forEach((l: any) => {
        if (l?.id) labById.set(String(l.id).toLowerCase(), l);
      });

      const formatLabDisplay = (lab: any): string => {
        const name = String(lab?.labName || lab?.name || lab?.roomNumber || 'Laboratory').trim();
        const room = String(lab?.roomNumber || '').trim().toUpperCase();
        return room && !name.toLowerCase().includes(room.toLowerCase()) ? `${name} (${room})` : name;
      };

      const findLabForWs = (ws: any): any | null => {
        const lid = String(ws?.laboratoryId || ws?.labId || '').toLowerCase();
        if (lid && labById.has(lid)) return labById.get(lid);
        const rawLab = String(ws?.laboratoryName || ws?.labName || ws?.labRoom || ws?.location || '').trim().toLowerCase();
        if (!rawLab) return null;
        return (
          dbLabs.find((l: any) => {
            const ln = String(l?.labName || l?.name || '').toLowerCase();
            const rn = String(l?.roomNumber || '').toLowerCase();
            return (ln && (rawLab.includes(ln) || ln.includes(rawLab))) || (rn && rawLab.includes(rn));
          }) || null
        );
      };

      // Live Maintenance Records from PostgreSQL
      const maintTasks = dbMaint
        .filter((t: any) => {
          const st = String(t?.status || '').toUpperCase();
          return st !== 'COMPLETED' && st !== 'CANCELLED' && st !== 'CLOSED';
        })
        .map((t: any) => ({
          ...t,
          title: t.title || t.description || t.maintenanceType || 'Scheduled Maintenance',
          category: t.category || t.status || 'IN_PROGRESS',
          pcRange: t.pcRange || t.workstationCode || t.workstationName || t.assetTag || 'ALL',
          lab: t.lab || t.laboratoryName || t.labName || 'All Labs',
          scheduledDate: String(t.scheduledDate || t.maintenanceDate || t.createdAtUtc || getTodayIsoDate()).slice(0, 10)
        }));

      // Today's Reservations from PostgreSQL
      const todayIso = getTodayIsoDate();
      const todayResList = dbReservations
        .filter((r: any) => {
          const st = String(r?.status || '').toUpperCase();
          const dStr = String(r?.date || r?.startTimeUtc || r?.reservationDate || '').slice(0, 10);
          return dStr === todayIso && (st === 'APPROVED' || st === 'PENDING' || st === 'CONFIRMED');
        })
        .map((r: any) => ({
          ...r,
          labRoom: r.labRoom || r.laboratoryName || r.labName || '',
          title: r.title || r.purpose || r.courseCode || 'Class Reservation'
        }));
      setTodayReservations(todayResList);

      // Open & In-Progress Service Desk Tickets from PostgreSQL
      const ticketMap = new Map<string, { status: string; label: string }>();
      dbTickets.forEach((t: any) => {
        const st = String(t?.status || '').toUpperCase();
        if (st === 'RESOLVED' || st === 'CLOSED') return;
        const wsKey = String(t?.workstationCode || t?.workstationName || t?.workstation || t?.assetTag || t?.pcNumber || '')
          .trim()
          .toUpperCase();
        if (wsKey) {
          const statusTag = st === 'IN_PROGRESS' ? 'In Progress' : 'Under Maintenance';
          ticketMap.set(wsKey, {
            status: statusTag,
            label: `${statusTag}: ${t.title || t.issueCategory || t.description || 'Hardware Repair'}`
          });
        }
      });

      // Live Active Student QR Sessions from PostgreSQL
      const activeQrMap = new Map<string, string>();
      apiActiveList.forEach((s: any) => {
        const wsCode = String(s?.workstationCode || s?.workstationName || s?.pcNumber || '')
          .trim()
          .toUpperCase();
        if (wsCode) {
          activeQrMap.set(wsCode, `${s.studentId || s.studentNumber || 'STU'} (${s.studentName || s.userName || 'Student'})`);
        }
      });

      // BOTTOM WORKSTATIONS = 100% REAL POSTGRESQL WORKSTATIONS ONLY (No fake filler slots!)
      const realDbNodes: WorkstationNode[] = dbWorkstations
        .filter((ws: any) => {
          // If Admin deleted a lab in Campus Labs, hide orphaned workstations tied to that deleted lab
          const lid = String(ws?.laboratoryId || ws?.labId || '').toLowerCase();
          if (dbLabs.length > 0 && lid && !labById.has(lid)) return false;
          return true;
        })
        .map((ws: any, idx: number) => {
          const matchedLab = findLabForWs(ws);
          const labDisplay = matchedLab
            ? formatLabDisplay(matchedLab)
            : String(ws?.laboratoryName || ws?.labName || ws?.labRoom || 'Unassigned Lab');

          const rawStatus = String(ws?.status || 'AVAILABLE').toUpperCase();
          const labStatusUpper = String(matchedLab?.status || 'ACTIVE').toUpperCase();

          let status: WorkstationNode['status'] = 'Available';
          let syncNote = 'PostgreSQL Live • Ready';

          if (
            rawStatus.includes('OFFLINE') ||
            rawStatus.includes('OUT_OF_ORDER') ||
            rawStatus.includes('FAULT') ||
            rawStatus.includes('DECOMM') ||
            rawStatus.includes('BROKEN') ||
            labStatusUpper === 'INACTIVE' ||
            labStatusUpper === 'OFFLINE' ||
            labStatusUpper === 'CLOSED'
          ) {
            status = 'Offline';
            syncNote = labStatusUpper === 'INACTIVE' || labStatusUpper === 'OFFLINE' ? 'Campus Lab Inactive / Offline' : 'Workstation Offline';
          } else if (
            rawStatus.includes('MAINT') ||
            rawStatus.includes('PROGRESS') ||
            rawStatus.includes('REPAIR') ||
            labStatusUpper.includes('MAINT')
          ) {
            status = 'Maintenance';
            syncNote = rawStatus.includes('PROGRESS') ? 'In Progress • Maintenance' : 'Under Maintenance';
          } else if (rawStatus.includes('USE') || rawStatus.includes('OCCUP') || rawStatus.includes('BUSY')) {
            status = 'In Use';
            syncNote = 'Active Workstation Session';
          }

          const pcCode = String(ws?.workstationCode || ws?.code || ws?.pcNumber || ws?.name || `PC-${String(idx + 1).padStart(3, '0')}`)
            .trim()
            .toUpperCase();

          return {
            id: String(ws?.id || `ws-${idx + 1}`),
            dbId: ws?.id ? String(ws.id) : undefined,
            pcNumber: pcCode,
            labRoom: labDisplay,
            ipAddress: String(ws?.ipAddress || ws?.ip || `10.10.${idx + 1}.10`),
            specs: String(ws?.specifications || ws?.specs || ws?.hardwareSpecs || ws?.model || 'Standard Lab Workstation'),
            status,
            assignedUser: status === 'Maintenance' ? syncNote : undefined,
            adminSyncSource: syncNote,
            cpuLoad: status === 'Offline' ? 0 : status === 'In Use' ? 48 : status === 'Maintenance' ? 14 : 8,
            tempC: status === 'Offline' ? 28 : status === 'In Use' ? 56 : status === 'Maintenance' ? 42 : 38
          };
        });

      const reconciled = realDbNodes.map((node) => {
        const pcKey = node.pcNumber.trim().toUpperCase();

        const matchedTask = maintTasks.find((t: any) =>
          doesPcMatchMaintenanceTask(pcKey, node.labRoom, t.pcRange, t.lab)
        );
        if (matchedTask) {
          const isInProg = String(matchedTask.status || matchedTask.category || '').toUpperCase().includes('PROGRESS');
          return {
            ...node,
            status: 'Maintenance' as const,
            assignedUser: isInProg ? 'In Progress • Maintenance' : `Under Maintenance (${matchedTask.category || 'SCHEDULED'})`,
            adminSyncSource: `${isInProg ? 'In Progress' : 'Preventive Maintenance'} (${matchedTask.scheduledDate}): ${matchedTask.title}`,
            maintenanceTaskTitle: matchedTask.title,
            maintenanceDate: matchedTask.scheduledDate,
            cpuLoad: 14,
            tempC: 42
          };
        }

        if (node.status === 'Offline') {
          return {
            ...node,
            maintenanceTaskTitle: undefined,
            maintenanceDate: undefined,
            cpuLoad: 0,
            tempC: 28
          };
        }

        if (ticketMap.has(pcKey)) {
          const tk = ticketMap.get(pcKey)!;
          return {
            ...node,
            status: 'Maintenance' as const,
            assignedUser: `${tk.status} • Service Desk`,
            adminSyncSource: tk.label,
            maintenanceTaskTitle: tk.label,
            cpuLoad: 14,
            tempC: 42
          };
        }

        if (activeQrMap.has(pcKey)) {
          return {
            ...node,
            status: 'In Use' as const,
            assignedUser: activeQrMap.get(pcKey),
            adminSyncSource: 'Live QR Student Session',
            maintenanceTaskTitle: undefined,
            maintenanceDate: undefined,
            cpuLoad: Math.max(42, node.cpuLoad || 50),
            tempC: Math.max(54, node.tempC || 56)
          };
        }

        return {
          ...node,
          maintenanceTaskTitle: undefined,
          maintenanceDate: undefined
        };
      });

      setBaseNodes(reconciled);
      setLastAdminSync(
        new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
      );
    } catch (err) {
      console.warn('[LabAvailability] Live PostgreSQL sync warning:', err);
    } finally {
      if (showSpinner) setIsLoadingData(false);
    }
  }, []);

  useEffect(() => {
    void syncWithAdminPortal(true);

    let channel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel(REALTIME_CHANNEL_NAME);
        channel.onmessage = (evt) => {
          const t = evt?.data?.type;
          if (
            t === 'LABS_UPDATED' ||
            t === 'WORKSTATIONS_UPDATED' ||
            t === 'MAINTENANCE_UPDATED' ||
            t === 'RESERVATIONS_UPDATED'
          ) {
            void syncWithAdminPortal(false);
          }
        };
      }
    } catch {}

    const handleStorage = (e: StorageEvent) => {
      if (!e.key) return;
      if (
        e.key === SHARED_WORKSTATIONS_KEY ||
        e.key === SHARED_MAINT_TASKS_KEY ||
        e.key === SHARED_RESERVATIONS_KEY ||
        e.key.includes('qr_attendance') ||
        e.key.includes('service_tickets')
      ) {
        void syncWithAdminPortal(false);
      }
    };

    const handleCustom = () => void syncWithAdminPortal(false);

    window.addEventListener('storage', handleStorage);
    window.addEventListener('labtrack:realtime-sync', handleCustom);
    window.addEventListener('focus', handleCustom);
    const handleVisibility = () => { if (!document.hidden) void syncWithAdminPortal(false); };
    document.addEventListener('visibilitychange', handleVisibility);
    const poll = setInterval(() => void syncWithAdminPortal(false), 3000);

    return () => {
      if (channel) channel.close();
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('labtrack:realtime-sync', handleCustom);
      window.removeEventListener('focus', handleCustom);
      document.removeEventListener('visibilitychange', handleVisibility);
      clearInterval(poll);
    };
  }, [syncWithAdminPortal]);

  // Smooth Visual Telemetry Tick (Display-Only)
  useEffect(() => {
    if (!isLiveTelemetry) return;
    const interval = setInterval(() => setLiveTick((prev) => prev + 1), 1600);
    return () => clearInterval(interval);
  }, [isLiveTelemetry]);

  const nodes: WorkstationNode[] = useMemo(() => {
    return baseNodes.map((n, idx) => {
      if (!isLiveTelemetry || n.status === 'Offline') return n;
      const wave = Math.sin(liveTick * 0.65 + idx * 0.9);
      if (n.status === 'In Use') {
        const cpu = Math.min(92, Math.max(32, Math.round(n.cpuLoad + wave * 4)));
        return { ...n, cpuLoad: cpu, tempC: Math.min(74, Math.round(44 + cpu * 0.32)) };
      }
      if (n.status === 'Maintenance') {
        return { ...n, cpuLoad: Math.max(10, Math.round(14 + wave * 2)), tempC: 42 };
      }
      const idle = Math.min(14, Math.max(5, Math.round(8 + wave * 2)));
      return { ...n, cpuLoad: idle, tempC: 36 + Math.round(idle * 0.25) };
    });
  }, [baseNodes, isLiveTelemetry, liveTick]);

  useEffect(() => {
    if (!inspectNode || isEditingNode) return;
    const latest = nodes.find((n) => n.pcNumber === inspectNode.pcNumber);
    if (latest) setInspectNode(latest);
  }, [nodes, inspectNode, isEditingNode]);

  // Dynamic Lab Pods Mirrored 100% From PostgreSQL /api/v1/laboratories + Live Workstations
  const labPods: LabPod[] = useMemo(() => {
    return apiLabs.map((lab: any, idx: number) => {
      const shortName = String(lab?.labName || lab?.name || lab?.roomNumber || ('Lab ' + (idx + 1))).trim();
      const roomCode = String(lab?.roomNumber || lab?.code || shortName).trim().toUpperCase();
      const capRaw = lab?.capacity ?? lab?.pcCount ?? lab?.Capacity ?? lab?.workstationCount ?? 0;
      const capacity = Math.max(0, Number(capRaw) || 0);
      const labStatus = String(lab?.status || 'Active').trim();
      const upperLabStatus = labStatus.toUpperCase();
      const fullName =
        roomCode && !shortName.toLowerCase().includes(roomCode.toLowerCase())
          ? `${shortName} (${roomCode})`
          : shortName;

      // Start with real PostgreSQL workstations belonging to this lab
      const matchedRealNodes = nodes.filter((n) => {
        const nl = String(n.labRoom || '').toLowerCase();
        return nl.includes(shortName.toLowerCase()) || nl.includes(roomCode.toLowerCase());
      });

      // Fill inside THIS TOP 3D BOX ONLY to match exact Campus Labs PC count (Add/Edit/Delete synced 1:1)
      let boxNodes: WorkstationNode[] = [...matchedRealNodes];
      const targetCount = capacity > 0 ? capacity : boxNodes.length;

      if (targetCount > 0 && boxNodes.length > targetCount) {
        const prio = (s: WorkstationNode['status']) => (s === 'In Use' ? 0 : s === 'Maintenance' ? 1 : s === 'Offline' ? 2 : 3);
        boxNodes = [...boxNodes].sort((a, b) => prio(a.status) - prio(b.status)).slice(0, targetCount);
      }

      const usedCodes = new Set(boxNodes.map((n) => n.pcNumber.toUpperCase()));
      let seq = 1;
      while (boxNodes.length < targetCount) {
        const pcLabel = `PC-${String(seq).padStart(2, '0')}`;
        seq++;
        if (usedCodes.has(pcLabel)) continue;
        usedCodes.add(pcLabel);

        const slotStatus: WorkstationNode['status'] =
          upperLabStatus === 'INACTIVE' || upperLabStatus === 'OFFLINE' || upperLabStatus === 'CLOSED'
            ? 'Offline'
            : upperLabStatus.includes('MAINT')
              ? 'Maintenance'
              : 'Available';

        boxNodes.push({
          id: `pod-${lab?.id || idx}-pc-${seq - 1}`,
          pcNumber: pcLabel,
          labRoom: fullName,
          ipAddress: `10.10${idx + 1}.0.${10 + seq}`,
          specs: 'Campus Labs Workstation',
          status: slotStatus,
          adminSyncSource: `Campus Labs (${labStatus})`,
          cpuLoad: slotStatus === 'Offline' ? 0 : slotStatus === 'Maintenance' ? 14 : 8,
          tempC: slotStatus === 'Offline' ? 28 : slotStatus === 'Maintenance' ? 42 : 38
        });
      }

      const availableSeats = boxNodes.filter((n) => n.status === 'Available').length;
      const inUseSeats = boxNodes.filter((n) => n.status === 'In Use').length;
      const maintenanceSeats = boxNodes.filter((n) => n.status === 'Maintenance').length;
      const offlineSeats = boxNodes.filter((n) => n.status === 'Offline').length;
      const totalSeats = boxNodes.length;

      const todayBooking = todayReservations.find((r: any) =>
        String(r.labRoom || '').toLowerCase().includes(shortName.toLowerCase())
      );

      let statusBadge: LabPod['statusBadge'] = 'Optimal';
      if (upperLabStatus === 'INACTIVE' || upperLabStatus === 'OFFLINE' || upperLabStatus === 'CLOSED') {
        statusBadge = 'Offline';
      } else if (upperLabStatus.includes('MAINT')) {
        statusBadge = 'Maintenance';
      } else if (totalSeats > 0 && offlineSeats === totalSeats) {
        statusBadge = 'Offline';
      } else if (maintenanceSeats > 0 && availableSeats === 0) {
        statusBadge = 'Maintenance';
      } else if (maintenanceSeats >= 2 || offlineSeats > 0) {
        statusBadge = 'Maintenance';
      } else if (totalSeats > 0 && inUseSeats >= totalSeats * 0.5) {
        statusBadge = 'High Load';
      }

      return {
        id: String(lab?.id || `pod-${idx}-${shortName}`),
        name: fullName,
        shortName,
        code: roomCode,
        totalSeats,
        availableSeats,
        inUseSeats,
        maintenanceSeats,
        offlineSeats,
        nodes: boxNodes,
        todayBookingTitle: todayBooking?.title || `${roomCode} • ${totalSeats} PCs (${labStatus})`,
        statusBadge
      };
    });
  }, [apiLabs, nodes, todayReservations]);

  // Auto-reset selectedLab if removed in Campus Labs
  useEffect(() => {
    if (selectedLab && labPods.length > 0 && !labPods.some((p) => p.shortName.toLowerCase() === selectedLab.trim().toLowerCase())) {
      setSelectedLab('');
    }
  }, [labPods, selectedLab]);

  const filteredNodes = useMemo(() => {
    return nodes.filter((node) => {
      if (onlyAvailableToggle && node.status !== 'Available') return false;
      const targetLab = selectedLab.trim().toLowerCase();
      const nodeLab = (node.labRoom || '').toLowerCase();
      const matchesLab =
        !targetLab ||
        nodeLab.includes(targetLab) ||
        targetLab.includes(nodeLab.split('(')[0].trim());
      const matchesStatus = statusFilter === 'All' || node.status === statusFilter;
      const q = (searchQuery || '').toLowerCase();
      const matchesSearch =
        !q ||
        node.pcNumber.toLowerCase().includes(q) ||
        node.ipAddress.toLowerCase().includes(q) ||
        node.specs.toLowerCase().includes(q) ||
        (node.assignedUser || '').toLowerCase().includes(q) ||
        (node.maintenanceTaskTitle || '').toLowerCase().includes(q) ||
        nodeLab.includes(q);
      return matchesLab && matchesStatus && matchesSearch;
    });
  }, [nodes, onlyAvailableToggle, selectedLab, statusFilter, searchQuery]);

  const nodeStats = useMemo(
    () => ({
      total: nodes.length,
      available: nodes.filter((n) => n.status === 'Available').length,
      inUse: nodes.filter((n) => n.status === 'In Use').length,
      maintenance: nodes.filter((n) => n.status === 'Maintenance').length,
      offline: nodes.filter((n) => n.status === 'Offline').length
    }),
    [nodes]
  );

  // Assign a student to an Available PC
  const handleAssignStudentToAvailablePc = (node: WorkstationNode) => {
    const studentLabel = assignStudentName.trim() || '2024-IS-0199 (Verified Student)';
    const nowTime = new Date().toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
    const nowDate = new Date().toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    });

    const updatedNodes = baseNodes.map((n) =>
      n.pcNumber === node.pcNumber
        ? {
            ...n,
            status: 'In Use' as const,
            assignedUser: studentLabel,
            adminSyncSource: 'Instructor & Admin Synced: Active Session',
            cpuLoad: 46,
            tempC: 54
          }
        : n
    );
    setBaseNodes(updatedNodes);
    persistNodesToAdminShared(updatedNodes);

    try {
      const rawQr = JSON.parse(localStorage.getItem('labtrack_qr_attendance_logs_v2') || '[]');
      const newQrEntry = {
        id: `QRL-${Math.floor(3000 + Math.random() * 6000)}`,
        studentId: studentLabel.split(' ')[0] || '2024-IS-0199',
        studentName: studentLabel.replace(/^[^\s]+\s*\(?|\)?$/g, '') || studentLabel,
        laboratoryRoom: node.labRoom,
        workstation: node.pcNumber,
        date: nowDate,
        timeIn: nowTime,
        timeOut: '--:--',
        duration: '1s',
        startTimestampMs: Date.now(),
        elapsedSeconds: 1,
        logoutType: 'ACTIVE',
        status: 'IN_SESSION'
      };
      localStorage.setItem('labtrack_qr_attendance_logs_v2', JSON.stringify([newQrEntry, ...rawQr]));
    } catch {}

    setAssignStudentName('');
    setInspectNode(null);
    triggerToast(`${node.pcNumber} assigned to ${studentLabel} (Synced with Admin).`);
  };

  // Release PC back to Available
  const handleReleasePcToAvailable = (node: WorkstationNode) => {
    const nowTime = new Date().toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });

    try {
      const rawQr = JSON.parse(localStorage.getItem('labtrack_qr_attendance_logs_v2') || '[]');
      if (Array.isArray(rawQr)) {
        const updatedQr = rawQr.map((q: any) =>
          String(q.workstation || '').toUpperCase() === node.pcNumber.toUpperCase() &&
          q.status === 'IN_SESSION'
            ? { ...q, status: 'COMPLETED', logoutType: 'MANUAL_SCAN', timeOut: nowTime }
            : q
        );
        localStorage.setItem('labtrack_qr_attendance_logs_v2', JSON.stringify(updatedQr));
      }
    } catch {}

    try {
      const rawTickets = JSON.parse(localStorage.getItem('labtrack_service_tickets_v4') || '[]');
      if (Array.isArray(rawTickets)) {
        const updatedTickets = rawTickets.map((t: any) =>
          String(t.workstation || '').toUpperCase() === node.pcNumber.toUpperCase()
            ? { ...t, status: 'RESOLVED' }
            : t
        );
        localStorage.setItem('labtrack_service_tickets_v4', JSON.stringify(updatedTickets));
      }
    } catch {}

    const updatedNodes = baseNodes.map((n) =>
      n.pcNumber === node.pcNumber
        ? {
            ...n,
            status: 'Available' as const,
            assignedUser: undefined,
            adminSyncSource: 'Admin Fleet: Authorized & Available',
            maintenanceTaskTitle: undefined,
            maintenanceDate: undefined,
            cpuLoad: 7,
            tempC: 37
          }
        : n
    );
    setBaseNodes(updatedNodes);
    persistNodesToAdminShared(updatedNodes);
    if (node.dbId) apiClient.patch(`/api/v1/workstations/${node.dbId}/status`, { status: 'Available' }).catch(() => {});

    setInspectNode(null);
    triggerToast(`${node.pcNumber} is now AVAILABLE and ready for use.`);
  };

  // Delete Workstation (Syncs to Admin Fleet & Backend API)
  const handleConfirmDeleteNode = async () => {
    if (!nodeToDelete) return;
    const target = nodeToDelete;
    const targetCode = target.pcNumber.trim().toUpperCase();

    const updatedNodes = baseNodes.filter(
      (n) => n.pcNumber.trim().toUpperCase() !== targetCode
    );
    setBaseNodes(updatedNodes);
    persistNodesToAdminShared(updatedNodes);

    if (inspectNode?.pcNumber.trim().toUpperCase() === targetCode) {
      setInspectNode(null);
    }
    setNodeToDelete(null);

    if (target.dbId) {
      apiClient.delete(`/api/v1/workstations/${target.dbId}`).catch(() => {});
    }

    pushCrossRoleNotification({
      targetRole: 'ADMIN',
      targetTab: 'maintenance',
      title: `Workstation Removed: ${targetCode}`,
      message: `${targetCode} (${target.labRoom}) was deleted from Lab Availability and synced with Admin Fleet.`,
      lab: target.labRoom,
      severity: 'INFO'
    });

    triggerToast(`Deleted ${targetCode} from ${target.labRoom.split('(')[0].trim()} (Synced with Admin).`);
  };

  const handleSaveNode = () => {
    if (!inspectNode) return;
    if (inspectNode.status === 'Available') {
      handleReleasePcToAvailable(inspectNode);
      setIsEditingNode(false);
      return;
    }

    const updatedNodes = baseNodes.map((n) =>
      n.pcNumber === inspectNode.pcNumber
        ? {
            ...inspectNode,
            labRoom: inspectNode.labRoom.trim(),
            adminSyncSource: `Synced: ${inspectNode.status}`
          }
        : n
    );
    setBaseNodes(updatedNodes);
    persistNodesToAdminShared(updatedNodes);
    setIsEditingNode(false);
    triggerToast(`Synced ${inspectNode.pcNumber} (${inspectNode.status}) with Admin Fleet.`);
  };

  const handleRemoteReboot = (node: WorkstationNode) => {
    setRebootingId(node.id);
    setTimeout(() => {
      handleReleasePcToAvailable(node);
      setRebootingId(null);
      triggerToast(`Remote Reboot Complete: ${node.pcNumber} restored to AVAILABLE.`);
    }, 550);
  };

  const handleToggleMaintenance = (node: WorkstationNode) => {
    if (node.status === 'Maintenance') {
      handleReleasePcToAvailable(node);
      return;
    }

    try {
      const rawTickets = JSON.parse(localStorage.getItem('labtrack_service_tickets_v4') || '[]');
      const newTicket = {
        id: `TICK-${Math.floor(910 + Math.random() * 89)}`,
        ticketNo: `TK-${Math.floor(910 + Math.random() * 89)}M`,
        lab: node.labRoom,
        workstation: node.pcNumber,
        reportedBy: 'Faculty Instructor',
        reporterType: 'FACULTY',
        category: 'HARDWARE',
        priority: 'HIGH',
        status: 'OPEN',
        description: `Flagged for maintenance via Instructor Lab Availability (${node.specs}).`
      };
      localStorage.setItem('labtrack_service_tickets_v4', JSON.stringify([newTicket, ...rawTickets]));
    } catch {}

    const updatedNodes = baseNodes.map((n) =>
      n.pcNumber === node.pcNumber
        ? {
            ...n,
            status: 'Maintenance' as const,
            assignedUser: 'Admin Service Desk',
            adminSyncSource: 'Instructor Flagged: Under Maintenance',
            maintenanceTaskTitle: 'Flagged by Instructor for Hardware Inspection',
            cpuLoad: 12,
            tempC: 42
          }
        : n
    );
    setBaseNodes(updatedNodes);
    persistNodesToAdminShared(updatedNodes);
    if (node.dbId) apiClient.patch(`/api/v1/workstations/${node.dbId}/status`, { status: 'Maintenance' }).catch(() => {});

    pushCrossRoleNotification({
      targetRole: 'ADMIN',
      targetTab: 'maintenance',
      title: `Workstation Flagged for Maintenance: ${node.pcNumber}`,
      message: `${node.pcNumber} (${node.labRoom}) was flagged for maintenance by Instructor. Student QR scanning is blocked until resolved.`,
      lab: node.labRoom,
      severity: 'WARNING'
    });

    setInspectNode(null);
    triggerToast(`Flagged ${node.pcNumber} for Maintenance (Synced to Admin & Student Gate).`);
  };

  const handleExportCSV = () => {
    const csvContent =
      'data:text/csv;charset=utf-8,' +
      ['PC Number,Lab Room,IP Address,Specifications,Admin Synced Status,Assigned User / Lock Reason,CPU Load,Temp (C)']
        .concat(
          filteredNodes.map(
            (n) =>
              `${n.pcNumber},"${n.labRoom}",${n.ipAddress},"${n.specs}",${n.status},"${
                n.maintenanceTaskTitle || n.assignedUser || 'Available'
              }",${n.cpuLoad}%,${n.tempC}°C`
          )
        )
        .join('\n');
    const link = document.createElement('a');
    link.setAttribute('href', encodeURI(csvContent));
    link.setAttribute('download', `JRMSU_LabTrack_Workstations_${getTodayIsoDate()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    triggerToast('Exported Admin-Synced Workstation Availability to CSV.');
  };

  return (
    <div className="la3d-shell p-5 sm:p-7 rounded-[2.5rem] text-slate-800 font-sans select-none space-y-6 relative">
      {/* ENHANCED DEEP EXTRUSION, PERSPECTIVE TILT & SPECULAR LIGHTING */}
      <style>{`
        .la3d-shell {
          background: linear-gradient(180deg, #ffffff 0%, #e6edf6 100%);
          border: 2px solid #cbd5e1;
          box-shadow:
            0 16px 0 #94a3b8,
            0 36px 70px -14px rgba(15, 23, 42, 0.34),
            inset 0 2px 0 #ffffff;
        }
        .la3d-panel {
          background: linear-gradient(180deg, #ffffff 0%, #f4f7fb 100%);
          border: 2px solid #cbd5e1;
          box-shadow:
            0 10px 0 #cbd5e1,
            0 22px 40px rgba(15, 23, 42, 0.11),
            inset 0 2px 0 #ffffff;
        }
        .la3d-kpi {
          position: relative;
          overflow: hidden;
          transform: perspective(1000px) translateZ(0);
          transform-style: preserve-3d;
          transition:
            transform 0.28s cubic-bezier(0.22, 1, 0.36, 1),
            box-shadow 0.28s ease,
            filter 0.22s ease;
        }
        .la3d-kpi:hover {
          transform: perspective(1000px) translate3d(0, -6px, 16px) rotateX(4deg);
          filter: brightness(1.06);
        }
        .la3d-kpi:active {
          transform: perspective(1000px) translate3d(0, 3px, 0) scale(0.985);
        }
        .la3d-pod-card {
          transform: perspective(1100px) translateZ(0);
          transform-style: preserve-3d;
          transition:
            transform 0.3s cubic-bezier(0.22, 1, 0.36, 1),
            box-shadow 0.3s ease,
            border-color 0.25s ease;
        }
        .la3d-pod-card:hover {
          transform: perspective(1100px) translate3d(0, -7px, 16px) rotateX(3.5deg) rotateY(-1.5deg);
        }
        .la3d-ws-card {
          transform: perspective(1000px) translateZ(0);
          transform-style: preserve-3d;
          transition:
            transform 0.28s cubic-bezier(0.22, 1, 0.36, 1),
            box-shadow 0.28s ease,
            border-color 0.22s ease;
        }
        .la3d-ws-card:hover {
          transform: perspective(1000px) translate3d(0, -8px, 18px) rotateX(4.5deg) rotateY(-2.5deg);
        }
        .la3d-ws-card:active {
          transform: perspective(1000px) translate3d(0, 2px, 0) scale(0.98);
        }
        .la3d-ws-card:hover .la3d-card-rig {
          transform: translateY(-4px) scale(1.05);
        }
        .la3d-card-rig {
          transition: transform 0.3s cubic-bezier(0.22, 1, 0.36, 1);
        }
        .la3d-btn {
          box-shadow:
            0 5px 0 #1e3a8a,
            0 10px 20px rgba(37, 99, 235, 0.3),
            inset 0 1px 0 rgba(255, 255, 255, 0.35);
          transition: transform 0.16s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.16s ease;
        }
        .la3d-btn:hover {
          transform: translateY(-2px);
          box-shadow:
            0 7px 0 #1e3a8a,
            0 14px 24px rgba(37, 99, 235, 0.38),
            inset 0 1px 0 rgba(255, 255, 255, 0.45);
        }
        .la3d-btn:active {
          transform: translateY(3px);
          box-shadow: 0 1px 0 #1e3a8a;
        }
        @keyframes la3dRigFloat {
          0%, 100% { transform: translateY(0px) rotate(0deg); }
          50% { transform: translateY(-5px) rotate(1deg); }
        }
        .la3d-rig-float {
          animation: la3dRigFloat 3.6s ease-in-out infinite;
        }
        @keyframes wsFanSpin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        .ws-fan-spin {
          animation: wsFanSpin 3.2s linear infinite;
        }
        @keyframes la3dCircuit {
          to { stroke-dashoffset: -28; }
        }
        .la3d-circuit-flow {
          animation: la3dCircuit 2s linear infinite;
        }
        @keyframes la3dPodScan {
          0%, 100% { top: 14%; opacity: 0.18; }
          50% { top: 82%; opacity: 0.72; }
        }
        .la3d-pod-scan {
          animation: la3dPodScan 4.5s ease-in-out infinite;
        }
        @keyframes la3dHoloSweep {
          0% { transform: translateX(-140%) skewX(-22deg); }
          55%, 100% { transform: translateX(250%) skewX(-22deg); }
        }
        .la3d-holo-sweep::after {
          content: '';
          position: absolute;
          top: 0;
          left: 0;
          width: 38%;
          height: 100%;
          background: linear-gradient(90deg, transparent, rgba(147, 197, 253, 0.16), rgba(255, 255, 255, 0.22), transparent);
          animation: la3dHoloSweep 5.8s ease-in-out infinite;
          pointer-events: none;
        }
        .la3d-bay-floor {
          background-color: #070d1d;
          background-image:
            linear-gradient(rgba(56, 189, 248, 0.14) 1px, transparent 1px),
            linear-gradient(90deg, rgba(56, 189, 248, 0.14) 1px, transparent 1px);
          background-size: 16px 16px;
        }
      `}</style>

      {/* LIVE TOAST BANNER */}
      {liveToast && (
        <div className="bg-gradient-to-r from-slate-950 via-blue-950 to-slate-900 text-white p-3.5 px-6 rounded-2xl shadow-[0_6px_0_#020617,0_16px_30px_rgba(2,6,23,0.4)] flex items-center justify-between border-2 border-sky-400/60 animate-in slide-in-from-top duration-300">
          <div className="flex items-center gap-3">
            <Sparkles className="w-5 h-5 text-sky-300" />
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
1. OBSIDIAN HOLOGRAPHIC COMMAND HEADER
         ===================================================================== */}
      <div className="la3d-holo-sweep relative overflow-hidden p-5 sm:p-6 rounded-3xl bg-gradient-to-r from-slate-950 via-blue-950 to-slate-900 text-white border-2 border-blue-400/50 shadow-[0_12px_0_#090f20,0_28px_48px_rgba(2,6,23,0.5),inset_0_2px_0_rgba(147,197,253,0.35)] flex flex-col xl:flex-row items-start xl:items-center justify-between gap-4">
        <div
          className="absolute inset-0 opacity-15 pointer-events-none"
          style={{
            backgroundImage:
              'linear-gradient(to right, rgba(96,165,250,0.4) 1px, transparent 1px), linear-gradient(to bottom, rgba(96,165,250,0.4) 1px, transparent 1px)',
            backgroundSize: '28px 28px'
          }}
        />

        <div className="flex items-center gap-4 relative z-10">
          <div className="p-2 rounded-2xl bg-slate-950/90 border-2 border-sky-400/45 shadow-[0_6px_0_#020617,inset_0_1px_0_rgba(255,255,255,0.18)]">
            <RealisticDesktopPcSetup
              status="Available"
              pcNumber={`${nodeStats.available} FREE`}
              cpuLoad={12}
              tempC={38}
              isLive={isLiveTelemetry}
              size="hero"
            />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-0.5 bg-emerald-500/20 text-emerald-300 rounded-full font-mono font-black text-[10px] border border-emerald-400/45 shadow-[0_2px_0_#020617] flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                <span>LIVE ADMIN FLEET MIRROR • {lastAdminSync}</span>
              </span>
              <span className="px-2.5 py-0.5 bg-slate-800/90 text-sky-200 rounded-full font-mono font-black text-[10px] border border-slate-600 shadow-[0_2px_0_#020617] flex items-center gap-1">
                <MapPin className="w-3 h-3 text-sky-300" /> {activeCampus}
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-black text-white tracking-tight mt-1 drop-shadow-[0_2px_6px_rgba(0,0,0,0.5)]">
              Lab Availability &amp; Workstations
            </h1>
            <p className="text-xs text-slate-300 font-medium mt-0.5">
              100% synced with Admin Registered Workstations, Preventive Maintenance locks, and live student QR sessions
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 relative z-10">
          <button
            type="button"
            onClick={() => {
              const next = !onlyAvailableToggle;
              setOnlyAvailableToggle(next);
              if (next) setStatusFilter('All');
              triggerToast(
                next
                  ? `Showing ${nodeStats.available} Available PCs ready for use.`
                  : 'Showing all workstation statuses.'
              );
            }}
            className={`px-3.5 py-2.5 rounded-2xl text-xs font-mono font-black transition flex items-center gap-1.5 cursor-pointer border-2 active:translate-y-0.5 ${
              onlyAvailableToggle
                ? 'bg-gradient-to-b from-emerald-400 to-emerald-600 text-slate-950 border-emerald-200 shadow-[0_5px_0_#064e3b]'
                : 'bg-slate-800 hover:bg-slate-700 text-emerald-300 border-emerald-500/45 shadow-[0_5px_0_#020617]'
            }`}
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>Available Only ({nodeStats.available})</span>
          </button>

          <button
            type="button"
            onClick={() => setIsLiveTelemetry(!isLiveTelemetry)}
            className={`px-3.5 py-2.5 rounded-2xl text-xs font-mono font-black transition flex items-center gap-1.5 cursor-pointer border-2 active:translate-y-0.5 ${
              isLiveTelemetry
                ? 'bg-blue-500/25 text-sky-200 border-sky-400/60 shadow-[0_5px_0_#020617]'
                : 'bg-slate-800 text-slate-400 border-slate-700 shadow-[0_5px_0_#020617]'
            }`}
          >
            <Activity className="w-3.5 h-3.5 text-sky-300" />
            <span>{isLiveTelemetry ? 'LIVE' : 'PAUSED'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              void syncWithAdminPortal(true);
              triggerToast('Synced with Admin Registered Workstations & Maintenance Schedule.');
            }}
            className="px-3.5 py-2.5 bg-slate-800 hover:bg-slate-700 text-sky-200 rounded-2xl border-2 border-slate-600 shadow-[0_5px_0_#020617] text-xs font-black flex items-center gap-1.5 cursor-pointer active:translate-y-0.5 transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingData ? 'animate-spin' : ''}`} />
            <span>Sync Admin</span>
          </button>

          <button
            type="button"
            onClick={handleExportCSV}
            className="la3d-btn px-3.5 py-2.5 bg-gradient-to-b from-blue-500 to-blue-600 hover:from-blue-400 hover:to-blue-600 text-white rounded-2xl text-xs font-black flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </button>
        </div>
      </div>

      {/* =====================================================================
2. 5 EXTRUDED FLEET STATUS CUBES
         ===================================================================== */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
        <button
          type="button"
          onClick={() => {
            setOnlyAvailableToggle(false);
            setStatusFilter('All');
          }}
          className={`la3d-kpi la3d-holo-sweep p-4 rounded-3xl border-2 text-left cursor-pointer flex items-center justify-between gap-2 ${
            statusFilter === 'All' && !onlyAvailableToggle
              ? 'bg-gradient-to-br from-slate-900 via-blue-900 to-slate-950 text-white border-sky-300 shadow-[0_8px_0_#0b1224,0_18px_28px_rgba(37,99,235,0.3),inset_0_1px_0_rgba(255,255,255,0.3)] ring-2 ring-sky-400/40'
              : 'bg-gradient-to-b from-white to-slate-50 text-slate-800 border-slate-300 shadow-[0_7px_0_#94a3b8,inset_0_2px_0_#ffffff]'
          }`}
        >
          <div className="relative z-10">
            <span className="text-[10px] font-mono font-black uppercase block opacity-80">Total Fleet</span>
            <p className="text-2xl font-black font-mono mt-0.5">{nodeStats.total}</p>
            <span className="text-[10px] font-bold opacity-75">Admin PCs</span>
          </div>
          <div className="relative z-10 p-2.5 rounded-2xl bg-blue-500/20 border border-blue-400/40 shadow-[0_3px_0_rgba(2,6,23,0.35)]">
            <Monitor className="w-5 h-5 text-sky-400" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setOnlyAvailableToggle(false);
            setStatusFilter('Available');
          }}
          className={`la3d-kpi la3d-holo-sweep p-4 rounded-3xl border-2 text-left cursor-pointer flex items-center justify-between gap-2 ${
            statusFilter === 'Available' || onlyAvailableToggle
              ? 'bg-gradient-to-br from-emerald-500 via-emerald-600 to-teal-800 text-white border-emerald-200 shadow-[0_8px_0_#064e3b,0_18px_28px_rgba(16,185,129,0.35),inset_0_1px_0_rgba(255,255,255,0.35)] ring-2 ring-emerald-300/40'
              : 'bg-gradient-to-b from-white to-emerald-50/70 text-emerald-800 border-emerald-300 shadow-[0_7px_0_#6ee7b7,inset_0_2px_0_#ffffff]'
          }`}
        >
          <div className="relative z-10">
            <span className="text-[10px] font-mono font-black uppercase block opacity-80">Available</span>
            <p className="text-2xl font-black font-mono mt-0.5">{nodeStats.available}</p>
            <span className="text-[10px] font-bold opacity-75">Ready Units</span>
          </div>
          <div className="relative z-10 p-2.5 rounded-2xl bg-emerald-500/20 border border-emerald-400/45 shadow-[0_3px_0_rgba(6,78,59,0.35)]">
            <CheckCircle2 className="w-5 h-5 text-emerald-300" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setOnlyAvailableToggle(false);
            setStatusFilter('In Use');
          }}
          className={`la3d-kpi la3d-holo-sweep p-4 rounded-3xl border-2 text-left cursor-pointer flex items-center justify-between gap-2 ${
            statusFilter === 'In Use'
              ? 'bg-gradient-to-br from-blue-600 via-indigo-700 to-slate-900 text-white border-sky-300 shadow-[0_8px_0_#1e3a8a,0_18px_28px_rgba(37,99,235,0.38),inset_0_1px_0_rgba(255,255,255,0.35)] ring-2 ring-sky-300/40'
              : 'bg-gradient-to-b from-white to-blue-50/70 text-blue-800 border-blue-300 shadow-[0_7px_0_#93c5fd,inset_0_2px_0_#ffffff]'
          }`}
        >
          <div className="relative z-10">
            <span className="text-[10px] font-mono font-black uppercase block opacity-80">In Use</span>
            <p className="text-2xl font-black font-mono mt-0.5">{nodeStats.inUse}</p>
            <span className="text-[10px] font-bold opacity-75">Live QR</span>
          </div>
          <div className="relative z-10 p-2.5 rounded-2xl bg-blue-500/20 border border-sky-400/45 shadow-[0_3px_0_rgba(30,58,138,0.35)]">
            <Zap className="w-5 h-5 text-sky-400" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setOnlyAvailableToggle(false);
            setStatusFilter('Maintenance');
          }}
          className={`la3d-kpi la3d-holo-sweep p-4 rounded-3xl border-2 text-left cursor-pointer flex items-center justify-between gap-2 ${
            statusFilter === 'Maintenance'
              ? 'bg-gradient-to-br from-amber-400 via-orange-500 to-amber-700 text-slate-950 border-amber-200 shadow-[0_8px_0_#78350f,0_18px_28px_rgba(245,158,11,0.38),inset_0_1px_0_rgba(255,255,255,0.4)] ring-2 ring-amber-300/50'
              : 'bg-gradient-to-b from-white to-amber-50/80 text-amber-800 border-amber-300 shadow-[0_7px_0_#fcd34d,inset_0_2px_0_#ffffff]'
          }`}
        >
          <div className="relative z-10">
            <span className="text-[10px] font-mono font-black uppercase block opacity-80">Maintenance</span>
            <p className="text-2xl font-black font-mono mt-0.5">{nodeStats.maintenance}</p>
            <span className="text-[10px] font-bold opacity-75">Locked PCs</span>
          </div>
          <div className="relative z-10 p-2.5 rounded-2xl bg-amber-500/20 border border-amber-400/50 shadow-[0_3px_0_rgba(120,53,15,0.3)]">
            <Wrench className="w-5 h-5 text-amber-600" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setOnlyAvailableToggle(false);
            setStatusFilter('Offline');
          }}
          className={`la3d-kpi la3d-holo-sweep p-4 rounded-3xl border-2 text-left cursor-pointer flex items-center justify-between gap-2 ${
            statusFilter === 'Offline'
              ? 'bg-gradient-to-br from-rose-600 via-rose-700 to-rose-950 text-white border-rose-300 shadow-[0_8px_0_#881337,0_18px_28px_rgba(225,29,72,0.38),inset_0_1px_0_rgba(255,255,255,0.3)] ring-2 ring-rose-300/40'
              : 'bg-gradient-to-b from-white to-rose-50/80 text-rose-800 border-rose-300 shadow-[0_7px_0_#fda4af,inset_0_2px_0_#ffffff]'
          }`}
        >
          <div className="relative z-10">
            <span className="text-[10px] font-mono font-black uppercase block opacity-80">Offline</span>
            <p className="text-2xl font-black font-mono mt-0.5">{nodeStats.offline}</p>
            <span className="text-[10px] font-bold opacity-75">Outages</span>
          </div>
          <div className="relative z-10 p-2.5 rounded-2xl bg-rose-500/20 border border-rose-400/45 shadow-[0_3px_0_rgba(136,19,55,0.3)]">
            <ShieldAlert className="w-5 h-5 text-rose-500" />
          </div>
        </button>
      </div>

      {/* =====================================================================
3. LAB AVAILABILITY PODS DIORAMA GRID
         ===================================================================== */}
      <div className="la3d-panel p-5 sm:p-6 rounded-3xl space-y-4">
        <div className="flex flex-wrap justify-between items-center gap-3 border-b-2 border-slate-100 pb-3.5">
          <div>
            <span className="text-[10px] font-mono font-black text-blue-600 uppercase block">
              LIVE CLUSTER PODS
            </span>
            <h2 className="text-lg font-black text-slate-900 tracking-tight">
              Lab Availability Pods ({labPods.length} Active {labPods.length === 1 ? 'Lab' : 'Labs'})
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedLab('')}
              className={`px-3 py-1.5 rounded-xl font-mono text-[11px] font-black transition cursor-pointer ${
                !selectedLab
                  ? 'bg-slate-900 text-sky-300 shadow-[0_4px_0_#0284c7] -translate-y-0.5'
                  : 'bg-slate-100 text-slate-600 border border-slate-300 shadow-[0_3px_0_#cbd5e1] hover:bg-slate-200'
              }`}
            >
              All Labs ({nodeStats.total})
            </button>
            {labPods.map((pod) => {
              const isSel = selectedLab.toLowerCase() === pod.shortName.toLowerCase();
              return (
                <button
                  key={pod.id}
                  type="button"
                  onClick={() => setSelectedLab(isSel ? '' : pod.shortName)}
                  className={`px-3 py-1.5 rounded-xl font-mono text-[11px] font-black transition cursor-pointer ${
                    isSel
                      ? 'bg-blue-600 text-white shadow-[0_4px_0_#1e3a8a] -translate-y-0.5'
                      : 'bg-slate-100 text-slate-700 border border-slate-300 shadow-[0_3px_0_#cbd5e1] hover:bg-slate-200'
                  }`}
                >
                  {pod.shortName} ({pod.availableSeats}/{pod.totalSeats})
                </button>
              );
            })}
          </div>
        </div>

        <div
          className={`grid grid-cols-1 md:grid-cols-2 ${
            labPods.length >= 4 ? 'lg:grid-cols-4' : 'lg:grid-cols-3'
          } gap-5 items-stretch`}
        >
          {labPods.map((pod) => {
            const isPodSelected =
              selectedLab.trim().toLowerCase() !== '' &&
              pod.name.toLowerCase().includes(selectedLab.trim().toLowerCase());

            return (
              <div
                key={pod.id}
                onClick={() => setSelectedLab(isPodSelected ? '' : pod.shortName)}
                title="Click to filter workstations by this laboratory"
                className={`la3d-pod-card p-4 rounded-3xl border-2 space-y-3 relative overflow-hidden cursor-pointer flex flex-col justify-between h-full ${
                  isPodSelected
                    ? 'bg-gradient-to-b from-blue-50 to-sky-50/70 border-blue-600 shadow-[0_9px_0_#1d4ed8,0_20px_30px_rgba(37,99,235,0.22),inset_0_2px_0_#ffffff]'
                    : 'bg-gradient-to-b from-white to-slate-50 border-slate-300 hover:border-blue-400 shadow-[0_8px_0_#94a3b8,0_16px_26px_rgba(15,23,42,0.1),inset_0_2px_0_#ffffff]'
                }`}
              >
                <div className="flex justify-between items-center">
                  <span className="text-xs font-mono font-black text-blue-700 bg-blue-50 px-2.5 py-1 rounded-xl border border-blue-200 shadow-[0_2px_0_#bfdbfe]">
                    {pod.shortName}
                  </span>
                  <span
                    className={`px-2.5 py-1 rounded-xl text-[10px] font-mono font-black uppercase tracking-wider shadow-[0_3px_0_rgba(0,0,0,0.2)] ${
                      pod.statusBadge === 'Optimal'
                        ? 'bg-emerald-500 text-white'
                        : pod.statusBadge === 'High Load'
                        ? 'bg-blue-600 text-white'
                        : pod.statusBadge === 'Offline'
                        ? 'bg-rose-600 text-white'
                        : 'bg-amber-400 text-slate-950'
                    }`}
                  >
                    {pod.statusBadge}
                  </span>
                </div>

                <RealisticLabClusterPodVisual pod={pod} liveTick={liveTick} />

                {pod.todayBookingTitle && (
                  <div className="px-3 py-1.5 rounded-xl bg-blue-50 border border-blue-200 shadow-[0_2px_0_#bfdbfe] text-[10px] font-bold text-blue-900 flex items-center gap-1.5 truncate">
                    <Calendar className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                    <span className="truncate">Today: {pod.todayBookingTitle}</span>
                  </div>
                )}

                <div className="grid grid-cols-3 gap-2 text-center text-[10px] font-mono font-bold pt-1">
                  <div className="bg-emerald-50 p-2 rounded-xl border border-emerald-300 shadow-[0_3px_0_#a7f3d0]">
                    <span className="text-emerald-700 font-black text-xs block">{pod.availableSeats}</span>
                    <span className="text-slate-500 font-sans text-[9px]">Available</span>
                  </div>
                  <div className="bg-blue-50 p-2 rounded-xl border border-blue-300 shadow-[0_3px_0_#bfdbfe]">
                    <span className="text-blue-700 font-black text-xs block">{pod.inUseSeats}</span>
                    <span className="text-slate-500 font-sans text-[9px]">In Use</span>
                  </div>
                  <div className="bg-amber-50 p-2 rounded-xl border border-amber-300 shadow-[0_3px_0_#fde68a]">
                    <span className="text-amber-700 font-black text-xs block">
                      {pod.maintenanceSeats + pod.offlineSeats}
                    </span>
                    <span className="text-slate-500 font-sans text-[9px]">Maint/Off</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* =====================================================================
4. DESKTOP WORKSTATION FLOOR MATRIX
         ===================================================================== */}
      <div className="la3d-panel p-5 sm:p-6 rounded-3xl space-y-5">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b-2 border-slate-100 pb-4">
          <div>
            <span className="text-[10px] font-mono font-black text-blue-600 uppercase block">
              DESKTOP WORKSTATION FLOOR (SYNCED WITH ADMIN)
            </span>
            <h2 className="text-lg font-black text-slate-900 tracking-tight">
              Workstations ({filteredNodes.length} of {nodeStats.total} Shown)
            </h2>
            <p className="text-xs text-slate-500 font-medium">
              Click any workstation rig to assign, release, or inspect live telemetry
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
            <div className="flex items-center bg-slate-100 p-1 rounded-xl border-2 border-slate-300 shadow-inner text-xs font-black text-slate-600">
              <button
                type="button"
                onClick={() => setViewMode('Matrix')}
                className={`px-3 py-1.5 rounded-lg transition cursor-pointer flex items-center gap-1.5 ${
                  viewMode === 'Matrix'
                    ? 'bg-blue-600 text-white shadow-[0_3px_0_#1e3a8a]'
                    : 'hover:text-slate-900'
                }`}
              >
                <Grid className="w-3.5 h-3.5" />
                <span>PC Rigs</span>
              </button>

              <button
                type="button"
                onClick={() => setViewMode('Table')}
                className={`px-3 py-1.5 rounded-lg transition cursor-pointer flex items-center gap-1.5 ${
                  viewMode === 'Table'
                    ? 'bg-blue-600 text-white shadow-[0_3px_0_#1e3a8a]'
                    : 'hover:text-slate-900'
                }`}
              >
                <List className="w-3.5 h-3.5" />
                <span>Table</span>
              </button>
            </div>

            <div className="relative flex-1 sm:w-56">
              <Search className="w-3.5 h-3.5 text-blue-600 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search PC, IP, user..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full bg-slate-50 text-xs font-bold pl-8 pr-3 py-2 rounded-xl border-2 border-slate-300 text-slate-900 focus:outline-none focus:border-blue-600 focus:bg-white shadow-inner"
              />
            </div>
          </div>
        </div>

        {filteredNodes.length === 0 ? (
          <div className="p-10 text-center bg-slate-50 rounded-3xl border-2 border-dashed border-slate-300 text-slate-500 space-y-1.5">
            <Monitor className="w-8 h-8 mx-auto text-slate-300" />
            <p className="text-xs font-black text-slate-700">No workstations match this filter.</p>
            <p className="text-[11px]">Try switching to All Labs or resetting your search.</p>
          </div>
        ) : viewMode === 'Matrix' ? (
          <div className="p-4 sm:p-5 bg-gradient-to-b from-slate-200/70 to-slate-100/90 rounded-3xl border-2 border-slate-300 shadow-[inset_0_4px_14px_rgba(15,23,42,0.12)]">
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-4 items-stretch">
              {filteredNodes.map((node) => {
                const isAvailable = node.status === 'Available';
                const isInUse = node.status === 'In Use';
                const isMaintenance = node.status === 'Maintenance';
                const isRebooting = rebootingId === node.id;

                return (
                  <div
                    key={node.pcNumber}
                    onClick={() => {
                      setInspectNode(node);
                      setIsEditingNode(false);
                    }}
                    className={`la3d-ws-card p-3.5 rounded-3xl border-2 cursor-pointer flex flex-col justify-between space-y-2.5 group relative h-full ${
                      isRebooting
                        ? 'bg-slate-900 text-sky-300 border-sky-400 animate-pulse shadow-[0_8px_0_#0284c7]'
                        : isInUse
                        ? 'bg-gradient-to-b from-slate-900 via-blue-950 to-slate-950 text-white border-sky-400/75 shadow-[0_8px_0_#0b1224,0_16px_26px_rgba(37,99,235,0.28),inset_0_1px_0_rgba(147,197,253,0.3)]'
                        : isAvailable
                        ? 'bg-gradient-to-b from-white to-emerald-50/60 text-slate-800 border-emerald-400 hover:border-emerald-500 shadow-[0_8px_0_#34d399,0_14px_22px_rgba(16,185,129,0.16),inset_0_2px_0_#ffffff]'
                        : isMaintenance
                        ? 'bg-gradient-to-b from-amber-50 to-orange-50/90 text-amber-950 border-amber-400 shadow-[0_8px_0_#f59e0b,0_14px_22px_rgba(245,158,11,0.18),inset_0_2px_0_#ffffff]'
                        : 'bg-gradient-to-b from-rose-50 to-rose-100/80 text-rose-950 border-rose-400 shadow-[0_8px_0_#e11d48,0_14px_22px_rgba(225,29,72,0.15),inset_0_2px_0_#ffffff]'
                    }`}
                  >
                    {/* Top PC Tag & Status Pill */}
                    <div className="flex justify-between items-center text-[10px] font-mono font-black">
                      <span className="flex items-center gap-1.5">
                        <span
                          className={`w-2.5 h-2.5 rounded-full shadow-xs ${
                            isAvailable
                              ? 'bg-emerald-500 shadow-emerald-400'
                              : isInUse
                              ? 'bg-sky-300 animate-ping'
                              : isMaintenance
                              ? 'bg-amber-500'
                              : 'bg-rose-600'
                          }`}
                        />
                        {node.pcNumber}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-lg text-[8.5px] uppercase shadow-[0_2px_0_rgba(0,0,0,0.18)] ${
                          isInUse
                            ? 'bg-blue-600 text-white'
                            : isAvailable
                            ? 'bg-emerald-500 text-white'
                            : isMaintenance
                            ? 'bg-amber-400 text-slate-950'
                            : 'bg-rose-600 text-white'
                        }`}
                      >
                        {node.status}
                      </span>
                    </div>

                    {/* RECESSED HOLOGRAPHIC STAGE WITH ISOMETRIC PC RIG */}
                    <div
                      className={`la3d-bay-floor rounded-2xl p-1.5 border-2 shadow-[inset_0_4px_14px_rgba(0,0,0,0.85)] ${
                        isInUse
                          ? 'border-sky-400/50'
                          : isAvailable
                          ? 'border-emerald-400/45'
                          : isMaintenance
                          ? 'border-amber-400/55'
                          : 'border-rose-500/50'
                      }`}
                    >
                      <RealisticDesktopPcSetup
                        status={node.status}
                        pcNumber={node.pcNumber}
                        cpuLoad={node.cpuLoad}
                        tempC={node.tempC}
                        isLive={isLiveTelemetry}
                        size="card"
                      />
                    </div>

                    {/* Lab & Occupant Info */}
                    <div className="space-y-0.5">
                      <p className="text-[11px] font-black truncate">
                        {node.labRoom.split('(')[0].trim()}
                      </p>
                      <p
                        className={`text-[9.5px] font-mono truncate ${
                          isInUse
                            ? 'text-sky-300 font-bold'
                            : isAvailable
                            ? 'text-emerald-700 font-bold'
                            : isMaintenance
                            ? 'text-amber-800 font-bold'
                            : 'text-rose-700 font-bold'
                        }`}
                      >
                        {node.maintenanceTaskTitle ||
                          node.assignedUser ||
                          (isAvailable ? `Ready • ${node.ipAddress}` : node.ipAddress)}
                      </p>
                    </div>

                    {/* Bottom Telemetry Bar + Compact Delete Button Inside PC Card */}
                    <div className="space-y-1.5 pt-1.5 border-t border-current/10">
                      <div className="flex justify-between items-center text-[9px] font-mono font-black gap-1">
                        <span className="flex items-center gap-1">
                          <Cpu className="w-2.5 h-2.5" />
                          {node.status === 'Offline' ? '0' : Math.round(node.cpuLoad)}% • {node.tempC}&deg;C
                        </span>

                        
                      </div>

                      <div className="w-full h-2 bg-black/20 rounded-full overflow-hidden p-[1px] shadow-inner">
                        <div
                          className={`h-full rounded-full transition-all duration-500 ${
                            isInUse
                              ? 'bg-gradient-to-r from-blue-400 to-sky-300'
                              : isAvailable
                              ? 'bg-gradient-to-r from-emerald-500 to-teal-300'
                              : isMaintenance
                              ? 'bg-gradient-to-r from-amber-500 to-yellow-300'
                              : 'bg-rose-500'
                          }`}
                          style={{
                            width: `${node.status === 'Offline' ? 0 : Math.max(10, node.cpuLoad)}%`
                          }}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-2xl border-2 border-slate-300 shadow-[0_5px_0_#cbd5e1]">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-900 text-sky-300 font-mono font-black uppercase text-[10px] border-b-2 border-slate-800">
                <tr>
                  <th className="p-3.5">PC Unit</th>
                  <th className="p-3.5">Laboratory Room</th>
                  <th className="p-3.5">IP &amp; Live Status / Lock Reason</th>
                  <th className="p-3.5">Hardware Specs</th>
                  <th className="p-3.5">Telemetry</th>
                  <th className="p-3.5">Status</th>
                  <th className="p-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 font-semibold text-slate-700 bg-white">
                {filteredNodes.map((node) => (
                  <tr key={node.pcNumber} className="transition hover:bg-blue-50/50">
                    <td className="p-3.5 font-mono font-black text-slate-900">{node.pcNumber}</td>
                    <td className="p-3.5 font-black text-slate-800">{node.labRoom}</td>
                    <td className="p-3.5 font-mono text-[11px]">
                      <div className="text-blue-700 font-bold">{node.ipAddress}</div>
                      <div className="text-[10px] text-slate-500 truncate max-w-[240px]">
                        {node.maintenanceTaskTitle ||
                          node.assignedUser ||
                          node.adminSyncSource ||
                          'Available / Ready'}
                      </div>
                    </td>
                    <td className="p-3.5 text-slate-600 truncate max-w-[200px]">{node.specs}</td>
                    <td className="p-3.5 font-mono">
                      {node.status === 'Offline' ? (
                        <span className="text-rose-600 font-black">Offline (0%)</span>
                      ) : (
                        <span className="text-slate-800 font-black">
                          {Math.round(node.cpuLoad)}% • {node.tempC}&deg;C
                        </span>
                      )}
                    </td>
                    <td className="p-3.5">
                      <span
                        className={`px-2.5 py-1 rounded-xl text-[10px] font-mono font-black border shadow-[0_2px_0_rgba(0,0,0,0.12)] ${
                          node.status === 'Available'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : node.status === 'In Use'
                            ? 'bg-blue-600 text-white border-blue-700'
                            : node.status === 'Maintenance'
                            ? 'bg-amber-50 text-amber-800 border-amber-300'
                            : 'bg-rose-50 text-rose-700 border-rose-200'
                        }`}
                      >
                        {node.status}
                      </span>
                    </td>
                    <td className="p-3.5 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setInspectNode(node);
                            setIsEditingNode(false);
                          }}
                          className="px-3 py-1.5 bg-slate-900 hover:bg-blue-600 text-sky-300 hover:text-white rounded-xl font-black shadow-[0_3px_0_#020617] cursor-pointer transition"
                        >
                          Inspect PC
                        </button>
                        
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* =====================================================================
5. WORKSTATION INSPECT & SYNC CONTROL MODAL
         ===================================================================== */}
      {inspectNode && (
        <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-6 w-full max-w-lg max-h-[92vh] overflow-y-auto border-2 border-blue-400 shadow-[0_14px_0_#1e3a8a,0_30px_60px_rgba(0,0,0,0.55)] space-y-4">
            <div className="flex justify-between items-center border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2">
                <Monitor className="w-5 h-5 text-blue-600" />
                <h3 className="text-base font-black text-slate-900">
                  Workstation Rig — {inspectNode.pcNumber}
                </h3>
                <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-mono text-[9.5px] font-black">
                  ADMIN SYNCED
                </span>
              </div>
              <button
                type="button"
                onClick={() => setInspectNode(null)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {isEditingNode ? (
              <div className="space-y-3 text-xs font-bold text-slate-700">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block mb-1">PC Number</label>
                    <input
                      type="text"
                      disabled
                      value={inspectNode.pcNumber}
                      className="w-full bg-slate-100 p-2.5 rounded-xl border-2 border-slate-300 text-slate-600 font-mono font-black outline-none"
                    />
                  </div>
                  <div>
                    <label className="block mb-1">IP Address</label>
                    <input
                      type="text"
                      value={inspectNode.ipAddress}
                      onChange={(e) => setInspectNode({ ...inspectNode, ipAddress: e.target.value })}
                      className="w-full bg-slate-50 p-2.5 rounded-xl border-2 border-slate-300 font-mono text-slate-900 focus:border-blue-600 outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block mb-1">Hardware Specifications</label>
                  <input
                    type="text"
                    value={inspectNode.specs}
                    onChange={(e) => setInspectNode({ ...inspectNode, specs: e.target.value })}
                    className="w-full bg-slate-50 p-2.5 rounded-xl border-2 border-slate-300 text-slate-900 font-bold focus:border-blue-600 outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block mb-1">Assigned User</label>
                    <input
                      type="text"
                      placeholder="Leave blank if Available..."
                      value={inspectNode.assignedUser || ''}
                      onChange={(e) => setInspectNode({ ...inspectNode, assignedUser: e.target.value })}
                      className="w-full bg-slate-50 p-2.5 rounded-xl border-2 border-slate-300 text-slate-900 focus:border-blue-600 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block mb-1">Status</label>
                    <select
                      value={inspectNode.status}
                      onChange={(e) =>
                        setInspectNode({ ...inspectNode, status: e.target.value as any })
                      }
                      className="w-full bg-slate-50 p-2.5 rounded-xl border-2 border-slate-300 text-slate-900 font-black focus:border-blue-600 outline-none"
                    >
                      <option value="Available">Available</option>
                      <option value="In Use">In Use</option>
                      <option value="Maintenance">Maintenance</option>
                      <option value="Offline">Offline</option>
                    </select>
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setIsEditingNode(false)}
                    className="px-4 py-2 bg-slate-100 text-slate-700 rounded-xl text-xs font-black cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveNode}
                    className="la3d-btn px-5 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-black cursor-pointer"
                  >
                    Save &amp; Sync
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4 text-xs">
                <div className="la3d-bay-floor text-white p-4 rounded-2xl border-2 border-blue-400/50 shadow-[0_6px_0_#020617] flex flex-col sm:flex-row items-center gap-4">
                  <div className="p-2 rounded-2xl bg-slate-950/85 border border-sky-400/35 shrink-0">
                    <RealisticDesktopPcSetup
                      status={inspectNode.status}
                      pcNumber={inspectNode.pcNumber}
                      cpuLoad={inspectNode.cpuLoad}
                      tempC={inspectNode.tempC}
                      isLive={isLiveTelemetry}
                      size="modal"
                    />
                  </div>
                  <div className="space-y-2 flex-1 min-w-0">
                    <div>
                      <span className="text-sky-300 font-mono text-[10px] uppercase block">Laboratory Room</span>
                      <p className="font-black text-white text-sm truncate">{inspectNode.labRoom}</p>
                    </div>
                    <div>
                      <span className="text-sky-300 font-mono text-[10px] uppercase block">Admin Sync Source</span>
                      <p className="font-mono font-black text-emerald-300 text-xs">
                        {inspectNode.adminSyncSource || `Admin Synced: ${inspectNode.status}`}
                      </p>
                    </div>
                    <div>
                      <span className="text-sky-300 font-mono text-[10px] uppercase block">Specs</span>
                      <p className="font-semibold text-slate-200 text-xs">{inspectNode.specs}</p>
                    </div>
                  </div>
                </div>

                {inspectNode.status === 'Maintenance' && inspectNode.maintenanceTaskTitle && (
                  <div className="p-3.5 rounded-2xl bg-amber-50 border-2 border-amber-300 shadow-[0_4px_0_#fde68a] flex items-start gap-2.5 text-amber-950">
                    <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <span className="text-[10px] font-mono font-black uppercase block text-amber-700">
                        LOCKED BY ADMIN PREVENTIVE MAINTENANCE • STUDENT QR BLOCKED
                      </span>
                      <p className="font-black text-xs mt-0.5">{inspectNode.maintenanceTaskTitle}</p>
                      {inspectNode.maintenanceDate && (
                        <p className="text-[10.5px] font-mono text-amber-800 mt-0.5">
                          Scheduled: {inspectNode.maintenanceDate}
                        </p>
                      )}
                    </div>
                  </div>
                )}

                {inspectNode.status === 'Available' ? (
                  <div className="p-3.5 rounded-2xl bg-emerald-50 border-2 border-emerald-200 shadow-[0_4px_0_#a7f3d0] space-y-2">
                    <span className="text-[10px] font-mono font-black text-emerald-800 uppercase block">
                      ✓ AVAILABLE &amp; AUTHORIZED BY ADMIN — ASSIGN STUDENT
                    </span>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        placeholder="Enter Student ID & Name..."
                        value={assignStudentName}
                        onChange={(e) => setAssignStudentName(e.target.value)}
                        className="flex-1 bg-white px-3 py-2 rounded-xl border border-emerald-300 text-xs font-bold text-slate-900 outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => handleAssignStudentToAvailablePc(inspectNode)}
                        className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-black rounded-xl text-xs shadow-[0_4px_0_#064e3b] active:translate-y-0.5 cursor-pointer flex items-center gap-1 shrink-0"
                      >
                        <Play className="w-3.5 h-3.5" /> Assign
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="p-3.5 rounded-2xl bg-blue-50 border-2 border-blue-200 shadow-[0_4px_0_#bfdbfe] flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-[10px] font-mono font-black text-blue-800 uppercase block">
                        CURRENT STATUS / OCCUPANT
                      </span>
                      <strong className="text-slate-900 font-black text-xs truncate block">
                        {inspectNode.assignedUser || inspectNode.status}
                      </strong>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleReleasePcToAvailable(inspectNode)}
                      className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-black rounded-xl text-xs shadow-[0_4px_0_#064e3b] active:translate-y-0.5 cursor-pointer flex items-center gap-1.5 shrink-0"
                    >
                      <LogOut className="w-3.5 h-3.5" /> Release PC
                    </button>
                  </div>
                )}

                <div className="flex items-center justify-between p-3.5 bg-slate-100 rounded-2xl border-2 border-slate-200 text-slate-800 shadow-inner">
                  <span className="font-black flex items-center gap-2">
                    <Zap className="w-4 h-4 text-blue-600" />
                    Live Workstation Telemetry
                  </span>
                  <span className="font-mono font-black text-xs">
                    {inspectNode.cpuLoad}% CPU • {inspectNode.tempC}&deg;C •{' '}
                    {inspectNode.status === 'Offline' ? '0' : 1150 + inspectNode.cpuLoad * 14} RPM
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => handleRemoteReboot(inspectNode)}
                    className="p-2.5 bg-slate-100 hover:bg-blue-600 text-slate-800 hover:text-white font-black rounded-xl flex items-center justify-center gap-1.5 border-2 border-slate-300 shadow-[0_4px_0_#cbd5e1] active:translate-y-0.5 transition cursor-pointer"
                  >
                    <RotateCcw className={`w-3.5 h-3.5 ${rebootingId === inspectNode.id ? 'animate-spin' : ''}`} />
                    <span>Reboot</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleToggleMaintenance(inspectNode)}
                    className="p-2.5 bg-amber-50 hover:bg-amber-500 text-amber-900 hover:text-slate-950 font-black rounded-xl flex items-center justify-center gap-1.5 transition cursor-pointer border-2 border-amber-300 shadow-[0_4px_0_#fcd34d] active:translate-y-0.5"
                  >
                    <Wrench className="w-3.5 h-3.5" />
                    <span>{inspectNode.status === 'Maintenance' ? 'Clear Maint' : 'Flag Maint'}</span>
                  </button>

                  
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      
    </div>
  );
};

export default LabAvailabilityView;