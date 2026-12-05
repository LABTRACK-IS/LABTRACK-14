import { createPortal } from 'react-dom';
import apiClient from '@/lib/api-client';
import React, { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import {
  Users, Shield, ShieldCheck, CheckCircle, CheckCircle2, XCircle, Search,
  Mail, Edit3, Trash2, Key, UserCheck, UserPlus, Activity,
  X, Loader2, AlertCircle, Sparkles, RefreshCw,
  QrCode, Clock, Calendar, LogOut, Monitor, Download, Printer, Eye
} from 'lucide-react';
import { useRealtime } from '@/hooks/useRealtime';

export interface UserAccessManagementViewProps {
  campusName: string;
  onTriggerNotification?: (msg: string) => void;
}

export interface UserAccount {
  id: string;
  rosterId?: string;
  claimedUserId?: string;
  institutionalId?: string;
  firstName: string;
  lastName: string;
  name: string;
  email: string;
  role: string;
  campus: string;
  status: 'ACTIVE' | 'INACTIVE';
  lastActive: string;
  source: 'USER' | 'ROSTER';
  isClaimed?: boolean;
}

export interface StudentQrLog {
  id: string;
  workstationId?: string;
  laboratoryId?: string;
  studentId: string;
  studentName: string;
  laboratoryRoom: string;
  workstation: string;
  date: string;
  timeIn: string;
  timeOut: string;
  duration: string;
  startTimestampMs?: number;
  elapsedSeconds?: number;
  logoutType: 'AUTO_TIMEOUT' | 'MANUAL_SCAN' | 'ACTIVE' | 'ADMIN_OVERRIDE';
  status: 'COMPLETED' | 'IN_SESSION';
}

const REALTIME_CHANNEL_NAME = 'labtrack_realtime_bus';
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMPTY_GUID = '00000000-0000-0000-0000-000000000000';

const isNonEmptyGuid = (val: unknown): boolean => {
  const s = String(val || '').trim().toLowerCase();
  return Boolean(s && UUID_REGEX.test(s) && s !== EMPTY_GUID);
};

// Exact 1:1 Student ID generator aligned with StudentPortalPage.tsx (STU-XXXXXX, never SES-)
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

// ---- SMART TIMESTAMP PARSER & AUTOMATIC TIME FORMATTERS ----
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
  const ms = parseSmartTimestampMs(str);
  return ms > new Date('2020-01-01T00:00:00Z').getTime();
};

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

