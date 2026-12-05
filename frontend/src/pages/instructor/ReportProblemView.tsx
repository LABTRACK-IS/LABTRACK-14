import React, { useState, useRef, useMemo, useEffect, useCallback } from 'react';
import {
  Clock,
  Wrench,
  Trash2,
  Search,
  Upload,
  Paperclip,
  ShieldAlert,
  X,
  Save,
  Eye,
  Laptop,
  Tag,
  AlertCircle,
  FileText,
  Activity,
  Layers,
  CheckCircle,
  Sparkles,
  RefreshCw,
  Download,
  Edit3,
  Monitor,
  ClipboardList,
  Image as ImageIcon,
  ShieldCheck,
} from 'lucide-react';
import { apiClient } from '@/lib/api-client';
import { useRealtime } from '@/hooks/useRealtime';

export type PriorityLevel = 'Low' | 'Medium' | 'High' | 'Urgent';
export type TicketStatus = 'Pending' | 'In Progress' | 'Resolved' | 'Cancelled';

export interface IssueTicket {
  id: string;
  ticketNo: string;
  lab: string;
  workstation: string;
  category: string;
  priority: PriorityLevel;
  title: string;
  description: string;
  status: TicketStatus;
  reportedBy: string;
  reportedByUserId?: string;
  reporterType?: 'FACULTY' | 'STUDENT' | 'ADMIN';
  createdAt: string;
  attachmentUrl?: string;
  timeline?: { status: string; date: string; updatedBy: string }[];
}

const STORAGE_KEY = 'labtrack_real_instructor_requests_v1';
const MY_TICKET_IDS_KEY = 'labtrack_instructor_my_ticket_ids_v1';
const DELETED_IDS_KEY = 'labtrack_deleted_instructor_request_ids_v1';
const PHOTO_CACHE_KEY = 'labtrack_report_photos';
const SERVICE_DESK_SHARED_KEY = 'labtrack_service_tickets_v4';
const REALTIME_CHANNEL_NAME = 'labtrack_realtime_bus';
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMPTY_GUID = '00000000-0000-0000-0000-000000000000';

const STUDENT_PORTAL_CATEGORIES = new Set([
  'no display / black screen',
  'no power / will not turn on',
  'keyboard problem / keys not working',
  'mouse disconnected / unresponsive',
  'monitor flicker / glitch / lines',
  'internet / network offline',
  'audio / headset no sound',
  'software / os / application error',
  'system lag / freezing / slow os',
  'missing equipment / stolen cable',
  'physical damage / broken desk or chair',
  'overheating / noisy fan',
  'general technical issue',
]);

const isValidGuid = (val: unknown): boolean => {
  const s = String(val || '').trim().toLowerCase();
  return Boolean(s && UUID_REGEX.test(s) && s !== EMPTY_GUID);
};

// Unified PC tag normalizers (1:1 aligned with Admin IssueServiceDeskView & Inventory)
const canonicalPcTag = (raw?: unknown): string => {
  const s = String(raw || '').trim().toUpperCase().replace(/^#/, '');
  if (!s || s === 'UNASSIGNED') return '';
  const m = s.match(/^(?:PC|WS)?[-_ ]*0*(\d+)$/i);
  if (m) return `PC-${parseInt(m[1], 10)}`;
  return s;
};

const formatPcCode = (raw?: unknown): string => {
  const s = String(raw || '').trim().toUpperCase().replace(/^#/, '');
  if (!s || UUID_REGEX.test(s)) return '';
  const m = s.match(/^(?:PC|WS)?[-_ ]*0*(\d+)$/i);
  if (m) return `PC-${String(parseInt(m[1], 10)).padStart(3, '0')}`;
  return s;
};

const extractPcTagFromText = (text?: string): string => {
  const m = String(text || '').match(/\b(PC-?\d+|WS-?\d+|[A-Z0-9]+-PC\d+)\b/i);
  return m ? formatPcCode(m[1]) : '';
};

const shortLabKey = (raw?: string): string =>
  String(raw || '').split('(')[0].trim().toLowerCase();

const parseSmartTimestampMs = (raw?: string | number | null): number => {
  if (!raw) return 0;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  const str = String(raw).trim();
  if (!str || str.startsWith('0001-01-01') || str.startsWith('1970-01-01')) return 0;
  const direct = new Date(str).getTime();
  if (!str.endsWith('Z') && !/[+-]\d{2}:?\d{2}$/.test(str) && str.includes('T')) {
    const utc = new Date(str + 'Z').getTime();
    const now = Date.now();
    if (!Number.isNaN(utc) && Math.abs(now - utc) < Math.abs(now - direct)) return utc;
  }
  return Number.isNaN(direct) ? 0 : direct;
};

const normalizeDynamicInventoryStatus = (raw: unknown): string | undefined => {
  const cleaned = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
  if (!cleaned || cleaned === 'NULL' || cleaned === 'UNDEFINED') return undefined;
  if (cleaned === 'IN_TRANSIT' || cleaned.includes('TRANSIT')) return 'IN_TRANSIT';
  if (cleaned === 'IN_PROGRESS' || cleaned === 'INPROGRESS' || cleaned.includes('PROGRESS')) return 'IN_PROGRESS';
  if (cleaned.includes('COMPLET') || cleaned.includes('DELIVER') || cleaned.includes('RESOLV')) return 'COMPLETED';
  if (cleaned.includes('REJECT') || cleaned.includes('CANCEL')) return 'REJECTED';
  if (cleaned.includes('PEND')) return 'PENDING';
  return cleaned;
};

const mapInventoryStatusToInstructorStatus = (invSt?: string): TicketStatus => {
  const u = String(invSt || '').trim().toUpperCase();
  if (u === 'COMPLETED' || u === 'RESOLVED') return 'Resolved';
  if (u === 'IN_TRANSIT' || u === 'IN_PROGRESS') return 'In Progress';
  if (u === 'REJECTED' || u === 'CANCELLED') return 'Cancelled';
  return 'Pending';
};

// ============================================================================
// PERSISTENT HELPERS (SURVIVE PAGE REFRESH & LOGOUT/LOGIN)
// ============================================================================
const readStringSet = (key: string): Set<string> => {
  try {
    const raw = JSON.parse(localStorage.getItem(key) || '[]');
    return new Set(Array.isArray(raw) ? raw.map((x: unknown) => String(x).toLowerCase()) : []);
  } catch {
    return new Set();
  }
};

const writeStringSet = (key: string, set: Set<string>) => {
  try {
    localStorage.setItem(key, JSON.stringify(Array.from(set).slice(-300)));
  } catch {}
};

const readStudentTicketHints = (): { ids: Set<string>; descs: Set<string> } => {
  const ids = new Set<string>();
  const descs = new Set<string>();
  try {
    const desk = JSON.parse(localStorage.getItem(SERVICE_DESK_SHARED_KEY) || '[]');
    if (Array.isArray(desk)) {
      desk.forEach((d: any) => {
        const rt = String(d?.reporterType || d?.reporterRole || d?.role || '').toUpperCase();
        if (rt.includes('STUDENT')) {
          const id = String(d?.id || '').trim().toLowerCase();
          if (id) ids.add(id);
          const desc = String(d?.description || '').trim().toLowerCase();
          if (desc.length >= 6) descs.add(desc);
        }
      });
    }
  } catch {}
  return { ids, descs };
};

const isStudentReportItem = (
  item: any,
  studentHints?: { ids: Set<string>; descs: Set<string> }
): boolean => {
  if (!item) return false;
  const idLower = String(item.id || '').trim().toLowerCase();
  if (studentHints && idLower && studentHints.ids.has(idLower)) return true;

  const roleStr = [
    item.reporterType,
    item.reporterRole,
    item.reportedByRole,
    item.userRole,
    item.role,
    item.source,
  ]
    .filter(Boolean)
    .join(' ')
    .toUpperCase();

  if (roleStr.includes('STUDENT')) return true;

  if (
    item.studentName ||
    (item.studentId && /^STU[-_ ]?/i.test(String(item.studentId).trim()))
  ) {
    return true;
  }

  const repNameLower = String(
    item.reportedByName || item.reporterName || item.reportedBy || ''
  )
    .trim()
    .toLowerCase();
  if (
    /\(\s*student\s*\)/i.test(repNameLower) ||
    repNameLower === 'student' ||
    repNameLower === 'student reporter'
  ) {
    return true;
  }

  const titleLower = String(item.title || '').trim().toLowerCase();
  const catLower = String(item.category || '').trim().toLowerCase();
  if (
    STUDENT_PORTAL_CATEGORIES.has(titleLower) ||
    STUDENT_PORTAL_CATEGORIES.has(catLower)
  ) {
    return true;
  }

  const descLower = String(item.description || '').trim().toLowerCase();
  if (
    studentHints &&
    descLower.length >= 6 &&
    studentHints.descs.has(descLower) &&
    !roleStr.includes('FACULT') &&
    !roleStr.includes('INSTRUCT')
  ) {
    return true;
  }

  return false;
};

const readStoredTickets = (): IssueTicket[] => {
  try {
    const deleted = readStringSet(DELETED_IDS_KEY);
    const studentHints = readStudentTicketHints();
    const saved = localStorage.getItem(STORAGE_KEY);
    if (!saved) return [];
    const parsed = JSON.parse(saved);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (t: any) =>
        t &&
        t.id &&
        !deleted.has(String(t.id).toLowerCase()) &&
        !isStudentReportItem(t, studentHints)
    );
  } catch {
    return [];
  }
};

const writeStoredTickets = (list: IssueTicket[]) => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {}
};

