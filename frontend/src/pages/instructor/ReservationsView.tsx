import apiClient from '@/lib/api-client';
import React, { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import {
  Calendar as CalendarIcon, MapPin, CheckCircle2,
  Plus, Trash2, Edit3, X, ChevronLeft, ChevronRight, ChevronDown,
  Sparkles, RefreshCw, Download,
  Lock, Wrench, AlertTriangle, Eye, Bell, Send, ShieldCheck, Server
} from 'lucide-react';
import { useRealtime } from '@/hooks/useRealtime';

export type ReservationStatus =
  | 'Pending'
  | 'Approved'
  | 'In Progress'
  | 'Rejected'
  | 'Under Maintenance';

export interface ReservationItem {
  id: string;
  dbId?: string;
  title: string;
  labRoom: string;
  reservedBy: string;
  instructorEmail?: string;
  date: string;
  startTime: string;
  endTime: string;
  purpose: string;
  status: ReservationStatus;
  pcsReserved: number;
  adminNote?: string;
  createdAtMs?: number;
  postedToStudentsAt?: string;
  studentPostTitle?: string;
  studentPostPurpose?: string;
}

export interface StudentReservationBroadcast {
  id: string;
  reservationId: string;
  title: string;
  purpose: string;
  labRoom: string;
  reservedBy: string;
  date: string;
  startTime: string;
  endTime: string;
  pcsReserved: number;
  status: ReservationStatus;
  adminNote?: string;
  postedAt: string;
  postedAtMs: number;
}

export interface ReservationsViewProps {
  campusName?: string;
  onTriggerNotification?: (msg: string) => void;
}

interface DynamicLabSummary {
  id: string;
  labName: string;
  shortName: string;
  roomCode: string;
  totalPcs: number;
  availablePcs: number;
  inUsePcs: number;
  maintenancePcs: number;
  offlinePcs: number;
  labCondition: 'Ready' | 'In Session' | 'Under Maintenance' | 'Offline';
}

// Shared Sync Keys (1:1 Aligned with Admin MaintenanceView, LabAvailabilityView & StudentPortalPage)
const SHARED_RESERVATIONS_KEY = 'labtrack_reservations_shared_v4';
const SHARED_WORKSTATIONS_KEY = 'labtrack_workstations_v4';
const SHARED_MAINT_TASKS_KEY = 'labtrack_admin_maint_tasks_v4';
const DELETED_RES_IDS_KEY = 'labtrack_deleted_reservation_ids_v1';
const DELETED_MAINT_IDS_KEY = 'labtrack_deleted_maint_ids_v1';
const CROSS_NOTIF_KEY = 'labtrack_cross_notifications_v1';
const STUDENT_RES_NOTIFS_KEY = 'labtrack_student_res_notifs_v1';
const REALTIME_CHANNEL_NAME = 'labtrack_realtime_bus';
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const getTodayIsoDate = (): string => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
};