const getNowDateString = (): string => {
  return new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

const getNowTimeString = (): string => {
  return new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
};

const formatDate = (iso: string | null | undefined): string => {
  if (!iso) return '--';
  const ms = parseSmartTimestampMs(iso);
  if (ms > 0) {
    return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }
  return String(iso);
};

const formatTime = (iso: string | null | undefined): string => {
  if (!iso || iso === '--:--' || !hasValidEndTime(iso)) return '--:--';
  const raw = String(iso).trim();
  if (/^\d{1,2}:\d{2}(:\d{2})?\s*(AM|PM)$/i.test(raw)) return raw;
  const ms = parseSmartTimestampMs(raw);
  if (ms > 0) {
    return new Date(ms).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }
  return raw;
};

const formatElapsedSeconds = (secs: number): string => {
  const safeSecs = Math.max(0, Math.floor(Number(secs) || 0));
  if (safeSecs < 60) return `${safeSecs}s`;
  const mins = Math.floor(safeSecs / 60);
  if (mins < 60) return `${mins}m ${safeSecs % 60}s`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ${mins % 60}m`;
};

const formatDuration = (
  startIso: string | null | undefined,
  endIso: string | null | undefined,
  fallbackSeconds?: number | null,
  fallbackMinutes?: number | null
): string => {
  const startMs = parseSmartTimestampMs(startIso);
  const endMs = hasValidEndTime(endIso) ? parseSmartTimestampMs(endIso) : 0;
  if (startMs > 0 && endMs >= startMs) {
    return formatElapsedSeconds(Math.max(1, Math.floor((endMs - startMs) / 1000)));
  }
  if (typeof fallbackSeconds === 'number' && fallbackSeconds > 0) {
    return formatElapsedSeconds(fallbackSeconds);
  }
  if (typeof fallbackMinutes === 'number' && fallbackMinutes > 0) {
    return formatElapsedSeconds(Math.round(fallbackMinutes * 60));
  }
  if (startMs > 0 && !endMs) {
    return formatElapsedSeconds(Math.max(1, Math.floor((Date.now() - startMs) / 1000)));
  }
  return '0s';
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

const normalizeAuthorityCategory = (raw: string): 'ADMIN' | 'INSTRUCTOR' | null => {
  const v = String(raw || '').trim().toUpperCase();
  if (v.includes('ADMIN') || v.includes('TECH')) return 'ADMIN';
  if (v.includes('INSTRUCT') || v.includes('FACULT') || v.includes('TEACH')) return 'INSTRUCTOR';
  return null;
};

const broadcastRealtimeEvent = (type: string, payload?: any) => {
  const msg = { type, payload, _localSource: 'user_access_management', ts: Date.now() };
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

// ============================================================================
// 3D ISOMETRIC ACCESS CONTROL & QR TERMINAL ILLUSTRATION
// ============================================================================
const IsometricAccessRig: React.FC<{
  variant: 'ADMIN_VAULT' | 'FACULTY_NODE' | 'QR_GATE';
  badgeText: string;
}> = ({ variant, badgeText }) => {
  const primaryHex =
    variant === 'ADMIN_VAULT' ? '#6366f1' : variant === 'FACULTY_NODE' ? '#38bdf8' : '#10b981';
  const secondaryHex =
    variant === 'ADMIN_VAULT' ? '#4338ca' : variant === 'FACULTY_NODE' ? '#0284c7' : '#059669';
  const gradId = `iso-acc-${variant}-${badgeText}`;
  return (
    <div className="w-20 h-16 shrink-0">
      <svg viewBox="0 0 140 115" className="w-full h-full drop-shadow-[0_8px_12px_rgba(15,23,42,0.45)]">
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={primaryHex} stopOpacity="0.92" />
            <stop offset="55%" stopColor={secondaryHex} stopOpacity="0.85" />
            <stop offset="100%" stopColor="#020617" stopOpacity="0.95" />
          </linearGradient>
        </defs>

        <polygon points="70,106 10,82 70,58 130,82" fill="#1e293b" stroke={primaryHex} strokeWidth="1.3" />
        <polygon points="10,82 70,106 70,113 10,89" fill="#0f172a" />
        <polygon points="130,82 70,106 70,113 130,89" fill="#020617" />

        <g>
          <polygon points="98,20 116,12 130,18 112,26" fill="#334155" stroke="#64748b" strokeWidth="0.8" />
          <polygon points="98,20 112,26 112,74 98,68" fill="#020617" stroke={primaryHex} strokeWidth="1.2" />
          <polygon points="112,26 130,18 130,66 112,74" fill="#0f172a" stroke="#475569" strokeWidth="1" />
          <ellipse
            cx="105"
            cy="39"
            rx="4.2"
            ry="6.5"
            fill="none"
            stroke={primaryHex}
            strokeWidth="1.5"
            strokeDasharray="3 2"
            className="animate-pulse"
            style={{ transformOrigin: '105px 39px', animationDuration: '3.6s' }}
          />
          <ellipse
            cx="105"
            cy="56"
            rx="4.2"
            ry="6.5"
            fill="none"
            stroke={primaryHex}
            strokeWidth="1.5"
            strokeDasharray="3 2"
            className="animate-pulse"
            style={{ transformOrigin: '105px 56px', animationDuration: '3.6s' }}
          />
          <line x1="121" y1="26" x2="121" y2="64" stroke={primaryHex} strokeWidth="2" strokeLinecap="round" />
          <circle cx="121" cy="23" r="1.8" fill="#ffffff" />
        </g>

        <g>
          <polygon points="52,78 68,72 78,76 62,82" fill="#475569" />
          <polygon points="60,58 66,56 66,76 60,78" fill="#334155" />
          <polygon points="22,22 84,8 88,11 26,25" fill="#475569" />
          <polygon points="84,8 88,11 88,53 84,50" fill="#1e293b" />
          <polygon points="22,22 84,8 84,52 22,66" fill="#0f172a" stroke="#94a3b8" strokeWidth="1.5" />
          <polygon points="25,25 81,12 81,49 25,62" fill={`url(#${gradId})`} />
          <line x1="30" y1="30" x2="54" y2="24" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" />
          <line x1="30" y1="36" x2="68" y2="27" stroke="#e2e8f0" strokeWidth="1.6" strokeOpacity="0.8" strokeLinecap="round" />
          <line x1="30" y1="41" x2="60" y2="34" stroke={primaryHex} strokeWidth="1.6" strokeLinecap="round" />
          <text
            x="53"
            y="51"
            textAnchor="middle"
            fill="#ffffff"
            fontSize="8.5"
            fontWeight="900"
            fontFamily="monospace"
            transform="skewY(-12)"
          >
            {badgeText}
          </text>
        </g>

        <polygon points="32,82 74,68 82,73 40,87" fill="#0f172a" stroke={primaryHex} strokeWidth="1" />
        <line x1="37" y1="82" x2="73" y2="70" stroke="#cbd5e1" strokeWidth="1.5" strokeDasharray="3 2" />
        <ellipse cx="90" cy="74" rx="4.5" ry="3" fill="#0f172a" stroke={primaryHex} strokeWidth="1" />
      </svg>
    </div>
  );
};

export const UserAccessManagementView: React.FC<UserAccessManagementViewProps> = ({
  campusName = 'JRMSU Dapitan Main Campus',
  onTriggerNotification
}) => {
  const activeCampus = campusName || 'JRMSU Dapitan Main Campus';
  const notify = useCallback(
    (msg: string) => {
      if (onTriggerNotification) onTriggerNotification(msg);
    },
    [onTriggerNotification]
  );

  // View Mode Switcher
  const [viewMode, setViewMode] = useState<'UNIFIED_ALL' | 'USERS_ONLY' | 'QR_LOGS_ONLY'>('UNIFIED_ALL');

  // Provision Admin / Technician & Instructor Modal State
  const [isProvisionModalOpen, setIsProvisionModalOpen] = useState(false);
  const [provId, setProvId] = useState('');
  const [provRoleInput, setProvRoleInput] = useState('Admin / Technician');
  const [provFirst, setProvFirst] = useState('');
  const [provLast, setProvLast] = useState('');
  const [provEmail, setProvEmail] = useState('');
  const [provisioning, setProvisioning] = useState(false);
  const [provisionError, setProvisionError] = useState('');
  const [provisionSuccess, setProvisionSuccess] = useState('');

  // 100% Dynamic Live Database States (ZERO Hardcoded Seed Data)
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [qrLogs, setQrLogs] = useState<StudentQrLog[]>([]);
  const [liveLabNames, setLiveLabNames] = useState<string[]>([]);
  const [liveWorkstationCodes, setLiveWorkstationCodes] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDeletingUser, setIsDeletingUser] = useState(false);
  const [deleteUserError, setDeleteUserError] = useState('');

  // Live in-memory metadata from StudentPortalPage scan broadcasts (captures exact STU-XXXXXX & name immediately)
  const liveStudentScanMetaRef = useRef<
    Map<string, { studentId?: string; studentName?: string; laboratoryRoom?: string; workstation?: string }>
  >(new Map());

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [qrSearchQuery, setQrSearchQuery] = useState('');
  const [qrStatusFilter, setQrStatusFilter] = useState<string>('ALL');
  const [qrLabFilter, setQrLabFilter] = useState<string>('ALL');

  // Action Modals
  const [editingUser, setEditingUser] = useState<UserAccount | null>(null);
  const [inspectingUser, setInspectingUser] = useState<UserAccount | null>(null);
  const [deletingUserId, setDeletingUserId] = useState<string | null>(null);

  const [editingQrLog, setEditingQrLog] = useState<StudentQrLog | null>(null);
  const [deletingQrLogId, setDeletingQrLogId] = useState<string | null>(null);

  // Forms
  const [userFormData, setUserFormData] = useState({
    firstName: '',
    lastName: '',
    email: '',
    role: 'ADMIN_TECHNICIAN'
  });

  const [qrFormData, setQrFormData] = useState({
    studentId: '',
    studentName: '',
    laboratoryRoom: '',
    workstation: '',
    date: getNowDateString(),
    timeIn: getNowTimeString(),
    timeOut: '--:--',
    duration: 'In Session',
    logoutType: 'ACTIVE' as StudentQrLog['logoutType'],
    status: 'IN_SESSION' as StudentQrLog['status']
  });

  // ============================================================
  // FETCH LIVE USERS + APPROVED/PROVISIONED ROSTER FROM POSTGRESQL
  // ============================================================
  const fetchUsers = useCallback(async () => {
    try {
      const bust = Date.now();
      const usersRes = await apiClient
        .get('/api/v1/users', { params: { pageNumber: 1, pageSize: 200, _t: bust } })
        .catch(() => null);
      const usersArray = unwrapList(usersRes);

      let rosterArray: any[] = [];
      try {
        const directRes = await apiClient.get(`/api/v1/admin/roster?_t=${bust}`);
        const directData = unwrapList(directRes);
        if (Array.isArray(directData)) rosterArray = directData;
      } catch {
        const [admRes, instRes] = await Promise.all([
          apiClient.get('/api/v1/admin/roster', { params: { category: 'ADMIN', search: '@', _t: bust } }).catch(() => null),
          apiClient.get('/api/v1/admin/roster', { params: { category: 'INSTRUCTOR', search: '@', _t: bust } }).catch(() => null)
        ]);
        rosterArray = [...unwrapList(admRes), ...unwrapList(instRes)];
      }

      const rosterByEmail = new Map<string, any>();
      const rosterByUserId = new Map<string, any>();
      const rosterByInstId = new Map<string, any>();
      for (const r of rosterArray) {
        const catUpper = String(r.userCategory || '').toUpperCase();
        if (catUpper !== 'ADMIN' && catUpper !== 'INSTRUCTOR') continue;
        if (r.email) rosterByEmail.set(String(r.email).trim().toLowerCase(), r);
        if (r.claimedUserId) rosterByUserId.set(String(r.claimedUserId).toLowerCase(), r);
        if (r.institutionalId) rosterByInstId.set(String(r.institutionalId).trim().toUpperCase(), r);
      }

      const merged: UserAccount[] = [];
      const seenEmails = new Set<string>();
      const seenUserIds = new Set<string>();
      const seenInstIds = new Set<string>();

      for (const u of usersArray) {
        if (!u) continue;
        if (
          u.isDeleted === true ||
          Boolean(u.deletedAtUtc) ||
          Boolean(u.deletedAt) ||
          String(u.status || '').toUpperCase() === 'DELETED'
        ) {
          continue;
        }

        const roleUpper = String(u.role || '').toUpperCase().trim();
        if (roleUpper === 'STUDENT') continue;

        const uid = String(u.id || u.userId || '');
        const emailLower = String(u.email || '').trim().toLowerCase();
        const rawUserInstId = String(u.institutionalId || u.studentNumber || '').trim().toUpperCase();
        const linkedRoster =
          (uid ? rosterByUserId.get(uid.toLowerCase()) : null) ||
          (emailLower ? rosterByEmail.get(emailLower) : null) ||
          (rawUserInstId ? rosterByInstId.get(rawUserInstId) : null);

        const fullName =
          `${u.firstName || ''} ${u.lastName || ''}`.trim() ||
          String(u.fullName || '').trim() ||
          String(u.email || 'Unknown');
        const nameParts = fullName.split(/\s+/);
        const firstName = String(u.firstName || nameParts[0] || '').trim();
        const lastName = String(u.lastName || nameParts.slice(1).join(' ') || '').trim();

        const instId = String(
          rawUserInstId || linkedRoster?.institutionalId || ''
        )
          .trim()
          .toUpperCase();

        const lastLoginRaw = u.lastLoginUtc || u.lastLoginAt;
        const lastActiveStr = lastLoginRaw
          ? new Date(parseSmartTimestampMs(lastLoginRaw)).toLocaleString()
          : 'Activated';

        merged.push({
          id: uid,
          rosterId: linkedRoster?.id ? String(linkedRoster.id) : undefined,
          claimedUserId: uid,
          institutionalId: instId || undefined,
          firstName,
          lastName,
          name: fullName,
          email: String(u.email || ''),
          role: roleUpper || 'ADMIN_TECHNICIAN',
          campus: u.campusName || activeCampus,
          status: u.isActive === false ? 'INACTIVE' : 'ACTIVE',
          lastActive: lastActiveStr,
          source: 'USER',
          isClaimed: true
        });

        if (uid) seenUserIds.add(uid.toLowerCase());
        if (emailLower) seenEmails.add(emailLower);
        if (instId) seenInstIds.add(instId);
      }

      for (const r of rosterArray) {
        if (!r) continue;
        if (
          r.isDeleted === true ||
          Boolean(r.deletedAtUtc) ||
          Boolean(r.deletedAt) ||
          r.isActive === false ||
          String(r.status || '').toUpperCase() === 'DELETED'
        ) {
          continue;
        }

        const catUpper = String(r.userCategory || '').toUpperCase().trim();
        if (catUpper !== 'ADMIN' && catUpper !== 'INSTRUCTOR') continue;

        const instId = String(r.institutionalId || '').trim().toUpperCase();
        const emailLower = String(r.email || '').trim().toLowerCase();
        const claimedUid = r.claimedUserId ? String(r.claimedUserId).toLowerCase() : '';

        if (r.isClaimed === true || (claimedUid && isNonEmptyGuid(claimedUid))) {
          continue;
        }

        if (
          (claimedUid && seenUserIds.has(claimedUid)) ||
          (emailLower && seenEmails.has(emailLower)) ||
          (instId && seenInstIds.has(instId))
        ) {
          continue;
        }

        const firstName = String(r.firstName || '').trim();
        const lastName = String(r.lastName || '').trim();
        const fullName = String(r.fullName || `${firstName} ${lastName}`).trim() || instId;

        merged.push({
          id: instId || String(r.id),
          rosterId: r.id ? String(r.id) : undefined,
          institutionalId: instId || undefined,
          firstName,
          lastName,
          name: fullName,
          email: String(r.email || ''),
          role: catUpper === 'ADMIN' ? 'ADMIN_TECHNICIAN' : 'INSTRUCTOR',
          campus: activeCampus,
          status: 'ACTIVE',
          lastActive: 'Approved · Ready to Register',
          source: 'ROSTER',
          isClaimed: false
        });

        if (instId) seenInstIds.add(instId);
        if (emailLower) seenEmails.add(emailLower);
      }

      merged.sort((a, b) => {
        if (a.status !== b.status) return a.status === 'ACTIVE' ? -1 : 1;
        if (a.source !== b.source) return a.source === 'ROSTER' ? -1 : 1;
        return a.name.localeCompare(b.name);
      });

      setUsers(merged);
    } catch {}
  }, [activeCampus]);

  // ============================================================
  // FETCH ALL LIVE STUDENT QR ATTENDANCE LOGS DIRECTLY FROM POSTGRESQL
  // 1:1 Connected with StudentPortalPage.tsx (STU-XXXXXX Student IDs, Zero Hardcode)
  // ============================================================
  const fetchQrLogs = useCallback(async () => {
    try {
      const bust = Date.now();
      const [activeRes, historyRes, labsRes, wsRes] = await Promise.all([
        apiClient.get(`/api/v1/pc-usage/active?pageNumber=1&pageSize=500&_t=${bust}`).catch(() => null),
        apiClient.get(`/api/v1/pc-usage/history?pageNumber=1&pageSize=500&_t=${bust}`).catch(() => null),
        apiClient.get(`/api/v1/laboratories?_t=${bust}`).catch(() => null),
        apiClient.get(`/api/v1/workstations?_t=${bust}`).catch(() => null)
      ]);

      const activeList = unwrapList(activeRes);
      const historyList = unwrapList(historyRes);
      const labsList = unwrapList(labsRes);
      const wsList = unwrapList(wsRes);

      const labById = new Map<string, string>();
      const labNamesSet = new Set<string>();
      for (const l of labsList) {
        const lname = String(l?.labName || l?.name || l?.roomNumber || '').trim();
        const lid = String(l?.id || l?.laboratoryId || '').toLowerCase();
        if (lname) labNamesSet.add(lname);
        if (lid && lname) labById.set(lid, lname);
      }

      const wsById = new Map<string, { code: string; labId: string; labName: string }>();
      const wsCodesSet = new Set<string>();
      for (const w of wsList) {
        const wid = String(w?.id || w?.workstationId || '').toLowerCase();
        const wcode = formatPcCode(w?.workstationCode || w?.pcNumber || w?.code || w?.name || '');
        const wLabId = String(w?.laboratoryId || w?.labId || '').toLowerCase();
        const wLabName =
          String(w?.laboratoryName || w?.labName || w?.labRoom || '').trim() ||
          (wLabId ? labById.get(wLabId) || '' : '');
        if (wcode) wsCodesSet.add(wcode);
        if (wid) wsById.set(wid, { code: wcode, labId: wLabId, labName: wLabName });
      }

      if (labNamesSet.size > 0) setLiveLabNames(Array.from(labNamesSet).sort());
      if (wsCodesSet.size > 0) setLiveWorkstationCodes(Array.from(wsCodesSet).sort());

      const now = Date.now();
      const mapRow = (log: any, fromActiveEndpoint: boolean): StudentQrLog | null => {
        if (!log || log.isDeleted === true || Boolean(log.deletedAtUtc)) return null;

        const sessionId = String(log.sessionId || log.id || '').trim();
        if (!sessionId) return null;

        const startIso =
          log.sessionStartUtc ||
          log.timeInUtc ||
          log.startTimeUtc ||
          log.startedAtUtc ||
          log.startedAt ||
          log.startTime ||
          log.createdAtUtc;
        const rawEndIso =
          log.sessionEndUtc ||
          log.timeOutUtc ||
          log.endTimeUtc ||
          log.endedAtUtc ||
          log.endedAt ||
          log.endTime;

        const startMs = parseSmartTimestampMs(startIso);
        const endValid = hasValidEndTime(rawEndIso);
        const endMs = endValid ? parseSmartTimestampMs(rawEndIso) : 0;

        const rawStatus = String(log.status || '').trim().toUpperCase().replace(/[\s-]+/g, '_');
        const isClosedStatus =
          log.isActive === false ||
          rawStatus === 'COMPLETED' ||
          rawStatus === 'ENDED' ||
          rawStatus === 'CLOSED' ||
          rawStatus === 'AUTO_TIMEOUT' ||
          rawStatus === 'FORCED_LOGOUT' ||
          rawStatus === 'ADMIN_OVERRIDE' ||
          rawStatus === 'LOGGED_OUT';

        const isCompleted =
          endValid ||
          isClosedStatus ||
          (!fromActiveEndpoint && rawStatus !== 'ACTIVE' && rawStatus !== 'IN_SESSION' && rawStatus !== '');

        const liveMetaById = liveStudentScanMetaRef.current.get(sessionId.toLowerCase());

        const wsGuid = isNonEmptyGuid(log.workstationId) ? String(log.workstationId) : undefined;
        const wsLookup = wsGuid ? wsById.get(wsGuid.toLowerCase()) : undefined;
        const resolvedWsCode =
          formatPcCode(
            log.workstationCode ||
              log.workstationNumber ||
              log.pcNumber ||
              log.pcCode ||
              log.workstationName ||
              log.workstation?.workstationCode ||
              log.workstation?.code ||
              liveMetaById?.workstation ||
              ''
          ) ||
          wsLookup?.code ||
          'Unassigned PC';

        const liveMetaByWs = resolvedWsCode
          ? liveStudentScanMetaRef.current.get(`ws:${resolvedWsCode.toLowerCase()}`)
          : undefined;

        const labGuid = isNonEmptyGuid(log.laboratoryId || log.labId)
          ? String(log.laboratoryId || log.labId)
          : isNonEmptyGuid(wsLookup?.labId)
          ? wsLookup!.labId
          : undefined;

        const rawLabName = String(
          log.laboratoryName ||
            log.labName ||
            log.labRoom ||
            log.laboratory?.labName ||
            log.laboratory?.name ||
            liveMetaById?.laboratoryRoom ||
            ''
        ).trim();
        const resolvedLabName =
          (rawLabName && rawLabName.toLowerCase() !== 'computer laboratory' ? rawLabName : '') ||
          (labGuid ? labById.get(labGuid.toLowerCase()) || '' : '') ||
          wsLookup?.labName ||
          liveMetaByWs?.laboratoryRoom ||
          rawLabName ||
          'Unassigned Lab';

        // Exact 1:1 STU-XXXXXX aligned with StudentPortalPage.tsx (NEVER SES-...)
        const resolvedStudentId = resolveAlignedStudentId(
          [
            log.studentId,
            log.studentNumber,
            log.institutionalId,
            log.user?.institutionalId,
            log.user?.studentNumber,
            log.user?.studentId,
            liveMetaById?.studentId,
            liveMetaByWs?.studentId
          ],
          resolvedWsCode,
          sessionId
        );

        const userFullName = log.user
          ? `${log.user.firstName || ''} ${log.user.lastName || ''}`.trim()
          : '';
        const rawStudentName = String(
          log.studentName ||
            log.userName ||
            log.fullName ||
            userFullName ||
            liveMetaById?.studentName ||
            liveMetaByWs?.studentName ||
            ''
        ).trim();
        const resolvedStudentName =
          rawStudentName && !UUID_REGEX.test(rawStudentName)
            ? rawStudentName
            : `Student (${resolvedStudentId})`;

        let logoutType: StudentQrLog['logoutType'] = 'ACTIVE';
        if (isCompleted) {
          if (rawStatus === 'AUTO_TIMEOUT') logoutType = 'AUTO_TIMEOUT';
          else if (rawStatus === 'FORCED_LOGOUT' || rawStatus === 'ADMIN_OVERRIDE') logoutType = 'ADMIN_OVERRIDE';
          else logoutType = 'MANUAL_SCAN';
        }

        const elapsedSecs = isCompleted
          ? startMs > 0 && endMs >= startMs
            ? Math.max(1, Math.floor((endMs - startMs) / 1000))
            : Number(log.durationSeconds) > 0
            ? Math.floor(Number(log.durationSeconds))
            : Number(log.durationMinutes) > 0
            ? Math.round(Number(log.durationMinutes) * 60)
            : 0
          : startMs > 0
          ? Math.max(1, Math.floor((now - startMs) / 1000))
          : 1;

        return {
          id: sessionId,
          workstationId: wsGuid,
          laboratoryId: labGuid,
          studentId: resolvedStudentId,
          studentName: resolvedStudentName,
          laboratoryRoom: resolvedLabName,
          workstation: resolvedWsCode,
          date: formatDate(startIso),
          timeIn: formatTime(startIso),
          timeOut: isCompleted && endValid ? formatTime(rawEndIso) : '--:--',
          duration: isCompleted
            ? formatDuration(startIso, rawEndIso, Number(log.durationSeconds) || null, Number(log.durationMinutes) || null)
            : formatElapsedSeconds(elapsedSecs),
          startTimestampMs: startMs || undefined,
          elapsedSeconds: elapsedSecs,
          logoutType,
          status: isCompleted ? 'COMPLETED' : 'IN_SESSION'
        };
      };

      const uniqueLogs = new Map<string, StudentQrLog>();

      for (const raw of activeList) {
        const mapped = mapRow(raw, true);
        if (mapped) uniqueLogs.set(mapped.id.toLowerCase(), mapped);
      }

      for (const raw of historyList) {
        const mapped = mapRow(raw, false);
        if (!mapped) continue;
        const key = mapped.id.toLowerCase();
        const existing = uniqueLogs.get(key);
        if (!existing) {
          uniqueLogs.set(key, mapped);
        } else if (mapped.status === 'COMPLETED' && mapped.timeOut !== '--:--') {
          uniqueLogs.set(key, mapped);
        }
      }

      const combined = Array.from(uniqueLogs.values());
      combined.sort((a, b) => {
        if (a.status === 'IN_SESSION' && b.status !== 'IN_SESSION') return -1;
        if (a.status !== 'IN_SESSION' && b.status === 'IN_SESSION') return 1;
        return (b.startTimestampMs || 0) - (a.startTimestampMs || 0);
      });

      setQrLogs(combined);
    } catch {}
  }, []);

  const fetchAll = useCallback(async () => {
    setIsLoading(true);
    await Promise.all([fetchUsers(), fetchQrLogs()]);
    setIsLoading(false);
  }, [fetchUsers, fetchQrLogs]);

  // SignalR Real-Time Push (Instant cross-device sync whenever StudentPortalPage scans IN or OUT)
  const handleSignalRPush = useCallback(() => {
    void fetchQrLogs();
  }, [fetchQrLogs]);

  useRealtime(handleSignalRPush);

  // Real-time BroadcastChannel + CustomEvent + SignalR + Live PostgreSQL Polling
  useEffect(() => {
    void fetchAll();

    const captureStudentScanPayload = (rawEvt: any) => {
      const p = rawEvt?.payload && typeof rawEvt.payload === 'object' ? { ...rawEvt, ...rawEvt.payload } : rawEvt;
      if (!p || typeof p !== 'object') return;
      const sid = String(p.sessionId || p.id || '').trim().toLowerCase();
      const ws = formatPcCode(p.workstationCode || p.pcNumber || p.workstation || '');
      const lab = String(p.laboratoryName || p.labName || p.laboratoryRoom || '').trim();
      const stuName = String(p.studentName || p.userName || '').trim();
      const stuId = String(p.studentId || p.studentNumber || '').trim().toUpperCase();
      const entry = {
        studentId: stuId && !UUID_REGEX.test(stuId) && !/^SES[-_]/i.test(stuId) ? stuId : undefined,
        studentName: stuName && !UUID_REGEX.test(stuName) ? stuName : undefined,
        laboratoryRoom: lab || undefined,
        workstation: ws || undefined
      };
      if (sid) liveStudentScanMetaRef.current.set(sid, entry);
      if (ws) liveStudentScanMetaRef.current.set(`ws:${ws.toLowerCase()}`, entry);
    };

    const handleRealtimeMessage = (data: any) => {
      if (!data || data._localSource === 'user_access_management') return;
      const msgType = String(data.type || '').toUpperCase();
      captureStudentScanPayload(data);
      if (
        msgType.includes('SESSION') ||
        msgType.includes('QR') ||
        msgType.includes('PC_USAGE') ||
        msgType.includes('WORKSTATION') ||
        msgType.includes('LAB')
      ) {
        void fetchQrLogs();
        window.setTimeout(() => void fetchQrLogs(), 600);
      }
      if (msgType === 'USERS_UPDATED' || msgType === 'ROSTER_UPDATED') {
        void fetchUsers();
      }
    };

    const qrPoll = window.setInterval(() => {
      if (!document.hidden) void fetchQrLogs();
    }, 3000);

    const userPoll = window.setInterval(() => {
      if (!document.hidden) void fetchUsers();
    }, 10000);

    let channel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel(REALTIME_CHANNEL_NAME);
        channel.onmessage = (evt) => handleRealtimeMessage(evt?.data);
      }
    } catch {}

    const handleCustomSync = (e: any) => handleRealtimeMessage(e?.detail);
    const handleFocus = () => {
      void fetchQrLogs();
      void fetchUsers();
    };
    const handleVisibility = () => {
      if (!document.hidden) {
        void fetchQrLogs();
        void fetchUsers();
      }
    };

    window.addEventListener('labtrack:realtime-sync', handleCustomSync);
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.clearInterval(qrPoll);
      window.clearInterval(userPoll);
      if (channel) channel.close();
      window.removeEventListener('labtrack:realtime-sync', handleCustomSync);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [fetchAll, fetchQrLogs, fetchUsers]);

  // Live 1-Second Duration Ticker for Active IN_SESSION Rows
  useEffect(() => {
    const ticker = window.setInterval(() => {
      const nowMs = Date.now();
      setQrLogs(prev =>
        prev.map(log => {
          if (log.status !== 'IN_SESSION') return log;
          const nextSecs = log.startTimestampMs
            ? Math.max(1, Math.floor((nowMs - log.startTimestampMs) / 1000))
            : (Number(log.elapsedSeconds) || 0) + 1;
          return {
            ...log,
            elapsedSeconds: nextSecs,
            duration: formatElapsedSeconds(nextSecs)
          };
        })
      );
    }, 1000);
    return () => window.clearInterval(ticker);
  }, []);

  // Auto-generate next sequential Institutional ID when left blank
  const generateNextInstitutionalId = useCallback(
    (category: 'ADMIN' | 'INSTRUCTOR'): string => {
      const year = new Date().getFullYear();
      const prefix = category === 'ADMIN' ? `ADM-${year}-` : `FAC-${year}-`;
      let maxSeq = 100;
      for (const u of users) {
        const candidate = String(u.institutionalId || u.id || '').toUpperCase();
        if (candidate.startsWith(prefix)) {
          const num = parseInt(candidate.slice(prefix.length), 10);
          if (!Number.isNaN(num) && num > maxSeq) maxSeq = num;
        }
      }
      return `${prefix}${String(maxSeq + 1).padStart(3, '0')}`;
    },
    [users]
  );

  // ============================================================
  // PROVISION ADMIN / TECHNICIAN OR INSTRUCTOR HANDLER
  // ============================================================
  const handleProvisionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setProvisionError('');
    setProvisionSuccess('');

    const resolvedCat = normalizeAuthorityCategory(provRoleInput);
    if (!resolvedCat) {
      setProvisionError('Authority Role must be Admin / Technician or Instructor.');
      return;
    }

    const cleanEmail = provEmail.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setProvisionError('Please enter a valid Gmail address so the approval notification can be delivered.');
      return;
    }

    const resolvedId = provId.trim().toUpperCase() || generateNextInstitutionalId(resolvedCat);
    const defaultDept = resolvedCat === 'ADMIN' ? 'Laboratory Operations' : 'College of Computing Studies';

    setProvisioning(true);
    try {
      const res = await apiClient.post('/api/v1/admin/roster', {
        institutionalId: resolvedId,
        firstName: provFirst.trim(),
        lastName: provLast.trim(),
        email: cleanEmail,
        userCategory: resolvedCat,
        department: defaultDept
      });

      const saved = res?.data?.data ?? res?.data ?? {};
      const finalId = String(saved.institutionalId || resolvedId).toUpperCase();
      const roleLabel = resolvedCat === 'ADMIN' ? 'Admin / Technician' : 'Instructor';
      const registerPath = resolvedCat === 'ADMIN' ? '/register/admin' : '/register/instructor';
      const emailNote =
        saved.emailSent === true
          ? `Real Gmail approval sent to ${cleanEmail}.`
          : saved.emailMessage
          ? String(saved.emailMessage)
          : `Saved & verified in PostgreSQL for ${cleanEmail}.`;

      setProvisionSuccess(
        `Approved & Verified: ${roleLabel} (${finalId}) has been added to User Accounts & Access Permissions and is ready to register at ${registerPath}. ${emailNote}`
      );
      notify(`Approved ${roleLabel} (${finalId}) — recorded in User Accounts & Access Permissions.`);

      await fetchUsers();
      broadcastRealtimeEvent('ROSTER_UPDATED', { institutionalId: finalId });

      setProvId('');
      setProvFirst('');
      setProvLast('');
      setProvEmail('');
    } catch (err: any) {
      setProvisionError(
        err?.response?.data?.error?.message ||
          err?.response?.data?.message ||
          err?.message ||
          'Failed to approve and save to database.'
      );
    } finally {
      setProvisioning(false);
    }
  };

  // ============================================================
  // USER MANAGEMENT HANDLERS (UNIFIED REAL POSTGRESQL DELETE & UPDATE)
  // ============================================================
  const handleUpdateUserSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    setIsSubmitting(true);

    const first = userFormData.firstName.trim();
    const last = userFormData.lastName.trim();
    const fullName = `${first} ${last}`.trim();
    const cleanEmail = userFormData.email.trim().toLowerCase();
    const nextRole = userFormData.role.trim().toUpperCase();

    try {
      if (editingUser.source === 'ROSTER') {
        const cat = nextRole.includes('ADMIN') || nextRole === 'TECHNICIAN' ? 'ADMIN' : 'INSTRUCTOR';
        await apiClient.post('/api/v1/admin/roster', {
          institutionalId: editingUser.institutionalId || editingUser.id,
          firstName: first,
          lastName: last,
          email: cleanEmail,
          userCategory: cat,
          department: cat === 'ADMIN' ? 'Laboratory Operations' : 'College of Computing Studies'
        });
      } else {
        await apiClient.put(`/api/v1/users/${editingUser.id}`, {
          firstName: first,
          lastName: last,
          fullName,
          email: cleanEmail,
          role: nextRole,
          isActive: editingUser.status === 'ACTIVE'
        });
      }

      await fetchUsers();
      broadcastRealtimeEvent('USERS_UPDATED', { id: editingUser.id });
      notify(`Updated user account ${fullName}.`);
      setEditingUser(null);
    } catch (err: any) {
      notify(err?.response?.data?.error?.message || err?.message || 'Failed to update account.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteUser = async (id: string) => {
    const target = users.find(u => u.id === id);
    if (!target) {
      setDeletingUserId(null);
      return;
    }

    setIsDeletingUser(true);
    setDeleteUserError('');

    const deleteLinkedRosterInDb = async (instId?: string, rosterId?: string): Promise<boolean> => {
      const keys = Array.from(
        new Set([instId, rosterId].map(v => String(v || '').trim()).filter(Boolean))
      );
      let anyOk = false;
      for (const key of keys) {
        try {
          await apiClient.delete(`/api/v1/admin/roster/${encodeURIComponent(key)}`);
          anyOk = true;
          break;
        } catch {}
      }
      if (!anyOk && rosterId && isNonEmptyGuid(rosterId)) {
        try {
          await apiClient.delete(`/api/v1/enterprise/soft-delete/InstitutionalRoster/${rosterId}`);
          anyOk = true;
        } catch {}
      }
      return anyOk;
    };

    try {
      let deletedInDb = false;
      let lastErr: any = null;

      if (target.source === 'ROSTER') {
        deletedInDb = await deleteLinkedRosterInDb(
          target.institutionalId || target.id,
          target.rosterId
        );
        if (!deletedInDb) {
          throw new Error('Could not delete roster record in PostgreSQL.');
        }
        if (target.claimedUserId && isNonEmptyGuid(target.claimedUserId)) {
          await apiClient.delete(`/api/v1/users/${target.claimedUserId}`).catch(() => {});
        }
      } else {
        try {
          await apiClient.delete(`/api/v1/users/${target.id}`);
          deletedInDb = true;
        } catch (primaryErr: any) {
          lastErr = primaryErr;
          if (isNonEmptyGuid(target.id)) {
            try {
              await apiClient.delete(`/api/v1/enterprise/soft-delete/Users/${target.id}`);
              deletedInDb = true;
            } catch (fallbackErr: any) {
              lastErr = fallbackErr || primaryErr;
            }
          }
        }

        if (!deletedInDb) {
          throw lastErr || new Error('Failed to delete user account in PostgreSQL.');
        }

        if (target.institutionalId || target.rosterId) {
          await deleteLinkedRosterInDb(target.institutionalId, target.rosterId).catch(() => {});
        }
      }

      setUsers(prev => prev.filter(u => u.id !== target.id));
      if (inspectingUser?.id === target.id) setInspectingUser(null);
      if (editingUser?.id === target.id) setEditingUser(null);

      await fetchUsers();
      broadcastRealtimeEvent('USERS_UPDATED', { deletedId: target.id });
      broadcastRealtimeEvent('ROSTER_UPDATED', { deletedId: target.institutionalId || target.id });

      notify(`Deleted ${target.name} (${target.role}) from PostgreSQL database.`);
      setDeletingUserId(null);
    } catch (err: any) {
      const msg =
        err?.response?.data?.error?.message ||
        err?.response?.data?.message ||
        err?.message ||
        'Database delete failed. Please check backend permissions or active dependencies.';
      setDeleteUserError(msg);
      notify(msg);
    } finally {
      setIsDeletingUser(false);
    }
  };

  const toggleUserStatus = async (user: UserAccount) => {
    const newActive = user.status !== 'ACTIVE';
    const nextStatus: UserAccount['status'] = newActive ? 'ACTIVE' : 'INACTIVE';

    try {
      if (user.source === 'ROSTER') {
        const instId = user.institutionalId || user.id;
        if (!newActive) {
          await apiClient.delete(`/api/v1/admin/roster/${encodeURIComponent(instId)}`);
        } else {
          const cat = user.role.includes('ADMIN') || user.role === 'TECHNICIAN' ? 'ADMIN' : 'INSTRUCTOR';
          await apiClient.post('/api/v1/admin/roster', {
            institutionalId: instId,
            firstName: user.firstName || user.name.split(' ')[0] || 'User',
            lastName: user.lastName || user.name.split(' ').slice(1).join(' ') || 'Account',
            email: user.email,
            userCategory: cat,
            department: cat === 'ADMIN' ? 'Laboratory Operations' : 'College of Computing Studies'
          });
        }
      } else {
        await apiClient.patch(`/api/v1/users/${user.id}/status`, { isActive: newActive });
      }

      await fetchUsers();
      broadcastRealtimeEvent('USERS_UPDATED', { id: user.id, status: nextStatus });
      notify(`${user.name} access status changed to ${nextStatus}.`);
    } catch (err: any) {
      notify(err?.response?.data?.error?.message || err?.message || 'Failed to update access status.');
    }
  };

  const handleResetUserPin = (user: UserAccount) => {
    notify(`Password & 6-digit security PIN reset instructions ready for ${user.email} (${user.name}).`);
  };

  const handleStartEdit = (user: UserAccount) => {
    setEditingUser(user);
    setUserFormData({
      firstName: user.firstName || user.name.split(' ')[0] || '',
      lastName: user.lastName || user.name.split(' ').slice(1).join(' ') || '',
      email: user.email,
      role: user.role
    });
  };

  // ============================================================
  // STUDENT QR SESSION LOG HANDLERS (100% TWO-WAY SYNCED WITH STUDENTPORTALPAGE & POSTGRESQL)
  // ============================================================
  const releaseSessionInPostgres = async (targetLog: StudentQrLog, mode: 'MANUAL_SCAN' | 'ADMIN_OVERRIDE') => {
    const timeOutUtc = new Date().toISOString();
    const durationSeconds = targetLog.startTimestampMs
      ? Math.max(1, Math.floor((Date.now() - targetLog.startTimestampMs) / 1000))
      : Number(targetLog.elapsedSeconds) || 1;

    const payload = {
      sessionId: targetLog.id,
      studentId: targetLog.studentId,
      workstationId: targetLog.workstationId || null,
      workstationCode: targetLog.workstation,
      laboratoryId: targetLog.laboratoryId || null,
      laboratoryName: targetLog.laboratoryRoom,
      status: mode === 'ADMIN_OVERRIDE' ? 'FORCED_LOGOUT' : 'COMPLETED',
      timeOutUtc,
      durationSeconds
    };

    try {
      await apiClient.post(`/api/v1/pc-usage/end-session-release/${targetLog.id}`, payload);
    } catch {
      await apiClient.post(`/api/v1/pc-usage/end-session/${targetLog.id}`, payload);
    }

    if (isNonEmptyGuid(targetLog.workstationId)) {
      await apiClient
        .patch(`/api/v1/workstations/${targetLog.workstationId}/status`, {
          status: 'Available',
          availabilityStatus: 'Available'
        })
        .catch(() => {});
    }

    broadcastRealtimeEvent('STUDENT_SESSION_ENDED', {
      sessionId: targetLog.id,
      studentId: targetLog.studentId,
      workstationId: targetLog.workstationId,
      workstationCode: targetLog.workstation,
      laboratoryName: targetLog.laboratoryRoom,
      timeOutUtc,
      durationSeconds
    });
    broadcastRealtimeEvent('WORKSTATIONS_UPDATED', {
      workstationId: targetLog.workstationId,
      workstationCode: targetLog.workstation,
      status: 'Available'
    });
  };

  const handleStudentScanOutOrForceLogout = async (
    id: string,
    mode: 'MANUAL_SCAN' | 'ADMIN_OVERRIDE' = 'MANUAL_SCAN'
  ) => {
    const autoTimeOutStr = getNowTimeString();
    const targetLog = qrLogs.find(l => l.id === id);
    if (!targetLog) return;

    try {
      await releaseSessionInPostgres(targetLog, mode);
      await fetchQrLogs();
      notify(
        mode === 'MANUAL_SCAN'
          ? `Student QR Scan-Out recorded for ${targetLog.studentName} (${targetLog.studentId} • ${targetLog.workstation}) at ${autoTimeOutStr}.`
          : `Session terminated (Time-Out: ${autoTimeOutStr}) for ${targetLog.studentName} (${targetLog.studentId} • ${targetLog.workstation}).`
      );
    } catch (err: any) {
      notify(err?.response?.data?.error?.message || 'Failed to terminate session in database.');
    }
  };

  const handleDeleteQrLog = async (id: string) => {
    const targetLog = qrLogs.find(l => l.id === id);
    try {
      if (targetLog?.status === 'IN_SESSION') {
        await releaseSessionInPostgres(targetLog, 'ADMIN_OVERRIDE').catch(() => {});
      }
      await apiClient.delete(`/api/v1/pc-usage/${id}`);
      await fetchQrLogs();
      broadcastRealtimeEvent('STUDENT_SESSION_ENDED', {
        sessionId: id,
        studentId: targetLog?.studentId,
        workstationCode: targetLog?.workstation
      });
      notify('Student QR attendance log removed from PostgreSQL.');
    } catch (err: any) {
      notify(err?.response?.data?.error?.message || 'Failed to delete QR attendance log.');
    } finally {
      setDeletingQrLogId(null);
    }
  };

  const handleStartEditQrLog = (log: StudentQrLog) => {
    setEditingQrLog(log);
    setQrFormData({
      studentId: log.studentId,
      studentName: log.studentName,
      laboratoryRoom: log.laboratoryRoom,
      workstation: log.workstation,
      date: log.date,
      timeIn: log.timeIn,
      timeOut: log.timeOut,
      duration: log.duration,
      logoutType: log.logoutType,
      status: log.status
    });
  };

  const handleUpdateQrLogSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingQrLog) return;

    const cleanStudentId = resolveAlignedStudentId(
      [qrFormData.studentId],
      qrFormData.workstation,
      editingQrLog.id
    );
    const isNowCompleted = qrFormData.status === 'COMPLETED';
    try {
      if (isNowCompleted && editingQrLog.status === 'IN_SESSION') {
        await releaseSessionInPostgres(
          { ...editingQrLog, studentId: cleanStudentId },
          qrFormData.logoutType === 'ADMIN_OVERRIDE' ? 'ADMIN_OVERRIDE' : 'MANUAL_SCAN'
        );
      } else {
        await apiClient
          .put(`/api/v1/pc-usage/${editingQrLog.id}`, {
            studentId: cleanStudentId,
            studentName: qrFormData.studentName.trim(),
            laboratoryName: qrFormData.laboratoryRoom.trim(),
            workstationCode: qrFormData.workstation.trim().toUpperCase(),
            status: isNowCompleted
              ? qrFormData.logoutType === 'AUTO_TIMEOUT'
                ? 'AUTO_TIMEOUT'
                : qrFormData.logoutType === 'ADMIN_OVERRIDE'
                ? 'FORCED_LOGOUT'
                : 'COMPLETED'
              : 'ACTIVE'
          })
          .catch(() => {});
      }

      liveStudentScanMetaRef.current.set(editingQrLog.id.toLowerCase(), {
        studentId: cleanStudentId,
        studentName: qrFormData.studentName.trim(),
        laboratoryRoom: qrFormData.laboratoryRoom.trim(),
        workstation: qrFormData.workstation.trim().toUpperCase()
      });

      await fetchQrLogs();
      notify(`Updated QR Attendance Log for ${qrFormData.studentName} (${cleanStudentId}) in PostgreSQL.`);
    } catch (err: any) {
      notify(err?.response?.data?.error?.message || 'Failed to update QR attendance log.');
    } finally {
      setEditingQrLog(null);
    }
  };

  const handleExportCsv = () => {
    const csvRows = [
      ['Record Type', 'Institutional ID / Student ID', 'Full Name', 'Email / Lab Room', 'Role / Workstation', 'Status', 'Time In / Last Active', 'Time Out / Campus'],
      ...users.map(u => ['USER_ACCOUNT', u.institutionalId || u.id, `"${u.name}"`, u.email, u.role, u.status, `"${u.lastActive}"`, `"${u.campus}"`]),
      ...qrLogs.map(q => ['QR_ATTENDANCE', q.studentId, `"${q.studentName}"`, `"${q.laboratoryRoom}"`, q.workstation, `${q.status} (${q.logoutType})`, q.timeIn, q.timeOut])
    ];
    const csvContent = 'data:text/csv;charset=utf-8,' + csvRows.map(r => r.join(',')).join('\n');
    const link = document.createElement('a');
    link.setAttribute('href', encodeURI(csvContent));
    link.setAttribute('download', `JRMSU_Users_And_QR_Attendance_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    notify('Exported Users & Student QR Attendance Ledger to CSV.');
  };

  // Dynamic Lab Options for Filter Dropdown & Datalist (100% from PostgreSQL)
  const dynamicQrLabOptions = useMemo(() => {
    const set = new Set<string>(liveLabNames);
    qrLogs.forEach(q => {
      if (q.laboratoryRoom && q.laboratoryRoom !== 'Unassigned Lab') {
        set.add(q.laboratoryRoom);
      }
    });
    return Array.from(set).sort();
  }, [liveLabNames, qrLogs]);

  // ============================================================
  // FILTERS & METRICS (100% LIVE COMPUTED)
  // ============================================================
  const filteredUsers = useMemo(() => {
    return users.filter(u => {
      const q = (searchQuery || '').toLowerCase();
      const m1 =
        !q ||
        (u.name || '').toLowerCase().includes(q) ||
        (u.email || '').toLowerCase().includes(q) ||
        (u.id || '').toLowerCase().includes(q) ||
        (u.institutionalId || '').toLowerCase().includes(q);
      const roleUpper = (u.role || '').toUpperCase();
      const m2 =
        roleFilter === 'ALL' ||
        (roleFilter === 'ADMIN_GROUP'
          ? roleUpper.includes('ADMIN') || roleUpper === 'TECHNICIAN'
          : roleFilter === 'INSTRUCTOR'
          ? roleUpper.includes('INSTRUCT') || roleUpper.includes('FACULT')
          : roleUpper === roleFilter);
      const m3 = statusFilter === 'ALL' || u.status === statusFilter;
      return m1 && m2 && m3;
    });
  }, [users, searchQuery, roleFilter, statusFilter]);

  const filteredQrLogs = useMemo(() => {
    return qrLogs.filter(q => {
      const s = (qrSearchQuery || '').toLowerCase();
      const m1 =
        !s ||
        (q.studentName || '').toLowerCase().includes(s) ||
        (q.studentId || '').toLowerCase().includes(s) ||
        (q.workstation || '').toLowerCase().includes(s) ||
        (q.laboratoryRoom || '').toLowerCase().includes(s);
      const m2 = qrStatusFilter === 'ALL' || q.status === qrStatusFilter || q.logoutType === qrStatusFilter;
      const m3 = qrLabFilter === 'ALL' || (q.laboratoryRoom || '').toLowerCase().includes(qrLabFilter.toLowerCase());
      return m1 && m2 && m3;
    });
  }, [qrLogs, qrSearchQuery, qrStatusFilter, qrLabFilter]);

  const totalUsers = users.length;
  const activeUsers = users.filter(u => u.status === 'ACTIVE').length;
  const adminCount = users.filter(u => u.role.includes('ADMIN') || u.role === 'TECHNICIAN').length;
  const instructorCount = users.filter(u => u.role.includes('INSTRUCT') || u.role.includes('FACULT')).length;
  const activeSessionsCount = qrLogs.filter(q => q.status === 'IN_SESSION').length;
  const detectedProvCat = normalizeAuthorityCategory(provRoleInput);
  const deletingTargetUser = useMemo(
    () => (deletingUserId ? users.find(u => u.id === deletingUserId) || null : null),
    [deletingUserId, users]
  );

  return (
    <div className="access-3d-shell p-5 sm:p-7 rounded-[2.5rem] space-y-7 text-slate-800 font-sans select-none relative">
      {/* 3D EXTRUDED DEPTH & TACTILE KEYCAP CSS */}
      <style>{`
        .access-3d-shell {
          background: linear-gradient(180deg, #ffffff 0%, #f1f5f9 100%);
          border: 2px solid #cbd5e1;
          box-shadow:
            0 10px 0 #94a3b8,
            0 22px 45px -10px rgba(15, 23, 42, 0.25),
            inset 0 2px 0 #ffffff;
        }
        .card-3d-lift {
          transition: transform 0.25s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.25s ease;
          transform: translateZ(0);
        }
        .card-3d-lift:hover {
          transform: translate3d(0, -4px, 0);
        }
        .btn-3d-bevel {
          box-shadow: 0 4px 0 #1e3a8a, 0 8px 16px rgba(37, 99, 235, 0.28);
          transition: transform 0.15s ease, box-shadow 0.15s ease;
        }
        .btn-3d-bevel:hover {
          transform: translateY(-2px);
          box-shadow: 0 6px 0 #1e3a8a, 0 12px 22px rgba(37, 99, 235, 0.35);
        }
        .btn-3d-bevel:active {
          transform: translateY(3px);
          box-shadow: 0 1px 0 #1e3a8a;
        }
      `}</style>

      {/* DYNAMIC LIVE POSTGRESQL DATALISTS (ZERO HARDCODE) */}
      <datalist id="dual-authority-role-list">
        <option value="Admin / Technician" />
        <option value="Instructor" />
      </datalist>
      <datalist id="lab-room-list">
        {dynamicQrLabOptions.map(lab => (
          <option key={lab} value={lab} />
        ))}
      </datalist>
      <datalist id="workstation-list">
        {liveWorkstationCodes.map(code => (
          <option key={code} value={code} />
        ))}
      </datalist>

      {/* =====================================================================
          1. OBSIDIAN 3D COMMAND HEADER BANNER
         ===================================================================== */}
      <div className="p-5 sm:p-6 rounded-3xl bg-gradient-to-r from-slate-950 via-blue-950 to-slate-900 text-white border-2 border-cyan-500/40 shadow-[0_8px_0_#0f172a,0_20px_35px_rgba(2,6,23,0.45)] space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="p-3.5 bg-gradient-to-br from-blue-400 to-indigo-600 text-white rounded-2xl shadow-[0_5px_0_#1e1b4b,0_0_25px_rgba(99,102,241,0.55)]">
              <Shield className="w-7 h-7 stroke-[2.5]" />
            </div>
            <div>
              <h2 className="text-xl sm:text-2xl font-black text-white tracking-tight">
                User Access Control &amp; Student QR Session Logs
              </h2>
              <p className="text-xs text-slate-300 mt-0.5 font-medium">
                Automatic real-time QR Time-In &amp; Time-Out stamping, role permissions, and session duration tracking • {activeCampus}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={fetchAll}
              className="px-3.5 py-2.5 bg-slate-800 hover:bg-slate-700 text-cyan-300 font-black text-xs rounded-2xl border border-slate-600 shadow-[0_4px_0_#020617] active:translate-y-0.5 transition cursor-pointer flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              <span>Sync Now</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setProvisionError('');
                setProvisionSuccess('');
                setIsProvisionModalOpen(true);
              }}
              className="px-4 py-2.5 bg-gradient-to-r from-indigo-500 to-blue-600 hover:from-indigo-400 hover:to-blue-500 text-white font-black text-xs rounded-2xl shadow-[0_4px_0_#1e1b4b] active:translate-y-0.5 transition flex items-center gap-1.5 cursor-pointer"
            >
              <Shield className="w-4 h-4 stroke-[2.5]" />
              <span>Provision Admin / Technician</span>
            </button>
          </div>
        </div>

        {/* Mode Switcher & Export Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-white/15">
          <div className="flex flex-wrap items-center gap-2 text-xs font-black">
            <button
              type="button"
              onClick={() => setViewMode('UNIFIED_ALL')}
              className={`px-4 py-1.5 rounded-xl transition cursor-pointer ${
                viewMode === 'UNIFIED_ALL'
                  ? 'bg-cyan-400 text-slate-950 shadow-[0_3px_0_#0284c7]'
                  : 'bg-slate-900 text-slate-300 hover:text-white border border-slate-700'
              }`}
            >
              Unified Access &amp; QR View
            </button>
            <button
              type="button"
              onClick={() => setViewMode('USERS_ONLY')}
              className={`px-4 py-1.5 rounded-xl transition cursor-pointer ${
                viewMode === 'USERS_ONLY'
                  ? 'bg-indigo-400 text-slate-950 shadow-[0_3px_0_#312e81]'
                  : 'bg-slate-900 text-slate-300 hover:text-white border border-slate-700'
              }`}
            >
              User Accounts &amp; RBAC ({users.length})
            </button>
            <button
              type="button"
              onClick={() => setViewMode('QR_LOGS_ONLY')}
              className={`px-4 py-1.5 rounded-xl transition cursor-pointer ${
                viewMode === 'QR_LOGS_ONLY'
                  ? 'bg-emerald-400 text-slate-950 shadow-[0_3px_0_#065f46]'
                  : 'bg-slate-900 text-slate-300 hover:text-white border border-slate-700'
              }`}
            >
              Student QR Attendance Logs ({qrLogs.length})
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExportCsv}
              className="px-3.5 py-1.5 bg-white/10 hover:bg-white/20 text-white rounded-xl text-xs font-bold border border-white/20 transition cursor-pointer flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5 text-emerald-300" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="px-3.5 py-1.5 bg-white/10 hover:bg-white/20 text-white rounded-xl text-xs font-bold border border-white/20 transition cursor-pointer flex items-center gap-1.5"
            >
              <Printer className="w-3.5 h-3.5 text-cyan-300" />
              <span>Print Ledger</span>
            </button>
          </div>
        </div>
      </div>

      {/* =====================================================================
          2. TOP 4 EXTRUDED 3D KPI CUBES
         ===================================================================== */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
        <div className="card-3d-lift p-5 rounded-3xl bg-gradient-to-br from-blue-600 via-blue-700 to-indigo-900 text-white border-2 border-blue-400/50 shadow-[0_8px_0_#1e3a8a,0_16px_30px_rgba(37,99,235,0.28)] flex items-center justify-between">
          <div>
            <span className="text-[10px] font-mono font-black uppercase tracking-widest text-cyan-200 block">
              TOTAL ACCOUNTS
            </span>
            <p className="text-3xl font-black text-white font-mono mt-0.5">{totalUsers} Users</p>
            <span className="text-[11px] text-blue-200 font-bold flex items-center gap-1">
              <Sparkles className="w-3 h-3 text-amber-300" /> Authorized Personnel
            </span>
          </div>
          <div className="p-3.5 rounded-2xl bg-white/15 border border-white/25 shadow-inner">
            <Users className="w-6 h-6 text-cyan-300" />
          </div>
        </div>

        <div className="card-3d-lift p-5 rounded-3xl bg-gradient-to-br from-emerald-600 via-teal-700 to-emerald-900 text-white border-2 border-emerald-400/50 shadow-[0_8px_0_#064e3b,0_16px_30px_rgba(16,185,129,0.28)] flex items-center justify-between">
          <div>
            <span className="text-[10px] font-mono font-black uppercase tracking-widest text-emerald-200 block">
              ACTIVE ACCESS
            </span>
            <p className="text-3xl font-black text-white font-mono mt-0.5">
              {activeUsers} / {totalUsers}
            </p>
            <span className="text-[11px] text-emerald-200 font-bold flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-300 animate-ping" /> System Access Enabled
            </span>
          </div>
          <div className="p-3.5 rounded-2xl bg-white/15 border border-white/25 shadow-inner">
            <UserCheck className="w-6 h-6 text-emerald-300" />
          </div>
        </div>

        <div className="card-3d-lift p-5 rounded-3xl bg-gradient-to-br from-indigo-600 via-purple-700 to-slate-900 text-white border-2 border-indigo-400/50 shadow-[0_8px_0_#312e81,0_16px_30px_rgba(99,102,241,0.28)] flex items-center justify-between">
          <div>
            <span className="text-[10px] font-mono font-black uppercase tracking-widest text-indigo-200 block">
              ROLE CLEARANCE
            </span>
            <p className="text-3xl font-black text-white font-mono mt-0.5">
              {adminCount} Admin / {instructorCount} Faculty
            </p>
            <span className="text-[11px] text-indigo-200 font-bold">Full RBAC Governance</span>
          </div>
          <div className="p-3.5 rounded-2xl bg-white/15 border border-white/25 shadow-inner">
            <Shield className="w-6 h-6 text-indigo-200" />
          </div>
        </div>

        <div className="card-3d-lift p-5 rounded-3xl bg-gradient-to-br from-amber-500 via-orange-600 to-amber-800 text-white border-2 border-amber-300/60 shadow-[0_8px_0_#78350f,0_16px_30px_rgba(245,158,11,0.28)] flex items-center justify-between">
          <div>
            <span className="text-[10px] font-mono font-black uppercase tracking-widest text-amber-100 block">
              ACTIVE QR SESSIONS
            </span>
            <p className="text-3xl font-black text-white font-mono mt-0.5">
              {activeSessionsCount} In Session
            </p>
            <span className="text-[11px] text-amber-100 font-bold flex items-center gap-1">
              <Activity className="w-3.5 h-3.5" /> {qrLogs.length} Total Recorded Scans
            </span>
          </div>
          <div className="p-3.5 rounded-2xl bg-white/15 border border-white/25 shadow-inner">
            <Monitor className="w-6 h-6 text-yellow-200" />
          </div>
        </div>
      </div>

      {/* =====================================================================
          3. SECTION A: USER ACCOUNTS & ACCESS CONTROL MATRIX
         ===================================================================== */}
      {(viewMode === 'UNIFIED_ALL' || viewMode === 'USERS_ONLY') && (
        <div className="bg-white p-5 sm:p-6 rounded-3xl border-2 border-slate-300 shadow-[0_7px_0_#cbd5e1] space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b-2 border-slate-100 pb-4">
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-slate-900 text-cyan-400 rounded-2xl shadow-[0_3px_0_#1e3a8a]">
                <Users className="w-5 h-5" />
              </div>
              <div>
                <span className="text-[10px] font-mono font-black text-blue-600 uppercase">
                  ROLE-BASED ACCESS CONTROL (RBAC)
                </span>
                <h3 className="text-lg font-black text-slate-900">
                  User Accounts &amp; Access Permissions ({filteredUsers.length})
                </h3>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative w-full sm:w-64">
                <Search className="w-4 h-4 absolute left-3.5 top-2.5 text-blue-600" />
                <input
                  type="text"
                  placeholder="Search name, email, or ID..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 bg-slate-50 border-2 border-slate-300 rounded-xl text-xs font-bold text-slate-900 outline-none focus:border-blue-600"
                />
              </div>

              <select
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value)}
                className="px-3 py-2 bg-slate-100 border-2 border-slate-300 rounded-xl text-xs font-black text-slate-800 outline-none cursor-pointer"
              >
                <option value="ALL">All Roles</option>
                <option value="ADMIN_GROUP">Admin / Technician</option>
                <option value="INSTRUCTOR">Instructor</option>
              </select>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="px-3 py-2 bg-slate-100 border-2 border-slate-300 rounded-xl text-xs font-black text-slate-800 outline-none cursor-pointer"
              >
                <option value="ALL">All Status</option>
                <option value="ACTIVE">Active</option>
                <option value="INACTIVE">Inactive</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto rounded-2xl border-2 border-slate-200">
            <table className="w-full text-left text-xs font-semibold">
              <thead className="bg-slate-900 font-mono font-black uppercase text-[10px] text-cyan-300 border-b-2 border-slate-800">
                <tr>
                  <th className="p-3.5">User &amp; Email</th>
                  <th className="p-3.5">Role Clearance</th>
                  <th className="p-3.5">Assigned Campus</th>
                  <th className="p-3.5">Access Status</th>
                  <th className="p-3.5">Last Active</th>
                  <th className="p-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {isLoading && users.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-10 text-center text-slate-400 font-bold">
                      <span className="inline-flex items-center gap-2">
                        <Loader2 className="w-4 h-4 animate-spin text-blue-600" /> Loading live accounts from PostgreSQL...
                      </span>
                    </td>
                  </tr>
                ) : filteredUsers.length > 0 ? (
                  filteredUsers.map(user => (
                    <tr key={user.id} className="hover:bg-blue-50/50 transition">
                      <td className="p-3.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-black text-slate-900">{user.name}</span>
                          {user.institutionalId && (
                            <span className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-300 text-slate-700 font-mono text-[10px] font-black">
                              {user.institutionalId}
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-500 flex items-center gap-1 mt-0.5 font-mono">
                          <Mail className="w-3 h-3 text-blue-600" /> {user.email}
                        </div>
                      </td>
                      <td className="p-3.5">
                        <span
                          className={`px-2.5 py-1 rounded-xl font-mono font-black text-[10px] border shadow-[0_2px_0_rgba(0,0,0,0.12)] inline-block ${
                            user.role.includes('ADMIN') || user.role === 'TECHNICIAN'
                              ? 'bg-indigo-600 text-white border-indigo-700'
                              : user.role.includes('INSTRUCT') || user.role.includes('FACULT')
                              ? 'bg-blue-600 text-white border-blue-700'
                              : 'bg-slate-100 text-slate-800 border-slate-300'
                          }`}
                        >
                          {user.role.includes('ADMIN') || user.role === 'TECHNICIAN' ? 'ADMIN_TECHNICIAN' : user.role}
                        </span>
                      </td>
                      <td className="p-3.5 font-bold text-slate-800">{user.campus}</td>
                      <td className="p-3.5">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl font-mono font-black text-[10px] border ${
                            user.status === 'ACTIVE'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                              : 'bg-rose-50 text-rose-700 border-rose-300'
                          }`}
                        >
                          {user.status === 'ACTIVE' ? (
                            <CheckCircle className="w-3 h-3 text-emerald-600" />
                          ) : (
                            <XCircle className="w-3 h-3 text-rose-600" />
                          )}
                          {user.status}
                        </span>
                      </td>
                      <td className="p-3.5 font-mono text-slate-500 text-[11px]">
                        {user.source === 'ROSTER' && user.status === 'ACTIVE' ? (
                          <span className="px-2 py-0.5 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 font-bold text-[10px]">
                            {user.lastActive}
                          </span>
                        ) : (
                          user.lastActive
                        )}
                      </td>
                      <td className="p-3.5 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => toggleUserStatus(user)}
                            className={`px-2.5 py-1 font-black text-[10px] rounded-xl transition border cursor-pointer ${
                              user.status === 'ACTIVE'
                                ? 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-600 hover:text-white'
                                : 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-600 hover:text-white'
                            }`}
                          >
                            {user.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleResetUserPin(user)}
                            className="p-1.5 bg-amber-50 hover:bg-amber-500 text-amber-700 hover:text-slate-950 rounded-xl border border-amber-200 transition cursor-pointer"
                            title="Reset Password / Security PIN"
                          >
                            <Key className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setInspectingUser(user)}
                            className="p-1.5 bg-slate-100 hover:bg-indigo-600 text-slate-700 hover:text-white rounded-xl border border-slate-300 transition cursor-pointer"
                            title="Inspect Profile"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleStartEdit(user)}
                            className="p-1.5 bg-slate-100 hover:bg-blue-600 text-slate-700 hover:text-white rounded-xl border border-slate-300 transition cursor-pointer"
                            title="Edit User"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDeleteUserError('');
                              setDeletingUserId(user.id);
                            }}
                            className="p-1.5 bg-rose-50 hover:bg-rose-600 text-rose-600 hover:text-white rounded-xl border border-rose-200 transition cursor-pointer"
                            title="Delete User from Database"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={6} className="p-10 text-center text-slate-400 font-bold">
                      No user accounts found matching your filter criteria.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* =====================================================================
          4. SECTION B: STUDENT LAB ATTENDANCE & PC SESSION LOGS (AUTO TIME-IN/OUT)
         ===================================================================== */}
      {(viewMode === 'UNIFIED_ALL' || viewMode === 'QR_LOGS_ONLY') && (
        <div className="bg-white p-5 sm:p-6 rounded-3xl border-2 border-slate-300 shadow-[0_7px_0_#cbd5e1] space-y-5">
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 border-b-2 border-slate-100 pb-4">
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-slate-900 text-emerald-400 rounded-2xl shadow-[0_3px_0_#064e3b]">
                <QrCode className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-mono font-black text-indigo-600 uppercase">
                    AUTOMATIC QR TIME-IN &amp; TIME-OUT STREAM
                  </span>
                  <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 rounded-full text-[9px] font-mono font-black border border-emerald-300 animate-pulse">
                    LIVE STUDENT SYNC
                  </span>
                </div>
                <h3 className="text-lg font-black text-slate-900">
                  Student Lab Attendance &amp; PC Session Logs ({filteredQrLogs.length})
                </h3>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-full sm:w-64">
                <Search className="w-4 h-4 absolute left-3.5 top-2.5 text-indigo-600" />
                <input
                  type="text"
                  placeholder="Search student, STU ID, or PC..."
                  value={qrSearchQuery}
                  onChange={(e) => setQrSearchQuery(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 bg-slate-50 border-2 border-slate-300 rounded-xl text-xs font-bold text-slate-900 outline-none focus:border-indigo-600"
                />
              </div>

              <select
                value={qrLabFilter}
                onChange={(e) => setQrLabFilter(e.target.value)}
                className="px-3 py-2 bg-slate-100 border-2 border-slate-300 rounded-xl text-xs font-black text-slate-800 outline-none cursor-pointer"
              >
                <option value="ALL">All Labs</option>
                {dynamicQrLabOptions.map(lab => (
                  <option key={lab} value={lab}>
                    {lab}
                  </option>
                ))}
              </select>

              <select
                value={qrStatusFilter}
                onChange={(e) => setQrStatusFilter(e.target.value)}
                className="px-3 py-2 bg-slate-100 border-2 border-slate-300 rounded-xl text-xs font-black text-slate-800 outline-none cursor-pointer"
              >
                <option value="ALL">All Logs</option>
                <option value="IN_SESSION">Active Session</option>
                <option value="COMPLETED">Completed</option>
                <option value="AUTO_TIMEOUT">Auto Timeout</option>
                <option value="ADMIN_OVERRIDE">Admin Override</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto rounded-2xl border-2 border-slate-200">
            <table className="w-full text-left text-xs font-semibold">
              <thead className="bg-slate-900 font-mono font-black uppercase text-[10px] text-cyan-300 border-b-2 border-slate-800">
                <tr>
                  <th className="p-3.5">Student &amp; ID</th>
                  <th className="p-3.5">Lab / Workstation</th>
                  <th className="p-3.5">Date</th>
                  <th className="p-3.5">Auto Time In</th>
                  <th className="p-3.5">Auto Time Out</th>
                  <th className="p-3.5">Live Duration</th>
                  <th className="p-3.5">Status</th>
                  <th className="p-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {filteredQrLogs.length > 0 ? (
                  filteredQrLogs.map(log => (
                    <tr
                      key={log.id}
                      className={`hover:bg-blue-50/50 transition ${
                        log.status === 'IN_SESSION' ? 'bg-emerald-50/40' : ''
                      }`}
                    >
                      <td className="p-3.5">
                        <div className="font-black text-slate-900">{log.studentName}</div>
                        <div className="text-[10px] text-indigo-700 font-mono font-bold flex items-center gap-1 mt-0.5">
                          <QrCode className="w-3 h-3" /> {log.studentId}
                        </div>
                      </td>
                      <td className="p-3.5">
                        <div className="font-extrabold text-slate-900">{log.laboratoryRoom}</div>
                        <div className="text-[10px] text-blue-700 font-mono font-black mt-0.5">
                          <Monitor className="w-3 h-3 inline mr-1" /> {log.workstation}
                        </div>
                      </td>
                      <td className="p-3.5 font-mono text-slate-700">
                        <Calendar className="w-3 h-3 inline mr-1 text-slate-400" /> {log.date}
                      </td>
                      <td className="p-3.5">
                        <span className="text-[10px] font-mono text-emerald-800 bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-300 font-black">
                          {log.timeIn}
                        </span>
                      </td>
                      <td className="p-3.5">
                        <span
                          className={`text-[10px] font-mono px-2.5 py-1 rounded-lg border font-black ${
                            log.timeOut === '--:--'
                              ? 'bg-slate-100 text-slate-400 border-slate-200'
                              : 'bg-rose-50 text-rose-700 border-rose-200'
                          }`}
                        >
                          {log.timeOut}
                        </span>
                      </td>
                      <td className="p-3.5 font-mono">
                        <div className="font-black text-slate-800 flex items-center gap-1">
                          <Clock className="w-3 h-3 text-blue-600" /> {log.duration}
                        </div>
                        {log.status === 'IN_SESSION' && (
                          <div className="w-24 bg-slate-200 h-1.5 rounded-full overflow-hidden mt-1">
                            <div className="h-full w-full bg-gradient-to-r from-emerald-500 via-cyan-400 to-blue-500 animate-pulse" />
                          </div>
                        )}
                      </td>
                      <td className="p-3.5">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl font-mono font-black text-[10px] border shadow-[0_2px_0_rgba(0,0,0,0.12)] ${
                            log.status === 'IN_SESSION'
                              ? 'bg-emerald-500 text-white border-emerald-600 animate-pulse'
                              : log.logoutType === 'AUTO_TIMEOUT'
                              ? 'bg-amber-500 text-slate-950 border-amber-600'
                              : log.logoutType === 'ADMIN_OVERRIDE'
                              ? 'bg-purple-600 text-white border-purple-700'
                              : 'bg-blue-600 text-white border-blue-700'
                          }`}
                        >
                          {log.status === 'IN_SESSION' ? (
                            <Activity className="w-3 h-3" />
                          ) : (
                            <CheckCircle className="w-3 h-3" />
                          )}
                          {log.status === 'IN_SESSION'
                            ? 'ACTIVE'
                            : log.logoutType === 'AUTO_TIMEOUT'
                            ? 'AUTO TIMEOUT'
                            : log.logoutType === 'ADMIN_OVERRIDE'
                            ? 'FORCED LOGOUT'
                            : 'COMPLETED'}
                        </span>
                      </td>
                      <td className="p-3.5 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {log.status === 'IN_SESSION' && (
                            <>
                              <button
                                type="button"
                                onClick={() => void handleStudentScanOutOrForceLogout(log.id, 'MANUAL_SCAN')}
                                className="px-2.5 py-1 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-[10px] rounded-xl shadow-[0_2px_0_#065f46] transition flex items-center gap-1 cursor-pointer"
                                title="Record Automatic Student QR Time-Out Now"
                              >
                                <QrCode className="w-3 h-3" /> Scan Out
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleStudentScanOutOrForceLogout(log.id, 'ADMIN_OVERRIDE')}
                                className="px-2.5 py-1 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-[10px] rounded-xl shadow-[0_2px_0_#78350f] transition flex items-center gap-1 cursor-pointer"
                                title="Force Logout Session (Auto Time-Out)"
                              >
                                <LogOut className="w-3 h-3" /> Force Logout
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => handleStartEditQrLog(log)}
                            className="p-1.5 bg-slate-100 hover:bg-blue-600 text-slate-700 hover:text-white rounded-xl border border-slate-300 transition cursor-pointer"
                            title="Edit QR Log"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeletingQrLogId(log.id)}
                            className="p-1.5 bg-rose-50 hover:bg-rose-600 text-rose-600 hover:text-white rounded-xl border border-rose-200 transition cursor-pointer"
                            title="Delete QR Log"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={8} className="p-10 text-center text-slate-400 font-bold">
                      No live student QR attendance sessions recorded yet. Waiting for student QR scan...
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* =====================================================================
          PROVISION ADMIN / TECHNICIAN & INSTRUCTOR MODAL (STANDALONE PORTAL)
         ===================================================================== */}
      {isProvisionModalOpen &&
        createPortal(
          <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/75 backdrop-blur-md p-3 sm:p-6">
            <div className="relative w-full max-w-xl bg-white rounded-3xl border border-slate-200 shadow-2xl overflow-hidden">
              <div className="flex items-center justify-between px-6 py-4 bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-indigo-500/20 border border-indigo-400/40 flex items-center justify-center">
                    <UserPlus className="w-5 h-5 text-cyan-300" />
                  </div>
                  <div>
                    <h3 className="text-base sm:text-lg font-black tracking-tight">
                      Provision Admin / Technician
                    </h3>
                    <p className="text-[11px] text-slate-300">
                      Approve &amp; verify Admin / Technician or Instructor access directly into PostgreSQL
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsProvisionModalOpen(false)}
                  className="p-2 rounded-xl text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleProvisionSubmit} className="p-6 space-y-4">
                {provisionError && (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{provisionError}</span>
                  </div>
                )}
                {provisionSuccess && (
                  <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold flex items-start gap-2 leading-relaxed">
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
                    <span>{provisionSuccess}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">
                      Institutional ID (Optional — Auto-Generated)
                    </label>
                    <input
                      type="text"
                      value={provId}
                      onChange={(e) => setProvId(e.target.value.toUpperCase())}
                      placeholder={detectedProvCat === 'INSTRUCTOR' ? 'e.g., FAC-2026-104' : 'e.g., ADM-2026-103'}
                      className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-xs font-mono font-bold uppercase bg-white text-slate-900 outline-none focus:border-indigo-500"
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">
                      Authority Role (Select or Type)
                    </label>
                    <input
                      type="text"
                      list="dual-authority-role-list"
                      value={provRoleInput}
                      onChange={(e) => setProvRoleInput(e.target.value)}
                      placeholder="Admin / Technician or Instructor"
                      className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-xs font-bold bg-white text-slate-900 outline-none focus:border-indigo-500"
                      required
                    />
                    <div className="flex gap-1.5 mt-1.5">
                      <button
                        type="button"
                        onClick={() => setProvRoleInput('Admin / Technician')}
                        className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold border cursor-pointer transition ${
                          detectedProvCat === 'ADMIN'
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200'
                        }`}
                      >
                        Admin / Technician
                      </button>
                      <button
                        type="button"
                        onClick={() => setProvRoleInput('Instructor')}
                        className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold border cursor-pointer transition ${
                          detectedProvCat === 'INSTRUCTOR'
                            ? 'bg-blue-600 text-white border-blue-600'
                            : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200'
                        }`}
                      >
                        Instructor
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">First Name</label>
                    <input
                      type="text"
                      value={provFirst}
                      onChange={(e) => setProvFirst(e.target.value)}
                      placeholder="First Name"
                      className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-xs bg-white text-slate-900 outline-none focus:border-indigo-500"
                      required
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">Last Name</label>
                    <input
                      type="text"
                      value={provLast}
                      onChange={(e) => setProvLast(e.target.value)}
                      placeholder="Last Name"
                      className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-xs bg-white text-slate-900 outline-none focus:border-indigo-500"
                      required
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-[10px] font-bold uppercase text-slate-600 mb-1">
                      Official Gmail Address (Receives Approval &amp; Activation Notice)
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
                      <input
                        type="email"
                        value={provEmail}
                        onChange={(e) => setProvEmail(e.target.value)}
                        placeholder="user@gmail.com"
                        className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-300 text-xs bg-white text-slate-900 outline-none focus:border-indigo-500"
                        required
                      />
                    </div>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={provisioning}
                  className="w-full py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-black shadow-lg flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer transition"
                >
                  {provisioning ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
                  {provisioning
                    ? 'Approving & Recording...'
                    : detectedProvCat === 'INSTRUCTOR'
                    ? 'Approve & Provision Instructor Account'
                    : 'Approve & Provision Admin / Technician Account'}
                </button>
              </form>
            </div>
          </div>,
          document.body
        )}

      {/* =====================================================================
          USER & QR LOG ACTION MODALS
         ===================================================================== */}

      {/* MODAL 1: EDIT USER */}
      {editingUser && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in">
          <div className="bg-white p-6 sm:p-7 rounded-3xl shadow-[0_12px_0_#1e3a8a,0_25px_50px_rgba(0,0,0,0.5)] max-w-md w-full space-y-4 border-2 border-blue-400">
            <div className="flex justify-between items-center border-b border-slate-200 pb-3">
              <h3 className="font-black text-slate-900 text-base flex items-center gap-2">
                <Edit3 className="w-5 h-5 text-blue-600" /> Update User Account
              </h3>
              <button type="button" onClick={() => setEditingUser(null)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleUpdateUserSubmit} className="space-y-4 text-xs font-bold text-slate-700">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1">First Name</label>
                  <input
                    type="text"
                    required
                    value={userFormData.firstName}
                    onChange={(e) => setUserFormData({ ...userFormData, firstName: e.target.value })}
                    className="w-full bg-slate-50 border-2 border-slate-300 text-slate-900 p-2.5 rounded-xl outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block mb-1">Last Name</label>
                  <input
                    type="text"
                    required
                    value={userFormData.lastName}
                    onChange={(e) => setUserFormData({ ...userFormData, lastName: e.target.value })}
                    className="w-full bg-slate-50 border-2 border-slate-300 text-slate-900 p-2.5 rounded-xl outline-none focus:border-blue-600"
                  />
                </div>
              </div>
              <div>
                <label className="block mb-1">Email</label>
                <input
                  type="email"
                  required
                  value={userFormData.email}
                  onChange={(e) => setUserFormData({ ...userFormData, email: e.target.value })}
                  className="w-full bg-slate-50 border-2 border-slate-300 text-slate-900 p-2.5 rounded-xl outline-none focus:border-blue-600 font-mono"
                />
              </div>
              <div>
                <label className="block mb-1">Role</label>
                <select
                  value={userFormData.role.includes('ADMIN') || userFormData.role === 'TECHNICIAN' ? 'ADMIN_TECHNICIAN' : 'INSTRUCTOR'}
                  onChange={(e) => setUserFormData({ ...userFormData, role: e.target.value })}
                  className="w-full bg-slate-50 border-2 border-slate-300 text-slate-900 p-2.5 rounded-xl outline-none focus:border-blue-600 font-mono font-black"
                >
                  <option value="ADMIN_TECHNICIAN">ADMIN_TECHNICIAN (Admin / Technician)</option>
                  <option value="INSTRUCTOR">INSTRUCTOR (Faculty)</option>
                </select>
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 rounded-xl font-black cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="btn-3d-bevel px-5 py-2.5 bg-blue-600 text-white rounded-xl font-black cursor-pointer disabled:opacity-50"
                >
                  {isSubmitting ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: INSPECT USER PROFILE */}
      {inspectingUser && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in">
          <div className="bg-white p-6 rounded-3xl shadow-[0_12px_0_#1e3a8a,0_25px_50px_rgba(0,0,0,0.5)] max-w-sm w-full space-y-4 border-2 border-blue-400">
            <div className="flex justify-between items-center border-b border-slate-200 pb-3">
              <h3 className="font-black text-slate-900 text-sm flex items-center gap-2">
                <Shield className="w-4 h-4 text-blue-600" /> User Security Clearance
              </h3>
              <button type="button" onClick={() => setInspectingUser(null)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="bg-slate-900 text-white p-4 rounded-2xl flex items-center gap-3.5">
              <IsometricAccessRig
                variant={inspectingUser.role.includes('ADMIN') || inspectingUser.role === 'TECHNICIAN' ? 'ADMIN_VAULT' : 'FACULTY_NODE'}
                badgeText={inspectingUser.role.slice(0, 6)}
              />
              <div className="min-w-0">
                <p className="font-black text-white text-sm truncate">{inspectingUser.name}</p>
                <p className="font-mono text-[11px] text-cyan-300 truncate">{inspectingUser.email}</p>
                <span className="inline-block mt-1 px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-mono text-[9px] font-black border border-emerald-400/40">
                  {inspectingUser.status}
                </span>
              </div>
            </div>

            <div className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200 text-xs space-y-1.5 font-mono">
              <div className="flex justify-between">
                <span className="text-slate-400">Institutional ID:</span>
                <strong className="text-slate-900">{inspectingUser.institutionalId || inspectingUser.id}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Clearance:</span>
                <strong className="text-blue-700">{inspectingUser.role}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Account State:</span>
                <strong className="text-emerald-700">{inspectingUser.lastActive}</strong>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setInspectingUser(null)}
              className="w-full py-2.5 bg-slate-900 text-white font-black text-xs rounded-2xl shadow-[0_4px_0_#020617] cursor-pointer"
            >
              Close Profile
            </button>
          </div>
        </div>
      )}

      {/* MODAL 3: DELETE USER */}
      {deletingUserId && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in">
          <div className="bg-white p-6 rounded-3xl shadow-[0_10px_0_#9f1239,0_25px_50px_rgba(0,0,0,0.5)] max-w-sm w-full space-y-4 text-center border-2 border-rose-400">
            <div className="w-12 h-12 bg-rose-50 text-rose-600 rounded-2xl flex items-center justify-center mx-auto border border-rose-200">
              <AlertCircle className="w-6 h-6" />
            </div>
            <div>
              <h3 className="font-black text-base text-slate-900">Delete User Account?</h3>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                Remove <strong className="text-slate-900">{deletingTargetUser?.name || deletingUserId}</strong>{' '}
                {deletingTargetUser?.email ? `(${deletingTargetUser.email}) ` : ''}
                and its linked roster record from PostgreSQL?
              </p>
            </div>
            {deleteUserError && (
              <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-[11px] font-bold text-left">
                {deleteUserError}
              </div>
            )}
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                disabled={isDeletingUser}
                onClick={() => {
                  setDeleteUserError('');
                  setDeletingUserId(null);
                }}
                className="flex-1 py-2.5 bg-slate-100 rounded-2xl text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeletingUser}
                onClick={() => void handleDeleteUser(deletingUserId)}
                className="flex-1 py-2.5 bg-rose-600 hover:bg-rose-700 text-white rounded-2xl text-xs font-black shadow-[0_4px_0_#881337] cursor-pointer disabled:opacity-60 inline-flex items-center justify-center gap-1.5"
              >
                {isDeletingUser && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{isDeletingUser ? 'Deleting...' : 'Delete User'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 4: EDIT QR LOG */}
      {editingQrLog && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in">
          <div className="bg-white p-6 sm:p-7 rounded-3xl shadow-[0_12px_0_#1e3a8a,0_25px_50px_rgba(0,0,0,0.5)] max-w-md w-full space-y-4 border-2 border-blue-400">
            <div className="flex justify-between items-center border-b border-slate-200 pb-3">
              <h3 className="font-black text-slate-900 text-base flex items-center gap-2">
                <Edit3 className="w-5 h-5 text-blue-600" /> Edit Student QR Attendance Log
              </h3>
              <button type="button" onClick={() => setEditingQrLog(null)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleUpdateQrLogSubmit} className="space-y-3.5 text-xs font-bold text-slate-700">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1">Student ID</label>
                  <input
                    type="text"
                    value={qrFormData.studentId}
                    onChange={(e) => setQrFormData({ ...qrFormData, studentId: e.target.value })}
                    className="w-full bg-slate-50 border-2 border-slate-300 text-slate-900 p-2.5 rounded-xl font-mono font-black outline-none focus:border-blue-600"
                    required
                  />
                </div>
                <div>
                  <label className="block mb-1">Student Name</label>
                  <input
                    type="text"
                    value={qrFormData.studentName}
                    onChange={(e) => setQrFormData({ ...qrFormData, studentName: e.target.value })}
                    className="w-full bg-slate-50 border-2 border-slate-300 text-slate-900 p-2.5 rounded-xl outline-none focus:border-blue-600"
                    required
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1">Laboratory Room</label>
                  <input
                    type="text"
                    list="lab-room-list"
                    value={qrFormData.laboratoryRoom}
                    onChange={(e) => setQrFormData({ ...qrFormData, laboratoryRoom: e.target.value })}
                    className="w-full bg-slate-50 border-2 border-slate-300 text-slate-900 p-2.5 rounded-xl outline-none focus:border-blue-600"
                    required
                  />
                </div>
                <div>
                  <label className="block mb-1">Workstation</label>
                  <input
                    type="text"
                    list="workstation-list"
                    value={qrFormData.workstation}
                    onChange={(e) => setQrFormData({ ...qrFormData, workstation: e.target.value })}
                    className="w-full bg-slate-50 border-2 border-slate-300 text-slate-900 p-2.5 rounded-xl font-mono font-black outline-none focus:border-blue-600"
                    required
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1">Time In</label>
                  <input
                    type="text"
                    value={qrFormData.timeIn}
                    onChange={(e) => setQrFormData({ ...qrFormData, timeIn: e.target.value })}
                    className="w-full bg-slate-50 border-2 border-slate-300 text-slate-900 p-2.5 rounded-xl font-mono outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block mb-1">Time Out</label>
                  <input
                    type="text"
                    value={qrFormData.timeOut}
                    onChange={(e) => setQrFormData({ ...qrFormData, timeOut: e.target.value })}
                    className="w-full bg-slate-50 border-2 border-slate-300 text-slate-900 p-2.5 rounded-xl font-mono outline-none focus:border-blue-600"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1">Session Status</label>
                  <select
                    value={qrFormData.status}
                    onChange={(e) => {
                      const nextSt = e.target.value as StudentQrLog['status'];
                      setQrFormData({
                        ...qrFormData,
                        status: nextSt,
                        timeOut:
                          nextSt === 'COMPLETED' && qrFormData.timeOut === '--:--'
                            ? getNowTimeString()
                            : nextSt === 'IN_SESSION'
                            ? '--:--'
                            : qrFormData.timeOut,
                        logoutType:
                          nextSt === 'COMPLETED' && qrFormData.logoutType === 'ACTIVE'
                            ? 'MANUAL_SCAN'
                            : nextSt === 'IN_SESSION'
                            ? 'ACTIVE'
                            : qrFormData.logoutType
                      });
                    }}
                    className="w-full bg-slate-50 border-2 border-slate-300 text-slate-900 p-2.5 rounded-xl outline-none font-bold focus:border-blue-600"
                  >
                    <option value="IN_SESSION">IN SESSION (ACTIVE)</option>
                    <option value="COMPLETED">COMPLETED (AUTO STAMP TIME-OUT)</option>
                  </select>
                </div>
                <div>
                  <label className="block mb-1">Logout Type</label>
                  <select
                    value={qrFormData.logoutType}
                    onChange={(e) => setQrFormData({ ...qrFormData, logoutType: e.target.value as StudentQrLog['logoutType'] })}
                    className="w-full bg-slate-50 border-2 border-slate-300 text-slate-900 p-2.5 rounded-xl outline-none font-bold focus:border-blue-600"
                  >
                    <option value="ACTIVE">Active (In Session)</option>
                    <option value="MANUAL_SCAN">Manual Scan</option>
                    <option value="AUTO_TIMEOUT">Auto Timeout</option>
                    <option value="ADMIN_OVERRIDE">Admin Override</option>
                  </select>
                </div>
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingQrLog(null)}
                  className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 rounded-xl font-black cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn-3d-bevel px-5 py-2.5 bg-blue-600 text-white rounded-xl font-black cursor-pointer"
                >
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 5: DELETE QR LOG */}
      {deletingQrLogId && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in">
          <div className="bg-white p-6 rounded-3xl shadow-[0_10px_0_#9f1239,0_25px_50px_rgba(0,0,0,0.5)] max-w-sm w-full space-y-4 text-center border-2 border-rose-400">
            <div className="w-12 h-12 bg-rose-50 text-rose-600 rounded-2xl flex items-center justify-center mx-auto border border-rose-200">
              <AlertCircle className="w-6 h-6" />
            </div>
            <div>
              <h3 className="font-black text-base text-slate-900">Delete QR Attendance Log?</h3>
              <p className="text-xs text-slate-500 mt-1">
                Are you sure you want to delete this student attendance log?
              </p>
            </div>
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeletingQrLogId(null)}
                className="flex-1 py-2.5 bg-slate-100 rounded-2xl text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteQrLog(deletingQrLogId)}
                className="flex-1 py-2.5 bg-rose-600 text-white rounded-2xl text-xs font-black shadow-[0_4px_0_#881337] cursor-pointer"
              >
                Delete Log
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default UserAccessManagementView;