const broadcastRealtime = (type: string, payload?: any) => {
  const msg = {
    type,
    ...(payload && typeof payload === 'object' ? payload : {}),
    payload,
    _localSource: 'instructor_report_problem',
    ts: Date.now(),
  };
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

const formatFacultyReporterLabel = (name: string): string => {
  const clean = name.trim() || 'Faculty Instructor';
  if (/\b(faculty|instructor|prof\.?|teacher)\b/i.test(clean)) return clean;
  return `${clean} (Faculty)`;
};

// ============================================================================
// SMART AUTO-DETECT ISSUE CATEGORY & PRIORITY ENGINE
// 1:1 Aligned with Admin IssueServiceDeskView (English & Taglish rules)
// ============================================================================
const autoDetectIssueClassification = (
  titleText: string,
  descText: string
): { category: string; priority: PriorityLevel } => {
  const combined = `${titleText} ${descText}`.toLowerCase();

  let category = 'Hardware Issue';
  if (
    /\b(power|psu|outlet|avr|ups|breaker|aircon|spark|smoke|umuusok|sunog|grounded|kuryente|no\s*power|walang\s*power|won'?t\s*turn\s*on|ayaw\s*bumukas|ayaw\s*mag[\s-]*on)\b/i.test(
      combined
    )
  ) {
    category = 'Facility / Power';
  } else if (
    /\b(network|lan|internet|dhcp|ip\s*address|rj45|wifi|ethernet|switch|router|walang\s*internet|walang\s*connection|disconnected)\b/i.test(
      combined
    )
  ) {
    category = 'Network / Connectivity';
  } else if (
    /\b(python|windows|os|software|bsod|blue\s*screen|driver|cuda|ide|visual\s*studio|compiler|browser|chrome|login|virus|ransomware|malware|update|install)\b/i.test(
      combined
    )
  ) {
    category = 'Software / OS';
  } else if (
    /\b(mouse|keyboard|keycap|cable|hdmi|vga|usb|headset|earphone|webcam|printer|speaker|microphone|mousepad)\b/i.test(
      combined
    )
  ) {
    category = 'Peripheral / Cable';
  }

  let priority: PriorityLevel = 'Medium';
  if (
    /\b(urgent|critical|smoke|smoky|smoking|umuusok|usok|fire|burning|burnt|burned|apoy|sunog|nasunog|spark|sparking|short\s*circuit|exploded|melted|electric\s*shock|grounded|kuryente|power\s*surge|water\s*spill|liquid\s*damage|nabasa|no\s*power|walang\s*power|dead\s*pc|patay\s*(ang\s*)?pc|totally\s*dead|won'?t\s*turn\s*on|will\s*not\s*turn\s*on|cannot\s*turn\s*on|ayaw\s*bumukas|ayaw\s*mag[\s-]*on|hindi\s*(nag[\s-]*on|bumubukas)|motherboard|mobo|psu|power\s*supply|no\s*display|walang\s*display|black\s*screen|blank\s*screen|cracked\s*screen|basag|broken\s*monitor|dead\s*monitor|bsod|blue\s*screen|boot\s*loop|kernel\s*panic|server\s*down|ransomware|overheat|overheating|sobrang\s*init|auto\s*shutdown|namamatay|won'?t\s*boot|cannot\s*boot|boot\s*failure|os\s*corrupt|disk\s*error|beep\s*code|freezing|frozen|nagha[\s-]*hang|system\s*hang|no\s*internet|walang\s*internet|network\s*down|lan\s*down|no\s*lan|all\s*pc|projector\s*(dead|broken|not\s*working)|dead)\b/i.test(
      combined
    )
  ) {
    priority = 'Urgent';
  } else if (
    /\b(flicker|flickering|screen\s*glitch|restarting|random\s*restart|crash|crashing|disconnect|gpu|usb\s*port|port\s*(broken|dead|not\s*working)|missing\s*driver|driver\s*error|compiler\s*error|database\s*error|no\s*sound|walang\s*tunog|loud\s*fan|maingay)\b/i.test(
      combined
    )
  ) {
    priority = 'High';
  } else if (
    /\b(dust|dusty|maalikabok|dirty|madumi|clean|linis|chair|upuan|table|desk|label|sticker|cosmetic|scratch|minor|loose\s*cable)\b/i.test(
      combined
    )
  ) {
    priority = 'Low';
  }

  return { category, priority };
};

const normalizePriority = (raw: unknown): PriorityLevel => {
  const u = String(raw || '').toUpperCase();
  if (u.includes('CRIT') || u.includes('URG')) return 'Urgent';
  if (u.includes('HIGH')) return 'High';
  if (u.includes('LOW')) return 'Low';
  return 'Medium';
};

const normalizeCategoryFromApi = (raw: unknown): string => {
  const s = String(raw || '').trim();
  const u = s.toUpperCase();
  if (!s) return 'Hardware Issue';
  if (u === 'HARDWARE') return 'Hardware Issue';
  if (u === 'SOFTWARE') return 'Software / OS';
  if (u === 'NETWORK') return 'Network / Connectivity';
  if (u === 'PERIPHERAL') return 'Peripheral / Cable';
  if (u === 'POWER') return 'Facility / Power';
  return s;
};

const normalizeStatus = (raw: unknown): TicketStatus => {
  const u = String(raw || '').toUpperCase().replace(/[\s-]+/g, '_');
  if (u.includes('CANCEL') || u.includes('REJECT')) return 'Cancelled';
  if (u.includes('RESOLV') || u.includes('COMPLET') || u === 'CLOSED') return 'Resolved';
  if (
    u.includes('PROGRESS') ||
    u.includes('TRANSIT') ||
    u.includes('REVIEW') ||
    u.includes('APPROV') ||
    u.includes('ASSIGN')
  ) {
    return 'In Progress';
  }
  return 'Pending';
};

const normalizePhotoUrl = (raw: unknown): string | undefined => {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'null' || trimmed === 'undefined') return undefined;
  if (trimmed.startsWith('data:image/') || trimmed.startsWith('blob:') || /^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  if (/^(\/9j\/|iVBORw0KGgo|R0lGOD|UklGR)/.test(trimmed)) {
    const mime = trimmed.startsWith('iVBOR') ? 'image/png' : 'image/jpeg';
    return `data:${mime};base64,${trimmed}`;
  }
  const baseUrl = String(apiClient.defaults.baseURL || '').replace(/\/$/, '');
  const cleanPath = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return baseUrl && /^https?:\/\//i.test(baseUrl) ? `${baseUrl}${cleanPath}` : cleanPath;
};

// ============================================================================
// LEVITATING 3D ISOMETRIC DIAGNOSTIC & HARDWARE REPAIR RIG ILLUSTRATION
// ============================================================================
const IsometricDiagnosticRig: React.FC<{ openCount: number }> = ({ openCount }) => {
  return (
    <div className="w-20 h-16 shrink-0 relative flex items-center justify-center">
      <svg
        viewBox="0 0 140 118"
        className="w-full h-full diag-rig-float drop-shadow-[0_10px_14px_rgba(15,23,42,0.55)]"
      >
        <defs>
          <linearGradient id="diagBlueCoreGrad3D" x1="0" y1="0" x2="1" y2="1">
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
          className="diag-circuit-flow"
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
            stroke="#fbbf24"
            strokeWidth="1.7"
            strokeDasharray="3 2"
            className="animate-pulse"
            style={{ transformOrigin: '103.5px 37px', animationDuration: '2.2s' }}
          />
          <ellipse
            cx="103.5"
            cy="55"
            rx="4.5"
            ry="7"
            fill="none"
            stroke="#38bdf8"
            strokeWidth="1.7"
            strokeDasharray="3 2"
            className="animate-pulse"
            style={{ transformOrigin: '103.5px 55px', animationDuration: '2.2s' }}
          />
          <line x1="121" y1="24" x2="121" y2="65" stroke="#60a5fa" strokeWidth="2.4" strokeLinecap="round" />
          <circle cx="121" cy="21" r="2" fill="#ffffff" className="animate-ping" />
          <circle cx="121" cy="21" r="2" fill="#ffffff" />
        </g>

        <g>
          <polygon points="50,79 68,72 78,76 60,83" fill="#475569" />
          <polygon points="58,58 65,56 65,77 58,79" fill="#334155" />
          <polygon points="20,20 84,6 89,9 25,23" fill="#64748b" />
          <polygon points="84,6 89,9 89,53 84,50" fill="#1e293b" />
          <polygon points="20,20 84,6 84,51 20,65" fill="#0f172a" stroke="#bfdbfe" strokeWidth="1.5" />
          <polygon points="23,23 81,10 81,48 23,61" fill="url(#diagBlueCoreGrad3D)" />
          <line x1="28" y1="28" x2="54" y2="22" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" />
          <line x1="28" y1="34" x2="70" y2="25" stroke="#dbeafe" strokeWidth="1.6" strokeOpacity="0.9" strokeLinecap="round" />
          <line x1="28" y1="40" x2="60" y2="33" stroke="#fbbf24" strokeWidth="1.8" strokeLinecap="round" />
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
            {openCount} FAULTS
          </text>
        </g>

        <polygon points="30,83 74,68 82,73 38,88" fill="#0f172a" stroke="#60a5fa" strokeWidth="1.1" />
        <line x1="35" y1="83" x2="73" y2="70" stroke="#dbeafe" strokeWidth="1.6" strokeDasharray="3 2" />
        <ellipse cx="90" cy="74" rx="4.5" ry="3" fill="#0f172a" stroke="#fbbf24" strokeWidth="1.1" />
      </svg>
    </div>
  );
};

// ============================================================================
// REALISTIC 3D MINI DESKTOP PC DIAGNOSTIC RIG
// ============================================================================
const MiniFaultPcRig: React.FC<{
  status: TicketStatus;
  priority: PriorityLevel;
  wsCode: string;
  size?: 'sm' | 'lg';
}> = ({ status, priority, wsCode, size = 'sm' }) => {
  const isResolved = status === 'Resolved';
  const isInProgress = status === 'In Progress';
  const isUrgent = priority === 'Urgent' && !isResolved;

  const accentHex = isResolved
    ? '#10b981'
    : isUrgent
    ? '#f43f5e'
    : isInProgress
    ? '#38bdf8'
    : '#f59e0b';

  const scrTop = isResolved
    ? '#047857'
    : isUrgent
    ? '#be123c'
    : isInProgress
    ? '#1d4ed8'
    : '#b45309';

  const sizeClass = size === 'lg' ? 'w-28 h-20' : 'w-14 h-11';
  const uid = `fault-pc-${wsCode.replace(/[^a-zA-Z0-9]/g, '')}-${status}-${size}`;

  return (
    <div className={`${sizeClass} shrink-0 relative flex items-center justify-center select-none`}>
      <svg viewBox="0 0 120 84" className="w-full h-full drop-shadow-[0_4px_6px_rgba(15,23,42,0.3)]">
        <defs>
          <linearGradient id={uid} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={scrTop} />
            <stop offset="100%" stopColor="#0f172a" />
          </linearGradient>
        </defs>

        <rect x="6" y="68" width="108" height="10" rx="4" fill="#0f172a" stroke={accentHex} strokeWidth="1" strokeOpacity="0.6" />
        <rect x="38" y="54" width="8" height="14" rx="1.5" fill="#475569" />
        <polygon points="30,68 54,68 58,72 26,72" fill="#64748b" />
        <rect x="10" y="10" width="64" height="45" rx="4.5" fill="#0f172a" stroke="#475569" strokeWidth="1.8" />
        <rect x="13" y="13" width="58" height="38" rx="2.5" fill={`url(#${uid})`} stroke={accentHex} strokeWidth="0.9" />

        <line x1="18" y1="20" x2="40" y2="20" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" />
        <line x1="18" y1="26" x2="54" y2="26" stroke={accentHex} strokeWidth="1.6" strokeLinecap="round" />
        <text x="42" y="42" textAnchor="middle" fill="#ffffff" fontSize="9.5" fontFamily="monospace" fontWeight="900">
          {wsCode.slice(0, 7)}
        </text>

        <rect x="80" y="10" width="28" height="60" rx="3.5" fill="#1e293b" stroke="#64748b" strokeWidth="1.3" />
        <rect x="83" y="14" width="22" height="44" rx="2" fill="#020617" stroke={accentHex} strokeWidth="0.9" />

        <g className="animate-pulse" style={{ transformOrigin: '94px 27px', animationDuration: isUrgent ? '0.6s' : '1.6s' }}>
          <circle cx="94" cy="27" r="5.5" fill="none" stroke={accentHex} strokeWidth="1.5" strokeDasharray="3 2" />
          <circle cx="94" cy="27" r="1.8" fill="#ffffff" />
        </g>

        <g className="animate-pulse" style={{ transformOrigin: '94px 45px', animationDuration: isUrgent ? '0.6s' : '1.6s' }}>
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
// READ-ONLY LIVE ADMIN STATUS PROGRESS TRACKER (FOR INSTRUCTOR REQUESTS)
// ============================================================================
const AdminProgressTracker: React.FC<{ status: TicketStatus }> = ({ status }) => {
  if (status === 'Cancelled') {
    return (
      <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-100 border border-slate-300 text-[10px] font-mono font-black text-slate-600">
        <X className="w-3.5 h-3.5 text-slate-500" />
        <span>CANCELLED BY ADMIN</span>
      </div>
    );
  }

  const currentStep = status === 'Resolved' ? 3 : status === 'In Progress' ? 2 : 1;
  const steps = [
    { num: 1, label: 'Submitted' },
    { num: 2, label: 'Admin In Progress' },
    { num: 3, label: 'Resolved' },
  ];

  return (
    <div className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
      <div className="flex items-center justify-between gap-2">
        {steps.map((step, idx) => {
          const isDone = currentStep > step.num;
          const isCurrent = currentStep === step.num;
          return (
            <React.Fragment key={step.num}>
              <div className="flex items-center gap-1.5 min-w-0">
                <span
                  className={`w-5 h-5 rounded-full flex items-center justify-center text-[9.5px] font-mono font-black shrink-0 ${
                    isDone || (step.num === 3 && isCurrent)
                      ? 'bg-emerald-600 text-white'
                      : isCurrent
                      ? step.num === 2
                        ? 'bg-blue-600 text-white animate-pulse'
                        : 'bg-amber-500 text-slate-950'
                      : 'bg-slate-200 text-slate-500'
                  }`}
                >
                  {isDone || (step.num === 3 && isCurrent) ? '✓' : step.num}
                </span>
                <span
                  className={`text-[10px] font-black truncate ${
                    isDone || (step.num === 3 && isCurrent)
                      ? 'text-emerald-700'
                      : isCurrent
                      ? step.num === 2
                        ? 'text-blue-700'
                        : 'text-amber-700'
                      : 'text-slate-400'
                  }`}
                >
                  {step.label}
                </span>
              </div>
              {idx < steps.length - 1 && (
                <div
                  className={`flex-1 h-1 rounded-full ${
                    currentStep > step.num ? 'bg-emerald-500' : 'bg-slate-200'
                  }`}
                />
              )}
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
};

export const ReportProblemView: React.FC = () => {
  const mainFileInputRef = useRef<HTMLInputElement | null>(null);
  const editFileInputRef = useRef<HTMLInputElement | null>(null);

  // Real logged-in Instructor identity
  const currentInstructor = useMemo(() => {
    try {
      const raw =
        sessionStorage.getItem('labtrack_user') || localStorage.getItem('labtrack_user');
      if (raw) {
        const u = JSON.parse(raw);
        return {
          id: String(u.id || u.userId || '').trim(),
          email: String(u.email || '').trim().toLowerCase(),
          name: String(
            u.fullName ||
              `${u.firstName || ''} ${u.lastName || ''}`.trim() ||
              u.name ||
              u.email ||
              'Faculty Instructor'
          ).trim(),
        };
      }
    } catch {}
    return { id: '', email: '', name: 'Faculty Instructor' };
  }, []);

  // Live laboratory & workstation UUID maps for real PostgreSQL persistence
  const [laboratoryMap, setLaboratoryMap] = useState<Record<string, string>>({});
  const [workstationIdMap, setWorkstationIdMap] = useState<Record<string, string>>({});
  const [defaultLabId, setDefaultLabId] = useState<string>('');
  const [labSuggestions, setLabSuggestions] = useState<string[]>([
    'ComLab 1 (Networking & ICT)',
    'ComLab 2 (Multimedia & Graphics)',
    'ComLab 3 (AI & Software Eng)',
  ]);
  const [wsSuggestions, setWsSuggestions] = useState<string[]>([
    'PC-001',
    'PC-003',
    'PC-008',
    'PC-014',
    'PC-019',
    'PC-022',
    'PC-026',
  ]);

  // Left Box: New Issue Form State
  const initialForm = {
    lab: 'ComLab 1 (Networking & ICT)',
    workstation: 'PC-008',
    category: 'Hardware Issue',
    priority: 'Medium' as PriorityLevel,
    title: '',
    description: '',
    attachmentUrl: '',
  };

  const [formData, setFormData] = useState(initialForm);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // 100% Persistent Instructor-Only Tickets State (Never includes Student reports)
  const [tickets, setTickets] = useState<IssueTicket[]>(() => readStoredTickets());

  // Right Box ("My Requests") Filter & Modal States
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('All');
  const [priorityFilter, setPriorityFilter] = useState<string>('All');
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [selectedTicketView, setSelectedTicketView] = useState<IssueTicket | null>(null);
  const [editingTicket, setEditingTicket] = useState<IssueTicket | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);

  // Delete Confirmation State
  const [ticketToDelete, setTicketToDelete] = useState<IssueTicket | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Concurrency & live Admin change detection refs
  const fetchSeqRef = useRef<number>(0);
  const isFetchingRef = useRef<boolean>(false);
  const pendingRefetchRef = useRef<boolean>(false);
  const prevStatusMapRef = useRef<Record<string, TicketStatus>>({});
  const hasHydratedRef = useRef<boolean>(false);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3500);
  }, []);

  const cacheTicketPhoto = useCallback((id: string, workstation: string, desc: string, photo?: string) => {
    if (!photo) return;
    try {
      const cache = JSON.parse(localStorage.getItem(PHOTO_CACHE_KEY) || '{}');
      if (id) cache[id] = photo;
      if (desc) cache[desc.trim().slice(0, 60)] = photo;
      if (workstation && desc) cache[`${workstation.toUpperCase()}:${desc.trim().slice(0, 40)}`] = photo;
      localStorage.setItem(PHOTO_CACHE_KEY, JSON.stringify(cache));
    } catch {}
  }, []);

  const syncTicketToServiceDeskCache = useCallback((ticket: IssueTicket, remove = false) => {
    try {
      const raw = JSON.parse(localStorage.getItem(SERVICE_DESK_SHARED_KEY) || '[]');
      const list = Array.isArray(raw) ? raw : [];
      const filtered = list.filter((x: any) => String(x?.id || '').toLowerCase() !== ticket.id.toLowerCase());
      if (remove) {
        localStorage.setItem(SERVICE_DESK_SHARED_KEY, JSON.stringify(filtered));
        return;
      }
      const deskEntry = {
        id: ticket.id,
        ticketNo: ticket.ticketNo,
        lab: ticket.lab,
        workstation: ticket.workstation,
        reportedBy: formatFacultyReporterLabel(ticket.reportedBy),
        reportedByName: formatFacultyReporterLabel(ticket.reportedBy),
        reporterType: 'FACULTY',
        reporterRole: 'FACULTY',
        reportedByRole: 'FACULTY',
        role: 'FACULTY',
        category: ticket.category,
        priority: ticket.priority === 'Urgent' ? 'CRITICAL' : ticket.priority.toUpperCase(),
        status:
          ticket.status === 'Resolved'
            ? 'RESOLVED'
            : ticket.status === 'In Progress'
            ? 'IN_PROGRESS'
            : ticket.status === 'Cancelled'
            ? 'CLOSED'
            : 'OPEN',
        title: ticket.title,
        description: ticket.description,
        attachmentUrl: ticket.attachmentUrl || undefined,
        createdAt: ticket.createdAt,
      };
      localStorage.setItem(SERVICE_DESK_SHARED_KEY, JSON.stringify([deskEntry, ...filtered]));
    } catch {}
  }, []);

  const resolveLabId = useCallback(
    (labNameInput: string): string => {
      const clean = labNameInput.trim().toLowerCase();
      const shortClean = clean.replace(/\s*\([^)]*\)/g, '').trim();
      if (laboratoryMap[clean]) return laboratoryMap[clean];
      if (laboratoryMap[shortClean]) return laboratoryMap[shortClean];
      for (const [key, id] of Object.entries(laboratoryMap)) {
        if (clean.includes(key) || key.includes(shortClean)) return id;
      }
      return defaultLabId || EMPTY_GUID;
    },
    [laboratoryMap, defaultLabId]
  );

  const resolveWorkstationGuid = useCallback(
    (wsInput: string): string | null => {
      const formatted = formatPcCode(wsInput) || wsInput.trim().toUpperCase();
      const canon = canonicalPcTag(formatted);
      const found = workstationIdMap[formatted] || (canon ? workstationIdMap[canon] : undefined);
      return found && isValidGuid(found) ? found : null;
    },
    [workstationIdMap]
  );

  // Exact 1:1 3-way Inventory Reconciliation for Critical/Urgent tickets (Mirrors Admin IssueServiceDeskView!)
  const reconcileCriticalWithPostgresInventory = useCallback(
    (list: IssueTicket[], dbAssets: any[]): IssueTicket[] => {
      if (!Array.isArray(dbAssets) || dbAssets.length === 0) return list;

      const indexedAssets = dbAssets
        .filter((rec) => rec && !rec.isDeleted && !rec.deletedAtUtc)
        .map((rec) => {
          const st = normalizeDynamicInventoryStatus(rec?.status);
          const ticketIdRef = String(
            rec?.ticketId || rec?.problemReportId || rec?.sourceTicketId || ''
          )
            .trim()
            .toLowerCase();
          const tag = String(rec?.assetTag || rec?.code || '').trim().toUpperCase();
          const canonTag = canonicalPcTag(tag);
          const nameText = String(
            rec?.name || rec?.assetName || rec?.itemName || rec?.hardwareItem || rec?.equipmentName || ''
          ).trim();
          const remarksText = String(rec?.remarks || rec?.description || '').trim();
          const fullText = `${nameText} ${remarksText}`.toLowerCase();
          const embeddedPc = canonicalPcTag(extractPcTagFromText(fullText));
          const labRaw = String(rec?.targetLab || rec?.location || '').split('->').pop() || '';
          const labKey = shortLabKey(labRaw);
          const sortTs = parseSmartTimestampMs(
            rec?.updatedAtUtc || rec?.purchasedAt || rec?.createdAtUtc || rec?.date
          );

          return {
            ticketIdRef,
            canonTag: canonTag || embeddedPc,
            text: fullText,
            labKey,
            status: st,
            sortTs,
          };
        })
        .filter((a) => Boolean(a.status))
        .sort((a, b) => b.sortTs - a.sortTs);

      return list.map((t) => {
        if (t.priority !== 'Urgent') return t;

        const tid = String(t.id || '').trim().toLowerCase();
        const canonWs = canonicalPcTag(t.workstation);
        const descLower = String(t.description || '').trim().toLowerCase();
        const ticketLabKey = shortLabKey(t.lab);

        const matchedAsset =
          indexedAssets.find((a) => a.ticketIdRef && a.ticketIdRef === tid) ||
          indexedAssets.find(
            (a) =>
              canonWs &&
              a.canonTag === canonWs &&
              (!a.labKey || !ticketLabKey || a.labKey === ticketLabKey)
          ) ||
          indexedAssets.find((a) => canonWs && a.canonTag === canonWs) ||
          indexedAssets.find(
            (a) =>
              descLower.length >= 6 &&
              a.text.includes(descLower.slice(0, 20)) &&
              (!a.labKey || !ticketLabKey || a.labKey === ticketLabKey)
          );

        if (!matchedAsset || !matchedAsset.status) return t;

        const invSt = matchedAsset.status;
        const invMappedStatus = mapInventoryStatusToInstructorStatus(invSt);
        const readableInv = invSt.replace(/_/g, ' ');
        const invDateStr =
          matchedAsset.sortTs > 0
            ? new Date(matchedAsset.sortTs).toLocaleString('en-US', { dateStyle: 'short', timeStyle: 'short' })
            : 'Live Inventory Sync';

        const baseTimeline = Array.isArray(t.timeline) ? [...t.timeline] : [];
        const invLabel =
          invMappedStatus === 'Resolved'
            ? `Resolved & Completed (Inventory: ${readableInv})`
            : invMappedStatus === 'In Progress'
            ? `In Progress (Inventory: ${readableInv})`
            : invMappedStatus === 'Cancelled'
            ? `Rejected / Cancelled (Inventory: ${readableInv})`
            : `Queued in Inventory (${readableInv})`;

        if (!baseTimeline.some((entry) => entry.status === invLabel)) {
          baseTimeline.push({
            status: invLabel,
            date: invDateStr,
            updatedBy: 'Admin Service Desk & Inventory',
          });
        }

        return {
          ...t,
          status: invMappedStatus,
          timeline: baseTimeline,
        };
      });
    },
    []
  );

  const mapApiToTicket = useCallback(
    (
      item: any,
      photoCache: Record<string, string>,
      labNameById: Map<string, string>,
      wsCodeById: Map<string, string>
    ): IssueTicket => {
      const id = String(item.id || `t-${Date.now()}`);
      const rawWsField = String(
        item.workstationCode || item.workstationNumber || item.assetTag || item.workstation || item.workstationId || ''
      ).trim();
      const wsFromUuid = UUID_REGEX.test(rawWsField)
        ? wsCodeById.get(rawWsField.toLowerCase()) || ''
        : formatPcCode(rawWsField);
      const desc = String(item.description || '');
      const title = String(item.title || item.category || 'Problem Report');
      const ws = (wsFromUuid || extractPcTagFromText(`${title} ${desc}`) || 'PC-001').toUpperCase();

      const createdRaw = item.reportedAt || item.reportedAtUtc || item.createdAtUtc || item.createdAt;
      const createdMs = parseSmartTimestampMs(createdRaw);
      const formattedDate =
        createdMs > 0
          ? new Date(createdMs).toLocaleString('en-US', { dateStyle: 'short', timeStyle: 'short' })
          : String(createdRaw || 'Just now');

      const cachedPhoto =
        photoCache[id] ||
        photoCache[desc.trim().slice(0, 60)] ||
        photoCache[`${ws.toUpperCase()}:${desc.trim().slice(0, 40)}`];

      const resolvedPhoto =
        normalizePhotoUrl(item.attachmentUrl || item.photoUrl || item.imageUrl || item.photoData) ||
        normalizePhotoUrl(cachedPhoto);

      const st = normalizeStatus(item.status);
      const reporter = String(
        item.reportedByName || item.reporterName || item.facultyName || item.reportedBy || currentInstructor.name
      );

      const labFromId = item.laboratoryId ? labNameById.get(String(item.laboratoryId).toLowerCase()) : undefined;
      const labResolved = String(item.labName || item.laboratoryName || item.lab || labFromId || 'Unassigned Lab');

      // Mirror Admin auto-detected priority & category (same engine as IssueServiceDeskView)
      const apiPriority = normalizePriority(item.priority || item.severity);
      const autoDetected = autoDetectIssueClassification(title, desc);
      const resolvedPriority: PriorityLevel =
        apiPriority === 'Urgent' || autoDetected.priority === 'Urgent'
          ? 'Urgent'
          : item.priority || item.severity
          ? apiPriority
          : autoDetected.priority;
      const resolvedCategory = normalizeCategoryFromApi(item.category || autoDetected.category);

      const updatedRaw = item.resolvedAtUtc || item.updatedAtUtc;
      const updatedMs = parseSmartTimestampMs(updatedRaw);
      const updatedDateStr =
        updatedMs > 0
          ? new Date(updatedMs).toLocaleString('en-US', { dateStyle: 'short', timeStyle: 'short' })
          : 'Updated by Admin';

      const defaultTimeline: { status: string; date: string; updatedBy: string }[] = [
        { status: 'Submitted by Instructor', date: formattedDate, updatedBy: reporter },
      ];

      if (st === 'In Progress') {
        defaultTimeline.push({
          status: 'In Progress — Updated by Admin Issue Desk',
          date: updatedDateStr,
          updatedBy: 'Admin Service Desk',
        });
      } else if (st === 'Resolved') {
        defaultTimeline.push({
          status: 'Resolved & Closed by Admin Issue Desk',
          date: updatedDateStr,
          updatedBy: 'Admin Service Desk',
        });
      } else if (st === 'Cancelled') {
        defaultTimeline.push({
          status: 'Cancelled / Rejected by Admin Issue Desk',
          date: updatedDateStr,
          updatedBy: 'Admin Service Desk',
        });
      }

      // Include any Admin inspection notes posted on IssueServiceDeskView
      if (Array.isArray(item.comments) && item.comments.length > 0) {
        item.comments.forEach((c: any) => {
          if (!c?.text && !c?.comment) return;
          defaultTimeline.push({
            status: `Admin Note: ${String(c.text || c.comment)}`,
            date: String(c.time || c.createdAt || 'Note'),
            updatedBy: String(c.author || 'Admin Service Desk'),
          });
        });
      }

      return {
        id,
        ticketNo: String(item.ticketNo || item.ticketNumber || item.code || `TK-${id.slice(0, 8).toUpperCase()}`),
        lab: labResolved,
        workstation: ws,
        category: resolvedCategory,
        priority: resolvedPriority,
        title,
        description: desc,
        status: st,
        reportedBy: reporter,
        reportedByUserId: String(item.reportedByUserId || item.reporterId || item.userId || '').trim() || undefined,
        reporterType: 'FACULTY',
        createdAt: formattedDate,
        attachmentUrl: resolvedPhoto,
        timeline: Array.isArray(item.timeline) && item.timeline.length > 0 ? item.timeline : defaultTimeline,
      };
    },
    [currentInstructor.name]
  );

  // SAFE LIVE SYNC: Strictly pulls ONLY this Instructor's own reports (NEVER Student reports!)
  // & reconciles live Admin Issue Desk status + Critical/Urgent Inventory status in real time!
  const fetchTickets = useCallback(
    async (showSpinner = false) => {
      if (isFetchingRef.current && !showSpinner) {
        pendingRefetchRef.current = true;
        return;
      }
      isFetchingRef.current = true;
      const mySeq = ++fetchSeqRef.current;

      try {
        if (showSpinner) setIsSyncing(true);
        const bust = Date.now();

        const [labsRes, wsRes, mineRes, allRes, assetsRes] = await Promise.allSettled([
          apiClient.get(`/api/v1/laboratories?pageNumber=1&pageSize=100&_t=${bust}`),
          apiClient.get(`/api/v1/workstations?pageNumber=1&pageSize=200&_t=${bust}`),
          apiClient.get(`/api/v1/problem-reports/mine?_t=${bust}`),
          apiClient.get(`/api/v1/problem-reports?pageNumber=1&pageSize=200&_t=${bust}`),
          apiClient.get(`/api/v1/assets?pageNumber=1&pageSize=200&_t=${bust}`),
        ]);

        if (mySeq !== fetchSeqRef.current) return;

        const unwrapList = (settled: PromiseSettledResult<any>): any[] => {
          if (settled.status !== 'fulfilled' || !settled.value) return [];
          const d =
            settled.value.data?.data?.items ??
            settled.value.data?.data ??
            settled.value.data?.items ??
            settled.value.data ??
            [];
          return Array.isArray(d) ? d : [];
        };

        const lData = unwrapList(labsRes);
        const labNameById = new Map<string, string>();
        if (lData.length > 0) {
          const map: Record<string, string> = {};
          const names: string[] = [];
          lData.forEach((lab: any) => {
            const rawName = String(lab.labName || lab.name || lab.roomNumber || '').trim();
            const roomCode = String(lab.roomNumber || '').trim().toUpperCase();
            if (!lab.id || !rawName) return;
            const fullName =
              roomCode && !rawName.toLowerCase().includes(roomCode.toLowerCase())
                ? `${rawName} (${roomCode})`
                : rawName;
            const idStr = String(lab.id);
            names.push(fullName);
            map[fullName.toLowerCase()] = idStr;
            map[rawName.toLowerCase()] = idStr;
            map[rawName.toLowerCase().replace(/\s*\([^)]*\)/g, '').trim()] = idStr;
            if (roomCode) map[roomCode.toLowerCase()] = idStr;
            labNameById.set(idStr.toLowerCase(), fullName);
          });
          setLaboratoryMap(map);
          if (lData[0]?.id) setDefaultLabId(String(lData[0].id));
          if (names.length > 0) setLabSuggestions(Array.from(new Set(names)));
        }

        const wsData = unwrapList(wsRes);
        const wsCodeById = new Map<string, string>();
        if (wsData.length > 0) {
          const idByCode: Record<string, string> = {};
          const codes: string[] = [];
          wsData.forEach((w: any) => {
            const code = formatPcCode(w?.workstationCode || w?.code || w?.pcNumber || w?.name || '');
            if (w?.id && code) {
              const wid = String(w.id);
              wsCodeById.set(wid.toLowerCase(), code);
              idByCode[code] = wid;
              const canon = canonicalPcTag(code);
              if (canon) idByCode[canon] = wid;
            }
            if (code && !codes.includes(code)) codes.push(code);
          });
          setWorkstationIdMap(idByCode);
          if (codes.length > 0) setWsSuggestions(codes);
        }

        const mineItems = unwrapList(mineRes).filter((x: any) => x && !x.isDeleted && !x.deletedAtUtc);
        const allItems = unwrapList(allRes).filter((x: any) => x && !x.isDeleted && !x.deletedAtUtc);
        const dbAssets = unwrapList(assetsRes);
        const dbFetchedAuthoritatively = allRes.status === 'fulfilled';

        const mineIds = new Set(mineItems.map((x: any) => String(x?.id || '').toLowerCase()).filter(Boolean));
        const mySavedIds = readStringSet(MY_TICKET_IDS_KEY);
        const deletedIds = readStringSet(DELETED_IDS_KEY);
        const studentHints = readStudentTicketHints();

        let photoCache: Record<string, string> = {};
        try {
          photoCache = JSON.parse(localStorage.getItem(PHOTO_CACHE_KEY) || '{}');
        } catch {}

        // Combine /mine + /problem-reports deduplicated by ID
        const combinedApiById = new Map<string, any>();
        allItems.forEach((item: any) => {
          if (item?.id) combinedApiById.set(String(item.id).toLowerCase(), item);
        });
        mineItems.forEach((item: any) => {
          if (item?.id) combinedApiById.set(String(item.id).toLowerCase(), item);
        });

        const belongsStrictlyToThisInstructor = (item: any): boolean => {
          const itemId = String(item?.id || '').toLowerCase();
          if (!itemId || deletedIds.has(itemId)) return false;

          // HARD BLOCK: Never show any Student report in Instructor's "My Requests"
          if (isStudentReportItem(item, studentHints)) return false;

          const repUid = String(item.reportedByUserId || item.reporterId || item.userId || '').trim().toLowerCase();
          const repName = String(item.reportedByName || item.reporterName || item.facultyName || '').trim().toLowerCase();
          const repEmail = String(item.reportedByEmail || item.reporterEmail || '').trim().toLowerCase();
          const hasValidRepUid = Boolean(repUid && UUID_REGEX.test(repUid) && repUid !== EMPTY_GUID);
          const myIdLower = currentInstructor.id.toLowerCase();

          // If this ticket belongs to a different authenticated user GUID, exclude it
          if (hasValidRepUid && myIdLower && repUid !== myIdLower && !mySavedIds.has(itemId)) {
            return false;
          }

          if (mySavedIds.has(itemId)) return true;
          if (mineIds.has(itemId)) return true;
          if (hasValidRepUid && myIdLower && repUid === myIdLower) return true;
          if (repEmail && currentInstructor.email && repEmail === currentInstructor.email) return true;
          if (
            repName &&
            currentInstructor.name &&
            currentInstructor.name.toLowerCase() !== 'faculty instructor' &&
            repName.includes(currentInstructor.name.toLowerCase())
          ) {
            return true;
          }

          return false;
        };

        const matchedApiTickets: IssueTicket[] = [];
        const allApiTicketsById = new Map<string, IssueTicket>();
        const cleanedMySavedIds = new Set<string>();

        combinedApiById.forEach((rawItem, idLower) => {
          if (deletedIds.has(idLower)) return;
          if (isStudentReportItem(rawItem, studentHints)) return;
          const mapped = mapApiToTicket(rawItem, photoCache, labNameById, wsCodeById);
          allApiTicketsById.set(idLower, mapped);
          if (belongsStrictlyToThisInstructor(rawItem)) {
            matchedApiTickets.push(mapped);
            cleanedMySavedIds.add(idLower);
          }
        });

        // Preserve non-student locally registered IDs (dropping UUIDs deleted by Admin from PostgreSQL)
        mySavedIds.forEach((idLower) => {
          if (deletedIds.has(idLower) || studentHints.ids.has(idLower)) return;
          if (dbFetchedAuthoritatively && UUID_REGEX.test(idLower) && !combinedApiById.has(idLower)) {
            return;
          }
          const rawApi = combinedApiById.get(idLower);
          if (!rawApi || !isStudentReportItem(rawApi, studentHints)) {
            cleanedMySavedIds.add(idLower);
          }
        });
        writeStringSet(MY_TICKET_IDS_KEY, cleanedMySavedIds);

        // SAFE AUTHORITATIVE MERGE: Reflects live Admin Issue Desk status, priority, notes & deletions
        setTickets((prev) => {
          const baseLocal = (prev.length > 0 ? prev : readStoredTickets()).filter(
            (locT) => !isStudentReportItem(locT, studentHints)
          );
          const mergedMap = new Map<string, IssueTicket>();

          matchedApiTickets.forEach((dbT) => {
            mergedMap.set(dbT.id.toLowerCase(), dbT);
          });

          baseLocal.forEach((locT) => {
            const locKey = locT.id.toLowerCase();
            if (deletedIds.has(locKey) || studentHints.ids.has(locKey)) return;

            const rawApi = combinedApiById.get(locKey);
            if (rawApi && isStudentReportItem(rawApi, studentHints)) return;

            const freshFromDb = allApiTicketsById.get(locKey);
            if (freshFromDb) {
              mergedMap.set(locKey, {
                ...locT,
                ...freshFromDb,
                lab: freshFromDb.lab !== 'Unassigned Lab' ? freshFromDb.lab : locT.lab,
                workstation: freshFromDb.workstation || locT.workstation,
                attachmentUrl: freshFromDb.attachmentUrl || locT.attachmentUrl,
              });
              return;
            }

            // If this ticket had a real DB UUID and PostgreSQL no longer returns it, Admin deleted it!
            if (dbFetchedAuthoritatively && UUID_REGEX.test(locKey)) {
              return;
            }

            // If a local temp REQ-... ticket already matches a newly fetched DB ticket by PC + description, bind to DB record
            const matchedByContent = Array.from(mergedMap.values()).find(
              (m) =>
                canonicalPcTag(m.workstation) === canonicalPcTag(locT.workstation) &&
                m.description.trim().toLowerCase() === locT.description.trim().toLowerCase()
            );
            if (!matchedByContent && !mergedMap.has(locKey)) {
              mergedMap.set(locKey, locT);
            }
          });

          // Apply real-time PostgreSQL Inventory 3-way reconciliation (for Critical/Urgent tickets)
          const reconciledList = reconcileCriticalWithPostgresInventory(
            Array.from(mergedMap.values()),
            dbAssets
          );

          // Notify Instructor immediately when Admin updates a request's status
          if (hasHydratedRef.current) {
            for (const item of reconciledList) {
              const oldStatus = prevStatusMapRef.current[item.id];
              if (oldStatus && oldStatus !== item.status) {
                showToast(`Admin updated ${item.ticketNo} (${item.workstation}) → ${item.status}`);
              }
            }
          }
          const nextStatusMap: Record<string, TicketStatus> = {};
          reconciledList.forEach((item) => {
            nextStatusMap[item.id] = item.status;
          });
          prevStatusMapRef.current = nextStatusMap;
          hasHydratedRef.current = true;

          writeStoredTickets(reconciledList);

          setSelectedTicketView((selPrev) => {
            if (!selPrev) return null;
            return reconciledList.find((t) => t.id === selPrev.id) || null;
          });

          return reconciledList;
        });
      } catch {
        // Never wipe tickets on network error
      } finally {
        isFetchingRef.current = false;
        if (showSpinner) setIsSyncing(false);
        if (pendingRefetchRef.current) {
          pendingRefetchRef.current = false;
          void fetchTickets(false);
        }
      }
    },
    [currentInstructor, mapApiToTicket, reconcileCriticalWithPostgresInventory, showToast]
  );

  // Memoized SignalR realtime push handler
  const handleSignalRPush = useCallback(() => {
    void fetchTickets(false);
  }, [fetchTickets]);

  useRealtime(handleSignalRPush);

  // Instant optimistic handlers for BroadcastChannel / custom events from Admin Issue Desk & Inventory
  const applyRealtimeAdminPayload = useCallback(
    (rawMsg: any) => {
      if (!rawMsg || rawMsg._localSource === 'instructor_report_problem') return;
      const msg =
        rawMsg.payload && typeof rawMsg.payload === 'object'
          ? { ...rawMsg, ...rawMsg.payload }
          : rawMsg;
      const tp = String(msg.type || '').toUpperCase();

      // Admin deleted a ticket on IssueServiceDeskView
      const deletedId = String(msg.deletedId || (tp === 'PROBLEM_REPORT_DELETED' ? msg.id : '') || '')
        .trim()
        .toLowerCase();
      if (deletedId) {
        setTickets((prev) => {
          const next = prev.filter((t) => t.id.toLowerCase() !== deletedId);
          if (next.length !== prev.length) writeStoredTickets(next);
          return next;
        });
        setSelectedTicketView((prev) => (prev && prev.id.toLowerCase() === deletedId ? null : prev));
        void fetchTickets(false);
        return;
      }

      // Admin updated status directly on IssueServiceDeskView
      if (tp === 'PROBLEM_REPORT_UPDATED' && msg.id && msg.status) {
        const targetIdLower = String(msg.id).trim().toLowerCase();
        const mappedStatus = normalizeStatus(msg.status);
        setTickets((prev) => {
          let changed = false;
          const next = prev.map((t) => {
            if (t.id.toLowerCase() !== targetIdLower) return t;
            if (t.status === mappedStatus) return t;
            changed = true;
            prevStatusMapRef.current[t.id] = mappedStatus;
            showToast(`Admin updated ${t.ticketNo} (${t.workstation}) → ${mappedStatus}`);
            return { ...t, status: mappedStatus };
          });
          if (changed) writeStoredTickets(next);
          return next;
        });
        setSelectedTicketView((prev) =>
          prev && prev.id.toLowerCase() === targetIdLower ? { ...prev, status: mappedStatus } : prev
        );
        void fetchTickets(false);
        return;
      }

      // Inventory updated Critical/Urgent ticket status
      if (tp === 'TICKET_SYNCED_FROM_INVENTORY' || tp === 'TICKET_RESOLVED_FROM_INVENTORY') {
        const invSt = normalizeDynamicInventoryStatus(
          msg.inventoryStatus || (tp === 'TICKET_RESOLVED_FROM_INVENTORY' ? 'COMPLETED' : '')
        );
        const mappedStatus: TicketStatus = msg.mappedTicketStatus
          ? normalizeStatus(msg.mappedTicketStatus)
          : invSt
          ? mapInventoryStatusToInstructorStatus(invSt)
          : 'In Progress';
        const targetIds: string[] = Array.isArray(msg.ticketIds)
          ? msg.ticketIds.map((x: any) => String(x).toLowerCase())
          : [];
        const canonPayloadPc = canonicalPcTag(msg.pcTag);

        setTickets((prev) => {
          let changed = false;
          const next = prev.map((t) => {
            const matchId = targetIds.includes(t.id.toLowerCase());
            const matchPc = Boolean(
              t.priority === 'Urgent' &&
                canonPayloadPc &&
                canonicalPcTag(t.workstation) === canonPayloadPc
            );
            if (!matchId && !matchPc) return t;
            if (t.status === mappedStatus) return t;
            changed = true;
            prevStatusMapRef.current[t.id] = mappedStatus;
            showToast(`Admin & Inventory updated ${t.ticketNo} (${t.workstation}) → ${mappedStatus}`);
            return { ...t, status: mappedStatus };
          });
          if (changed) writeStoredTickets(next);
          return next;
        });
        void fetchTickets(false);
        return;
      }

      if (
        tp === 'INVENTORY_UPDATED' ||
        tp === 'INVENTORY_MOVE_TOGGLED' ||
        tp === 'ANALYTICS_CRITICAL_UPDATED' ||
        tp === 'PROBLEM_REPORT_UPDATED'
      ) {
        void fetchTickets(false);
      }
    },
    [fetchTickets, showToast]
  );

  useEffect(() => {
    void fetchTickets(true);

    const poll = setInterval(() => {
      if (!document.hidden) void fetchTickets(false);
    }, 3000);

    let ch: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        ch = new BroadcastChannel(REALTIME_CHANNEL_NAME);
        ch.onmessage = (evt) => applyRealtimeAdminPayload(evt?.data);
      }
    } catch {}

    const onRealtimeWindow = (e: any) => applyRealtimeAdminPayload(e?.detail);
    const onInventoryEvt = (e: any) =>
      applyRealtimeAdminPayload({ ...(e?.detail || {}), type: 'TICKET_SYNCED_FROM_INVENTORY' });
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key === SERVICE_DESK_SHARED_KEY) void fetchTickets(false);
    };
    const onVisibility = () => {
      if (!document.hidden) void fetchTickets(false);
    };
    const onFocus = () => void fetchTickets(false);

    window.addEventListener('labtrack:realtime-sync', onRealtimeWindow);
    window.addEventListener('labtrack:ticket-synced-from-inventory', onInventoryEvt);
    window.addEventListener('labtrack:ticket-resolved-from-inventory', onInventoryEvt);
    window.addEventListener('labtrack:inventory-updated', onFocus);
    window.addEventListener('storage', onStorage);
    window.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);

    return () => {
      clearInterval(poll);
      window.removeEventListener('labtrack:realtime-sync', onRealtimeWindow);
      window.removeEventListener('labtrack:ticket-synced-from-inventory', onInventoryEvt);
      window.removeEventListener('labtrack:ticket-resolved-from-inventory', onInventoryEvt);
      window.removeEventListener('labtrack:inventory-updated', onFocus);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
      if (ch) ch.close();
    };
  }, [fetchTickets, applyRealtimeAdminPayload]);

  // Image Upload Handler (Left Submit Form)
  const handleMainAttachmentUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (!file.type.startsWith('image/')) {
        showToast('Please select a valid image file (PNG, JPG, WEBP).');
        return;
      }
      const reader = new FileReader();
      reader.onloadend = () => {
        if (reader.result) {
          setFormData((prev) => ({ ...prev, attachmentUrl: reader.result as string }));
          showToast('Photo evidence attached to report!');
        }
      };
      reader.readAsDataURL(file);
    }
  };

  // Image Upload Handler (Edit Request Modal)
  const handleEditAttachmentUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file && editingTicket) {
      if (!file.type.startsWith('image/')) {
        showToast('Please select a valid image file (PNG, JPG, WEBP).');
        return;
      }
      const reader = new FileReader();
      reader.onloadend = () => {
        if (reader.result) {
          setEditingTicket((prev) => (prev ? { ...prev, attachmentUrl: reader.result as string } : null));
          showToast('Updated photo evidence on request.');
        }
      };
      reader.readAsDataURL(file);
    }
  };

  // CREATE Ticket (Real PostgreSQL POST with valid Workstation UUID + FACULTY tag for Admin Issue Service Desk)
  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!formData.lab.trim() || !formData.title.trim() || !formData.description.trim()) {
      showToast('Please complete the laboratory name, title, and issue description.');
      return;
    }

    setIsSubmitting(true);
    const nowFormatted = new Date().toLocaleString('en-US', { dateStyle: 'short', timeStyle: 'short' });
    const labClean = formData.lab.trim();
    const laboratoryId = resolveLabId(labClean);
    const wsCode = formatPcCode(formData.workstation) || formData.workstation.trim().toUpperCase();
    const resolvedWsGuid = resolveWorkstationGuid(wsCode);
    const facultyReporterLabel = formatFacultyReporterLabel(currentInstructor.name);

    const severityMap: Record<PriorityLevel, string> = {
      Urgent: 'Critical',
      High: 'High',
      Medium: 'Medium',
      Low: 'Low',
    };

    const backendPriority = formData.priority === 'Urgent' ? 'CRITICAL' : formData.priority.toUpperCase();
    const cleanTitle = formData.title.trim();
    const cleanDesc = formData.description.trim();
    const safeTitle =
      resolvedWsGuid || cleanTitle.toUpperCase().includes(wsCode) || cleanDesc.toUpperCase().includes(wsCode)
        ? cleanTitle
        : `[${wsCode}] ${cleanTitle}`;

    try {
      const payload = {
        reportedByUserId: isValidGuid(currentInstructor.id) ? currentInstructor.id : EMPTY_GUID,
        reporterId: isValidGuid(currentInstructor.id) ? currentInstructor.id : EMPTY_GUID,
        reportedBy: facultyReporterLabel,
        reportedByName: facultyReporterLabel,
        reporterName: facultyReporterLabel,
        facultyName: currentInstructor.name,
        reportedByEmail: currentInstructor.email || undefined,
        reporterType: 'FACULTY',
        reporterRole: 'FACULTY',
        reportedByRole: 'FACULTY',
        userRole: 'FACULTY',
        role: 'FACULTY',
        isFaculty: true,
        source: 'FACULTY_PORTAL',
        laboratoryId,
        laboratoryName: labClean,
        labName: labClean,
        workstationId: resolvedWsGuid,
        workstationCode: wsCode,
        workstationNumber: wsCode,
        assetId: null,
        title: safeTitle,
        category: formData.category,
        priority: backendPriority,
        severity: severityMap[formData.priority],
        description: cleanDesc,
        hasPhoto: Boolean(formData.attachmentUrl),
        attachmentUrl: formData.attachmentUrl || null,
        photoData: formData.attachmentUrl || null,
        reportedAtUtc: new Date().toISOString(),
      };

      const res = await apiClient.post('/api/v1/problem-reports', payload).catch(() => null);
      const createdData = res?.data?.data || res?.data;
      const newId = String(createdData?.id || `REQ-${Date.now()}`);

      const myIds = readStringSet(MY_TICKET_IDS_KEY);
      myIds.add(newId.toLowerCase());
      writeStringSet(MY_TICKET_IDS_KEY, myIds);

      if (formData.attachmentUrl) {
        cacheTicketPhoto(newId, wsCode, cleanDesc, formData.attachmentUrl);
      }

      const newTicket: IssueTicket = {
        id: newId,
        ticketNo: String(createdData?.ticketNo || `TK-${newId.slice(0, 8).toUpperCase()}`),
        lab: labClean,
        workstation: wsCode,
        category: formData.category,
        priority: formData.priority,
        title: cleanTitle,
        description: cleanDesc,
        status: 'Pending',
        reportedBy: facultyReporterLabel,
        reportedByUserId: currentInstructor.id || undefined,
        reporterType: 'FACULTY',
        createdAt: nowFormatted,
        attachmentUrl: formData.attachmentUrl || undefined,
        timeline: [
          {
            status: 'Submitted by Instructor (Awaiting Admin Review)',
            date: nowFormatted,
            updatedBy: facultyReporterLabel,
          },
        ],
      };

      prevStatusMapRef.current[newTicket.id] = newTicket.status;

      setTickets((prev) => {
        const next = [newTicket, ...prev.filter((t) => t.id.toLowerCase() !== newId.toLowerCase())];
        writeStoredTickets(next);
        return next;
      });

      syncTicketToServiceDeskCache(newTicket, false);
      broadcastRealtime('PROBLEM_REPORT_CREATED', {
        id: newId,
        ticketNo: newTicket.ticketNo,
        workstationCode: wsCode,
        laboratoryName: labClean,
        priority: backendPriority,
        reporterType: 'FACULTY',
        reporterRole: 'FACULTY',
        reportedBy: facultyReporterLabel,
      });
      broadcastRealtime('INSTRUCTOR_REPORT_SUBMITTED', {
        id: newId,
        ticketNo: newTicket.ticketNo,
        workstationCode: wsCode,
        laboratoryName: labClean,
        reporterType: 'FACULTY',
        reportedBy: facultyReporterLabel,
      });
      if (formData.priority === 'Urgent') {
        broadcastRealtime('ANALYTICS_CRITICAL_UPDATED', {
          id: newId,
          priority: backendPriority,
          workstation: wsCode,
          lab: labClean,
        });
      }

      showToast(`Submitted request ${newTicket.ticketNo} (${wsCode}) — logged as FACULTY on Admin Service Desk.`);
      setFormData(initialForm);
      if (mainFileInputRef.current) mainFileInputRef.current.value = '';
    } finally {
      setIsSubmitting(false);
    }
  };

  // EDIT Instructor's Own Request (Real PostgreSQL PUT with valid Workstation UUID + FACULTY tag)
  const handleSaveEditedTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTicket) return;

    const facultyReporterLabel = formatFacultyReporterLabel(currentInstructor.name);
    const wsCode = formatPcCode(editingTicket.workstation) || editingTicket.workstation.trim().toUpperCase();
    const resolvedWsGuid = resolveWorkstationGuid(wsCode);

    const updated: IssueTicket = {
      ...editingTicket,
      workstation: wsCode,
      lab: editingTicket.lab.trim(),
      title: editingTicket.title.trim(),
      description: editingTicket.description.trim(),
      reportedBy: facultyReporterLabel,
      reporterType: 'FACULTY',
    };

    if (updated.attachmentUrl) {
      cacheTicketPhoto(updated.id, updated.workstation, updated.description, updated.attachmentUrl);
    }

    const backendPriority = updated.priority === 'Urgent' ? 'CRITICAL' : updated.priority.toUpperCase();

    if (UUID_REGEX.test(updated.id)) {
      await apiClient
        .put(`/api/v1/problem-reports/${updated.id}`, {
          title: updated.title,
          description: updated.description,
          category: updated.category,
          priority: backendPriority,
          severity: updated.priority === 'Urgent' ? 'Critical' : updated.priority,
          laboratoryId: resolveLabId(updated.lab),
          laboratoryName: updated.lab,
          workstationId: resolvedWsGuid,
          workstationCode: updated.workstation,
          workstationNumber: updated.workstation,
          reportedBy: facultyReporterLabel,
          reportedByName: facultyReporterLabel,
          facultyName: currentInstructor.name,
          reporterType: 'FACULTY',
          reporterRole: 'FACULTY',
          reportedByRole: 'FACULTY',
          role: 'FACULTY',
          attachmentUrl: updated.attachmentUrl || null,
          photoData: updated.attachmentUrl || null,
        })
        .catch(() => {});
    }

    setTickets((prev) => {
      const next = prev.map((t) => (t.id === updated.id ? updated : t));
      writeStoredTickets(next);
      return next;
    });
    syncTicketToServiceDeskCache(updated, false);
    broadcastRealtime('PROBLEM_REPORT_UPDATED', { id: updated.id, reporterType: 'FACULTY' });
    if (updated.priority === 'Urgent') {
      broadcastRealtime('ANALYTICS_CRITICAL_UPDATED', { id: updated.id, priority: backendPriority });
    }

    if (selectedTicketView?.id === updated.id) {
      setSelectedTicketView(updated);
    }
    setEditingTicket(null);
    showToast(`Updated your request ${updated.ticketNo}.`);
  };

  // DELETE Instructor's Own Request (Permanent across refresh, re-login & Admin Service Desk)
  const handleConfirmDelete = async () => {
    if (!ticketToDelete) return;
    const targetTicket = ticketToDelete;
    const id = targetTicket.id;
    const idLower = id.toLowerCase();
    const ticketNo = targetTicket.ticketNo;
    setDeletingId(id);
    setTicketToDelete(null);

    const deletedIds = readStringSet(DELETED_IDS_KEY);
    deletedIds.add(idLower);
    writeStringSet(DELETED_IDS_KEY, deletedIds);

    const myIds = readStringSet(MY_TICKET_IDS_KEY);
    myIds.delete(idLower);
    writeStringSet(MY_TICKET_IDS_KEY, myIds);

    syncTicketToServiceDeskCache(targetTicket, true);

    if (UUID_REGEX.test(id)) {
      await apiClient.delete(`/api/v1/problem-reports/${id}`).catch(() => {});
    }

    broadcastRealtime('PROBLEM_REPORT_DELETED', { id });
    broadcastRealtime('PROBLEM_REPORT_UPDATED', { deletedId: id });
    broadcastRealtime('ANALYTICS_CRITICAL_UPDATED', { deletedId: id });

    setTimeout(() => {
      setTickets((prev) => {
        const next = prev.filter((t) => t.id.toLowerCase() !== idLower);
        writeStoredTickets(next);
        return next;
      });
      if (selectedTicketView?.id === id) setSelectedTicketView(null);
      setDeletingId(null);
      showToast(`Deleted request ${ticketNo}.`);
    }, 250);
  };

  // EXPORT CSV
  const handleExportCsv = () => {
    const headers = ['Ticket No,Laboratory,Workstation,Category,Priority,Admin Status,Title,Description,Reported By,Created At'];
    const rows = filteredTickets.map(
      (t) =>
        `"${t.ticketNo}","${t.lab}","${t.workstation}","${t.category}","${t.priority}","${t.status}","${t.title.replace(
          /"/g,
          '""'
        )}","${t.description.replace(/"/g, '""')}","${t.reportedBy}","${t.createdAt}"`
    );
    const csvContent = 'data:text/csv;charset=utf-8,' + [headers, ...rows].join('\n');
    const link = document.createElement('a');
    link.setAttribute('href', encodeURI(csvContent));
    link.setAttribute('download', `JRMSU_My_Problem_Requests_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast('Exported My Problem Requests to CSV.');
  };

  // FILTERED REQUESTS
  const filteredTickets = useMemo(() => {
    const search = searchTerm.trim().toLowerCase();
    return tickets.filter((t) => {
      const matchesSearch =
        !search ||
        t.title.toLowerCase().includes(search) ||
        t.description.toLowerCase().includes(search) ||
        t.workstation.toLowerCase().includes(search) ||
        t.ticketNo.toLowerCase().includes(search) ||
        t.lab.toLowerCase().includes(search) ||
        t.category.toLowerCase().includes(search);
      const matchesStatus = statusFilter === 'All' || t.status === statusFilter;
      const matchesPriority = priorityFilter === 'All' || t.priority === priorityFilter;
      return matchesSearch && matchesStatus && matchesPriority;
    });
  }, [tickets, searchTerm, statusFilter, priorityFilter]);

  // REAL METRIC COUNTERS
  const totalCount = tickets.length;
  const pendingCount = tickets.filter((t) => t.status === 'Pending').length;
  const inProgressCount = tickets.filter((t) => t.status === 'In Progress').length;
  const resolvedCount = tickets.filter((t) => t.status === 'Resolved').length;

  const getPriorityBadge = (priority: PriorityLevel) => {
    switch (priority) {
      case 'Urgent':
        return 'bg-rose-100 text-rose-800 border-rose-300 shadow-[0_2px_0_#fda4af]';
      case 'High':
        return 'bg-amber-100 text-amber-900 border-amber-300 shadow-[0_2px_0_#fcd34d]';
      case 'Medium':
        return 'bg-blue-100 text-blue-800 border-blue-300 shadow-[0_2px_0_#93c5fd]';
      case 'Low':
        return 'bg-emerald-100 text-emerald-800 border-emerald-300 shadow-[0_2px_0_#6ee7b7]';
    }
  };

  const getStatusBadge = (status: TicketStatus) => {
    switch (status) {
      case 'Pending':
        return 'bg-amber-500 text-slate-950 shadow-[0_2px_0_#78350f]';
      case 'In Progress':
        return 'bg-blue-600 text-white shadow-[0_2px_0_#1e3a8a]';
      case 'Resolved':
        return 'bg-emerald-600 text-white shadow-[0_2px_0_#064e3b]';
      case 'Cancelled':
        return 'bg-slate-400 text-white';
    }
  };

  return (
    <div className="prob-3d-shell p-5 sm:p-7 rounded-[2.5rem] text-slate-800 font-sans select-none space-y-6 relative">
      <style>{`
        .prob-3d-shell {
          background: linear-gradient(180deg, #ffffff 0%, #f1f5f9 100%);
          border: 2px solid #cbd5e1;
          box-shadow:
            0 12px 0 #94a3b8,
            0 28px 55px -12px rgba(15, 23, 42, 0.24),
            inset 0 2px 0 #ffffff;
        }
        .prob-panel-3d {
          background: linear-gradient(180deg, #ffffff 0%, #f8fafc 100%);
          border: 2px solid #cbd5e1;
          box-shadow:
            0 8px 0 #cbd5e1,
            0 16px 28px rgba(15, 23, 42, 0.08),
            inset 0 2px 0 #ffffff;
        }
        .prob-card-3d-lift {
          transition:
            transform 0.24s cubic-bezier(0.22, 1, 0.36, 1),
            box-shadow 0.24s ease,
            opacity 0.24s ease;
          transform: perspective(900px) translateZ(0);
        }
        .prob-card-3d-lift:hover {
          transform: perspective(900px) translate3d(0, -4px, 10px) rotateX(1.6deg);
        }
        .prob-btn-3d {
          box-shadow: 0 4px 0 #1e3a8a, 0 8px 16px rgba(37, 99, 235, 0.25);
          transition: transform 0.15s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.15s ease;
        }
        .prob-btn-3d:hover {
          transform: translateY(-2px);
          box-shadow: 0 6px 0 #1e3a8a, 0 12px 22px rgba(37, 99, 235, 0.35);
        }
        .prob-btn-3d:active {
          transform: translateY(3px);
          box-shadow: 0 1px 0 #1e3a8a;
        }
        @keyframes diagRigFloat3D {
          0%, 100% { transform: translateY(0px) rotate(0deg); }
          50% { transform: translateY(-4px) rotate(1deg); }
        }
        .diag-rig-float {
          animation: diagRigFloat3D 3.2s ease-in-out infinite;
        }
        @keyframes diagCircuitDash {
          to { stroke-dashoffset: -28; }
        }
        .diag-circuit-flow {
          animation: diagCircuitDash 1.4s linear infinite;
        }
        @keyframes diagHoloSweep {
          0% { transform: translateX(-130%) skewX(-22deg); }
          55%, 100% { transform: translateX(230%) skewX(-22deg); }
        }
        .diag-holo-shimmer::after {
          content: '';
          position: absolute;
          top: 0;
          left: 0;
          width: 40%;
          height: 100%;
          background: linear-gradient(90deg, transparent, rgba(147, 197, 253, 0.14), rgba(255, 255, 255, 0.2), transparent);
          animation: diagHoloSweep 4.8s ease-in-out infinite;
          pointer-events: none;
        }
      `}</style>

      {/* HIDDEN FILE INPUTS */}
      <input
        type="file"
        ref={mainFileInputRef}
        onChange={handleMainAttachmentUpload}
        accept="image/*"
        className="hidden"
      />
      <input
        type="file"
        ref={editFileInputRef}
        onChange={handleEditAttachmentUpload}
        accept="image/*"
        className="hidden"
      />

      {/* DYNAMIC DATALIST SUGGESTIONS */}
      <datalist id="lab-room-suggestions">
        {labSuggestions.map((lab) => (
          <option key={lab} value={lab} />
        ))}
      </datalist>

      <datalist id="ws-code-suggestions">
        {wsSuggestions.map((ws) => (
          <option key={ws} value={ws} />
        ))}
      </datalist>

      {/* LIVE TOAST BANNER */}
      {toastMessage && (
        <div className="bg-gradient-to-r from-slate-900 via-blue-900 to-slate-900 text-white p-3.5 px-6 rounded-2xl shadow-xl flex items-center justify-between transition-all border-2 border-blue-400/50">
          <div className="flex items-center gap-3">
            <Sparkles className="w-5 h-5 text-sky-300 animate-pulse" />
            <span className="text-xs font-black tracking-wide font-mono">{toastMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setToastMessage(null)}
            className="text-[10px] bg-white/20 hover:bg-white/30 font-mono px-2.5 py-0.5 rounded-full font-bold cursor-pointer"
          >
            Close
          </button>
        </div>
      )}

      {/* 1. COMMAND HEADER BAR */}
      <div className="diag-holo-shimmer relative overflow-hidden p-5 sm:p-6 rounded-3xl bg-gradient-to-r from-slate-900 via-blue-900 to-slate-900 text-white border-2 border-blue-400/40 shadow-[0_8px_0_#0f172a,0_20px_35px_rgba(15,23,42,0.4)] flex flex-col xl:flex-row items-start xl:items-center justify-between gap-4">
        <div className="flex items-center gap-4 relative z-10">
          <IsometricDiagnosticRig openCount={pendingCount + inProgressCount} />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-0.5 bg-emerald-500/20 text-emerald-300 rounded-full font-mono font-black text-[10px] border border-emerald-400/40 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                <span>SYNCED WITH ADMIN SERVICE DESK</span>
              </span>
              <span className="px-2.5 py-0.5 bg-blue-500/20 text-sky-200 rounded-full font-mono font-black text-[10px] border border-blue-400/40">
                INSTRUCTOR: {currentInstructor.name}
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-black text-white tracking-tight mt-1">
              Report a Problem &amp; My Requests Tracker
            </h1>
            <p className="text-xs text-slate-300 font-medium mt-0.5">
              Submit workstation faults and monitor live Admin repair progress across your submitted requests
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 relative z-10">
          <button
            type="button"
            onClick={() => {
              void fetchTickets(true);
              showToast('Synchronized your requests with Admin Service Desk.');
            }}
            className="px-3.5 py-2.5 bg-slate-800 hover:bg-slate-700 text-sky-200 rounded-2xl border border-slate-600 shadow-[0_4px_0_#020617] text-xs font-black flex items-center gap-1.5 cursor-pointer active:translate-y-0.5 transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
            <span>Sync Desk</span>
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filteredTickets.length === 0}
            className="px-3.5 py-2.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 rounded-2xl border border-slate-600 shadow-[0_4px_0_#020617] text-xs font-black flex items-center gap-1.5 cursor-pointer active:translate-y-0.5 transition"
          >
            <Download className="w-3.5 h-3.5 text-sky-300" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {/* 2. 4 KPI COUNTER CUBES */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div
          onClick={() => setStatusFilter('All')}
          className={`prob-card-3d-lift bg-gradient-to-br from-slate-800 via-blue-900 to-slate-900 text-white p-5 rounded-3xl border-2 cursor-pointer flex items-center justify-between ${
            statusFilter === 'All'
              ? 'border-sky-300 ring-4 ring-blue-400/25 shadow-[0_7px_0_#0f172a]'
              : 'border-blue-400/50 shadow-[0_6px_0_#0f172a]'
          }`}
        >
          <div>
            <span className="text-[10px] font-mono font-black text-sky-300 block uppercase tracking-wider">
              MY REQUESTS
            </span>
            <span className="text-2xl sm:text-3xl font-black font-mono mt-0.5 block">{totalCount} Reports</span>
            <span className="text-[11px] text-slate-300 font-bold">Total submitted requests</span>
          </div>
          <div className="p-3 bg-white/15 border border-white/25 rounded-2xl">
            <Layers className="w-6 h-6 text-sky-300" />
          </div>
        </div>

        <div
          onClick={() => setStatusFilter(statusFilter === 'Pending' ? 'All' : 'Pending')}
          className={`prob-card-3d-lift bg-gradient-to-br from-amber-500 via-orange-600 to-amber-800 text-white p-5 rounded-3xl border-2 cursor-pointer flex items-center justify-between ${
            statusFilter === 'Pending'
              ? 'border-white ring-4 ring-amber-400/30 shadow-[0_7px_0_#78350f]'
              : 'border-amber-300/60 shadow-[0_6px_0_#78350f]'
          }`}
        >
          <div>
            <span className="text-[10px] font-mono font-black text-amber-100 block uppercase tracking-wider">
              PENDING REVIEW
            </span>
            <span className="text-2xl sm:text-3xl font-black font-mono mt-0.5 block">{pendingCount} Waiting</span>
            <span className="text-[11px] text-amber-100 font-bold">Awaiting Admin action</span>
          </div>
          <div className="p-3 bg-white/15 border border-white/25 rounded-2xl">
            <Clock className="w-6 h-6 text-yellow-200" />
          </div>
        </div>

        <div
          onClick={() => setStatusFilter(statusFilter === 'In Progress' ? 'All' : 'In Progress')}
          className={`prob-card-3d-lift bg-gradient-to-br from-blue-600 via-indigo-700 to-slate-900 text-white p-5 rounded-3xl border-2 cursor-pointer flex items-center justify-between ${
            statusFilter === 'In Progress'
              ? 'border-white ring-4 ring-blue-400/30 shadow-[0_7px_0_#1e3a8a]'
              : 'border-indigo-400/50 shadow-[0_6px_0_#1e3a8a]'
          }`}
        >
          <div>
            <span className="text-[10px] font-mono font-black text-indigo-200 block uppercase tracking-wider">
              IN PROGRESS
            </span>
            <span className="text-2xl sm:text-3xl font-black font-mono mt-0.5 block">{inProgressCount} Active</span>
            <span className="text-[11px] text-indigo-200 font-bold">Being fixed by Admin/Tech</span>
          </div>
          <div className="p-3 bg-white/15 border border-white/25 rounded-2xl">
            <Activity className="w-6 h-6 text-sky-300 animate-pulse" />
          </div>
        </div>

        <div
          onClick={() => setStatusFilter(statusFilter === 'Resolved' ? 'All' : 'Resolved')}
          className={`prob-card-3d-lift bg-gradient-to-br from-emerald-600 via-teal-700 to-emerald-900 text-white p-5 rounded-3xl border-2 cursor-pointer flex items-center justify-between ${
            statusFilter === 'Resolved'
              ? 'border-white ring-4 ring-emerald-400/30 shadow-[0_7px_0_#064e3b]'
              : 'border-emerald-400/50 shadow-[0_6px_0_#064e3b]'
          }`}
        >
          <div>
            <span className="text-[10px] font-mono font-black text-emerald-200 block uppercase tracking-wider">
              RESOLVED
            </span>
            <span className="text-2xl sm:text-3xl font-black font-mono mt-0.5 block">{resolvedCount} Fixed</span>
            <span className="text-[11px] text-emerald-200 font-bold">Completed by Admin</span>
          </div>
          <div className="p-3 bg-white/15 border border-white/25 rounded-2xl">
            <CheckCircle className="w-6 h-6 text-emerald-200" />
          </div>
        </div>
      </div>

      {/* 3. MAIN TWO-COLUMN WORKSPACE GRID */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* LEFT COLUMN (5 COLS): SUBMIT PROBLEM REPORT */}
        <div className="lg:col-span-5 prob-panel-3d p-6 rounded-3xl space-y-5">
          <div className="flex items-center justify-between border-b-2 border-slate-100 pb-3.5">
            <div>
              <span className="text-[10px] font-mono font-black text-blue-600 uppercase block">
                INSTANT ADMIN SERVICE DESK DISPATCH
              </span>
              <h2 className="text-base sm:text-lg font-black text-slate-900 flex items-center gap-2">
                <Wrench className="w-4 h-4 text-blue-600" />
                <span>Submit Problem Report</span>
              </h2>
            </div>
            <span className="px-2.5 py-1 rounded-xl bg-blue-50 text-blue-800 border border-blue-200 font-mono text-[10px] font-black">
              AUTO-SYNC
            </span>
          </div>

          <form onSubmit={handleCreateTicket} className="space-y-4 text-xs font-bold text-slate-700">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block mb-1 flex items-center gap-1.5">
                  <Laptop className="w-3.5 h-3.5 text-blue-600" /> Laboratory Room
                </label>
                <input
                  type="text"
                  list="lab-room-suggestions"
                  placeholder="Select or type custom lab..."
                  value={formData.lab}
                  onChange={(e) => setFormData({ ...formData, lab: e.target.value })}
                  className="w-full bg-slate-50 border-2 border-slate-300 rounded-xl p-2.5 font-bold text-slate-900 focus:outline-none focus:border-blue-600 focus:bg-white transition"
                  required
                />
              </div>

              <div>
                <label className="block mb-1 flex items-center gap-1">
                  <Monitor className="w-3.5 h-3.5 text-blue-600" /> PC / Unit
                </label>
                <input
                  type="text"
                  list="ws-code-suggestions"
                  placeholder="e.g. PC-008"
                  value={formData.workstation}
                  onChange={(e) => setFormData({ ...formData, workstation: e.target.value })}
                  className="w-full bg-slate-50 border-2 border-slate-300 rounded-xl p-2.5 font-mono font-black text-slate-900 focus:outline-none focus:border-blue-600 focus:bg-white transition"
                  required
                />
              </div>
            </div>

            <div>
              <label className="block mb-1">Issue Title (Auto-Detects Category &amp; Priority)</label>
              <input
                type="text"
                placeholder="Brief summary of the problem..."
                value={formData.title}
                onChange={(e) => {
                  const val = e.target.value;
                  const detected = autoDetectIssueClassification(val, formData.description);
                  setFormData({
                    ...formData,
                    title: val,
                    category: detected.category,
                    priority: detected.priority,
                  });
                }}
                className="w-full bg-slate-50 border-2 border-slate-300 rounded-xl p-2.5 font-black text-slate-900 focus:outline-none focus:border-blue-600 focus:bg-white transition"
                required
              />
            </div>

            <div>
              <label className="block mb-1 flex items-center gap-1.5">
                <Tag className="w-3.5 h-3.5 text-blue-600" /> Auto-Detected Category
              </label>
              <select
                value={formData.category}
                onChange={(e) => setFormData({ ...formData, category: e.target.value })}
                className="w-full bg-slate-50 border-2 border-slate-300 rounded-xl p-2.5 font-black text-slate-900 focus:outline-none focus:border-blue-600 cursor-pointer transition"
              >
                <option value="Hardware Issue">Hardware Issue</option>
                <option value="Software / OS">Software / OS</option>
                <option value="Network / Connectivity">Network / Connectivity</option>
                <option value="Peripheral / Cable">Peripheral / Cable</option>
                <option value="Facility / Power">Facility / Power</option>
              </select>
            </div>

            <div>
              <label className="block mb-1.5 flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 text-blue-600" /> Priority Level
              </label>
              <div className="grid grid-cols-4 gap-2">
                {(['Low', 'Medium', 'High', 'Urgent'] as PriorityLevel[]).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setFormData({ ...formData, priority: p })}
                    className={`py-2 rounded-xl text-[11px] font-mono font-black transition cursor-pointer border-2 ${
                      formData.priority === p
                        ? p === 'Urgent'
                          ? 'bg-rose-600 text-white border-rose-700 shadow-[0_3px_0_#881337] -translate-y-0.5'
                          : p === 'High'
                          ? 'bg-amber-500 text-slate-950 border-amber-600 shadow-[0_3px_0_#78350f] -translate-y-0.5'
                          : p === 'Medium'
                          ? 'bg-blue-600 text-white border-blue-700 shadow-[0_3px_0_#1e3a8a] -translate-y-0.5'
                          : 'bg-emerald-600 text-white border-emerald-700 shadow-[0_3px_0_#064e3b] -translate-y-0.5'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block mb-1">Detailed Diagnostic Description</label>
              <textarea
                placeholder="Provide detailed information regarding the workstation problem..."
                value={formData.description}
                onChange={(e) => {
                  const val = e.target.value;
                  const detected = autoDetectIssueClassification(formData.title, val);
                  setFormData({
                    ...formData,
                    description: val,
                    category: detected.category,
                    priority: detected.priority,
                  });
                }}
                className="w-full bg-slate-50 border-2 border-slate-300 rounded-xl p-2.5 text-slate-900 font-medium focus:outline-none focus:border-blue-600 focus:bg-white transition h-20 resize-none"
                required
              />
            </div>

            <div>
              <label className="block mb-1 flex items-center gap-1.5">
                <Paperclip className="w-3.5 h-3.5 text-blue-600" /> Photo / Screenshot Evidence
              </label>

              {formData.attachmentUrl ? (
                <div className="relative rounded-2xl overflow-hidden border-2 border-blue-300 group">
                  <img src={formData.attachmentUrl} alt="Preview" className="w-full h-28 object-cover" />
                  <button
                    type="button"
                    onClick={() => setFormData({ ...formData, attachmentUrl: '' })}
                    className="absolute top-2 right-2 p-1.5 bg-rose-600 text-white rounded-full transition shadow-md hover:scale-105 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => mainFileInputRef.current?.click()}
                  className="w-full py-3 bg-slate-50 hover:bg-blue-50/50 border-2 border-dashed border-slate-300 hover:border-blue-400 rounded-2xl text-slate-600 flex items-center justify-center gap-2 cursor-pointer transition"
                >
                  <Upload className="w-4 h-4 text-blue-600" />
                  <span className="font-black">Attach Photo / Screenshot</span>
                </button>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t-2 border-slate-100">
              <button
                type="button"
                onClick={() => setFormData(initialForm)}
                className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-black rounded-xl transition cursor-pointer"
              >
                Reset
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="prob-btn-3d px-6 py-2.5 bg-blue-600 hover:bg-blue-500 text-white font-black rounded-xl transition cursor-pointer flex items-center gap-1.5"
              >
                <Save className="w-4 h-4" />
                <span>{isSubmitting ? 'Submitting...' : 'Submit Ticket'}</span>
              </button>
            </div>
          </form>
        </div>

        {/* RIGHT COLUMN (7 COLS): MY REQUESTS PANEL */}
        <div className="lg:col-span-7">
          <div className="prob-panel-3d rounded-3xl overflow-hidden">
            <div className="p-5 bg-gradient-to-r from-slate-900 via-slate-900 to-blue-950 text-white border-b-2 border-blue-500/30 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 rounded-xl bg-blue-500/20 border border-blue-400/40 text-sky-300">
                    <ClipboardList className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-base font-black tracking-tight text-white">
                      My Requests ({filteredTickets.length})
                    </h2>
                    <p className="text-[11px] text-slate-300 font-medium">
                      Live unit repair status updated by Admin • Persistent across refresh &amp; login
                    </p>
                  </div>
                </div>
                <span className="px-2.5 py-1 rounded-xl bg-white/10 border border-white/15 text-[10px] font-mono font-bold text-sky-200 flex items-center gap-1">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                  Admin-Controlled Status
                </span>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-sky-300 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="Search my requests by ticket #, PC unit, lab, or details..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="w-full bg-slate-950/80 border border-slate-700 focus:border-sky-400 rounded-xl pl-9 pr-8 py-2 text-xs font-bold text-white placeholder:text-slate-400 outline-none"
                  />
                  {searchTerm && (
                    <button
                      type="button"
                      onClick={() => setSearchTerm('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <select
                  value={priorityFilter}
                  onChange={(e) => setPriorityFilter(e.target.value)}
                  className="bg-slate-950/80 border border-slate-700 rounded-xl px-3 py-2 text-xs font-black text-sky-200 outline-none cursor-pointer"
                >
                  <option value="All">All Priorities</option>
                  <option value="Urgent">Urgent</option>
                  <option value="High">High</option>
                  <option value="Medium">Medium</option>
                  <option value="Low">Low</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-black">
                {[
                  { id: 'All', label: `All (${totalCount})` },
                  { id: 'Pending', label: `Pending (${pendingCount})` },
                  { id: 'In Progress', label: `In Progress (${inProgressCount})` },
                  { id: 'Resolved', label: `Resolved (${resolvedCount})` },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setStatusFilter(tab.id)}
                    className={`px-3 py-1 rounded-xl transition cursor-pointer ${
                      statusFilter === tab.id
                        ? 'bg-sky-400 text-slate-950 shadow-xs'
                        : 'bg-slate-800/80 text-slate-300 hover:text-white border border-slate-700'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="p-5 space-y-4 max-h-[640px] overflow-y-auto bg-slate-50/70">
              {filteredTickets.length === 0 ? (
                <div className="p-10 text-center bg-white rounded-2xl border-2 border-dashed border-slate-300 text-slate-400 space-y-2">
                  <ShieldAlert className="w-9 h-9 mx-auto text-slate-300" />
                  <p className="text-xs font-black text-slate-700">
                    {tickets.length === 0
                      ? 'No submitted problem requests yet'
                      : 'No requests match your current search or filter'}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {tickets.length === 0
                      ? 'Use the Submit Problem Report form on the left to file a unit issue.'
                      : 'Clear your search filter to see all of your submitted requests.'}
                  </p>
                </div>
              ) : (
                filteredTickets.map((ticket) => {
                  const isBeingDeleted = deletingId === ticket.id;
                  return (
                    <div
                      key={ticket.id}
                      className={`prob-card-3d-lift bg-white rounded-2xl border-2 border-slate-200 hover:border-blue-400 shadow-[0_5px_0_#e2e8f0] overflow-hidden ${
                        isBeingDeleted ? 'opacity-0 -translate-x-12 scale-95 pointer-events-none' : ''
                      }`}
                    >
                      <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-[11px] font-black text-sky-300 bg-slate-900 px-2.5 py-0.5 rounded-lg">
                            {ticket.ticketNo}
                          </span>
                          <span className="px-2.5 py-0.5 rounded-lg bg-blue-100 text-blue-900 font-mono text-[10.5px] font-black border border-blue-200">
                            {ticket.workstation}
                          </span>
                          <span className="text-[11px] font-black text-slate-700">{ticket.lab}</span>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <span
                            className={`px-2 py-0.5 rounded-lg text-[10px] font-mono font-black border ${getPriorityBadge(
                              ticket.priority
                            )}`}
                          >
                            {ticket.priority}
                          </span>
                          <span
                            className={`px-2.5 py-0.5 rounded-lg text-[10px] font-mono font-black ${getStatusBadge(
                              ticket.status
                            )}`}
                          >
                            {ticket.status}
                          </span>
                        </div>
                      </div>

                      <div className="p-4 space-y-3">
                        <div className="flex items-start gap-3.5">
                          <div className="p-1.5 rounded-2xl bg-slate-900 border border-slate-700 shrink-0">
                            <MiniFaultPcRig
                              status={ticket.status}
                              priority={ticket.priority}
                              wsCode={ticket.workstation}
                              size="sm"
                            />
                          </div>

                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="text-sm font-black text-slate-900">{ticket.title}</h3>
                              <span className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-[9.5px] font-mono font-bold text-slate-600">
                                {ticket.category}
                              </span>
                            </div>
                            <p className="text-xs text-slate-700 font-medium leading-relaxed whitespace-pre-wrap">
                              {ticket.description}
                            </p>
                          </div>

                          {ticket.attachmentUrl && (
                            <button
                              type="button"
                              onClick={() => setLightboxUrl(ticket.attachmentUrl!)}
                              className="w-16 h-16 rounded-xl overflow-hidden border-2 border-blue-300 bg-slate-900 shrink-0 cursor-pointer hover:scale-105 transition"
                              title="Click to zoom uploaded photo"
                            >
                              <img
                                src={ticket.attachmentUrl}
                                alt="Uploaded Evidence"
                                className="w-full h-full object-cover"
                              />
                            </button>
                          )}
                        </div>

                        <AdminProgressTracker status={ticket.status} />

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-[11px]">
                          <div className="flex items-center gap-3 text-slate-500 font-mono text-[10.5px]">
                            <span className="flex items-center gap-1">
                              <Clock className="w-3.5 h-3.5 text-blue-600" />
                              {ticket.createdAt}
                            </span>
                            {ticket.attachmentUrl && (
                              <button
                                type="button"
                                onClick={() => setLightboxUrl(ticket.attachmentUrl!)}
                                className="text-blue-700 hover:underline font-bold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <ImageIcon className="w-3.5 h-3.5" /> Photo Attached
                              </button>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setSelectedTicketView(ticket)}
                              className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 font-black text-[11px] rounded-xl border border-slate-300 transition cursor-pointer flex items-center gap-1"
                            >
                              <Eye className="w-3.5 h-3.5 text-blue-600" />
                              <span>Details</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => setEditingTicket(ticket)}
                              className="px-3 py-1.5 bg-blue-50 hover:bg-blue-600 text-blue-700 hover:text-white font-black text-[11px] rounded-xl border border-blue-200 transition cursor-pointer flex items-center gap-1"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              <span>Edit</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => setTicketToDelete(ticket)}
                              className="px-3 py-1.5 bg-rose-50 hover:bg-rose-600 text-rose-600 hover:text-white font-black text-[11px] rounded-xl border border-rose-200 transition cursor-pointer flex items-center gap-1"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Delete</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>

      {/* PHOTO LIGHTBOX MODAL */}
      {lightboxUrl && (
        <div
          onClick={() => setLightboxUrl(null)}
          className="fixed inset-0 z-[60] bg-slate-950/90 backdrop-blur-md flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-slate-900 rounded-3xl p-4 max-w-2xl w-full border-2 border-blue-400/60 space-y-3"
          >
            <div className="flex justify-between items-center text-white">
              <span className="text-xs font-mono font-black text-sky-300">UPLOADED PHOTO EVIDENCE</span>
              <button
                type="button"
                onClick={() => setLightboxUrl(null)}
                className="p-1.5 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="rounded-2xl overflow-hidden bg-black flex items-center justify-center max-h-[72vh]">
              <img src={lightboxUrl} alt="Full Evidence" className="max-h-[70vh] w-auto object-contain" />
            </div>
          </div>
        </div>
      )}

      {/* DELETE CONFIRMATION MODAL */}
      {ticketToDelete && (
        <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-6 w-full max-w-sm border-2 border-rose-400 shadow-[0_10px_0_#9f1239,0_25px_50px_rgba(0,0,0,0.5)] space-y-4 text-center">
            <div className="w-12 h-12 bg-rose-100 text-rose-600 rounded-2xl flex items-center justify-center mx-auto border border-rose-200">
              <Trash2 className="w-6 h-6" />
            </div>

            <div className="space-y-1">
              <h3 className="text-base font-black text-slate-900">Delete My Request?</h3>
              <p className="text-xs text-slate-500 font-medium">
                Are you sure you want to delete request{' '}
                <span className="font-black text-slate-900">{ticketToDelete.ticketNo}</span> ({ticketToDelete.title})?
              </p>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setTicketToDelete(null)}
                className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-black rounded-xl transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDelete()}
                className="flex-1 py-2.5 bg-rose-600 hover:bg-rose-500 text-white text-xs font-black rounded-xl transition cursor-pointer shadow-[0_4px_0_#881337]"
              >
                Delete Request
              </button>
            </div>
          </div>
        </div>
      )}

      {/* EDIT MY REQUEST MODAL */}
      {editingTicket && (
        <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEditedTicket}
            className="bg-white rounded-3xl p-6 w-full max-w-md border-2 border-blue-400 shadow-[0_12px_0_#1e3a8a,0_25px_50px_rgba(0,0,0,0.5)] space-y-4 max-h-[92vh] overflow-y-auto"
          >
            <div className="flex justify-between items-center border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
                  <Edit3 className="w-5 h-5 text-blue-600" /> Edit My Request ({editingTicket.ticketNo})
                </h3>
                <p className="text-[10.5px] text-slate-500 font-medium">
                  Admin Status: <strong className="text-blue-700">{editingTicket.status}</strong> (Read-Only)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingTicket(null)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs font-bold text-slate-700">
              <div>
                <label className="block mb-1">Issue Title</label>
                <input
                  type="text"
                  value={editingTicket.title}
                  onChange={(e) => setEditingTicket({ ...editingTicket, title: e.target.value })}
                  className="w-full bg-slate-50 border-2 border-slate-300 p-2.5 rounded-xl font-black text-slate-900 outline-none focus:border-blue-600"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1">Laboratory</label>
                  <input
                    type="text"
                    list="lab-room-suggestions"
                    value={editingTicket.lab}
                    onChange={(e) => setEditingTicket({ ...editingTicket, lab: e.target.value })}
                    className="w-full bg-slate-50 border-2 border-slate-300 p-2.5 rounded-xl font-bold text-slate-900 outline-none focus:border-blue-600"
                    required
                  />
                </div>
                <div>
                  <label className="block mb-1">Workstation</label>
                  <input
                    type="text"
                    list="ws-code-suggestions"
                    value={editingTicket.workstation}
                    onChange={(e) => setEditingTicket({ ...editingTicket, workstation: e.target.value })}
                    className="w-full bg-slate-50 border-2 border-slate-300 p-2.5 rounded-xl font-mono font-black text-slate-900 outline-none focus:border-blue-600"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1">Category</label>
                  <select
                    value={editingTicket.category}
                    onChange={(e) => setEditingTicket({ ...editingTicket, category: e.target.value })}
                    className="w-full bg-slate-50 border-2 border-slate-300 p-2.5 rounded-xl font-bold text-slate-900 outline-none focus:border-blue-600"
                  >
                    <option value="Hardware Issue">Hardware Issue</option>
                    <option value="Software / OS">Software / OS</option>
                    <option value="Network / Connectivity">Network / Connectivity</option>
                    <option value="Peripheral / Cable">Peripheral / Cable</option>
                    <option value="Facility / Power">Facility / Power</option>
                  </select>
                </div>
                <div>
                  <label className="block mb-1">Priority</label>
                  <select
                    value={editingTicket.priority}
                    onChange={(e) =>
                      setEditingTicket({ ...editingTicket, priority: e.target.value as PriorityLevel })
                    }
                    className="w-full bg-slate-50 border-2 border-slate-300 p-2.5 rounded-xl font-black text-slate-900 outline-none focus:border-blue-600"
                  >
                    <option value="Low">Low</option>
                    <option value="Medium">Medium</option>
                    <option value="High">High</option>
                    <option value="Urgent">Urgent</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block mb-1">Description</label>
                <textarea
                  rows={3}
                  value={editingTicket.description}
                  onChange={(e) => setEditingTicket({ ...editingTicket, description: e.target.value })}
                  className="w-full bg-slate-50 border-2 border-slate-300 p-2.5 rounded-xl text-slate-900 outline-none focus:border-blue-600 resize-none"
                  required
                />
              </div>

              <div>
                <label className="block mb-1">Photo Evidence</label>
                {editingTicket.attachmentUrl ? (
                  <div className="relative rounded-2xl overflow-hidden border-2 border-blue-300">
                    <img src={editingTicket.attachmentUrl} alt="Evidence" className="w-full h-28 object-cover" />
                    <button
                      type="button"
                      onClick={() => setEditingTicket({ ...editingTicket, attachmentUrl: undefined })}
                      className="absolute top-2 right-2 p-1.5 bg-rose-600 text-white rounded-full cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => editFileInputRef.current?.click()}
                    className="w-full py-2.5 bg-slate-50 hover:bg-blue-50 border-2 border-dashed border-slate-300 rounded-xl text-slate-600 font-black flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Upload className="w-4 h-4 text-blue-600" /> Attach Photo
                  </button>
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingTicket(null)}
                className="px-4 py-2 bg-slate-100 text-slate-700 rounded-xl text-xs font-black cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="prob-btn-3d px-5 py-2 bg-blue-600 text-white rounded-xl text-xs font-black cursor-pointer"
              >
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}

      {/* READ-ONLY FULL REQUEST DETAILS MODAL */}
      {selectedTicketView && (
        <div
          onClick={() => setSelectedTicketView(null)}
          className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs z-50 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-3xl p-6 w-full max-w-lg border-2 border-blue-400 shadow-[0_12px_0_#1e3a8a,0_25px_50px_rgba(0,0,0,0.5)] space-y-4 max-h-[92vh] overflow-y-auto"
          >
            <div className="flex justify-between items-center border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2">
                <FileText className="w-5 h-5 text-blue-600" />
                <h3 className="text-base font-black text-slate-900">
                  Request Details — {selectedTicketView.ticketNo}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTicketView(null)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="bg-gradient-to-r from-slate-900 via-blue-900 to-slate-900 text-white p-4 rounded-2xl border border-blue-400/40 flex items-center justify-between gap-4">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className={`px-2 py-0.5 rounded-md font-mono text-[9.5px] font-black ${getStatusBadge(
                      selectedTicketView.status
                    )}`}
                  >
                    {selectedTicketView.status}
                  </span>
                  <span className="text-[10px] font-mono text-sky-300 font-bold">
                    {selectedTicketView.category} • {selectedTicketView.priority}
                  </span>
                </div>
                <p className="font-black text-white text-sm">{selectedTicketView.title}</p>
                <p className="text-xs font-mono text-slate-300">
                  {selectedTicketView.lab} •{' '}
                  <strong className="text-sky-300">{selectedTicketView.workstation}</strong>
                </p>
              </div>
              <div className="p-1.5 rounded-2xl bg-slate-950/80 border border-slate-700 shrink-0">
                <MiniFaultPcRig
                  status={selectedTicketView.status}
                  priority={selectedTicketView.priority}
                  wsCode={selectedTicketView.workstation}
                  size="lg"
                />
              </div>
            </div>

            <div className="space-y-3 text-xs">
              <div className="space-y-1">
                <span className="text-[10px] font-mono font-black text-blue-700 uppercase block">
                  Live Admin Repair Progress (Read-Only):
                </span>
                <AdminProgressTracker status={selectedTicketView.status} />
              </div>

              <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200">
                <span className="text-[10px] text-slate-400 font-black uppercase block mb-1">
                  Full Diagnostic Description
                </span>
                <p className="text-slate-800 leading-relaxed font-semibold whitespace-pre-wrap">
                  {selectedTicketView.description}
                </p>
              </div>

              {selectedTicketView.attachmentUrl && (
                <div>
                  <span className="text-[10px] text-slate-400 font-black uppercase block mb-1">
                    Attached Photo Evidence
                  </span>
                  <img
                    src={selectedTicketView.attachmentUrl}
                    alt="Evidence"
                    onClick={() => setLightboxUrl(selectedTicketView.attachmentUrl!)}
                    className="w-full max-h-52 object-contain bg-slate-950 rounded-2xl border-2 border-slate-200 cursor-pointer"
                  />
                </div>
              )}

              {selectedTicketView.timeline && selectedTicketView.timeline.length > 0 && (
                <div className="pt-1">
                  <span className="text-[10px] text-slate-400 font-black uppercase block mb-1.5">
                    Activity Timeline
                  </span>
                  <div className="space-y-1.5 max-h-28 overflow-y-auto pr-1">
                    {selectedTicketView.timeline.map((item, idx) => (
                      <div
                        key={idx}
                        className="flex items-center justify-between p-2.5 bg-slate-50 rounded-xl border border-slate-200 text-[11px]"
                      >
                        <span className="font-black text-slate-800">{item.status}</span>
                        <span className="text-slate-500 font-mono text-[10px]">
                          {item.date} • {item.updatedBy}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="pt-2 border-t border-slate-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const target = selectedTicketView;
                    setSelectedTicketView(null);
                    setEditingTicket(target);
                  }}
                  className="px-4 py-2 bg-blue-50 hover:bg-blue-600 text-blue-700 hover:text-white rounded-xl text-xs font-black border border-blue-200 transition cursor-pointer flex items-center gap-1"
                >
                  <Edit3 className="w-3.5 h-3.5" /> Edit Request
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const target = selectedTicketView;
                    setSelectedTicketView(null);
                    setTicketToDelete(target);
                  }}
                  className="px-4 py-2 bg-rose-50 hover:bg-rose-600 text-rose-600 hover:text-white rounded-xl text-xs font-black border border-rose-200 transition cursor-pointer flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Delete
                </button>
              </div>

              <button
                type="button"
                onClick={() => setSelectedTicketView(null)}
                className="px-5 py-2 bg-slate-900 text-sky-300 rounded-xl text-xs font-black cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ReportProblemView;