const toLocalIsoDate = (raw?: string): string => {
  const s = String(raw || '').trim();
  if (!s) return getTodayIsoDate();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const parsed = new Date(s);
  if (!isNaN(parsed.getTime())) {
    return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(
      parsed.getDate()
    ).padStart(2, '0')}`;
  }
  const isoPrefix = s.match(/^(\d{4}-\d{2}-\d{2})/);
  return isoPrefix ? isoPrefix[1] : getTodayIsoDate();
};

const formatDisplayTime = (raw?: string, fallback = '08:00 AM'): string => {
  const s = String(raw || '').trim();
  if (!s) return fallback;
  if (/^\d{1,2}:\d{2}\s*(AM|PM)$/i.test(s)) return s.toUpperCase();
  const parsed = new Date(s);
  if (!isNaN(parsed.getTime())) {
    return parsed.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
  }
  return fallback;
};

const formatReadableDate = (iso: string): string => {
  const parts = (iso || '').split('-').map(Number);
  if (parts.length !== 3 || !parts[0]) return iso;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return d.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'long',
    day: 'numeric',
    year: 'numeric'
  });
};

const parsePcNumber = (val: string): number | null => {
  const m = String(val || '').match(/\d+/);
  return m ? parseInt(m[0], 10) : null;
};

const labsMatch = (labA: string, labB: string): boolean => {
  const a = String(labA || '').split('(')[0].trim().toLowerCase();
  const b = String(labB || '').split('(')[0].trim().toLowerCase();
  if (!a || !b || a === 'all' || b === 'all' || a === 'all labs' || b === 'all labs') return true;
  return a.includes(b) || b.includes(a);
};

const doesPcMatchMaintenanceTask = (
  pcNumber: string,
  nodeLab: string,
  taskPcRange: string,
  taskLab: string
): boolean => {
  if (!labsMatch(nodeLab, taskLab)) return false;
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

const parseTimeToMinutes = (timeStr: string): number => {
  if (!timeStr) return 480;
  const clean = timeStr.trim().toUpperCase();
  const parts = clean.split(/\s+/);
  const [hStr, mStr] = (parts[0] || '08:00').split(':');
  let h = parseInt(hStr, 10);
  if (isNaN(h)) h = 8;
  const m = parseInt(mStr, 10) || 0;
  const period = parts[1] || 'AM';
  if (period === 'PM' && h !== 12) h += 12;
  if (period === 'AM' && h === 12) h = 0;
  return h * 60 + m;
};

const parseTimeTo24 = (timeStr: string): string => {
  const parts = timeStr.trim().split(/\s+/);
  const timePart = parts[0];
  const period = (parts[1] || 'AM').toUpperCase();
  const [h, m] = timePart.split(':').map(Number);
  let hour24 = isNaN(h) ? 8 : h;
  if (period === 'PM' && hour24 !== 12) hour24 += 12;
  if (period === 'AM' && hour24 === 12) hour24 = 0;
  return `${String(hour24).padStart(2, '0')}:${String(m || 0).padStart(2, '0')}:00`;
};

const normalizeReservationStatus = (raw: any): ReservationStatus => {
  const s = String(raw || 'Pending').toLowerCase();
  if (s.includes('maint')) return 'Under Maintenance';
  if (s.includes('approv') || s.includes('confirm')) return 'Approved';
  if (s.includes('prog') || s.includes('active')) return 'In Progress';
  if (s.includes('rej') || s.includes('cancel') || s.includes('declin')) return 'Rejected';
  return 'Pending';
};

const isApprovedOrActive = (status: ReservationStatus): boolean =>
  status === 'Approved' || status === 'In Progress';

const isClosedMaintStatus = (raw: any): boolean => {
  const st = String(raw || '').trim().toUpperCase();
  return st === 'COMPLETED' || st === 'CANCELLED' || st === 'CLOSED' || st === 'DONE' || st === 'RESOLVED' || st === 'DELETED';
};

const suggestNextSlotForLab = (
  labName: string,
  dateIso: string,
  existing: ReservationItem[]
): { startTime: string; endTime: string } => {
  const slots = [
    { startTime: '08:00 AM', endTime: '10:00 AM' },
    { startTime: '10:00 AM', endTime: '12:00 PM' },
    { startTime: '01:00 PM', endTime: '03:00 PM' },
    { startTime: '03:00 PM', endTime: '05:00 PM' }
  ];
  const dayRes = existing.filter(
    (r) => r.date === dateIso && r.status !== 'Rejected' && labsMatch(r.labRoom, labName)
  );
  for (const s of slots) {
    const sMin = parseTimeToMinutes(s.startTime);
    const eMin = parseTimeToMinutes(s.endTime);
    const overlaps = dayRes.some((r) => {
      const rS = parseTimeToMinutes(r.startTime);
      const rE = parseTimeToMinutes(r.endTime);
      return sMin < rE && eMin > rS;
    });
    if (!overlaps) return s;
  }
  return slots[0];
};

const broadcastRealtimeEvent = (type: string, payload?: any) => {
  const msg = { type, payload, _localSource: 'instructor_reservations', ts: Date.now() };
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

const pushCrossRoleNotification = (entry: {
  targetRole: 'ADMIN' | 'INSTRUCTOR' | 'STUDENT';
  targetTab?: string;
  title: string;
  message: string;
  lab: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL' | 'SUCCESS';
  reservationId?: string;
  reservationDetail?: StudentReservationBroadcast;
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
    window.dispatchEvent(new CustomEvent('labtrack:notifications-updated', { detail: nextItem }));
  } catch {}
};

const readStudentPostMap = (): Map<string, StudentReservationBroadcast> => {
  const map = new Map<string, StudentReservationBroadcast>();
  try {
    const raw = JSON.parse(localStorage.getItem(STUDENT_RES_NOTIFS_KEY) || '[]');
    if (Array.isArray(raw)) {
      raw.forEach((item: StudentReservationBroadcast) => {
        if (item?.reservationId) {
          map.set(String(item.reservationId).toLowerCase(), item);
        }
      });
    }
  } catch {}
  return map;
};

// Dedicated Real-Time Broadcast to ALL Scanned Student PCs (Uses ONLY the 2 Approved Student Post fields)
const publishReservationToStudentPortals = (
  res: ReservationItem,
  postTitle: string,
  postPurpose: string
) => {
  const nowMs = Date.now();
  const postedAt = new Date(nowMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const record: StudentReservationBroadcast = {
    id: `SRES-${res.id}`,
    reservationId: res.id,
    title: postTitle,
    purpose: postPurpose,
    labRoom: res.labRoom,
    reservedBy: res.reservedBy,
    date: res.date,
    startTime: res.startTime,
    endTime: res.endTime,
    pcsReserved: res.pcsReserved,
    status: res.status,
    postedAt,
    postedAtMs: nowMs
  };

  try {
    const raw = JSON.parse(localStorage.getItem(STUDENT_RES_NOTIFS_KEY) || '[]');
    const list: StudentReservationBroadcast[] = Array.isArray(raw) ? raw : [];
    const filtered = list.filter(
      (x) =>
        String(x?.reservationId || '').toLowerCase() !== res.id.toLowerCase() &&
        (!res.dbId || String(x?.reservationId || '').toLowerCase() !== res.dbId.toLowerCase())
    );
    localStorage.setItem(STUDENT_RES_NOTIFS_KEY, JSON.stringify([record, ...filtered].slice(0, 50)));
  } catch {}

  pushCrossRoleNotification({
    targetRole: 'STUDENT',
    title: postTitle,
    message: postPurpose,
    lab: res.labRoom,
    severity: 'SUCCESS',
    reservationId: res.id,
    reservationDetail: record
  });

  broadcastRealtimeEvent('STUDENT_RESERVATION_POSTED', record);

  apiClient
    .post('/api/v1/notifications', {
      title: `Lab Schedule: ${postTitle}`,
      message: `${postPurpose} | Lab: ${res.labRoom} | Reserved By: ${res.reservedBy} | Schedule: ${res.date} ${res.startTime} - ${res.endTime} | PCs Reserved: ${res.pcsReserved}`,
      severity: 'INFO',
      category: 'reservation_activity',
      targetRole: 'STUDENT',
      labName: res.labRoom
    })
    .catch(() => {});

  return record;
};

const getDeletedReservationIds = (): Set<string> => {
  try {
    const saved = JSON.parse(localStorage.getItem(DELETED_RES_IDS_KEY) || '[]');
    return new Set(Array.isArray(saved) ? saved.map((x: any) => String(x).toLowerCase()) : []);
  } catch {
    return new Set();
  }
};

const getDeletedMaintIds = (): Set<string> => {
  try {
    const saved = JSON.parse(localStorage.getItem(DELETED_MAINT_IDS_KEY) || '[]');
    return new Set(Array.isArray(saved) ? saved.map((x: any) => String(x).toLowerCase()) : []);
  } catch {
    return new Set();
  }
};

const sortReservationsDeterministic = (list: ReservationItem[]): ReservationItem[] =>
  [...list].sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    const tDiff = parseTimeToMinutes(a.startTime) - parseTimeToMinutes(b.startTime);
    if (tDiff !== 0) return tDiff;
    return String(a.id).localeCompare(String(b.id));
  });

// ============================================================================
// DUAL LABORATORY ROOM COMBOBOX (TYPE CUSTOM ROOM OR SELECT LIVE ADMIN LAB)
// ============================================================================
const DualLabRoomPicker: React.FC<{
  value: string;
  onChange: (val: string, matchedLab?: DynamicLabSummary) => void;
  labs: DynamicLabSummary[];
  placeholder?: string;
}> = ({ value, onChange, labs, placeholder = 'Type or choose a laboratory room...' }) => {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const filteredLabs = useMemo(() => {
    const q = value.trim().toLowerCase();
    if (!q) return labs;
    const exactExists = labs.some((l) => l.labName.toLowerCase() === q);
    if (exactExists) return labs;
    return labs.filter(
      (l) =>
        l.labName.toLowerCase().includes(q) ||
        l.shortName.toLowerCase().includes(q) ||
        l.roomCode.toLowerCase().includes(q)
    );
  }, [labs, value]);

  const isCustomTyped =
    value.trim().length > 0 &&
    !labs.some((l) => l.labName.toLowerCase() === value.trim().toLowerCase());

  return (
    <div className="relative" ref={containerRef}>
      <div className="relative">
        <MapPin className="w-3.5 h-3.5 text-blue-600 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={value}
          onFocus={() => setIsOpen(true)}
          onChange={(e) => {
            const nextVal = e.target.value;
            const exact = labs.find((l) => l.labName.toLowerCase() === nextVal.trim().toLowerCase());
            onChange(nextVal, exact);
            setIsOpen(true);
          }}
          placeholder={placeholder}
          className="w-full bg-slate-50 pl-8 pr-9 py-2.5 rounded-xl border-2 border-slate-300 text-slate-900 font-bold text-xs focus:border-blue-600 focus:bg-white outline-none transition"
          required
        />
        <button
          type="button"
          onClick={() => setIsOpen((prev) => !prev)}
          title="Toggle laboratory options"
          className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-lg text-slate-500 hover:text-blue-600 hover:bg-blue-50 cursor-pointer transition"
        >
          <ChevronDown className={`w-4 h-4 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
        </button>
      </div>

      {isOpen && (
        <div className="absolute left-0 right-0 top-full mt-1.5 z-40 bg-white rounded-2xl border-2 border-blue-400 shadow-[0_12px_28px_rgba(15,23,42,0.22)] max-h-52 overflow-y-auto divide-y divide-slate-100">
          <div className="px-3 py-1.5 bg-slate-50 text-[9.5px] font-mono font-black text-slate-500 uppercase flex items-center justify-between">
            <span>Select Admin Lab or Type Custom</span>
            <span className="text-blue-600">{labs.length} Synced</span>
          </div>

          {filteredLabs.map((lab) => {
            const isSelected = value.trim().toLowerCase() === lab.labName.toLowerCase();
            return (
              <button
                key={lab.id}
                type="button"
                onClick={() => {
                  onChange(lab.labName, lab);
                  setIsOpen(false);
                }}
                className={`w-full text-left px-3 py-2.5 flex items-center justify-between gap-2 transition cursor-pointer ${
                  isSelected ? 'bg-blue-50 text-blue-950' : 'hover:bg-slate-50 text-slate-800'
                }`}
              >
                <div className="min-w-0">
                  <p className="text-xs font-black truncate">{lab.labName}</p>
                  <span className="text-[10px] font-mono text-slate-500">
                    {lab.availablePcs}/{lab.totalPcs} PCs Free
                    {lab.inUsePcs > 0 ? ` • ${lab.inUsePcs} In Use` : ''}
                    {lab.maintenancePcs > 0 ? ` • ${lab.maintenancePcs} Maint` : ''}
                  </span>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-full text-[9px] font-mono font-black shrink-0 ${
                    lab.labCondition === 'Under Maintenance'
                      ? 'bg-amber-100 text-amber-800 border border-amber-300'
                      : lab.labCondition === 'Offline'
                      ? 'bg-rose-100 text-rose-700 border border-rose-300'
                      : lab.labCondition === 'In Session'
                      ? 'bg-sky-100 text-sky-800 border border-sky-300'
                      : 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                  }`}
                >
                  {lab.labCondition}
                </span>
              </button>
            );
          })}

          {isCustomTyped && (
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="w-full text-left px-3 py-2.5 bg-blue-50/60 hover:bg-blue-100/70 text-blue-900 flex items-center justify-between gap-2 cursor-pointer transition"
            >
              <div className="min-w-0">
                <span className="text-[9.5px] font-mono font-black uppercase text-blue-600 block">
                  Custom Laboratory Room
                </span>
                <span className="text-xs font-black truncate block">Use &ldquo;{value.trim()}&rdquo;</span>
              </div>
              <span className="px-2 py-0.5 rounded-md bg-blue-600 text-white font-mono text-[9px] font-black shrink-0">
                CUSTOM
              </span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};

// ============================================================================
// ISOMETRIC INSTRUCTOR SCHEDULER RIG
// ============================================================================
const IsometricReservationRig: React.FC<{ activeCount: number }> = ({ activeCount }) => (
  <div className="w-20 h-16 shrink-0 relative flex items-center justify-center">
    <div
      className="absolute inset-1 rounded-full blur-lg opacity-45 pointer-events-none res-glow-breathe"
      style={{ background: 'radial-gradient(circle, #38bdf8 0%, transparent 72%)' }}
    />
    <svg
      viewBox="0 0 140 118"
      className="w-full h-full res-rig-float drop-shadow-[0_10px_14px_rgba(15,23,42,0.6)] relative z-10"
    >
      <defs>
        <linearGradient id="blueResCoreGrad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#60a5fa" stopOpacity="0.98" />
          <stop offset="55%" stopColor="#2563eb" stopOpacity="0.94" />
          <stop offset="100%" stopColor="#0f172a" stopOpacity="0.98" />
        </linearGradient>
      </defs>
      <polygon points="70,106 8,82 70,56 132,82" fill="#1e293b" stroke="#60a5fa" strokeWidth="1.7" />
      <polygon points="8,82 70,106 70,115 8,90" fill="#0f172a" />
      <polygon points="132,82 70,106 70,115 132,90" fill="#020617" />
      <polyline
        points="40,82 70,94 104,78"
        fill="none"
        stroke="#38bdf8"
        strokeWidth="1.6"
        strokeDasharray="4 3"
        className="res-circuit-flow"
      />
      <g>
        <polygon points="96,18 116,10 131,16 111,24" fill="#334155" stroke="#93c5fd" strokeWidth="0.9" />
        <polygon points="96,18 111,24 111,75 96,69" fill="#0f172a" stroke="#60a5fa" strokeWidth="1.3" />
        <polygon points="111,24 131,16 131,67 111,75" fill="#1e293b" stroke="#3b82f6" strokeWidth="1.1" />
        <line x1="121" y1="24" x2="121" y2="65" stroke="#60a5fa" strokeWidth="2.4" strokeLinecap="round" />
        <circle cx="121" cy="21" r="2.1" fill="#ffffff" />
      </g>
      <g>
        <polygon points="50,79 68,72 78,76 60,83" fill="#475569" />
        <polygon points="58,58 65,56 65,77 58,79" fill="#334155" />
        <polygon points="20,20 84,6 89,9 25,23" fill="#64748b" />
        <polygon points="84,6 89,9 89,53 84,50" fill="#1e293b" />
        <polygon points="20,20 84,6 84,51 20,65" fill="#0f172a" stroke="#bfdbfe" strokeWidth="1.5" />
        <polygon points="23,23 81,10 81,48 23,61" fill="url(#blueResCoreGrad)" />
        <line x1="28" y1="28" x2="54" y2="22" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" />
        <line x1="28" y1="34" x2="70" y2="25" stroke="#dbeafe" strokeWidth="1.6" strokeOpacity="0.9" strokeLinecap="round" />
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
          {activeCount} SCHED
        </text>
      </g>
      <polygon points="30,83 74,68 82,73 38,88" fill="#0f172a" stroke="#60a5fa" strokeWidth="1.1" />
    </svg>
  </div>
);

export const ReservationsView: React.FC<ReservationsViewProps> = ({
  campusName = 'JRMSU Dapitan Main Campus',
  onTriggerNotification
}) => {
  const activeCampus = campusName || 'JRMSU Dapitan Main Campus';

  const currentInstructor = useMemo(() => {
    try {
      const raw = sessionStorage.getItem('labtrack_user');
      if (raw) {
        const u = JSON.parse(raw);
        const full = `${u.firstName || ''} ${u.lastName || ''}`.trim();
        return {
          name: String(u.fullName || full || u.name || u.email || 'Faculty Instructor').trim(),
          email: String(u.email || 'instructor@jrmsu.edu.ph').trim().toLowerCase()
        };
      }
    } catch {}
    return { name: 'Faculty Instructor', email: 'instructor@jrmsu.edu.ph' };
  }, []);

  // Calendar & Filter States
  const [calendarRefDate, setCalendarRefDate] = useState<Date>(() => new Date());
  const [selectedDate, setSelectedDate] = useState<string>(() => getTodayIsoDate());
  const [statusQuickFilter, setStatusQuickFilter] = useState<'All' | ReservationStatus>('All');

  // Live Sync Feedback
  const [liveToast, setLiveToast] = useState<string | null>(null);
  const [adminUpdateBanner, setAdminUpdateBanner] = useState<string | null>(null);
  const [isLoadingData, setIsLoadingData] = useState<boolean>(false);
  const [lastSyncedTime, setLastSyncedTime] = useState<string>(
    new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  );

  // Modals
  const [isAddModalOpen, setIsAddModalOpen] = useState<boolean>(false);
  const [inspectLabDetail, setInspectLabDetail] = useState<DynamicLabSummary | null>(null);
  const [inspectReservation, setInspectReservation] = useState<ReservationItem | null>(null);
  const [readOnlyScheduleItem, setReadOnlyScheduleItem] = useState<ReservationItem | null>(null);
  const [isEditing, setIsEditing] = useState<boolean>(false);
  const [approvedTitleDraft, setApprovedTitleDraft] = useState<string>('');
  const [approvedPurposeDraft, setApprovedPurposeDraft] = useState<string>('');
  const [reservationToDelete, setReservationToDelete] = useState<ReservationItem | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Form States (New Reservation Modal)
  const [newTitle, setNewTitle] = useState<string>('');
  const [newLabRoom, setNewLabRoom] = useState<string>('');
  const [newDate, setNewDate] = useState<string>(getTodayIsoDate());
  const [newStartTime, setNewStartTime] = useState<string>('08:00 AM');
  const [newEndTime, setNewEndTime] = useState<string>('10:00 AM');
  const [newPurpose, setNewPurpose] = useState<string>('');
  const [newPcsReserved, setNewPcsReserved] = useState<number>(6);

  // Live Admin-Synced Data States (PostgreSQL Authoritative + Zero-Flicker Diffing)
  const [apiLabs, setApiLabs] = useState<any[]>([]);
  const [activeQrPcs, setActiveQrPcs] = useState<Set<string>>(() => new Set());
  const [adminWorkstations, setAdminWorkstations] = useState<any[]>(() => {
    try {
      const saved = localStorage.getItem(SHARED_WORKSTATIONS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  });

  const [adminMaintTasks, setAdminMaintTasks] = useState<any[]>(() => {
    try {
      const deletedMaintIds = getDeletedMaintIds();
      const saved = localStorage.getItem(SHARED_MAINT_TASKS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed.filter(
            (t: any) =>
              t &&
              !isClosedMaintStatus(t.status) &&
              !deletedMaintIds.has(String(t.id || '').toLowerCase())
          );
        }
      }
    } catch {}
    return [];
  });

  const [reservations, setReservations] = useState<ReservationItem[]>(() => {
    try {
      const deletedIds = getDeletedReservationIds();
      const studentPostMap = readStudentPostMap();
      const saved =
        localStorage.getItem(SHARED_RESERVATIONS_KEY) ||
        localStorage.getItem('labtrack_reservations_v3');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return sortReservationsDeterministic(
            parsed
              .filter(
                (r: any) =>
                  r &&
                  !deletedIds.has(String(r.id || '').toLowerCase()) &&
                  (!r.dbId || !deletedIds.has(String(r.dbId).toLowerCase()))
              )
              .map((r: any) => {
                const post =
                  studentPostMap.get(String(r.id || '').toLowerCase()) ||
                  (r.dbId ? studentPostMap.get(String(r.dbId).toLowerCase()) : undefined);
                return {
                  ...r,
                  date: toLocalIsoDate(r.date || r.startTime || r.startTimeUtc),
                  startTime: formatDisplayTime(r.startTime || r.startTimeUtc, '08:00 AM'),
                  endTime: formatDisplayTime(r.endTime || r.endTimeUtc, '10:00 AM'),
                  status: normalizeReservationStatus(r.status),
                  studentPostTitle: post?.title || r.studentPostTitle,
                  studentPostPurpose: post?.purpose || r.studentPostPurpose,
                  postedToStudentsAt: post?.postedAt || r.postedToStudentsAt
                };
              })
          );
        }
      }
    } catch {}
    return [];
  });

  // Diff-check & concurrency refs — prevents any flicker / twitching on unchanged polls
  const prevStatusMapRef = useRef<Record<string, ReservationStatus>>({});
  const fetchSeqRef = useRef<number>(0);
  const isFetchingRef = useRef<boolean>(false);
  const pendingRefetchRef = useRef<boolean>(false);
  const sigRef = useRef({
    labs: '',
    qr: '',
    ws: '',
    maint: '',
    resv: ''
  });

  const triggerToast = useCallback(
    (msg: string) => {
      setLiveToast(msg);
      setTimeout(() => setLiveToast(null), 3800);
      if (onTriggerNotification) onTriggerNotification(msg);
    },
    [onTriggerNotification]
  );

  const saveReservationsShared = useCallback((next: ReservationItem[], emitBus = true) => {
    try {
      localStorage.setItem(SHARED_RESERVATIONS_KEY, JSON.stringify(next));
      localStorage.setItem('labtrack_reservations_v3', JSON.stringify(next));
    } catch {}
    if (emitBus) {
      broadcastRealtimeEvent('RESERVATIONS_UPDATED', { count: next.length });
    }
  }, []);

  // Opens modal with CLEAN EMPTY inputs for the 2 Approved Student Post fields (never repeats reservation text)
  const openReservationModal = useCallback((res: ReservationItem, editMode = false) => {
    setInspectReservation(res);
    setApprovedTitleDraft('');
    setApprovedPurposeDraft('');
    setIsEditing(editMode);
  }, []);

  const detectStatusUpdates = useCallback(
    (nextList: ReservationItem[], announce: boolean) => {
      const prevKeys = Object.keys(prevStatusMapRef.current);
      if (announce && prevKeys.length > 0) {
        for (const item of nextList) {
          const oldSt = prevStatusMapRef.current[item.id];
          if (oldSt && oldSt !== item.status) {
            const msg = `Admin updated "${item.title}" (${item.labRoom.split('(')[0].trim()}) -> ${item.status.toUpperCase()}${
              item.adminNote ? ` (${item.adminNote})` : ''
            }`;
            setAdminUpdateBanner(msg);
            triggerToast(msg);
            setTimeout(() => setAdminUpdateBanner(null), 7000);
          }
        }
      }
      const nextMap: Record<string, ReservationStatus> = {};
      nextList.forEach((r) => {
        nextMap[r.id] = r.status;
      });
      prevStatusMapRef.current = nextMap;
    },
    [triggerToast]
  );

  // Instant cross-tab reconciliation on storage / broadcast events
  const reconcileFromStorageEvent = useCallback(
    (key: string | null) => {
      if (!key || key === SHARED_WORKSTATIONS_KEY) {
        try {
          const rawWs = localStorage.getItem(SHARED_WORKSTATIONS_KEY);
          if (rawWs) {
            const parsedWs = JSON.parse(rawWs);
            if (Array.isArray(parsedWs)) {
              const sig = JSON.stringify(parsedWs);
              if (sig !== sigRef.current.ws) {
                sigRef.current.ws = sig;
                setAdminWorkstations(parsedWs);
              }
            }
          }
        } catch {}
      }

      if (!key || key === SHARED_MAINT_TASKS_KEY || key === DELETED_MAINT_IDS_KEY) {
        try {
          const deletedMaintIds = getDeletedMaintIds();
          const rawMaint = localStorage.getItem(SHARED_MAINT_TASKS_KEY);
          if (rawMaint) {
            const parsedMaint = JSON.parse(rawMaint);
            if (Array.isArray(parsedMaint)) {
              const cleanedMaint = parsedMaint
                .filter(
                  (t: any) =>
                    t &&
                    !isClosedMaintStatus(t.status) &&
                    !deletedMaintIds.has(String(t.id || '').toLowerCase())
                )
                .map((t: any) => ({
                  ...t,
                  scheduledDate: toLocalIsoDate(
                    t.scheduledDate || t.scheduledDateUtc || t.maintenanceDate || t.date
                  )
                }));
              const sig = JSON.stringify(cleanedMaint);
              if (sig !== sigRef.current.maint) {
                sigRef.current.maint = sig;
                setAdminMaintTasks(cleanedMaint);
              }
            }
          }
        } catch {}
      }

      if (!key || key === SHARED_RESERVATIONS_KEY || key === DELETED_RES_IDS_KEY || key === STUDENT_RES_NOTIFS_KEY) {
        try {
          const deletedIds = getDeletedReservationIds();
          const studentPostMap = readStudentPostMap();
          const rawRes = localStorage.getItem(SHARED_RESERVATIONS_KEY);
          if (rawRes) {
            const parsedRes = JSON.parse(rawRes);
            if (Array.isArray(parsedRes)) {
              const cleaned = sortReservationsDeterministic(
                parsedRes
                  .filter(
                    (r: any) =>
                      r &&
                      !deletedIds.has(String(r.id || '').toLowerCase()) &&
                      (!r.dbId || !deletedIds.has(String(r.dbId).toLowerCase()))
                  )
                  .map((r: any) => {
                    const post =
                      studentPostMap.get(String(r.id || '').toLowerCase()) ||
                      (r.dbId ? studentPostMap.get(String(r.dbId).toLowerCase()) : undefined);
                    return {
                      ...r,
                      date: toLocalIsoDate(r.date || r.startTime || r.startTimeUtc),
                      startTime: formatDisplayTime(r.startTime || r.startTimeUtc, '08:00 AM'),
                      endTime: formatDisplayTime(r.endTime || r.endTimeUtc, '10:00 AM'),
                      status: normalizeReservationStatus(r.status),
                      studentPostTitle: post?.title || r.studentPostTitle,
                      studentPostPurpose: post?.purpose || r.studentPostPurpose,
                      postedToStudentsAt: post?.postedAt || r.postedToStudentsAt
                    };
                  })
              );
              const sig = JSON.stringify(cleaned);
              if (sig !== sigRef.current.resv) {
                sigRef.current.resv = sig;
                detectStatusUpdates(cleaned, true);
                setReservations(cleaned);
              }
            }
          }
        } catch {}
      }
    },
    [detectStatusUpdates]
  );

  // Full 5-Endpoint PostgreSQL Live Sync — Atomic & Diff-Checked (NEVER overwrites student post fields)
  const fetchAllData = useCallback(
    async (showSpin = false, announceChanges = true) => {
      if (isFetchingRef.current && !showSpin) {
        pendingRefetchRef.current = true;
        return;
      }
      isFetchingRef.current = true;
      const mySeq = ++fetchSeqRef.current;

      if (showSpin) setIsLoadingData(true);
      try {
        const bust = Date.now();
        const [labsRes, wsRes, activeQrRes, maintRes, resvRes] = await Promise.allSettled([
          apiClient.get(`/api/v1/laboratories?_t=${bust}`),
          apiClient.get(`/api/v1/workstations?_t=${bust}`),
          apiClient.get(`/api/v1/pc-usage/active?pageNumber=1&pageSize=100&_t=${bust}`),
          apiClient.get(`/api/v1/maintenance/records?_t=${bust}`),
          apiClient.get(`/api/v1/reservations?pageNumber=1&pageSize=100&_t=${bust}`)
        ]);

        if (mySeq !== fetchSeqRef.current) return;

        const unwrap = (settled: PromiseSettledResult<any>): any[] => {
          if (settled.status !== 'fulfilled') return [];
          const d =
            settled.value?.data?.data?.items ??
            settled.value?.data?.data ??
            settled.value?.data?.items ??
            settled.value?.data ??
            [];
          return Array.isArray(d) ? d : [];
        };

        const dbLabs = unwrap(labsRes);
        const dbWs = unwrap(wsRes);
        const dbActiveQr = unwrap(activeQrRes);
        const dbMaint = unwrap(maintRes);
        const dbResv = unwrap(resvRes);

        let anyChanged = false;

        if (labsRes.status === 'fulfilled') {
          const labsSig = JSON.stringify(dbLabs);
          if (labsSig !== sigRef.current.labs) {
            sigRef.current.labs = labsSig;
            setApiLabs(dbLabs);
            anyChanged = true;
          }
        }

        const labById = new Map<string, any>();
        dbLabs.forEach((l: any) => {
          if (l?.id) labById.set(String(l.id).toLowerCase(), l);
        });

        const qrCodesSorted: string[] = [];
        const qrSet = new Set<string>();
        dbActiveQr.forEach((s: any) => {
          const code = String(s?.workstationCode || s?.workstationName || s?.pcNumber || '').trim().toUpperCase();
          if (code && !qrSet.has(code)) {
            qrSet.add(code);
            qrCodesSorted.push(code);
          }
        });
        qrCodesSorted.sort();
        const qrSig = qrCodesSorted.join(',');
        if (qrSig !== sigRef.current.qr) {
          sigRef.current.qr = qrSig;
          setActiveQrPcs(qrSet);
          anyChanged = true;
        }

        if (wsRes.status === 'fulfilled') {
          const normalizedWs = dbWs.map((ws: any, idx: number) => {
            const matchedLab = ws?.laboratoryId ? labById.get(String(ws.laboratoryId).toLowerCase()) : null;
            const labDisplay = matchedLab
              ? (() => {
                  const n = String(matchedLab.labName || matchedLab.name || 'Lab').trim();
                  const rm = String(matchedLab.roomNumber || '').trim().toUpperCase();
                  return rm && !n.toLowerCase().includes(rm.toLowerCase()) ? `${n} (${rm})` : n;
                })()
              : String(ws?.laboratoryName || ws?.labName || ws?.labRoom || 'ComLab 1');

            const pcCode = String(ws?.workstationCode || ws?.code || ws?.pcNumber || ws?.name || `PC-${idx + 1}`)
              .trim()
              .toUpperCase();
            const rawSt = String(ws?.status || 'Available').toUpperCase();
            let status = 'Available';
            if (rawSt.includes('OFFLINE') || rawSt.includes('OUT_OF_ORDER') || rawSt.includes('BROKEN')) status = 'Offline';
            else if (rawSt.includes('MAINT') || rawSt.includes('PROGRESS') || rawSt.includes('REPAIR')) status = 'Maintenance';
            else if (qrSet.has(pcCode) || rawSt.includes('USE') || rawSt.includes('OCCUP')) status = 'In Use';

            return {
              id: String(ws?.id || `ws-${idx}`),
              pcNumber: pcCode,
              labRoom: labDisplay,
              status,
              availabilityStatus: status
            };
          });

          const wsSig = JSON.stringify(normalizedWs);
          if (wsSig !== sigRef.current.ws) {
            sigRef.current.ws = wsSig;
            setAdminWorkstations(normalizedWs);
            anyChanged = true;
          }
        }

        // AUTHORITATIVE MAINTENANCE SYNC
        if (maintRes.status === 'fulfilled') {
          const deletedMaintIds = getDeletedMaintIds();
          const closedOrDeletedDbIds = new Set<string>(deletedMaintIds);
          const activeApiMaint: any[] = [];

          dbMaint.forEach((m: any, idx: number) => {
            if (!m) return;
            const mid = String(m.id || '').trim();
            if (
              m.isDeleted ||
              m.deletedAtUtc ||
              isClosedMaintStatus(m.status) ||
              (mid && deletedMaintIds.has(mid.toLowerCase()))
            ) {
              if (mid) closedOrDeletedDbIds.add(mid.toLowerCase());
              return;
            }
            const rawLab = String(m.lab || m.laboratoryName || m.workstationCodes || 'All Labs');
            const parts = rawLab.includes('|')
              ? rawLab.split('|').map((s: string) => s.trim())
              : [rawLab, m.pcRange || 'ALL'];
            const titleText = String(m.title || m.description || 'Scheduled Maintenance').trim();
            const schedDate = toLocalIsoDate(
              m.scheduledDate || m.scheduledDateUtc || m.maintenanceDate || m.startDate || m.date || m.createdAtUtc
            );
            activeApiMaint.push({
              id: mid || `MNT-${idx}-${parts[0]}-${schedDate}`,
              title: titleText,
              lab: parts[0] || 'All Labs',
              pcRange: m.pcRange || parts[1] || 'ALL',
              scheduledDate: schedDate,
              status: String(m.status || 'IN_PROGRESS').toUpperCase()
            });
          });

          const mergedMaintMap = new Map<string, any>();
          activeApiMaint.forEach((am) => {
            mergedMaintMap.set(String(am.id).toLowerCase(), am);
          });

          try {
            const rawLocal = JSON.parse(localStorage.getItem(SHARED_MAINT_TASKS_KEY) || '[]');
            if (Array.isArray(rawLocal)) {
              rawLocal.forEach((lm: any) => {
                if (!lm || isClosedMaintStatus(lm.status)) return;
                const lid = String(lm.id || '').trim();
                if (!lid || UUID_REGEX.test(lid)) return;
                if (closedOrDeletedDbIds.has(lid.toLowerCase())) return;
                if (!mergedMaintMap.has(lid.toLowerCase())) {
                  mergedMaintMap.set(lid.toLowerCase(), {
                    ...lm,
                    scheduledDate: toLocalIsoDate(
                      lm.scheduledDate || lm.scheduledDateUtc || lm.maintenanceDate || lm.date
                    )
                  });
                }
              });
            }
          } catch {}

          const nextMaintList = Array.from(mergedMaintMap.values()).sort((a, b) =>
            String(a.id).localeCompare(String(b.id))
          );
          const maintSig = JSON.stringify(nextMaintList);
          if (maintSig !== sigRef.current.maint) {
            sigRef.current.maint = maintSig;
            setAdminMaintTasks(nextMaintList);
            anyChanged = true;
          }
        }

        // AUTHORITATIVE RESERVATIONS SYNC (Preserves dedicated studentPost fields permanently!)
        const deletedIds = getDeletedReservationIds();
        const studentPostMap = readStudentPostMap();
        const sharedById = new Map<string, ReservationItem>();
        try {
          const rawShared = JSON.parse(localStorage.getItem(SHARED_RESERVATIONS_KEY) || '[]');
          if (Array.isArray(rawShared)) {
            rawShared.forEach((sr: any) => {
              if (!sr || !sr.id) return;
              const sid = String(sr.id).toLowerCase();
              if (deletedIds.has(sid) || (sr.dbId && deletedIds.has(String(sr.dbId).toLowerCase()))) return;
              sharedById.set(sid, {
                ...sr,
                date: toLocalIsoDate(sr.date || sr.startTime || sr.startTimeUtc),
                startTime: formatDisplayTime(sr.startTime || sr.startTimeUtc, '08:00 AM'),
                endTime: formatDisplayTime(sr.endTime || sr.endTimeUtc, '10:00 AM'),
                status: normalizeReservationStatus(sr.status)
              });
            });
          }
        } catch {}

        if (resvRes.status === 'fulfilled') {
          const activeDbIds = new Set<string>();
          const mappedFromApi: ReservationItem[] = dbResv
            .filter(
              (r: any) =>
                r &&
                !r.isDeleted &&
                !r.deletedAtUtc &&
                !deletedIds.has(String(r.id || '').toLowerCase())
            )
            .map((r: any, idx: number) => {
              const idStr = r.id ? String(r.id) : `RES-API-${100 + idx}`;
              if (r.id) activeDbIds.add(String(r.id).toLowerCase());

              const purposeRaw = String(r.purpose || '');
              const titleGuess =
                r.title ||
                (purposeRaw.includes(' - ') ? purposeRaw.split(' - ')[0] : purposeRaw) ||
                'Laboratory Class Session';

              const matchedLab = r?.laboratoryId || r?.labId
                ? labById.get(String(r.laboratoryId || r.labId).toLowerCase())
                : null;
              const labRoomDisplay =
                r.labRoom ||
                r.laboratoryName ||
                r.labName ||
                (matchedLab ? String(matchedLab.labName || matchedLab.name) : 'ComLab 1');

              const startRaw = r.startTime || r.startTimeUtc;
              const endRaw = r.endTime || r.endTimeUtc;

              return {
                id: idStr,
                dbId: r.id ? String(r.id) : undefined,
                title: titleGuess,
                labRoom: labRoomDisplay,
                reservedBy: r.reservedBy || r.instructorName || r.requestedByName || currentInstructor.name,
                date: toLocalIsoDate(r.date || startRaw),
                startTime: formatDisplayTime(startRaw, '08:00 AM'),
                endTime: formatDisplayTime(endRaw, '10:00 AM'),
                purpose: purposeRaw || 'Scheduled laboratory class session.',
                status: normalizeReservationStatus(r.status),
                pcsReserved: Number(r.pcsReserved) || 6,
                adminNote: r.remarks || r.adminNote || r.rejectionReason || undefined
              };
            });

          setReservations((prev) => {
            const byId = new Map<string, ReservationItem>();
            const byDbId = new Map<string, string>();

            const combinedSeed = [...prev];
            sharedById.forEach((sItem) => {
              const idx = combinedSeed.findIndex(
                (p) =>
                  p.id.toLowerCase() === sItem.id.toLowerCase() ||
                  (sItem.dbId && p.dbId && p.dbId.toLowerCase() === sItem.dbId.toLowerCase())
              );
              if (idx >= 0) {
                const cur = combinedSeed[idx];
                combinedSeed[idx] = {
                  ...cur,
                  ...sItem,
                  status: sItem.status !== 'Pending' ? sItem.status : cur.status,
                  adminNote: sItem.adminNote || cur.adminNote,
                  studentPostTitle: cur.studentPostTitle || sItem.studentPostTitle,
                  studentPostPurpose: cur.studentPostPurpose || sItem.studentPostPurpose,
                  postedToStudentsAt: cur.postedToStudentsAt || sItem.postedToStudentsAt
                };
              } else {
                combinedSeed.push(sItem);
              }
            });

            combinedSeed.forEach((p) => {
              if (
                deletedIds.has(String(p.id).toLowerCase()) ||
                (p.dbId && deletedIds.has(String(p.dbId).toLowerCase()))
              ) {
                return;
              }
              const knownDbId = p.dbId || (UUID_REGEX.test(p.id) ? p.id : null);
              if (knownDbId && !activeDbIds.has(knownDbId.toLowerCase())) return;
              byId.set(p.id, p);
              if (p.dbId) byDbId.set(p.dbId.toLowerCase(), p.id);
            });

            mappedFromApi.forEach((apiItem) => {
              const existingKey = byId.has(apiItem.id)
                ? apiItem.id
                : apiItem.dbId && byDbId.has(apiItem.dbId.toLowerCase())
                ? byDbId.get(apiItem.dbId.toLowerCase())!
                : null;

              if (existingKey) {
                const old = byId.get(existingKey)!;
                const resolvedStatus =
                  apiItem.status !== 'Pending' ? apiItem.status : old.status;
                byId.set(existingKey, {
                  ...old,
                  dbId: apiItem.dbId || old.dbId,
                  title: old.title || apiItem.title,
                  labRoom: apiItem.labRoom || old.labRoom,
                  purpose: old.purpose || apiItem.purpose,
                  pcsReserved: apiItem.pcsReserved || old.pcsReserved,
                  status: resolvedStatus,
                  adminNote: apiItem.adminNote !== undefined ? apiItem.adminNote : old.adminNote,
                  date: apiItem.date || old.date,
                  startTime: apiItem.startTime || old.startTime,
                  endTime: apiItem.endTime || old.endTime
                });
              } else {
                byId.set(apiItem.id, apiItem);
              }
            });

            const merged = sortReservationsDeterministic(
              Array.from(byId.values()).map((item) => {
                const post =
                  studentPostMap.get(String(item.id).toLowerCase()) ||
                  (item.dbId ? studentPostMap.get(String(item.dbId).toLowerCase()) : undefined);
                if (!post) return item;
                return {
                  ...item,
                  studentPostTitle: post.title,
                  studentPostPurpose: post.purpose,
                  postedToStudentsAt: post.postedAt
                };
              })
            );

            const nextSig = JSON.stringify(merged);
            if (nextSig === sigRef.current.resv) {
              return prev;
            }

            sigRef.current.resv = nextSig;
            anyChanged = true;
            detectStatusUpdates(merged, announceChanges);
            saveReservationsShared(merged, false);
            return merged;
          });
        }

        if (anyChanged || showSpin) {
          setLastSyncedTime(
            new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
          );
        }
      } catch {
      } finally {
        isFetchingRef.current = false;
        if (showSpin) setIsLoadingData(false);
        if (pendingRefetchRef.current) {
          pendingRefetchRef.current = false;
          void fetchAllData(false, true);
        }
      }
    },
    [currentInstructor.name, detectStatusUpdates, saveReservationsShared]
  );

  // Memoized SignalR callback
  const handleSignalRPush = useCallback(() => {
    void fetchAllData(false, true);
  }, [fetchAllData]);

  useRealtime(handleSignalRPush);

  // Live-sync open Reservation Details modal when Admin changes status/notes (keeps user's typed drafts untouched!)
  useEffect(() => {
    if (!inspectReservation) return;
    const latest = reservations.find(
      (r) =>
        r.id === inspectReservation.id ||
        (inspectReservation.dbId && r.dbId === inspectReservation.dbId)
    );
    if (!latest) return;

    if (
      latest.status !== inspectReservation.status ||
      latest.adminNote !== inspectReservation.adminNote ||
      (!isEditing && JSON.stringify(latest) !== JSON.stringify(inspectReservation))
    ) {
      setInspectReservation(latest);
    }
  }, [reservations, inspectReservation, isEditing]);

  // Live-sync open Read-Only Schedule Details modal (opened from below the 3D calendar)
  useEffect(() => {
    if (!readOnlyScheduleItem) return;
    const latest = reservations.find(
      (r) =>
        r.id === readOnlyScheduleItem.id ||
        (readOnlyScheduleItem.dbId && r.dbId === readOnlyScheduleItem.dbId)
    );
    if (!latest) {
      setReadOnlyScheduleItem(null);
      return;
    }
    if (JSON.stringify(latest) !== JSON.stringify(readOnlyScheduleItem)) {
      setReadOnlyScheduleItem(latest);
    }
  }, [reservations, readOnlyScheduleItem]);

  useEffect(() => {
    void fetchAllData(false, false);

    let channel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel(REALTIME_CHANNEL_NAME);
        channel.onmessage = (evt) => {
          if (evt?.data?._localSource === 'instructor_reservations') return;
          const msgType = String(evt?.data?.type || '').toUpperCase();
          if (
            msgType === 'NOTIFICATION_PUSH' &&
            evt?.data?.payload?.targetRole === 'INSTRUCTOR'
          ) {
            const p = evt.data.payload;
            setAdminUpdateBanner(`${p.title}: ${p.message}`);
            triggerToast(`${p.title}: ${p.message}`);
            reconcileFromStorageEvent(SHARED_RESERVATIONS_KEY);
            void fetchAllData(false, true);
            return;
          }
          if (
            msgType.includes('RESERVATION') ||
            msgType.includes('MAINT') ||
            msgType.includes('WORKSTATION') ||
            msgType.includes('LAB') ||
            msgType.includes('SESSION')
          ) {
            reconcileFromStorageEvent(null);
            void fetchAllData(false, true);
          }
        };
      }
    } catch {}

    const handleStorage = (e: StorageEvent) => {
      if (
        !e.key ||
        e.key === SHARED_RESERVATIONS_KEY ||
        e.key === SHARED_WORKSTATIONS_KEY ||
        e.key === SHARED_MAINT_TASKS_KEY ||
        e.key === DELETED_RES_IDS_KEY ||
        e.key === DELETED_MAINT_IDS_KEY ||
        e.key === CROSS_NOTIF_KEY ||
        e.key === STUDENT_RES_NOTIFS_KEY
      ) {
        reconcileFromStorageEvent(e.key);
        void fetchAllData(false, true);
      }
    };

    const handleCustomSync = (e: any) => {
      if (e?.detail?._localSource === 'instructor_reservations') return;
      reconcileFromStorageEvent(null);
      void fetchAllData(false, true);
    };

    const handleVisibility = () => {
      if (!document.hidden) {
        reconcileFromStorageEvent(null);
        void fetchAllData(false, true);
      }
    };

    const handleFocus = () => {
      reconcileFromStorageEvent(null);
      void fetchAllData(false, true);
    };

    window.addEventListener('storage', handleStorage);
    window.addEventListener('labtrack:realtime-sync', handleCustomSync);
    window.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleFocus);

    const poll = setInterval(() => {
      if (!document.hidden) void fetchAllData(false, true);
    }, 3000);

    return () => {
      if (channel) channel.close();
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('labtrack:realtime-sync', handleCustomSync);
      window.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleFocus);
      clearInterval(poll);
    };
  }, [fetchAllData, reconcileFromStorageEvent, triggerToast]);

  // Dynamic Labs: Exact 1:1 Mirror of Admin Campus Labs + Real Workstations + Live Maintenance
  const dynamicLabs: DynamicLabSummary[] = useMemo(() => {
    const todayIsoVal = getTodayIsoDate();
    const labMap = new Map<string, DynamicLabSummary>();

    apiLabs.forEach((l: any, idx: number) => {
      const shortName = String(l?.labName || l?.name || l?.roomNumber || `Lab ${idx + 1}`).trim();
      const roomCode = String(l?.roomNumber || shortName).trim().toUpperCase();
      const fullName =
        roomCode && !shortName.toLowerCase().includes(roomCode.toLowerCase())
          ? `${shortName} (${roomCode})`
          : shortName;
      const cap = Math.max(0, Number(l?.capacity ?? l?.pcCount) || 0);
      const labStatus = String(l?.status || 'Active').toUpperCase();

      const matchedWs = adminWorkstations.filter((ws: any) => {
        const wl = String(ws.labRoom || ws.lab || '').toLowerCase();
        return wl.includes(shortName.toLowerCase()) || wl.includes(roomCode.toLowerCase());
      });

      let availablePcs = 0;
      let inUsePcs = 0;
      let maintenancePcs = 0;
      let offlinePcs = 0;

      if (matchedWs.length > 0) {
        matchedWs.forEach((ws: any, wIdx: number) => {
          const pcCode = String(ws.pcNumber || ws.id || `PC-${wIdx + 1}`).trim().toUpperCase();
          const matchedTask = adminMaintTasks.find((t: any) =>
            doesPcMatchMaintenanceTask(pcCode, fullName, t.pcRange, t.lab)
          );
          const rawSt = matchedTask
            ? 'Maintenance'
            : activeQrPcs.has(pcCode)
            ? 'In Use'
            : String(ws.availabilityStatus || ws.status || 'Available');

          if (rawSt === 'In Use' || rawSt === 'IN_USE') inUsePcs += 1;
          else if (rawSt === 'Maintenance' || rawSt === 'UNDER_MAINTENANCE') maintenancePcs += 1;
          else if (rawSt === 'Offline' || rawSt === 'OUT_OF_ORDER') offlinePcs += 1;
          else availablePcs += 1;
        });
      } else {
        if (labStatus === 'INACTIVE' || labStatus === 'OFFLINE' || labStatus === 'CLOSED') offlinePcs = cap;
        else if (labStatus.includes('MAINT')) maintenancePcs = cap;
        else availablePcs = cap;
      }

      const totalPcs = matchedWs.length > 0 ? matchedWs.length : cap;
      const hasInSession = reservations.some(
        (r) => r.date === todayIsoVal && r.status === 'In Progress' && labsMatch(r.labRoom, shortName)
      );

      let labCondition: DynamicLabSummary['labCondition'] = 'Ready';
      if (labStatus === 'INACTIVE' || labStatus === 'OFFLINE' || (totalPcs > 0 && offlinePcs === totalPcs)) {
        labCondition = 'Offline';
      } else if (labStatus.includes('MAINT') || (totalPcs > 0 && availablePcs === 0 && maintenancePcs > 0)) {
        labCondition = 'Under Maintenance';
      } else if (hasInSession || inUsePcs > 0) {
        labCondition = 'In Session';
      }

      labMap.set(shortName.toLowerCase(), {
        id: String(l?.id || `LAB-${idx + 1}`),
        labName: fullName,
        shortName,
        roomCode,
        totalPcs,
        availablePcs,
        inUsePcs,
        maintenancePcs,
        offlinePcs,
        labCondition
      });
    });

    if (labMap.size === 0 && adminWorkstations.length > 0) {
      adminWorkstations.forEach((ws: any, idx: number) => {
        const labName = String(ws.labRoom || ws.lab || 'ComLab 1').trim();
        const shortName = labName.split('(')[0].trim();
        const key = shortName.toLowerCase();
        const existing = labMap.get(key) || {
          id: `DLAB-${idx + 1}`,
          labName,
          shortName,
          roomCode: shortName.toUpperCase(),
          totalPcs: 0,
          availablePcs: 0,
          inUsePcs: 0,
          maintenancePcs: 0,
          offlinePcs: 0,
          labCondition: 'Ready' as const
        };
        const rawSt = String(ws.availabilityStatus || ws.status || 'Available');
        existing.totalPcs += 1;
        if (rawSt === 'In Use') existing.inUsePcs += 1;
        else if (rawSt === 'Maintenance') existing.maintenancePcs += 1;
        else if (rawSt === 'Offline') existing.offlinePcs += 1;
        else existing.availablePcs += 1;
        labMap.set(key, existing);
      });
    }

    return Array.from(labMap.values());
  }, [apiLabs, adminWorkstations, adminMaintTasks, activeQrPcs, reservations]);

  // Keep open Lab Details modal live-updated when telemetry changes
  useEffect(() => {
    if (!inspectLabDetail) return;
    const fresh = dynamicLabs.find((l) => l.id === inspectLabDetail.id);
    if (fresh && JSON.stringify(fresh) !== JSON.stringify(inspectLabDetail)) {
      setInspectLabDetail(fresh);
    }
  }, [dynamicLabs, inspectLabDetail]);

  useEffect(() => {
    if (!newLabRoom && dynamicLabs.length > 0) {
      setNewLabRoom(dynamicLabs[0].labName);
    }
  }, [dynamicLabs, newLabRoom]);

  // Conflict & Validation Checks
  const isTimeRangeValid = useMemo(
    () => parseTimeToMinutes(newEndTime) > parseTimeToMinutes(newStartTime),
    [newStartTime, newEndTime]
  );

  const conflictingReservation = useMemo(() => {
    if (!isTimeRangeValid || !newLabRoom.trim()) return undefined;
    const newStartMins = parseTimeToMinutes(newStartTime);
    const newEndMins = parseTimeToMinutes(newEndTime);
    return reservations.find((r) => {
      if (r.status === 'Rejected' || r.date !== newDate || !labsMatch(r.labRoom, newLabRoom)) return false;
      return newStartMins < parseTimeToMinutes(r.endTime) && newEndMins > parseTimeToMinutes(r.startTime);
    });
  }, [reservations, newLabRoom, newDate, newStartTime, newEndTime, isTimeRangeValid]);

  const conflictingMaintTask = useMemo(() => {
    if (!newLabRoom.trim()) return undefined;
    return adminMaintTasks.find((t: any) => {
      if (!t || isClosedMaintStatus(t.status) || !labsMatch(t.lab || '', newLabRoom)) return false;
      return t.scheduledDate === newDate || String(t.status || '').toUpperCase() === 'IN_PROGRESS';
    });
  }, [adminMaintTasks, newLabRoom, newDate]);

  const handleOpenFullNewReservation = () => {
    const defaultLab = dynamicLabs[0];
    const targetDate = selectedDate || getTodayIsoDate();
    const labName = defaultLab?.labName || 'ComLab 1';
    const nextSlot = suggestNextSlotForLab(labName, targetDate, reservations);
    setNewLabRoom(labName);
    setNewDate(targetDate);
    setNewStartTime(nextSlot.startTime);
    setNewEndTime(nextSlot.endTime);
    setNewPcsReserved(Math.max(1, defaultLab?.availablePcs || defaultLab?.totalPcs || 6));
    setNewTitle('');
    setNewPurpose('');
    setIsAddModalOpen(true);
  };

  const focusCalendarOnDate = (isoDate: string) => {
    const parts = (isoDate || '').split('-').map(Number);
    if (parts.length === 3 && parts[0]) {
      setCalendarRefDate(new Date(parts[0], parts[1] - 1, 1));
    }
    setSelectedDate(isoDate);
  };

  // CREATE RESERVATION (Submits as Pending -> Admin MaintenanceView receives immediately)
  const handleAddReservation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || !newLabRoom.trim() || !newPurpose.trim() || !isTimeRangeValid) return;

    const startDateTime = `${newDate}T${parseTimeTo24(newStartTime)}`;
    const endDateTime = `${newDate}T${parseTimeTo24(newEndTime)}`;

    const matchedLab = apiLabs.find((l: any) => labsMatch(String(l.labName || l.name || ''), newLabRoom));
    const matchedLabId = matchedLab?.id || matchedLab?.labId || null;

    const tempId = `RES-${Date.now().toString().slice(-6)}`;
    const newItem: ReservationItem = {
      id: tempId,
      title: newTitle.trim(),
      labRoom: newLabRoom.trim(),
      reservedBy: currentInstructor.name,
      instructorEmail: currentInstructor.email,
      date: newDate,
      startTime: newStartTime.trim(),
      endTime: newEndTime.trim(),
      purpose: newPurpose.trim(),
      status: 'Pending',
      pcsReserved: Math.max(1, Number(newPcsReserved) || 1),
      createdAtMs: Date.now()
    };

    const nextList = sortReservationsDeterministic([newItem, ...reservations]);
    sigRef.current.resv = JSON.stringify(nextList);
    setReservations(nextList);
    prevStatusMapRef.current[newItem.id] = newItem.status;
    saveReservationsShared(nextList, true);
    focusCalendarOnDate(newItem.date);
    setIsAddModalOpen(false);
    setNewTitle('');
    setNewPurpose('');

    pushCrossRoleNotification({
      targetRole: 'ADMIN',
      targetTab: 'maintenance',
      title: `New Lab Reservation Request: ${newItem.title}`,
      message: `${newItem.reservedBy} requested ${newItem.labRoom} (${newItem.pcsReserved} PCs) on ${newItem.date} (${newItem.startTime} - ${newItem.endTime}). Pending approval.`,
      lab: newItem.labRoom,
      severity: conflictingMaintTask || conflictingReservation ? 'CRITICAL' : 'WARNING',
      reservationId: newItem.id
    });

    triggerToast(`Submitted "${newItem.title}" as PENDING — sent to Admin for approval.`);

    if (matchedLabId) {
      apiClient
        .post('/api/v1/reservations', {
          labId: matchedLabId,
          laboratoryId: matchedLabId,
          purpose: `${newItem.title} - ${newItem.purpose}`,
          startTime: startDateTime,
          endTime: endDateTime
        })
        .then((res) => {
          const savedId = res?.data?.data?.id || res?.data?.id;
          if (savedId) {
            setReservations((prev) => {
              const updated = prev.map((r) => (r.id === tempId ? { ...r, dbId: String(savedId) } : r));
              sigRef.current.resv = JSON.stringify(updated);
              saveReservationsShared(updated, false);
              return updated;
            });
          }
        })
        .catch(() => {});
    }
  };

  // SEND SEPARATE APPROVED COURSE ACTIVITY TO ALL SCANNED STUDENT PCS (NEVER REVERTS / NEVER OVERWRITES RESERVATION)
  const handlePostApprovedCourseToStudents = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inspectReservation || !isApprovedOrActive(inspectReservation.status)) return;
    const cleanTitle = approvedTitleDraft.trim();
    const cleanPurpose = approvedPurposeDraft.trim();
    if (!cleanTitle || !cleanPurpose) {
      triggerToast('Please fill in both fields before sending to Student PCs.');
      return;
    }

    const postedRecord = publishReservationToStudentPortals(
      inspectReservation,
      cleanTitle,
      cleanPurpose
    );

    const updatedItem: ReservationItem = {
      ...inspectReservation,
      studentPostTitle: cleanTitle,
      studentPostPurpose: cleanPurpose,
      postedToStudentsAt: postedRecord.postedAt
    };

    const nextList = sortReservationsDeterministic(
      reservations.map((r) => (r.id === updatedItem.id ? updatedItem : r))
    );
    sigRef.current.resv = JSON.stringify(nextList);
    setReservations(nextList);
    setInspectReservation(updatedItem);
    saveReservationsShared(nextList, true);

    // Clear inputs cleanly after sending (no leftover duplicate text)
    setApprovedTitleDraft('');
    setApprovedPurposeDraft('');
    triggerToast(`Sent "${cleanTitle}" to Student PCs in ${updatedItem.labRoom.split('(')[0].trim()}!`);
  };

  // UPDATE RESERVATION (Pending: full edit | Approved: sends the 2 student-post fields only)
  const handleSaveEdit = () => {
    if (!inspectReservation) return;
    const isApproved = isApprovedOrActive(inspectReservation.status);

    if (isApproved) {
      const cleanTitle = approvedTitleDraft.trim();
      const cleanPurpose = approvedPurposeDraft.trim();
      if (!cleanTitle || !cleanPurpose) {
        triggerToast('Please enter both Course Subject and Laboratory Activities.');
        return;
      }

      const postedRecord = publishReservationToStudentPortals(
        inspectReservation,
        cleanTitle,
        cleanPurpose
      );
      const updatedItem: ReservationItem = {
        ...inspectReservation,
        studentPostTitle: cleanTitle,
        studentPostPurpose: cleanPurpose,
        postedToStudentsAt: postedRecord.postedAt
      };
      const nextList = sortReservationsDeterministic(
        reservations.map((r) => (r.id === updatedItem.id ? updatedItem : r))
      );
      sigRef.current.resv = JSON.stringify(nextList);
      setReservations(nextList);
      setInspectReservation(updatedItem);
      saveReservationsShared(nextList, true);
      setApprovedTitleDraft('');
      setApprovedPurposeDraft('');
      setIsEditing(false);
      triggerToast(`Sent "${cleanTitle}" to Student PCs.`);
      return;
    }

    if (!inspectReservation.title.trim() || !inspectReservation.labRoom.trim()) return;
    if (parseTimeToMinutes(inspectReservation.endTime) <= parseTimeToMinutes(inspectReservation.startTime)) {
      triggerToast('End Time must be later than Start Time.');
      return;
    }

    const nextList = sortReservationsDeterministic(
      reservations.map((r) => (r.id === inspectReservation.id ? inspectReservation : r))
    );
    sigRef.current.resv = JSON.stringify(nextList);
    setReservations(nextList);
    saveReservationsShared(nextList, true);
    focusCalendarOnDate(inspectReservation.date);
    setIsEditing(false);

    pushCrossRoleNotification({
      targetRole: 'ADMIN',
      targetTab: 'maintenance',
      title: `Reservation Updated: ${inspectReservation.title}`,
      message: `${inspectReservation.reservedBy} updated reservation details for ${inspectReservation.labRoom} (${inspectReservation.date} • ${inspectReservation.startTime} - ${inspectReservation.endTime}).`,
      lab: inspectReservation.labRoom,
      severity: 'INFO',
      reservationId: inspectReservation.id
    });
    triggerToast(`Updated reservation "${inspectReservation.title}".`);
  };

  // DELETE RESERVATION (Aligned with Admin MaintenanceView)
  const handleConfirmDelete = async () => {
    if (!reservationToDelete) return;
    const target = reservationToDelete;
    setDeletingId(target.id);
    setReservationToDelete(null);

    const delSet = getDeletedReservationIds();
    delSet.add(String(target.id).toLowerCase());
    if (target.dbId) delSet.add(String(target.dbId).toLowerCase());
    try {
      localStorage.setItem(DELETED_RES_IDS_KEY, JSON.stringify(Array.from(delSet).slice(-200)));
    } catch {}

    try {
      const rawSt = JSON.parse(localStorage.getItem(STUDENT_RES_NOTIFS_KEY) || '[]');
      if (Array.isArray(rawSt)) {
        const cleanedSt = rawSt.filter(
          (x: any) => String(x?.reservationId || '').toLowerCase() !== target.id.toLowerCase()
        );
        localStorage.setItem(STUDENT_RES_NOTIFS_KEY, JSON.stringify(cleanedSt));
      }
    } catch {}

    const dbTargetId = target.dbId || (UUID_REGEX.test(target.id) ? target.id : null);
    if (dbTargetId) {
      await apiClient.delete(`/api/v1/reservations/${dbTargetId}`).catch(() =>
        apiClient.delete(`/api/v1/enterprise/soft-delete/Reservations/${dbTargetId}`).catch(() => {})
      );
    }

    setTimeout(() => {
      setReservations((prev) => {
        const next = prev.filter((r) => r.id !== target.id);
        sigRef.current.resv = JSON.stringify(next);
        saveReservationsShared(next, true);
        return next;
      });
      if (inspectReservation?.id === target.id) setInspectReservation(null);
      if (readOnlyScheduleItem?.id === target.id) setReadOnlyScheduleItem(null);
      setDeletingId(null);

      pushCrossRoleNotification({
        targetRole: 'ADMIN',
        targetTab: 'maintenance',
        title: `Reservation Cancelled: ${target.title}`,
        message: `${target.reservedBy} cancelled their booking for ${target.labRoom} on ${target.date}.`,
        lab: target.labRoom,
        severity: 'INFO'
      });

      triggerToast(`Deleted reservation "${target.title}".`);
    }, 200);
  };

  const handleExportCsv = () => {
    const csvRows = [
      ['Reservation ID', 'Course / Subject', 'Laboratory Room', 'Reserved By', 'Date', 'Start Time', 'End Time', 'PCs Reserved', 'Status', 'Admin Note', 'Purpose'],
      ...reservations.map((r) => [
        r.id,
        `"${r.title.replace(/"/g, '""')}"`,
        `"${r.labRoom}"`,
        `"${r.reservedBy}"`,
        r.date,
        r.startTime,
        r.endTime,
        r.pcsReserved,
        r.status,
        `"${(r.adminNote || '').replace(/"/g, '""')}"`,
        `"${(r.purpose || '').replace(/"/g, '""')}"`
      ])
    ];
    const csvContent = 'data:text/csv;charset=utf-8,' + csvRows.map((r) => r.join(',')).join('\n');
    const link = document.createElement('a');
    link.setAttribute('href', encodeURI(csvContent));
    link.setAttribute('download', `JRMSU_Instructor_Reservations_${getTodayIsoDate()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    triggerToast('Exported Reservations Timetable to CSV.');
  };

  // Realistic 3D Calendar Grid Computation (Focused strictly on Instructor Reservations)
  const calendarMeta = useMemo(() => {
    const year = calendarRefDate.getFullYear();
    const month = calendarRefDate.getMonth();
    const firstDayWeekday = new Date(year, month, 1).getDay();
    const totalDays = new Date(year, month + 1, 0).getDate();
    const monthLabel = calendarRefDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    const monthShort = calendarRefDate.toLocaleDateString('en-US', { month: 'short' }).toUpperCase();
    const todayIsoVal = getTodayIsoDate();

    const days = Array.from({ length: totalDays }, (_, i) => {
      const dayNum = i + 1;
      const formattedDate = `${year}-${String(month + 1).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
      const dayReservations = reservations.filter((r) => r.date === formattedDate);
      const weekday = new Date(year, month, dayNum).getDay();
      return {
        dayNum,
        formattedDate,
        isToday: formattedDate === todayIsoVal,
        isWeekend: weekday === 0 || weekday === 6,
        count: dayReservations.length,
        items: dayReservations,
        hasReservation: dayReservations.length > 0
      };
    });

    return { firstDayWeekday, monthLabel, monthShort, year, days };
  }, [calendarRefDate, reservations]);

  const todayIso = getTodayIsoDate();

  const calendarReservations = useMemo(() => {
    return [...reservations]
      .filter((r) => {
        if (statusQuickFilter === 'All') return true;
        if (statusQuickFilter === 'Rejected') {
          return r.status === 'Rejected' || r.status === 'Under Maintenance';
        }
        return r.status === statusQuickFilter;
      })
      .sort((a, b) => {
        if (a.date !== b.date) return a.date.localeCompare(b.date);
        const tDiff = parseTimeToMinutes(a.startTime) - parseTimeToMinutes(b.startTime);
        return tDiff !== 0 ? tDiff : String(a.id).localeCompare(String(b.id));
      });
  }, [reservations, statusQuickFilter]);

  const selectedDateReservations = useMemo(
    () => reservations.filter((r) => r.date === selectedDate),
    [reservations, selectedDate]
  );

  const pendingCount = useMemo(() => reservations.filter((r) => r.status === 'Pending').length, [reservations]);
  const approvedCount = useMemo(() => reservations.filter((r) => r.status === 'Approved').length, [reservations]);
  const inProgressCount = useMemo(() => reservations.filter((r) => r.status === 'In Progress').length, [reservations]);
  const alertCount = useMemo(
    () => reservations.filter((r) => r.status === 'Rejected' || r.status === 'Under Maintenance').length,
    [reservations]
  );

  const getStatusBadgeCls = (status: ReservationStatus) => {
    switch (status) {
      case 'Approved':
        return 'bg-emerald-600 text-white';
      case 'In Progress':
        return 'bg-blue-600 text-white';
      case 'Pending':
        return 'bg-amber-400 text-slate-950';
      case 'Under Maintenance':
        return 'bg-orange-600 text-white';
      default:
        return 'bg-rose-600 text-white';
    }
  };

  const getStatusLiveSummary = (res: ReservationItem) => {
    if (res.status === 'Approved') {
      return res.postedToStudentsAt
        ? `Approved • Sent (${res.postedToStudentsAt})`
        : 'Approved by Admin';
    }
    if (res.status === 'In Progress') {
      return 'In Progress — Lab Session Active';
    }
    if (res.status === 'Under Maintenance') {
      return res.adminNote || 'Lab Under Maintenance by Admin';
    }
    if (res.status === 'Rejected') {
      return res.adminNote || 'Declined by Admin';
    }
    return 'Waiting for Admin approval';
  };

  return (
    <div className="inst-blue-shell p-5 sm:p-7 rounded-[2.5rem] text-slate-800 font-sans select-none space-y-6 relative">
      <style>{`
        .inst-blue-shell {
          background: linear-gradient(180deg, #ffffff 0%, #eaf0f7 100%);
          border: 2px solid #cbd5e1;
          box-shadow: 0 14px 0 #94a3b8, 0 32px 64px -14px rgba(15, 23, 42, 0.28), inset 0 2px 0 #ffffff;
        }
        .inst-blue-panel {
          background: linear-gradient(180deg, #ffffff 0%, #f8fafc 100%);
          border: 2px solid #cbd5e1;
          box-shadow: 0 10px 0 #cbd5e1, 0 20px 36px rgba(15, 23, 42, 0.1), inset 0 2px 0 #ffffff;
        }
        .res-card-lift {
          transition: transform 0.2s ease, box-shadow 0.2s ease, border-color 0.2s ease, opacity 0.2s ease;
        }
        .res-card-lift:hover { transform: translateY(-3px); }
        .cal3d-desk-board {
          background: linear-gradient(180deg, #f8fafc 0%, #eef2f7 100%);
          border: 2px solid #cbd5e1;
          box-shadow:
            0 6px 0 #e2e8f0,
            0 11px 0 #cbd5e1,
            0 16px 0 #94a3b8,
            0 28px 42px -10px rgba(15, 23, 42, 0.34),
            inset 0 2px 0 #ffffff;
        }
        .cal3d-ring {
          background: linear-gradient(180deg, #f1f5f9 0%, #94a3b8 48%, #475569 100%);
          box-shadow: 0 3px 5px rgba(2, 6, 23, 0.45), inset 0 1px 1px #ffffff;
        }
        .cal3d-hole {
          background: radial-gradient(circle at 40% 35%, #020617 0%, #1e293b 85%);
          box-shadow: inset 0 2px 3px rgba(0, 0, 0, 0.8), 0 1px 0 rgba(255, 255, 255, 0.35);
        }
        .cal3d-day-tile {
          position: relative;
          transform: perspective(700px) translateZ(0);
          transition: transform 0.16s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.16s ease, border-color 0.16s ease;
        }
        .cal3d-day-tile:hover {
          transform: perspective(700px) translateY(-3px) rotateX(4deg);
        }
        .cal3d-day-tile:active {
          transform: perspective(700px) translateY(2px);
        }
        .cal3d-day-idle {
          background: linear-gradient(180deg, #ffffff 0%, #f1f5f9 100%);
          box-shadow: 0 5px 0 #cbd5e1, 0 8px 14px rgba(15, 23, 42, 0.08), inset 0 1.5px 0 #ffffff;
        }
        .cal3d-day-idle:hover {
          box-shadow: 0 7px 0 #94a3b8, 0 12px 18px rgba(15, 23, 42, 0.14), inset 0 1.5px 0 #ffffff;
        }
        .cal3d-day-booked {
          background: linear-gradient(180deg, #ffffff 0%, #dbeafe 100%);
          box-shadow: 0 5px 0 #60a5fa, 0 10px 18px rgba(37, 99, 235, 0.18), inset 0 1.5px 0 #ffffff;
        }
        .cal3d-day-booked::after {
          content: '';
          position: absolute;
          bottom: 0;
          right: 0;
          width: 10px;
          height: 10px;
          background: linear-gradient(135deg, transparent 50%, #3b82f6 50%);
          border-bottom-right-radius: 10px;
          opacity: 0.85;
          pointer-events: none;
        }
        .cal3d-day-selected {
          background: linear-gradient(180deg, #3b82f6 0%, #1d4ed8 60%, #1e3a8a 100%);
          box-shadow: 0 6px 0 #0f172a, 0 14px 24px rgba(37, 99, 235, 0.45), inset 0 1.5px 0 rgba(255, 255, 255, 0.45);
          transform: perspective(700px) translateY(-3px);
        }
        .inst-blue-btn {
          box-shadow: 0 4px 0 #1e3a8a, 0 8px 16px rgba(37, 99, 235, 0.28);
          transition: transform 0.15s ease, box-shadow 0.15s ease;
        }
        .inst-blue-btn:hover:not(:disabled) { transform: translateY(-2px); }
        .inst-blue-btn:active:not(:disabled) { transform: translateY(2px); box-shadow: 0 1px 0 #1e3a8a; }
        @keyframes resRigFloat { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-4px); } }
        .res-rig-float { animation: resRigFloat 3.6s ease-in-out infinite; }
        @keyframes resCircuitDash { to { stroke-dashoffset: -28; } }
        .res-circuit-flow { animation: resCircuitDash 2s linear infinite; }
        @keyframes resGlowBreathe { 0%, 100% { opacity: 0.32; } 50% { opacity: 0.56; } }
        .res-glow-breathe { animation: resGlowBreathe 4s ease-in-out infinite; }
      `}</style>

      <datalist id="time-slot-suggestions">
        <option value="07:30 AM" />
        <option value="08:00 AM" />
        <option value="09:00 AM" />
        <option value="10:00 AM" />
        <option value="11:00 AM" />
        <option value="12:00 PM" />
        <option value="01:00 PM" />
        <option value="02:00 PM" />
        <option value="03:00 PM" />
        <option value="04:00 PM" />
        <option value="05:00 PM" />
      </datalist>

      {/* LIVE ADMIN DECISION BANNER */}
      {adminUpdateBanner && (
        <div className="bg-gradient-to-r from-emerald-600 via-teal-600 to-blue-700 text-white p-3.5 px-5 rounded-2xl shadow-[0_6px_0_#064e3b] flex items-center justify-between border-2 border-emerald-300">
          <div className="flex items-center gap-3">
            <Bell className="w-5 h-5 text-yellow-200 animate-bounce shrink-0" />
            <span className="text-xs font-black font-mono">{adminUpdateBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setAdminUpdateBanner(null)}
            className="text-[10px] bg-white/20 hover:bg-white/30 px-2.5 py-0.5 rounded-full font-black cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* LIVE TOAST FEEDBACK */}
      {liveToast && !adminUpdateBanner && (
        <div className="bg-gradient-to-r from-slate-900 via-blue-900 to-slate-900 text-white p-3.5 px-6 rounded-2xl shadow-xl flex items-center justify-between border-2 border-blue-400/50">
          <div className="flex items-center gap-3">
            <Sparkles className="w-4 h-4 text-sky-300" />
            <span className="text-xs font-black font-mono">{liveToast}</span>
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

      {/* 1. OBSIDIAN COMMAND HEADER */}
      <div className="relative overflow-hidden p-5 sm:p-6 rounded-3xl bg-gradient-to-r from-slate-950 via-blue-950 to-slate-900 text-white border-2 border-blue-400/45 shadow-[0_10px_0_#0b1224] flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <IsometricReservationRig activeCount={reservations.length} />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-0.5 bg-emerald-500/20 text-emerald-300 rounded-full font-mono font-black text-[10px] border border-emerald-400/40 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                <span>LIVE ADMIN SYNC • {lastSyncedTime}</span>
              </span>
              <span className="px-2.5 py-0.5 bg-slate-800/80 text-slate-200 rounded-full font-mono font-black text-[10px] border border-slate-600 flex items-center gap-1">
                <MapPin className="w-3 h-3 text-sky-300" /> {activeCampus}
              </span>
              {adminMaintTasks.length > 0 && (
                <span className="px-2.5 py-0.5 bg-amber-500/20 text-amber-300 rounded-full font-mono font-black text-[10px] border border-amber-400/40 flex items-center gap-1">
                  <Wrench className="w-3 h-3" /> {adminMaintTasks.length} Active Maint
                </span>
              )}
            </div>
            <h1 className="text-xl sm:text-2xl font-black text-white tracking-tight mt-1">
              Lab Reservations &amp; Class Schedules
            </h1>
            <p className="text-xs text-slate-300 font-medium mt-0.5">
              Connected live to Admin Campus Labs, Preventive Maintenance &amp; Approvals •{' '}
              <strong className="text-sky-200">{currentInstructor.name}</strong>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              void fetchAllData(true, true);
              triggerToast('Synced live labs, workstations, maintenance & Admin approvals.');
            }}
            className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-sky-200 rounded-2xl border border-slate-600 shadow-[0_4px_0_#020617] text-xs font-black flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingData ? 'animate-spin' : ''}`} />
            <span>Sync Admin</span>
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={reservations.length === 0}
            className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-45 text-slate-200 rounded-2xl border border-slate-600 shadow-[0_4px_0_#020617] text-xs font-black flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-sky-300" />
            <span>Export CSV</span>
          </button>

          <button
            type="button"
            onClick={handleOpenFullNewReservation}
            className="inst-blue-btn px-4 py-2 rounded-2xl bg-gradient-to-b from-blue-500 to-blue-600 hover:from-blue-400 text-white font-black text-xs cursor-pointer flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4 stroke-[3]" />
            <span>New Reservation</span>
          </button>
        </div>
      </div>

      {/* 2. ALIGNED TWO-COLUMN WORKSPACE */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* LEFT COLUMN (5 COLS): LIVE LAB OVERVIEW + CALENDAR RESERVATIONS + 4 KPI CUBES */}
        <div className="lg:col-span-5 flex flex-col">
          <div className="inst-blue-panel p-5 sm:p-6 rounded-3xl flex flex-col justify-between gap-5 h-full">
            {/* TOP: ADMIN-SYNCED LAB CARDS (CLICK TO VIEW ACCURATE LAB DETAILS ONLY) */}
            <div className="space-y-3.5">
              <div className="flex justify-between items-center border-b-2 border-slate-100 pb-3">
                <div>
                  <span className="text-[10px] font-mono font-black text-blue-600 uppercase flex items-center gap-1">
                    <Server className="w-3 h-3" /> ADMIN-SYNCED ROOM TELEMETRY
                  </span>
                  <h2 className="text-base sm:text-lg font-black text-slate-900 tracking-tight">
                    Live Lab Overview ({dynamicLabs.length})
                  </h2>
                </div>
                <span className="px-2.5 py-1 bg-slate-900 text-sky-200 rounded-xl text-[11px] font-mono font-black shadow-[0_3px_0_#020617]">
                  {new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                </span>
              </div>

              {dynamicLabs.length === 0 ? (
                <div className="p-6 text-center rounded-2xl bg-slate-50 border-2 border-dashed border-slate-200 text-slate-400 text-xs font-bold">
                  Syncing laboratories from Admin Campus Labs...
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[260px] overflow-y-auto pr-1">
                  {dynamicLabs.map((lab) => {
                    const labBookings = reservations.filter(
                      (r) => r.date >= todayIso && r.status !== 'Rejected' && labsMatch(r.labRoom, lab.shortName)
                    );
                    const primaryBooking = labBookings[0];
                    const readyPct = lab.totalPcs > 0 ? Math.round((lab.availablePcs / lab.totalPcs) * 100) : 0;
                    const isMaintBlocked = lab.labCondition === 'Under Maintenance' || lab.labCondition === 'Offline';

                    return (
                      <div
                        key={lab.id}
                        onClick={() => setInspectLabDetail(lab)}
                        title="Click card to view accurate laboratory availability details"
                        className={`res-card-lift p-3.5 rounded-2xl border-2 space-y-2 cursor-pointer flex flex-col justify-between text-white ${
                          isMaintBlocked
                            ? 'bg-gradient-to-br from-slate-900 via-amber-950 to-slate-900 border-amber-400/65 shadow-[0_6px_0_#451a03]'
                            : 'bg-gradient-to-br from-slate-900 via-blue-900 to-slate-950 border-blue-400/50 hover:border-sky-300 shadow-[0_6px_0_#0b1224]'
                        }`}
                      >
                        <div className="flex justify-between items-center gap-1.5">
                          <span className="text-[11px] font-mono font-black uppercase text-sky-300 truncate">
                            {lab.shortName}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[8.5px] font-mono font-black shrink-0 inline-flex items-center gap-1 ${
                              lab.labCondition === 'Under Maintenance'
                                ? 'bg-amber-400 text-slate-950'
                                : lab.labCondition === 'Offline'
                                ? 'bg-rose-600 text-white'
                                : lab.labCondition === 'In Session'
                                ? 'bg-sky-400 text-slate-950'
                                : 'bg-emerald-500/25 text-emerald-300 border border-emerald-400/40'
                            }`}
                          >
                            {lab.labCondition === 'Under Maintenance' && <Wrench className="w-2.5 h-2.5" />}
                            {lab.labCondition.toUpperCase()}
                          </span>
                        </div>

                        <div>
                          <p className="text-xs font-black text-white truncate">
                            {primaryBooking ? primaryBooking.title : 'Available Laboratory'}
                          </p>
                          <p className="text-[10px] font-mono text-slate-300 truncate mt-0.5">
                            {primaryBooking
                              ? `${primaryBooking.date} • ${primaryBooking.startTime}`
                              : `${lab.roomCode} • View live details`}
                          </p>
                        </div>

                        <div className="space-y-1.5 pt-1.5 border-t border-white/10">
                          <div className="flex justify-between items-center text-[10px] font-mono">
                            <span className="text-emerald-300 font-black">
                              {lab.availablePcs}/{lab.totalPcs} Free
                            </span>
                            <span className="text-sky-300 font-bold">
                              {lab.maintenancePcs > 0
                                ? `${lab.maintenancePcs} Maint`
                                : lab.inUsePcs > 0
                                ? `${lab.inUsePcs} In Use`
                                : 'Details ›'}
                            </span>
                          </div>
                          <div className="w-full h-1.5 bg-slate-950/90 rounded-full overflow-hidden border border-white/10">
                            <div
                              className={`h-full rounded-full transition-all duration-500 ${
                                isMaintBlocked
                                  ? 'bg-gradient-to-r from-amber-500 to-yellow-300'
                                  : 'bg-gradient-to-r from-emerald-400 to-sky-300'
                              }`}
                              style={{ width: `${Math.max(8, readyPct)}%` }}
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* MIDDLE: ONLY CALENDAR-ADDED RESERVATIONS (SYNCED LIVE WITH ADMIN) */}
            <div className="pt-3 border-t-2 border-slate-100 space-y-3 flex-1 flex flex-col">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-black text-slate-900 uppercase tracking-wider font-mono flex items-center gap-1.5">
                  <CalendarIcon className="w-3.5 h-3.5 text-blue-600" />
                  <span>Calendar Reservations ({calendarReservations.length})</span>
                </h3>
                {statusQuickFilter !== 'All' ? (
                  <button
                    type="button"
                    onClick={() => setStatusQuickFilter('All')}
                    className="text-[10px] font-mono font-black text-amber-800 bg-amber-100 border border-amber-300 px-2 py-0.5 rounded-lg cursor-pointer"
                  >
                    {statusQuickFilter} ×
                  </button>
                ) : (
                  <span className="text-[10px] font-mono font-bold text-slate-400">
                    Synced with Admin
                  </span>
                )}
              </div>

              <div className="space-y-2.5 max-h-[260px] overflow-y-auto pr-1 flex-1">
                {calendarReservations.length === 0 ? (
                  <div className="p-6 text-center rounded-2xl bg-slate-50 border-2 border-dashed border-slate-200 space-y-1">
                    <CalendarIcon className="w-6 h-6 text-slate-300 mx-auto" />
                    <p className="text-xs font-black text-slate-600">
                      No reservations added on the calendar yet.
                    </p>
                    <p className="text-[10.5px] text-slate-400">
                      Added bookings will appear here and highlight on the calendar.
                    </p>
                  </div>
                ) : (
                  calendarReservations.map((res) => {
                    const isDeleting = deletingId === res.id;
                    const isSelectedDateItem = res.date === selectedDate;
                    return (
                      <div
                        key={res.id}
                        onClick={() => {
                          focusCalendarOnDate(res.date);
                          openReservationModal(res, false);
                        }}
                        className={`res-card-lift p-3 rounded-2xl border-2 cursor-pointer space-y-1.5 ${
                          isSelectedDateItem
                            ? 'bg-blue-50/70 border-blue-500 shadow-[0_4px_0_#93c5fd]'
                            : 'bg-white border-slate-200 hover:border-blue-400 shadow-[0_4px_0_#cbd5e1]'
                        } ${isDeleting ? 'opacity-0 translate-x-8 pointer-events-none' : ''}`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0 flex-1">
                            <span
                              className={`px-2 py-0.5 rounded-md text-[9px] font-mono font-black uppercase shrink-0 ${getStatusBadgeCls(
                                res.status
                              )}`}
                            >
                              {res.status}
                            </span>
                            <p className="text-xs font-black text-slate-900 truncate">{res.title}</p>
                          </div>

                          <div
                            className="flex items-center gap-1 shrink-0"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                focusCalendarOnDate(res.date);
                                openReservationModal(res, true);
                              }}
                              className="p-1.5 rounded-xl bg-slate-100 hover:bg-blue-600 text-slate-600 hover:text-white border border-slate-200 transition cursor-pointer"
                              title="Edit Reservation"
                            >
                              <Edit3 className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setReservationToDelete(res)}
                              className="p-1.5 rounded-xl bg-rose-50 hover:bg-rose-600 text-rose-600 hover:text-white border border-rose-200 transition cursor-pointer"
                              title="Delete Reservation"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] font-mono text-slate-600">
                          <span className="font-bold text-blue-700 truncate">
                            {res.labRoom.split('(')[0].trim()} • {res.date}
                          </span>
                          <span className="font-bold text-slate-700 shrink-0">
                            {res.startTime} - {res.endTime} ({res.pcsReserved} PCs)
                          </span>
                        </div>

                        {res.status === 'Pending' ? (
                          <div className="text-[10px] font-mono font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-lg truncate">
                            Waiting for Admin approval...
                          </div>
                        ) : isApprovedOrActive(res.status) ? (
                          <div className="text-[10px] font-mono font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg truncate">
                            {res.postedToStudentsAt
                              ? `Approved • Sent (${res.postedToStudentsAt})`
                              : 'Approved by Admin'}
                          </div>
                        ) : res.adminNote ? (
                          <div className="text-[10px] font-mono font-bold text-rose-800 bg-rose-50 border border-rose-200 px-2.5 py-1 rounded-lg truncate">
                            Admin: {res.adminNote}
                          </div>
                        ) : null}
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* BOTTOM: 4 ALIGNED STATUS KPI CUBES */}
            <div className="pt-3 border-t-2 border-slate-100 grid grid-cols-4 gap-2 text-center">
              {(
                [
                  { key: 'Pending', label: 'Pending', count: pendingCount, activeCls: 'bg-amber-500 text-slate-950 border-amber-600 shadow-[0_4px_0_#78350f]', idleCls: 'bg-amber-50 text-amber-900 border-amber-200 shadow-[0_3px_0_#fde68a]' },
                  { key: 'Approved', label: 'Approved', count: approvedCount, activeCls: 'bg-emerald-600 text-white border-emerald-700 shadow-[0_4px_0_#064e3b]', idleCls: 'bg-emerald-50 text-emerald-900 border-emerald-200 shadow-[0_3px_0_#a7f3d0]' },
                  { key: 'In Progress', label: 'Active', count: inProgressCount, activeCls: 'bg-blue-600 text-white border-blue-700 shadow-[0_4px_0_#1e3a8a]', idleCls: 'bg-blue-50 text-blue-900 border-blue-200 shadow-[0_3px_0_#bfdbfe]' },
                  { key: 'Rejected', label: 'Alerts', count: alertCount, activeCls: 'bg-rose-600 text-white border-rose-700 shadow-[0_4px_0_#881337]', idleCls: 'bg-rose-50 text-rose-900 border-rose-200 shadow-[0_3px_0_#fecdd3]' }
                ] as const
              ).map((kpi) => (
                <button
                  key={kpi.key}
                  type="button"
                  onClick={() =>
                    setStatusQuickFilter(statusQuickFilter === kpi.key ? 'All' : kpi.key)
                  }
                  className={`res-card-lift p-2.5 rounded-2xl border-2 cursor-pointer ${
                    statusQuickFilter === kpi.key ? kpi.activeCls : kpi.idleCls
                  }`}
                >
                  <p className="text-[9.5px] font-mono font-black uppercase">{kpi.label}</p>
                  <p className="text-lg font-black font-mono">{kpi.count}</p>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN (7 COLS): REALISTIC 3D DESK CALENDAR + READ-ONLY SCHEDULE BELOW */}
        <div className="lg:col-span-7 flex flex-col">
          <div className="inst-blue-panel p-5 sm:p-6 rounded-3xl flex flex-col justify-between gap-5 h-full">
            <div className="space-y-4">
              {/* PANEL HEADER (VIEW MY RESERVATIONS BUTTON REMOVED) */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 border-b-2 border-slate-100 pb-3">
                <div className="min-w-0">
                  <span className="text-[10px] font-mono font-black text-blue-600 uppercase block">
                    3D SCHEDULE CALENDAR MATRIX
                  </span>
                  <h2 className="text-base sm:text-lg font-black text-slate-900 tracking-tight truncate">
                    Laboratory Schedule Calendar
                  </h2>
                </div>
                <span className="px-3 py-1 rounded-xl bg-slate-900 text-sky-300 font-mono text-[10.5px] font-black shadow-[0_3px_0_#020617]">
                  {calendarMeta.monthShort} {calendarMeta.year}
                </span>
              </div>

              {/* REALISTIC 3D SPIRAL-BOUND DESK CALENDAR */}
              <div className="relative pt-3 pb-2">
                <div className="absolute top-0 left-6 right-6 z-20 flex items-center justify-between pointer-events-none">
                  {Array.from({ length: 10 }, (_, idx) => (
                    <div key={`ring-${idx}`} className="flex flex-col items-center">
                      <div className="cal3d-ring w-2.5 h-6 rounded-full border border-slate-400/70" />
                    </div>
                  ))}
                </div>

                <div className="cal3d-desk-board rounded-[1.75rem] overflow-hidden">
                  <div className="relative bg-gradient-to-b from-slate-900 via-blue-950 to-slate-950 text-white px-4 pt-5 pb-3.5 border-b-4 border-blue-800/80 shadow-[inset_0_2px_0_rgba(255,255,255,0.16)]">
                    <div className="absolute top-2 left-6 right-6 flex items-center justify-between pointer-events-none">
                      {Array.from({ length: 10 }, (_, idx) => (
                        <span key={`hole-${idx}`} className="cal3d-hole w-3 h-3 rounded-full block" />
                      ))}
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2">
                      <button
                        type="button"
                        onClick={() =>
                          setCalendarRefDate(new Date(calendarRefDate.getFullYear(), calendarRefDate.getMonth() - 1, 1))
                        }
                        className="px-3 py-1.5 bg-slate-800/90 hover:bg-blue-600 rounded-xl text-sky-200 hover:text-white border border-slate-700 shadow-[0_3px_0_#020617] active:translate-y-0.5 cursor-pointer flex items-center gap-1 text-xs font-mono font-black transition"
                      >
                        <ChevronLeft className="w-4 h-4" /> Prev
                      </button>

                      <div className="flex items-center gap-2.5">
                        <div className="p-1.5 rounded-xl bg-blue-500/20 border border-blue-400/40 shadow-inner">
                          <CalendarIcon className="w-4 h-4 text-sky-300" />
                        </div>
                        <span className="font-mono font-black text-sm sm:text-base tracking-wider uppercase drop-shadow">
                          {calendarMeta.monthLabel}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setCalendarRefDate(new Date());
                            setSelectedDate(getTodayIsoDate());
                          }}
                          className="px-2.5 py-1.5 bg-gradient-to-b from-sky-400 to-blue-600 hover:from-sky-300 text-white border border-sky-300/60 rounded-xl text-[10px] font-mono font-black shadow-[0_3px_0_#1e3a8a] active:translate-y-0.5 cursor-pointer transition"
                        >
                          Today
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setCalendarRefDate(new Date(calendarRefDate.getFullYear(), calendarRefDate.getMonth() + 1, 1))
                          }
                          className="px-3 py-1.5 bg-slate-800/90 hover:bg-blue-600 rounded-xl text-sky-200 hover:text-white border border-slate-700 shadow-[0_3px_0_#020617] active:translate-y-0.5 cursor-pointer flex items-center gap-1 text-xs font-mono font-black transition"
                        >
                          Next <ChevronRight className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-7 gap-2 px-3.5 pt-3 pb-1.5 text-center text-[10px] font-mono font-black uppercase bg-slate-100/90 border-b border-slate-200">
                    <div className="text-rose-600">Sun</div>
                    <div className="text-slate-600">Mon</div>
                    <div className="text-slate-600">Tue</div>
                    <div className="text-slate-600">Wed</div>
                    <div className="text-slate-600">Thu</div>
                    <div className="text-slate-600">Fri</div>
                    <div className="text-blue-600">Sat</div>
                  </div>

                  <div className="grid grid-cols-7 gap-2.5 p-3.5 bg-gradient-to-b from-slate-100/80 to-slate-200/60">
                    {Array.from({ length: calendarMeta.firstDayWeekday }, (_, idx) => (
                      <div
                        key={`empty-${idx}`}
                        className="h-14 rounded-xl bg-slate-200/45 border border-dashed border-slate-300/80 shadow-inner"
                      />
                    ))}

                    {calendarMeta.days.map((item) => {
                      const isSelected = selectedDate === item.formattedDate;
                      return (
                        <button
                          key={item.formattedDate}
                          type="button"
                          onClick={() => setSelectedDate(item.formattedDate)}
                          className={`cal3d-day-tile h-14 p-1.5 rounded-xl border-2 text-left flex flex-col justify-between cursor-pointer ${
                            isSelected
                              ? 'cal3d-day-selected text-white border-sky-300 z-10'
                              : item.hasReservation
                              ? 'cal3d-day-booked border-blue-400 text-blue-950'
                              : item.isToday
                              ? 'cal3d-day-idle border-blue-500 text-blue-900'
                              : 'cal3d-day-idle border-slate-200/90 text-slate-700'
                          }`}
                        >
                          <div className="flex items-center justify-between w-full gap-0.5">
                            <span
                              className={`text-[11px] font-mono font-black leading-none ${
                                item.isToday && !isSelected
                                  ? 'bg-blue-600 text-white px-1.5 py-0.5 rounded-md shadow-xs'
                                  : item.isWeekend && !isSelected
                                  ? 'text-rose-600'
                                  : ''
                              }`}
                            >
                              {item.dayNum}
                            </span>

                            {item.hasReservation && (
                              <span
                                className={`text-[9px] px-1.5 py-0.5 rounded-md font-mono font-black leading-none ${
                                  isSelected
                                    ? 'bg-white text-blue-700 shadow-xs'
                                    : 'bg-blue-600 text-white shadow-xs'
                                }`}
                              >
                                {item.count}
                              </span>
                            )}
                          </div>

                          {item.hasReservation ? (
                            <span
                              className={`text-[8.5px] font-mono font-bold truncate w-full px-1 py-0.5 rounded ${
                                isSelected
                                  ? 'bg-white/20 text-white'
                                  : 'bg-blue-100/90 text-blue-900 border border-blue-200'
                              }`}
                            >
                              {item.items[0]?.title}
                            </span>
                          ) : (
                            <span
                              className={`text-[8px] font-mono self-end font-bold ${
                                isSelected
                                  ? 'text-sky-200'
                                  : item.isToday
                                  ? 'text-blue-600'
                                  : 'text-slate-300'
                              }`}
                            >
                              {item.isToday ? 'Today' : '—'}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* SCHEDULE BELOW CALENDAR — ONLY INSTRUCTOR RESERVATIONS, EYE-ONLY READ-ONLY DETAILS */}
              <div className="p-4 rounded-2xl bg-gradient-to-b from-slate-900 to-slate-950 text-white border-2 border-blue-500/40 shadow-[0_6px_0_#020617] space-y-2.5">
                <div className="flex items-center justify-between border-b border-slate-800 pb-2 gap-2">
                  <span className="text-[11px] font-mono font-black text-sky-300 truncate">
                    SCHEDULE // {formatReadableDate(selectedDate).toUpperCase()}
                  </span>
                  <span className="text-[10px] font-mono font-black px-2 py-0.5 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-400/40 shrink-0">
                    ● Live Admin Sync • {selectedDateReservations.length} Scheduled
                  </span>
                </div>

                {selectedDateReservations.length === 0 ? (
                  <div className="py-4 text-center space-y-1">
                    <p className="text-xs font-black text-slate-300">
                      No reservations scheduled on {selectedDate}
                    </p>
                    <p className="text-[10.5px] text-slate-500">
                      Click &quot;New Reservation&quot; above to submit a laboratory reservation for this date.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                    {selectedDateReservations.map((res) => {
                      const matchedLab = dynamicLabs.find((l) => labsMatch(l.labName, res.labRoom));
                      return (
                        <div
                          key={res.id}
                          onClick={() => setReadOnlyScheduleItem(res)}
                          className="p-3 rounded-xl bg-slate-900/95 border border-slate-700 hover:border-sky-400 transition cursor-pointer space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span
                                  className={`px-2 py-0.5 rounded text-[9px] font-mono font-black uppercase shrink-0 ${getStatusBadgeCls(
                                    res.status
                                  )}`}
                                >
                                  {res.status}
                                </span>
                                <span className="text-xs font-black text-white truncate">{res.title}</span>
                                {matchedLab && (
                                  <span className="px-1.5 py-0.5 rounded bg-slate-800 text-emerald-300 border border-emerald-500/30 text-[9px] font-mono font-bold shrink-0">
                                    {matchedLab.availablePcs}/{matchedLab.totalPcs} Free • {matchedLab.labCondition}
                                  </span>
                                )}
                              </div>
                              <p className="text-[10.5px] font-mono text-sky-300 truncate">
                                {res.labRoom} • {res.startTime} – {res.endTime} • {res.pcsReserved} PCs
                              </p>
                            </div>

                            <div className="flex items-center shrink-0" onClick={(e) => e.stopPropagation()}>
                              <button
                                type="button"
                                onClick={() => setReadOnlyScheduleItem(res)}
                                className="p-2 rounded-lg bg-slate-800 hover:bg-blue-600 text-sky-300 hover:text-white transition cursor-pointer"
                                title="View Reservation Details"
                              >
                                <Eye className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          <div className="pt-1.5 border-t border-slate-800 flex items-center justify-between gap-2 text-[10px] font-mono">
                            <span
                              className={`truncate ${
                                isApprovedOrActive(res.status)
                                  ? 'text-emerald-300'
                                  : res.status === 'Pending'
                                  ? 'text-amber-300'
                                  : 'text-rose-300'
                              }`}
                            >
                              {getStatusLiveSummary(res)}
                            </span>
                            {res.adminNote && (
                              <span className="text-slate-400 truncate max-w-[42%]" title={res.adminNote}>
                                Note: {res.adminNote}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* READ-ONLY SCHEDULE DETAILS MODAL (OPENED FROM EYE ICON BELOW CALENDAR — DETAILS ONLY, NO EDIT/DELETE) */}
      {readOnlyScheduleItem && (
        <div
          onClick={() => setReadOnlyScheduleItem(null)}
          className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs z-50 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-3xl p-6 w-full max-w-md max-h-[92vh] overflow-y-auto border-2 border-blue-400 shadow-[0_12px_0_#1e3a8a] space-y-4"
          >
            <div className="flex justify-between items-center border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2">
                <Eye className="w-5 h-5 text-blue-600" />
                <h3 className="text-base font-black text-slate-900">Reservation Details</h3>
              </div>
              <button
                type="button"
                onClick={() => setReadOnlyScheduleItem(null)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="bg-gradient-to-r from-slate-900 via-blue-900 to-slate-900 text-white p-4 rounded-2xl border border-blue-400/40 space-y-2">
              <div className="flex justify-between items-start gap-2">
                <span className="font-black text-white text-sm">{readOnlyScheduleItem.title}</span>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-mono font-black shrink-0 ${getStatusBadgeCls(
                    readOnlyScheduleItem.status
                  )}`}
                >
                  {readOnlyScheduleItem.status}
                </span>
              </div>
              <p className="text-xs text-slate-300 font-medium leading-relaxed whitespace-pre-wrap">
                {readOnlyScheduleItem.purpose}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-xs text-slate-700 font-semibold">
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                <span className="text-[10px] text-slate-400 font-bold uppercase block">Laboratory Room</span>
                <span className="font-black text-slate-900">{readOnlyScheduleItem.labRoom}</span>
              </div>
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                <span className="text-[10px] text-slate-400 font-bold uppercase block">Reserved By</span>
                <span className="font-black text-slate-900">{readOnlyScheduleItem.reservedBy}</span>
              </div>
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                <span className="text-[10px] text-slate-400 font-bold uppercase block">Schedule Date &amp; Time</span>
                <span className="font-mono font-black text-blue-700">
                  {readOnlyScheduleItem.date} • {readOnlyScheduleItem.startTime} - {readOnlyScheduleItem.endTime}
                </span>
              </div>
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                <span className="text-[10px] text-slate-400 font-bold uppercase block">PCs Reserved</span>
                <span className="font-mono font-black text-indigo-700">
                  {readOnlyScheduleItem.pcsReserved} Workstations
                </span>
              </div>
            </div>

            <div
              className={`p-3 rounded-xl border text-[11px] font-bold flex items-center gap-2 ${
                isApprovedOrActive(readOnlyScheduleItem.status)
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : readOnlyScheduleItem.status === 'Pending'
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : 'bg-rose-50 border-rose-200 text-rose-900'
              }`}
            >
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>
                {readOnlyScheduleItem.status === 'Pending'
                  ? 'Waiting for Admin approval in Maintenance & Reservations.'
                  : `Admin Status: ${readOnlyScheduleItem.status}${
                      readOnlyScheduleItem.adminNote ? ` — ${readOnlyScheduleItem.adminNote}` : ''
                    }`}
              </span>
            </div>

            <button
              type="button"
              onClick={() => setReadOnlyScheduleItem(null)}
              className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 text-sky-300 font-black rounded-xl text-xs cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      )}

      {/* READ-ONLY LIVE LAB DETAILS MODAL (CLICKING LAB OVERVIEW CARDS) */}
      {inspectLabDetail && (() => {
        const readyPct =
          inspectLabDetail.totalPcs > 0
            ? Math.round((inspectLabDetail.availablePcs / inspectLabDetail.totalPcs) * 100)
            : 0;
        const labActiveMaint = adminMaintTasks.filter(
          (t: any) => !isClosedMaintStatus(t.status) && labsMatch(t.lab || '', inspectLabDetail.shortName)
        );
        const labUpcomingBookings = reservations.filter(
          (r) => r.date >= todayIso && r.status !== 'Rejected' && labsMatch(r.labRoom, inspectLabDetail.shortName)
        );

        return (
          <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs z-50 flex items-center justify-center p-4">
            <div className="bg-white rounded-3xl p-6 w-full max-w-md max-h-[92vh] overflow-y-auto border-2 border-blue-400 shadow-[0_12px_0_#1e3a8a] space-y-4">
              <div className="flex justify-between items-center border-b border-slate-200 pb-3">
                <div className="flex items-center gap-2">
                  <Server className="w-5 h-5 text-blue-600" />
                  <h3 className="text-base font-black text-slate-900">Laboratory Availability Details</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setInspectLabDetail(null)}
                  className="text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="bg-gradient-to-r from-slate-950 via-blue-950 to-slate-900 text-white p-4 rounded-2xl border border-blue-400/40 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="text-[10px] font-mono text-sky-300 uppercase block">
                      {inspectLabDetail.roomCode} • {activeCampus}
                    </span>
                    <h4 className="text-base font-black text-white">{inspectLabDetail.labName}</h4>
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-mono font-black shrink-0 ${
                      inspectLabDetail.labCondition === 'Under Maintenance'
                        ? 'bg-amber-400 text-slate-950'
                        : inspectLabDetail.labCondition === 'Offline'
                        ? 'bg-rose-600 text-white'
                        : inspectLabDetail.labCondition === 'In Session'
                        ? 'bg-sky-400 text-slate-950'
                        : 'bg-emerald-500 text-white'
                    }`}
                  >
                    {inspectLabDetail.labCondition.toUpperCase()}
                  </span>
                </div>

                <div className="space-y-1">
                  <div className="flex justify-between text-[10.5px] font-mono">
                    <span className="text-slate-300">Workstation Readiness</span>
                    <span className="text-emerald-300 font-black">
                      {inspectLabDetail.availablePcs}/{inspectLabDetail.totalPcs} Free ({readyPct}%)
                    </span>
                  </div>
                  <div className="w-full h-2 bg-slate-950 rounded-full overflow-hidden border border-white/10">
                    <div
                      className="h-full bg-gradient-to-r from-emerald-400 to-sky-400 rounded-full"
                      style={{ width: `${Math.min(100, Math.max(4, readyPct))}%` }}
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-4 gap-2 text-center font-mono text-xs">
                <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200">
                  <span className="text-[9px] text-emerald-700 font-black uppercase block">Free</span>
                  <strong className="text-base text-emerald-800">{inspectLabDetail.availablePcs}</strong>
                </div>
                <div className="p-2.5 rounded-xl bg-blue-50 border border-blue-200">
                  <span className="text-[9px] text-blue-700 font-black uppercase block">In Use</span>
                  <strong className="text-base text-blue-800">{inspectLabDetail.inUsePcs}</strong>
                </div>
                <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200">
                  <span className="text-[9px] text-amber-800 font-black uppercase block">Maint</span>
                  <strong className="text-base text-amber-900">{inspectLabDetail.maintenancePcs}</strong>
                </div>
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200">
                  <span className="text-[9px] text-rose-700 font-black uppercase block">Offline</span>
                  <strong className="text-base text-rose-800">{inspectLabDetail.offlinePcs}</strong>
                </div>
              </div>

              {labActiveMaint.length > 0 && (
                <div className="p-3 rounded-2xl bg-amber-50 border border-amber-300 space-y-1.5 text-xs">
                  <span className="text-[10px] font-mono font-black text-amber-800 uppercase flex items-center gap-1">
                    <Wrench className="w-3.5 h-3.5" /> Active Admin Maintenance ({labActiveMaint.length})
                  </span>
                  {labActiveMaint.map((mt: any, idx: number) => (
                    <div key={mt.id || idx} className="text-[11px] font-bold text-amber-950 flex justify-between gap-2">
                      <span className="truncate">{mt.title} ({mt.pcRange})</span>
                      <span className="font-mono text-[10px] shrink-0">{mt.scheduledDate}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2 text-xs">
                <span className="text-[10px] font-mono font-black text-slate-500 uppercase block">
                  Scheduled Reservations for {inspectLabDetail.shortName} ({labUpcomingBookings.length})
                </span>
                {labUpcomingBookings.length === 0 ? (
                  <p className="text-[11px] text-slate-500 font-medium">
                    No active or upcoming reservations scheduled for this laboratory.
                  </p>
                ) : (
                  <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                    {labUpcomingBookings.map((b) => (
                      <div
                        key={b.id}
                        className="p-2 rounded-xl bg-white border border-slate-200 flex items-center justify-between gap-2 text-[11px]"
                      >
                        <div className="min-w-0">
                          <p className="font-black text-slate-900 truncate">{b.title}</p>
                          <span className="text-[10px] font-mono text-slate-500">
                            {b.date} • {b.startTime} - {b.endTime} • {b.reservedBy}
                          </span>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded text-[9px] font-mono font-black shrink-0 ${getStatusBadgeCls(
                            b.status
                          )}`}
                        >
                          {b.status}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => setInspectLabDetail(null)}
                className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 text-sky-300 font-black rounded-xl text-xs cursor-pointer"
              >
                Close Details
              </button>
            </div>
          </div>
        );
      })()}

      {/* DELETE CONFIRMATION MODAL */}
      {reservationToDelete && (
        <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-6 w-full max-w-sm border-2 border-rose-400 shadow-[0_10px_0_#9f1239] space-y-4 text-center">
            <div className="w-12 h-12 bg-rose-100 text-rose-600 rounded-2xl flex items-center justify-center mx-auto border border-rose-200">
              <Trash2 className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h3 className="text-base font-black text-slate-900">Delete Reservation?</h3>
              <p className="text-xs text-slate-500 font-medium">
                Remove <span className="font-black text-slate-900">{reservationToDelete.title}</span> (
                {reservationToDelete.labRoom}) on {reservationToDelete.date}?
              </p>
            </div>
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setReservationToDelete(null)}
                className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-black rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDelete()}
                className="flex-1 py-2.5 bg-rose-600 hover:bg-rose-500 text-white text-xs font-black rounded-xl shadow-[0_4px_0_#881337] cursor-pointer"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* INSPECT & EDIT RESERVATION MODAL (APPROVED -> CLEAN SEPARATE 2 FIELDS FOR STUDENT PCs, NEVER REVERTS) */}
      {inspectReservation && (
        <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-6 w-full max-w-md max-h-[92vh] overflow-y-auto border-2 border-blue-400 shadow-[0_12px_0_#1e3a8a] space-y-4">
            <div className="flex justify-between items-center border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2">
                <CalendarIcon className="w-5 h-5 text-blue-600" />
                <h3 className="text-base font-black text-slate-900">
                  {isEditing ? 'Edit My Reservation' : 'Reservation Details'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setInspectReservation(null)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {isEditing ? (
              <div className="space-y-3 text-xs font-bold text-slate-700">
                {inspectReservation.status === 'Pending' ? (
                  <>
                    <div>
                      <label className="block mb-1">Reservation Title / Course Subject</label>
                      <input
                        type="text"
                        value={inspectReservation.title}
                        onChange={(e) => setInspectReservation({ ...inspectReservation, title: e.target.value })}
                        className="w-full bg-slate-50 p-2.5 rounded-xl border-2 border-slate-300 text-slate-900 font-black focus:border-blue-600 outline-none"
                      />
                    </div>

                    <div>
                      <label className="block mb-1">
                        Laboratory Room <span className="text-[10px] text-blue-600 font-semibold">(Type or Select)</span>
                      </label>
                      <DualLabRoomPicker
                        value={inspectReservation.labRoom}
                        labs={dynamicLabs}
                        onChange={(val, matched) =>
                          setInspectReservation({
                            ...inspectReservation,
                            labRoom: val,
                            pcsReserved: matched
                              ? Math.max(1, matched.availablePcs || matched.totalPcs)
                              : inspectReservation.pcsReserved
                          })
                        }
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block mb-1">Schedule Date</label>
                        <input
                          type="date"
                          value={inspectReservation.date}
                          onChange={(e) => setInspectReservation({ ...inspectReservation, date: e.target.value })}
                          className="w-full bg-slate-50 p-2.5 rounded-xl border-2 border-slate-300 text-slate-900 font-mono font-black focus:border-blue-600 outline-none"
                        />
                      </div>
                      <div>
                        <label className="block mb-1">PCs Reserved</label>
                        <input
                          type="number"
                          min={1}
                          max={60}
                          value={inspectReservation.pcsReserved}
                          onChange={(e) =>
                            setInspectReservation({
                              ...inspectReservation,
                              pcsReserved: Math.max(1, Number(e.target.value) || 1)
                            })
                          }
                          className="w-full bg-slate-50 p-2.5 rounded-xl border-2 border-slate-300 text-slate-900 font-mono font-black focus:border-blue-600 outline-none"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block mb-1">Start Time</label>
                        <input
                          type="text"
                          list="time-slot-suggestions"
                          value={inspectReservation.startTime}
                          onChange={(e) => setInspectReservation({ ...inspectReservation, startTime: e.target.value })}
                          className="w-full bg-slate-50 p-2.5 rounded-xl border-2 border-slate-300 text-slate-900 font-mono font-bold focus:border-blue-600 outline-none"
                        />
                      </div>
                      <div>
                        <label className="block mb-1">End Time</label>
                        <input
                          type="text"
                          list="time-slot-suggestions"
                          value={inspectReservation.endTime}
                          onChange={(e) => setInspectReservation({ ...inspectReservation, endTime: e.target.value })}
                          className="w-full bg-slate-50 p-2.5 rounded-xl border-2 border-slate-300 text-slate-900 font-mono font-bold focus:border-blue-600 outline-none"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block mb-1">Purpose / Laboratory Activities</label>
                      <textarea
                        rows={3}
                        value={inspectReservation.purpose}
                        onChange={(e) => setInspectReservation({ ...inspectReservation, purpose: e.target.value })}
                        className="w-full bg-slate-50 p-2.5 rounded-xl border-2 border-slate-300 text-slate-900 font-medium focus:border-blue-600 outline-none resize-none"
                      />
                    </div>
                  </>
                ) : (
                  <>
                    <div className="p-3 rounded-2xl bg-slate-100 border border-slate-200 grid grid-cols-2 gap-2 text-[11px]">
                      <div>
                        <span className="text-[9.5px] font-mono text-slate-400 uppercase block">Laboratory Room</span>
                        <strong className="text-slate-900">{inspectReservation.labRoom}</strong>
                      </div>
                      <div>
                        <span className="text-[9.5px] font-mono text-slate-400 uppercase block">Admin Status</span>
                        <strong className="font-mono text-emerald-700">{inspectReservation.status}</strong>
                      </div>
                      <div className="col-span-2">
                        <span className="text-[9.5px] font-mono text-slate-400 uppercase block flex items-center gap-1">
                          <Lock className="w-3 h-3" /> Locked Slot (Read-Only)
                        </span>
                        <strong className="font-mono text-blue-700">
                          {inspectReservation.date} ({inspectReservation.startTime} - {inspectReservation.endTime}) • {inspectReservation.pcsReserved} PCs
                        </strong>
                      </div>
                    </div>

                    <div>
                      <label className="block mb-1 text-slate-900">
                        Reservation Title / Course Subject <span className="text-rose-600">*</span>
                      </label>
                      <input
                        type="text"
                        autoFocus
                        value={approvedTitleDraft}
                        onChange={(e) => setApprovedTitleDraft(e.target.value)}
                        placeholder="Type course subject or activity title for students..."
                        className="w-full bg-slate-50 p-2.5 rounded-xl border-2 border-slate-300 text-slate-900 font-black focus:border-blue-600 focus:bg-white outline-none"
                      />
                    </div>

                    <div>
                      <label className="block mb-1 text-slate-900">
                        Purpose / Laboratory Activities <span className="text-rose-600">*</span>
                      </label>
                      <textarea
                        rows={3}
                        value={approvedPurposeDraft}
                        onChange={(e) => setApprovedPurposeDraft(e.target.value)}
                        placeholder="Type the laboratory instructions for students..."
                        className="w-full bg-slate-50 p-2.5 rounded-xl border-2 border-slate-300 text-slate-900 font-medium focus:border-blue-600 focus:bg-white outline-none resize-none"
                      />
                    </div>
                  </>
                )}

                <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setIsEditing(false)}
                    className="px-4 py-2 bg-slate-100 text-slate-700 rounded-xl text-xs font-black cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveEdit}
                    className="inst-blue-btn px-5 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-black cursor-pointer"
                  >
                    {isApprovedOrActive(inspectReservation.status) ? 'Send to Student PCs' : 'Save Changes'}
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4 text-xs">
                <div className="bg-gradient-to-r from-slate-900 via-blue-900 to-slate-900 text-white p-4 rounded-2xl border border-blue-400/40 space-y-2">
                  <div className="flex justify-between items-start gap-2">
                    <span className="font-black text-white text-sm">{inspectReservation.title}</span>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[10px] font-mono font-black shrink-0 ${getStatusBadgeCls(
                        inspectReservation.status
                      )}`}
                    >
                      {inspectReservation.status}
                    </span>
                  </div>
                  <p className="text-slate-300 font-medium leading-relaxed">{inspectReservation.purpose}</p>
                </div>

                {/* LOCKED SLOT DETAILS (ALWAYS READ-ONLY) */}
                <div className="grid grid-cols-2 gap-2.5 text-slate-700 font-semibold">
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                    <span className="text-[10px] text-slate-400 font-bold uppercase block">Laboratory Room</span>
                    <span className="font-black text-slate-900">{inspectReservation.labRoom}</span>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                    <span className="text-[10px] text-slate-400 font-bold uppercase block">Reserved By</span>
                    <span className="font-black text-slate-900">{inspectReservation.reservedBy}</span>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                    <span className="text-[10px] text-slate-400 font-bold uppercase block">Schedule Date &amp; Time</span>
                    <span className="font-mono font-black text-blue-700">
                      {inspectReservation.date} • {inspectReservation.startTime} - {inspectReservation.endTime}
                    </span>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                    <span className="text-[10px] text-slate-400 font-bold uppercase block">PCs Reserved</span>
                    <span className="font-mono font-black text-indigo-700">
                      {inspectReservation.pcsReserved} Workstations
                    </span>
                  </div>
                </div>

                {/* ADMIN APPROVAL GATE: WAITING TEXT UNTIL APPROVED -> CLEAN BLANK 2 FIELDS FOR STUDENT POST */}
                {isApprovedOrActive(inspectReservation.status) ? (
                  <form
                    onSubmit={handlePostApprovedCourseToStudents}
                    className="p-4 rounded-2xl bg-emerald-50/75 border-2 border-emerald-300 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-mono font-black text-emerald-800 uppercase flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                        Post Activity to Student PCs
                      </span>
                      {inspectReservation.postedToStudentsAt && (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[9px] font-mono font-black">
                          Sent {inspectReservation.postedToStudentsAt}
                        </span>
                      )}
                    </div>

                    <div className="space-y-2.5 font-bold text-slate-700">
                      <div>
                        <label className="block mb-1 text-slate-900">
                          Reservation Title / Course Subject <span className="text-rose-600">*</span>
                        </label>
                        <input
                          type="text"
                          value={approvedTitleDraft}
                          onChange={(e) => setApprovedTitleDraft(e.target.value)}
                          placeholder="Type course subject or activity title for students..."
                          className="w-full bg-white p-2.5 rounded-xl border-2 border-emerald-300 text-slate-900 font-black focus:border-blue-600 outline-none"
                          required
                        />
                      </div>

                      <div>
                        <label className="block mb-1 text-slate-900">
                          Purpose / Laboratory Activities <span className="text-rose-600">*</span>
                        </label>
                        <textarea
                          rows={3}
                          value={approvedPurposeDraft}
                          onChange={(e) => setApprovedPurposeDraft(e.target.value)}
                          placeholder="Type laboratory activity instructions for students..."
                          className="w-full bg-white p-2.5 rounded-xl border-2 border-emerald-300 text-slate-900 font-medium focus:border-blue-600 outline-none resize-none"
                          required
                        />
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={!approvedTitleDraft.trim() || !approvedPurposeDraft.trim()}
                      className="inst-blue-btn w-full py-2.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white rounded-xl text-xs font-black cursor-pointer flex items-center justify-center gap-1.5"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Send to Student PCs</span>
                    </button>
                  </form>
                ) : (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-[11px] font-bold text-amber-900 flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>
                      {inspectReservation.status === 'Pending'
                        ? 'Waiting for Admin approval in Maintenance & Reservations.'
                        : `Admin Status: ${inspectReservation.status}${
                            inspectReservation.adminNote ? ` — ${inspectReservation.adminNote}` : ''
                          }`}
                    </span>
                  </div>
                )}

                <div className="flex justify-between items-center pt-2 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => setReservationToDelete(inspectReservation)}
                    className="text-rose-600 hover:underline font-black cursor-pointer flex items-center gap-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Delete Reservation
                  </button>
                  {!isApprovedOrActive(inspectReservation.status) && (
                    <button
                      type="button"
                      onClick={() => setIsEditing(true)}
                      className="px-4 py-2 bg-slate-900 text-sky-300 rounded-xl text-xs font-black cursor-pointer flex items-center gap-1.5"
                    >
                      <Edit3 className="w-3.5 h-3.5" /> Edit Details
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* CREATE RESERVATION MODAL (OPENED ONLY FROM "NEW RESERVATION" BUTTON) */}
      {isAddModalOpen && (
        <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <form
            onSubmit={handleAddReservation}
            className="bg-white rounded-3xl p-6 w-full max-w-md max-h-[92vh] overflow-y-auto border-2 border-blue-400 shadow-[0_12px_0_#1e3a8a] space-y-4"
          >
            <div className="flex justify-between items-center border-b border-slate-200 pb-3">
              <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
                <Plus className="w-5 h-5 text-blue-600" />
                <span>New Laboratory Reservation</span>
              </h3>
              <button
                type="button"
                onClick={() => setIsAddModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div
              className={`p-3 rounded-2xl border-2 text-xs font-mono flex items-center gap-2.5 ${
                !isTimeRangeValid
                  ? 'bg-rose-950 text-rose-200 border-rose-400'
                  : conflictingMaintTask || conflictingReservation
                  ? 'bg-amber-950 text-amber-200 border-amber-400'
                  : 'bg-slate-900 text-sky-300 border-blue-400/50'
              }`}
            >
              {!isTimeRangeValid || conflictingMaintTask || conflictingReservation ? (
                <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              )}
              <div>
                <span className="text-[9.5px] font-black uppercase block">
                  {!isTimeRangeValid
                    ? 'INVALID TIME RANGE'
                    : conflictingMaintTask
                    ? 'ADMIN PREVENTIVE MAINTENANCE ACTIVE ON THIS LAB'
                    : conflictingReservation
                    ? 'TIME SLOT OVERLAP — SENT FOR ADMIN REVIEW'
                    : 'STATUS: PENDING ADMIN APPROVAL'}
                </span>
                <span className="text-[11px] font-bold text-white">
                  {!isTimeRangeValid
                    ? 'End Time must be later than Start Time.'
                    : conflictingMaintTask
                    ? `${conflictingMaintTask.title} (${conflictingMaintTask.pcRange}) • ${conflictingMaintTask.scheduledDate}`
                    : conflictingReservation
                    ? `Overlaps with "${conflictingReservation.title}" (${conflictingReservation.startTime} - ${conflictingReservation.endTime})`
                    : 'Sent to Admin for approval. Once approved, you can post & notify Student PCs.'}
                </span>
              </div>
            </div>

            <div className="space-y-3 text-xs font-bold text-slate-700">
              <div>
                <label className="block mb-1">
                  Reservation Title / Course Subject <span className="text-rose-600">*</span>
                </label>
                <input
                  type="text"
                  autoFocus
                  placeholder="e.g. IS 301 Enterprise Architecture Practical"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  className="w-full bg-slate-50 p-2.5 rounded-xl border-2 border-slate-300 text-slate-900 font-black focus:border-blue-600 focus:bg-white outline-none"
                  required
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label>
                    Laboratory Room <span className="text-rose-600">*</span>
                  </label>
                  <span className="text-[10px] font-mono font-bold text-blue-600">Type or Choose Option</span>
                </div>
                <DualLabRoomPicker
                  value={newLabRoom}
                  labs={dynamicLabs}
                  onChange={(val, matched) => {
                    setNewLabRoom(val);
                    if (matched) setNewPcsReserved(Math.max(1, matched.availablePcs || matched.totalPcs));
                  }}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1">Reserved By (Instructor)</label>
                  <input
                    type="text"
                    value={currentInstructor.name}
                    readOnly
                    className="w-full bg-slate-100 p-2.5 rounded-xl border-2 border-slate-200 text-slate-600 font-bold outline-none cursor-not-allowed"
                  />
                </div>
                <div>
                  <label className="block mb-1">PCs Reserved</label>
                  <input
                    type="number"
                    min={1}
                    max={60}
                    value={newPcsReserved}
                    onChange={(e) => setNewPcsReserved(Math.max(1, Number(e.target.value) || 1))}
                    className="w-full bg-slate-50 p-2.5 rounded-xl border-2 border-slate-300 text-slate-900 font-mono font-black focus:border-blue-600 focus:bg-white outline-none"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block mb-1">Schedule Date</label>
                  <input
                    type="date"
                    value={newDate}
                    onChange={(e) => setNewDate(e.target.value)}
                    className="w-full bg-slate-50 p-2.5 rounded-xl border-2 border-slate-300 text-slate-900 font-mono font-black text-[11px] focus:border-blue-600 focus:bg-white outline-none"
                    required
                  />
                </div>
                <div>
                  <label className="block mb-1">Start Time</label>
                  <input
                    type="text"
                    list="time-slot-suggestions"
                    value={newStartTime}
                    onChange={(e) => setNewStartTime(e.target.value)}
                    className="w-full bg-slate-50 p-2.5 rounded-xl border-2 border-slate-300 text-slate-900 font-mono font-bold text-[11px] focus:border-blue-600 focus:bg-white outline-none"
                    required
                  />
                </div>
                <div>
                  <label className="block mb-1">End Time</label>
                  <input
                    type="text"
                    list="time-slot-suggestions"
                    value={newEndTime}
                    onChange={(e) => setNewEndTime(e.target.value)}
                    className={`w-full bg-slate-50 p-2.5 rounded-xl border-2 text-slate-900 font-mono font-bold text-[11px] focus:bg-white outline-none ${
                      !isTimeRangeValid ? 'border-rose-400 focus:border-rose-600' : 'border-slate-300 focus:border-blue-600'
                    }`}
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block mb-1">
                  Purpose / Laboratory Activities <span className="text-rose-600">*</span>
                </label>
                <textarea
                  rows={3}
                  placeholder="Describe the laboratory activity..."
                  value={newPurpose}
                  onChange={(e) => setNewPurpose(e.target.value)}
                  className="w-full bg-slate-50 p-2.5 rounded-xl border-2 border-slate-300 text-slate-900 font-medium focus:border-blue-600 focus:bg-white outline-none resize-none"
                  required
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setIsAddModalOpen(false)}
                className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-black cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!isTimeRangeValid || !newLabRoom.trim() || !newTitle.trim() || !newPurpose.trim()}
                className="inst-blue-btn px-5 py-2.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-xl text-xs font-black cursor-pointer flex items-center gap-1.5"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Submit Reservation</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export default ReservationsView;