import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  Bell,
  Check,
  CheckCheck,
  Trash2,
  AlertTriangle,
  Wrench,
  Calendar,
  Sparkles,
  ExternalLink,
  RefreshCw,
  X,
  Volume2,
  VolumeX,
  Music,
  UserCheck,
} from 'lucide-react';
import apiClient from '@/lib/api-client';
import { useRealtime } from '@/hooks/useRealtime';

export interface NotificationItem {
  id: string;
  dbId?: string;
  crossId?: string;
  entityId?: string;
  entityType?: string;
  source: 'System' | 'Reservation' | 'Maintenance' | 'Problem Report' | 'Account';
  title: string;
  message: string;
  type: string;
  isRead: boolean;
  createdAt: string;
  timestampMs: number;
  targetTab: string;
}

interface YouTubeNotificationBellProps {
  isAdmin: boolean;
  onNavigateTab: (tabId: string) => void;
  /** Default real stereo music file; pwede mo ring palitan ng sariling .mp3 sa public/sounds/ */
  soundUrl?: string;
  urgentSoundUrl?: string;
}

type MelodyVariant = 'normal' | 'urgent';

const SOUND_STORAGE_KEY = 'labtrack_notif_sound_enabled';
const CROSS_NOTIF_KEY = 'labtrack_cross_notifications_v1';
const SHARED_RESERVATIONS_KEY = 'labtrack_reservations_shared_v4';
const SHARED_MAINT_TASKS_KEY = 'labtrack_admin_maint_tasks_v4';
const REALTIME_CHANNEL_NAME = 'labtrack_realtime_bus';
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const parseTimestampMs = (...candidates: Array<string | number | null | undefined>): number => {
  for (const raw of candidates) {
    if (raw === null || raw === undefined || raw === '') continue;
    if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw;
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

const readStoredIdSet = (key: string): Set<string> => {
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return new Set(parsed.map(String));
    }
  } catch {}
  return new Set();
};

const writeStoredIdSet = (key: string, set: Set<string>) => {
  try {
    localStorage.setItem(key, JSON.stringify(Array.from(set).slice(-300)));
  } catch {}
};

// Role-accurate target tab resolver: normalizes cross-role tab aliases & backend entity hints
// so clicking ANY notification always lands on the exact valid page for Admin or Instructor.
const resolveSmartTargetTab = (
  isAdmin: boolean,
  explicitTab: string | undefined,
  source: NotificationItem['source'],
  title: string,
  message: string,
  entityType?: string
): string => {
  const rawExplicit = String(explicitTab || '')
    .trim()
    .toLowerCase()
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .pop() || '';

  if (rawExplicit) {
    if (isAdmin) {
      if (['issues', 'report_problem', 'problem_reports', 'tickets', 'service_desk', 'faults'].includes(rawExplicit)) {
        return 'issues';
      }
      if (['maintenance', 'reservations', 'bookings', 'schedule', 'lab_availability'].includes(rawExplicit)) {
        return 'maintenance';
      }
      if (['users', 'accounts', 'approvals', 'roster', 'user_access'].includes(rawExplicit)) {
        return 'users';
      }
      if (['analytics', 'financials', 'finance', 'reports', 'usage_analytics'].includes(rawExplicit)) {
        return 'analytics';
      }
      if (['notifications', 'notification_center'].includes(rawExplicit)) {
        return 'notifications';
      }
      return rawExplicit;
    } else {
      if (['reservations', 'bookings', 'schedule'].includes(rawExplicit)) {
        return 'reservations';
      }
      if (['lab_availability', 'maintenance', 'labs', 'laboratories', 'workstations'].includes(rawExplicit)) {
        return 'lab_availability';
      }
      if (['report_problem', 'issues', 'problem_reports', 'tickets', 'service_desk', 'faults'].includes(rawExplicit)) {
        return 'report_problem';
      }
      if (['users', 'accounts', 'approvals', 'roster'].includes(rawExplicit)) {
        return 'notifications';
      }
      if (['notifications', 'notification_center'].includes(rawExplicit)) {
        return 'notifications';
      }
      return rawExplicit;
    }
  }

  const hay = `${entityType || ''} ${title} ${message}`.toLowerCase();

  if (
    source === 'Account' ||
    /\b(approval\s*needed|account\s*approval|pending\s*approval|registration|new\s*account|roster|user\s*account|provision)\b/i.test(hay)
  ) {
    return isAdmin ? 'users' : 'notifications';
  }
  if (
    source === 'Reservation' ||
    /\b(reserv\w*|booking|lab\s*request|schedule\s*request|room\s*request)\b/i.test(hay)
  ) {
    return isAdmin ? 'maintenance' : 'reservations';
  }
  if (
    source === 'Problem Report' ||
    /\b(problem\s*report|issue|fault|ticket|no\s*power|no\s*display|black\s*screen|overheat|broken|critical|urgent|unrepairable)\b/i.test(hay)
  ) {
    return isAdmin ? 'issues' : 'report_problem';
  }
  if (
    source === 'Maintenance' ||
    /\b(maintenance|preventive|workstation|lab\s*status|under\s*repair)\b/i.test(hay)
  ) {
    return isAdmin ? 'maintenance' : 'lab_availability';
  }
  if (isAdmin && /\b(budget|expense|financial|analytics|valuation|sla|mttr)\b/i.test(hay)) {
    return 'analytics';
  }
  return 'notifications';
};

const getTabDestinationLabel = (isAdmin: boolean, tabId: string): string => {
  switch (tabId) {
    case 'issues':
      return 'Issue Service Desk';
    case 'report_problem':
      return 'Problem Reports';
    case 'reservations':
      return 'Reservations';
    case 'maintenance':
      return isAdmin ? 'Maintenance & Reservations' : 'Maintenance';
    case 'lab_availability':
      return 'Lab Availability';
    case 'users':
      return 'User Access';
    case 'analytics':
      return 'Usage Analytics';
    case 'notifications':
      return 'Notification Center';
    default:
      return tabId.replace(/_/g, ' ');
  }
};

export const YouTubeNotificationBell: React.FC<YouTubeNotificationBellProps> = ({
  isAdmin,
  onNavigateTab,
  soundUrl = '/sounds/labtrack-notif.wav',
  urgentSoundUrl = '/sounds/labtrack-urgent.wav',
}) => {
  // Active logged-in user identity (100% from real sessionStorage, zero hardcoded email)
  const currentUser = useMemo(() => {
    try {
      const raw = sessionStorage.getItem('labtrack_user');
      if (raw) {
        const u = JSON.parse(raw);
        return {
          id: String(u.id || u.userId || '').trim(),
          email: String(u.email || '').trim().toLowerCase(),
          name: String(
            u.fullName || `${u.firstName || ''} ${u.lastName || ''}`.trim() || u.name || u.email || ''
          ).trim(),
        };
      }
    } catch {}
    return {
      id: '',
      email: '',
      name: '',
    };
  }, []);

  const roleKey = isAdmin ? 'admin' : 'instructor';
  const userScopeKey = currentUser.email || currentUser.id || roleKey;
  const readStorageKey = `labtrack_bell_read_${roleKey}_${userScopeKey}`;
  const deletedStorageKey = `labtrack_bell_deleted_${roleKey}_${userScopeKey}`;

  const [isOpen, setIsOpen] = useState(false);
  const [filterMode, setFilterMode] = useState<'all' | 'unread'>('all');
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [isRinging, setIsRinging] = useState(false);
  const [audioStatus, setAudioStatus] = useState<'ready' | 'playing' | 'blocked'>('ready');
  const [liveToast, setLiveToast] = useState<NotificationItem | null>(null);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(SOUND_STORAGE_KEY);
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });

  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioUnlockedRef = useRef(false);
  const lastPlayedAtRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);
  const ringTimerRef = useRef<number | null>(null);

  const hasInitializedRef = useRef(false);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const localReadIdsRef = useRef<Set<string>>(readStoredIdSet(readStorageKey));
  const localDeletedIdsRef = useRef<Set<string>>(readStoredIdSet(deletedStorageKey));
  const soundEnabledRef = useRef(soundEnabled);

  useEffect(() => {
    localReadIdsRef.current = readStoredIdSet(readStorageKey);
    localDeletedIdsRef.current = readStoredIdSet(deletedStorageKey);
  }, [readStorageKey, deletedStorageKey]);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
    try {
      localStorage.setItem(SOUND_STORAGE_KEY, String(soundEnabled));
    } catch {}
  }, [soundEnabled]);

  // Unlock browser audio on first pointer/key interaction
  useEffect(() => {
    const unlockAudio = () => {
      if (audioUnlockedRef.current) return;
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          if (!audioCtxRef.current) audioCtxRef.current = new AudioCtx();
          if (audioCtxRef.current.state === 'suspended') {
            void audioCtxRef.current.resume();
          }
        }
        audioUnlockedRef.current = true;
        setAudioStatus((prev) => (prev === 'blocked' ? 'ready' : prev));
      } catch {}
    };

    window.addEventListener('pointerdown', unlockAudio);
    window.addEventListener('keydown', unlockAudio);
    return () => {
      window.removeEventListener('pointerdown', unlockAudio);
      window.removeEventListener('keydown', unlockAudio);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      if (ringTimerRef.current) window.clearTimeout(ringTimerRef.current);
    };
  }, []);

  const playWebAudioFallback = useCallback(async (variant: MelodyVariant): Promise<boolean> => {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return false;

      if (!audioCtxRef.current) audioCtxRef.current = new AudioCtx();
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') await ctx.resume();
      if (ctx.state !== 'running') return false;

      const now = ctx.currentTime;
      const master = ctx.createGain();
      master.gain.setValueAtTime(1.0, now);
      master.connect(ctx.destination);

      const notes =
        variant === 'urgent'
          ? [
              { freq: 698.46, start: 0.0, dur: 0.3, gain: 0.3 },
              { freq: 880.0, start: 0.12, dur: 0.32, gain: 0.3 },
              { freq: 1046.5, start: 0.24, dur: 0.45, gain: 0.32 },
              { freq: 1396.91, start: 0.48, dur: 0.65, gain: 0.32 },
            ]
          : [
              { freq: 523.25, start: 0.0, dur: 0.5, gain: 0.28 },
              { freq: 659.25, start: 0.1, dur: 0.55, gain: 0.28 },
              { freq: 783.99, start: 0.2, dur: 0.6, gain: 0.3 },
              { freq: 987.77, start: 0.3, dur: 0.68, gain: 0.26 },
              { freq: 1046.5, start: 0.42, dur: 0.9, gain: 0.32 },
            ];

      notes.forEach(({ freq, start, dur, gain }) => {
        const t0 = now + start;
        const osc = ctx.createOscillator();
        const env = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, t0);
        env.gain.setValueAtTime(0.0001, t0);
        env.gain.linearRampToValueAtTime(gain, t0 + 0.015);
        env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        osc.connect(env);
        env.connect(master);
        osc.start(t0);
        osc.stop(t0 + dur + 0.02);
      });
      return true;
    } catch {
      return false;
    }
  }, []);

  const playNotificationMusic = useCallback(
    async (variant: MelodyVariant = 'normal', forcePlay = false) => {
      if (!forcePlay && !soundEnabledRef.current) return;

      const nowMs = Date.now();
      if (!forcePlay && nowMs - lastPlayedAtRef.current < 2000) return;
      lastPlayedAtRef.current = nowMs;

      setIsRinging(true);
      setAudioStatus('playing');
      if (ringTimerRef.current) window.clearTimeout(ringTimerRef.current);
      ringTimerRef.current = window.setTimeout(() => {
        setIsRinging(false);
        setAudioStatus((prev) => (prev === 'playing' ? 'ready' : prev));
      }, 1700);

      const src = variant === 'urgent' ? urgentSoundUrl : soundUrl;

      try {
        const audio = new Audio(src);
        audio.volume = 1.0;
        audio.currentTime = 0;
        await audio.play();
        audioUnlockedRef.current = true;
        return;
      } catch {}

      const fallbackOk = await playWebAudioFallback(variant);
      if (!fallbackOk) setAudioStatus('blocked');
    },
    [playWebAudioFallback, soundUrl, urgentSoundUrl]
  );

  const showFloatingToast = useCallback((item: NotificationItem) => {
    setLiveToast(item);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setLiveToast(null);
    }, 6500);
  }, []);

  // ============================================================================
  // UNIFIED REAL-TIME NOTIFICATION AGGREGATOR (100% REAL DATA, ZERO HARDCODE)
  // Syncs: Cross-Portal Live Bus + Backend Notifications + Reservations +
  //        Problem Reports + Maintenance Tasks + Pending Account Approvals
  // ============================================================================
  const fetchNotifications = useCallback(
    async (forcePlayOnRealtime = false) => {
      setLoading(true);
      try {
        localReadIdsRef.current = readStoredIdSet(readStorageKey);
        localDeletedIdsRef.current = readStoredIdSet(deletedStorageKey);
        const bust = Date.now();

        const [notifRes, issuesRes, maintRes, reservationsRes, usersRes] = await Promise.allSettled([
          apiClient.get(`/api/v1/notifications?pageNumber=1&pageSize=30&_t=${bust}`),
          isAdmin
            ? apiClient.get(`/api/v1/problem-reports?pageNumber=1&pageSize=25&_t=${bust}`)
            : apiClient
                .get(`/api/v1/problem-reports/mine?_t=${bust}`)
                .catch(() => apiClient.get(`/api/v1/problem-reports?pageNumber=1&pageSize=25&_t=${bust}`)),
          apiClient.get(`/api/v1/maintenance/records?_t=${bust}`),
          apiClient.get(`/api/v1/reservations?pageNumber=1&pageSize=30&_t=${bust}`),
          isAdmin
            ? apiClient.get(`/api/v1/users?pageNumber=1&pageSize=80&_t=${bust}`)
            : Promise.resolve(null),
        ]);

        const extractArray = (res: PromiseSettledResult<any>): any[] => {
          if (res.status !== 'fulfilled' || !res.value) return [];
          const d = res.value.data?.data ?? res.value.data;
          if (Array.isArray(d)) return d;
          if (Array.isArray(d?.items)) return d.items;
          if (Array.isArray(d?.records)) return d.records;
          return [];
        };

        const mergedMap = new Map<string, NotificationItem>();
        const seenSigs = new Set<string>();
        const targetRoleWanted = isAdmin ? 'ADMIN' : 'INSTRUCTOR';

        const addEntry = (entry: NotificationItem, sigKey?: string) => {
          if (localDeletedIdsRef.current.has(entry.id)) return;
          if (entry.dbId && localDeletedIdsRef.current.has(entry.dbId)) return;
          if (entry.entityId && localDeletedIdsRef.current.has(`entity:${entry.source}:${entry.entityId}`)) return;
          if (mergedMap.has(entry.id)) return;
          const normSig = (sigKey || `${entry.source}|${entry.title}|${entry.message.slice(0, 48)}`).toLowerCase();
          if (seenSigs.has(normSig)) return;
          seenSigs.add(normSig);
          mergedMap.set(entry.id, entry);
        };

        // 1. LIVE CROSS-PORTAL REALTIME NOTIFICATIONS (Reservations, Maintenance, Reports, Fleet)
        try {
          const rawCross = JSON.parse(localStorage.getItem(CROSS_NOTIF_KEY) || '[]');
          if (Array.isArray(rawCross)) {
            rawCross.forEach((cn: any) => {
              if (!cn || (cn.targetRole && String(cn.targetRole).toUpperCase() !== targetRoleWanted)) return;
              const id = `cross:${String(cn.id)}`;
              const title = String(cn.title || 'Live Alert').trim();
              const message = String(cn.message || '').trim();
              const sev = String(cn.severity || 'INFO').toUpperCase();
              const ts = parseTimestampMs(cn.createdAtMs, cn.createdAt);
              const lower = `${title} ${message}`.toLowerCase();

              const source: NotificationItem['source'] =
                cn.reservationId || lower.includes('reserv') || lower.includes('booking')
                  ? 'Reservation'
                  : lower.includes('maint') || lower.includes('workstation')
                  ? 'Maintenance'
                  : lower.includes('report') || lower.includes('issue') || lower.includes('fault') || lower.includes('ticket')
                  ? 'Problem Report'
                  : lower.includes('approval') || lower.includes('account')
                  ? 'Account'
                  : 'System';

              const typeStr =
                sev === 'CRITICAL'
                  ? 'Alert'
                  : sev === 'WARNING'
                  ? 'Warning'
                  : source === 'Reservation'
                  ? 'Schedule'
                  : 'Info';

              const entityId = cn.reservationId
                ? String(cn.reservationId)
                : cn.entityId
                ? String(cn.entityId)
                : undefined;

              const statusHint = String(cn.status || title).toUpperCase();
              const dedupSig = cn.reservationId
                ? `res:${String(cn.reservationId)}:${statusHint.includes('APPROV') ? 'APPROVED' : statusHint.includes('REJECT') ? 'REJECTED' : statusHint.includes('CANCEL') ? 'CANCELLED' : statusHint.includes('MAINT') ? 'MAINTENANCE' : 'PENDING'}`
                : undefined;

              addEntry(
                {
                  id,
                  crossId: String(cn.id),
                  entityId,
                  entityType: cn.entityType ? String(cn.entityType) : source,
                  source,
                  title,
                  message,
                  type: typeStr,
                  isRead: Boolean(cn.isRead) || localReadIdsRef.current.has(id),
                  createdAt: new Date(ts).toISOString(),
                  timestampMs: ts,
                  targetTab: resolveSmartTargetTab(
                    isAdmin,
                    cn.targetTab,
                    source,
                    title,
                    message,
                    cn.entityType ? String(cn.entityType) : undefined
                  ),
                },
                dedupSig
              );
            });
          }
        } catch {}

        // 2. LIVE BACKEND NOTIFICATIONS (/api/v1/notifications)
        const apiNotifs = extractArray(notifRes);
        apiNotifs.forEach((n: any) => {
          if (!n || n.isDeleted === true || Boolean(n.deletedAtUtc)) return;
          if (n.targetRole && String(n.targetRole).toUpperCase() !== targetRoleWanted) return;
          const rawId = String(n.id ?? '').trim();
          if (!rawId) return;
          const id = `db:${rawId}`;
          const title = String(n.title || n.subject || 'System Notification').trim();
          const message = String(n.message || n.details || n.content || '').trim();
          const ts = parseTimestampMs(n.createdAtUtc, n.createdAt);
          const entityType = String(n.entityType || n.relatedEntityType || n.category || '').trim();
          const entityId = String(n.entityId || n.relatedEntityId || n.referenceId || '').trim() || undefined;
          const explicitTab = n.targetTab || n.targetUrl || n.url || n.link || undefined;
          const lower = `${entityType} ${title} ${message}`.toLowerCase();

          const source: NotificationItem['source'] =
            lower.includes('reserv') || lower.includes('booking')
              ? 'Reservation'
              : lower.includes('maint')
              ? 'Maintenance'
              : lower.includes('report') || lower.includes('fault') || lower.includes('issue') || lower.includes('ticket')
              ? 'Problem Report'
              : lower.includes('account') || lower.includes('approval') || lower.includes('user') || lower.includes('roster')
              ? 'Account'
              : 'System';

          addEntry({
            id,
            dbId: rawId,
            entityId,
            entityType: entityType || source,
            source,
            title,
            message,
            type: String(n.severity || n.type || 'Info'),
            isRead: Boolean(n.isRead) || localReadIdsRef.current.has(id) || localReadIdsRef.current.has(rawId),
            createdAt: new Date(ts).toISOString(),
            timestampMs: ts,
            targetTab: resolveSmartTargetTab(isAdmin, explicitTab, source, title, message, entityType),
          });
        });

        // 3. SHARED + BACKEND LAB RESERVATIONS (1:1 Aligned with ReservationsView & MaintenanceView)
        const combinedReservations: any[] = [];
        try {
          const sharedRes = JSON.parse(localStorage.getItem(SHARED_RESERVATIONS_KEY) || '[]');
          if (Array.isArray(sharedRes)) combinedReservations.push(...sharedRes);
        } catch {}
        combinedReservations.push(...extractArray(reservationsRes));

        combinedReservations.forEach((r: any, idx: number) => {
          if (!r || r.isDeleted === true || Boolean(r.deletedAtUtc)) return;
          const rawId = String(r.id || `res-${idx}`).trim();
          const status = String(r.status || 'Pending').trim();
          const statusUpper = status.toUpperCase();
          const id = `res:${rawId}:${statusUpper}`;

          // Filter for Instructor's own reservations when not Admin
          if (!isAdmin) {
            const rEmail = String(r.instructorEmail || '').trim().toLowerCase();
            const rName = String(r.reservedBy || r.instructorName || r.requestedByName || '').trim().toLowerCase();
            const rUserId = String(r.instructorId || r.userId || '').trim().toLowerCase();
            const matchesMe =
              (rEmail && currentUser.email && rEmail === currentUser.email) ||
              (rUserId && currentUser.id && rUserId === currentUser.id.toLowerCase()) ||
              (rName && currentUser.name && rName.includes(currentUser.name.toLowerCase()));
            if (!matchesMe && (rEmail || rUserId || rName)) return;
          }

          const titleText = String(r.title || String(r.purpose || 'Lab Reservation').split(' - ')[0]).trim();
          const labRoom = String(r.labRoom || r.laboratoryName || r.labName || 'Computer Lab').trim();
          const shortLab = labRoom.split('(')[0].trim();
          const reservedBy = String(r.reservedBy || r.instructorName || r.requestedByName || 'Instructor').trim();
          const dateStr = r.date || (r.startTimeUtc ? String(r.startTimeUtc).split('T')[0] : '');
          const timeStr = r.startTime && r.endTime ? `${r.startTime} – ${r.endTime}` : '';
          const ts = parseTimestampMs(r.updatedAtUtc, r.createdAtMs, r.createdAtUtc, r.startTimeUtc);

          const isPending = statusUpper === 'PENDING';
          const isMaint = statusUpper.includes('MAINT');
          const isRejected = statusUpper === 'REJECTED' || statusUpper === 'CANCELLED';

          const heading = isAdmin
            ? isPending
              ? `Pending Lab Request: ${titleText}`
              : `Reservation ${status}: ${titleText}`
            : `Reservation ${status}: ${titleText}`;

          const details = `${shortLab}${dateStr ? ` • ${dateStr}` : ''}${timeStr ? ` (${timeStr})` : ''}${
            isAdmin ? ` • By ${reservedBy}` : r.adminNote ? ` • ${r.adminNote}` : ''
          }`;

          const readByUser =
            localReadIdsRef.current.has(id) || localReadIdsRef.current.has(`res:${rawId}`);

          addEntry(
            {
              id,
              entityId: rawId,
              entityType: 'Reservation',
              source: 'Reservation',
              title: heading,
              message: details,
              type: isMaint || isPending ? 'Warning' : isRejected ? 'Alert' : 'Schedule',
              isRead: readByUser || (isAdmin ? !isPending : isPending),
              createdAt: new Date(ts).toISOString(),
              timestampMs: ts,
              targetTab: resolveSmartTargetTab(isAdmin, undefined, 'Reservation', heading, details, 'Reservation'),
            },
            `res:${rawId}:${statusUpper}`
          );
        });

        // 4. PROBLEM REPORTS (/api/v1/problem-reports)
        const apiIssues = extractArray(issuesRes);
        apiIssues
          .filter((iss: any) => iss && iss.isDeleted !== true && !iss.deletedAtUtc)
          .slice(0, 15)
          .forEach((iss: any, idx: number) => {
            const rawId = String(iss.id || idx).trim();
            const stUpper = String(iss.status || 'OPEN').toUpperCase();
            const isResolved = stUpper === 'RESOLVED' || stUpper === 'CLOSED' || stUpper === 'COMPLETED';
            const id = `iss:${rawId}:${stUpper}`;
            const ws = String(iss.workstationNumber || iss.workstationCode || 'Workstation').trim();
            const cat = String(iss.category || 'Hardware').trim();
            const desc = String(iss.title || iss.description || 'Hardware issue reported').trim();
            const reporter = String(iss.reportedByName || iss.reporterName || 'Reporter').trim();
            const notes = String(iss.resolutionNotes || iss.adminNotes || '').trim();
            const ts = parseTimestampMs(iss.updatedAtUtc, iss.reportedAtUtc, iss.reportedAt, iss.createdAtUtc);

            const title = isResolved ? `Resolved: ${ws} (${cat})` : `Problem Report: ${ws} (${cat})`;
            const message = notes ? `${desc} — Admin: ${notes}` : `${desc} — Reported by ${reporter}`;
            const readByUser =
              localReadIdsRef.current.has(id) || localReadIdsRef.current.has(`iss:${rawId}`);

            addEntry(
              {
                id,
                entityId: rawId,
                entityType: 'ProblemReport',
                source: 'Problem Report',
                title,
                message,
                type: isResolved ? 'Info' : 'Alert',
                isRead: readByUser || (isAdmin ? isResolved : !isResolved),
                createdAt: new Date(ts).toISOString(),
                timestampMs: ts,
                targetTab: resolveSmartTargetTab(isAdmin, undefined, 'Problem Report', title, message, 'ProblemReport'),
              },
              `iss:${rawId}:${stUpper}`
            );
          });

        // 5. SHARED + BACKEND PREVENTIVE MAINTENANCE TASKS
        const combinedMaint: any[] = [];
        try {
          const sharedMnt = JSON.parse(localStorage.getItem(SHARED_MAINT_TASKS_KEY) || '[]');
          if (Array.isArray(sharedMnt)) combinedMaint.push(...sharedMnt);
        } catch {}
        combinedMaint.push(...extractArray(maintRes));

        combinedMaint
          .filter((m: any) => m && m.isDeleted !== true && !m.deletedAtUtc)
          .slice(0, 12)
          .forEach((m: any, idx: number) => {
            const rawId = String(m.id || idx).trim();
            const stUpper = String(m.status || 'PENDING').toUpperCase();
            const isDone = stUpper === 'COMPLETED';
            const id = `mnt:${rawId}:${stUpper}`;
            const labStr = String(m.laboratoryName || m.labName || m.lab || 'Laboratory').split('(')[0].trim();
            const pcRange = m.pcRange ? ` (${m.pcRange})` : '';
            const ts = parseTimestampMs(m.updatedAtUtc, m.createdAtUtc, m.scheduledDate);

            const title = `Maintenance ${isDone ? 'Completed' : 'Active'}: ${labStr}${pcRange}`;
            const message = `${String(m.title || 'Preventive Maintenance')} • ${String(m.category || 'PREVENTIVE')}${
              m.scheduledDate ? ` • ${m.scheduledDate}` : ''
            }`;
            const readByUser =
              localReadIdsRef.current.has(id) || localReadIdsRef.current.has(`mnt:${rawId}`);

            addEntry(
              {
                id,
                entityId: rawId,
                entityType: 'Maintenance',
                source: 'Maintenance',
                title,
                message,
                type: isDone ? 'Info' : 'Warning',
                isRead: isDone || readByUser,
                createdAt: new Date(ts).toISOString(),
                timestampMs: ts,
                targetTab: resolveSmartTargetTab(isAdmin, undefined, 'Maintenance', title, message, 'Maintenance'),
              },
              `mnt:${rawId}:${stUpper}`
            );
          });

        // 6. PENDING ACCOUNT APPROVALS (ADMIN ONLY)
        if (isAdmin) {
          const apiUsers = extractArray(usersRes);
          apiUsers.forEach((u: any, idx: number) => {
            if (!u || u.isDeleted === true || Boolean(u.deletedAtUtc)) return;
            const st = String(u.status || u.approvalStatus || '').toUpperCase();
            const isPending =
              st === 'PENDING' || st === 'PENDING_APPROVAL' || st === 'AWAITING_APPROVAL' || u.isApproved === false;
            if (!isPending) return;
            const rawId = String(u.id || idx).trim();
            const id = `usr:${rawId}`;
            const fullName = String(
              u.fullName || `${u.firstName || ''} ${u.lastName || ''}`.trim() || u.email || 'Applicant'
            ).trim();
            const ts = parseTimestampMs(u.createdAtUtc, u.createdAt);

            addEntry({
              id,
              entityId: rawId,
              entityType: 'UserAccount',
              source: 'Account',
              title: `Account Approval Needed: ${fullName}`,
              message: `${u.email || 'New registration'} (${String(u.role || 'USER').toUpperCase()}) is awaiting Admin approval.`,
              type: 'Warning',
              isRead: localReadIdsRef.current.has(id),
              createdAt: new Date(ts).toISOString(),
              timestampMs: ts,
              targetTab: 'users',
            });
          });
        }

        const merged = Array.from(mergedMap.values()).sort((a, b) => b.timestampMs - a.timestampMs);

        if (!hasInitializedRef.current) {
          merged.forEach((item) => seenIdsRef.current.add(item.id));
          hasInitializedRef.current = true;
        } else {
          const newlyArrivedUnread = merged.filter(
            (item) => !item.isRead && !seenIdsRef.current.has(item.id)
          );
          merged.forEach((item) => seenIdsRef.current.add(item.id));

          if (newlyArrivedUnread.length > 0) {
            const newest = newlyArrivedUnread[0];
            const t = newest.type.toLowerCase();
            const isUrgent = t.includes('alert') || t.includes('error') || t.includes('crit');
            void playNotificationMusic(isUrgent ? 'urgent' : 'normal');
            showFloatingToast(newest);
          } else if (forcePlayOnRealtime) {
            const latestUnread = merged.find((item) => !item.isRead);
            if (latestUnread) {
              void playNotificationMusic(
                latestUnread.type.toLowerCase().includes('alert') ? 'urgent' : 'normal'
              );
              showFloatingToast(latestUnread);
            }
          }
        }

        setItems(merged);
      } catch {
        // Retain last synced notifications on transient network errors
      } finally {
        setLoading(false);
      }
    },
    [isAdmin, currentUser.email, currentUser.id, currentUser.name, readStorageKey, deletedStorageKey, playNotificationMusic, showFloatingToast]
  );

  // Instant SignalR hookup
  useRealtime(
    () => {
      void fetchNotifications(false);
    },
    () => {
      void fetchNotifications(true);
    }
  );

  // Instant Cross-Tab BroadcastChannel + Storage + CustomEvent Listeners
  useEffect(() => {
    void fetchNotifications(false);

    let channel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel(REALTIME_CHANNEL_NAME);
        channel.onmessage = (evt) => {
          const msgType = String(evt?.data?.type || '').toUpperCase();
          const payload = evt?.data?.payload;
          if (msgType === 'NOTIFICATION_PUSH') {
            const myRole = isAdmin ? 'ADMIN' : 'INSTRUCTOR';
            if (!payload?.targetRole || String(payload.targetRole).toUpperCase() === myRole) {
              void fetchNotifications(true);
            }
          } else if (
            msgType.includes('RESERVATION') ||
            msgType.includes('MAINTENANCE') ||
            msgType.includes('WORKSTATION') ||
            msgType.includes('PROBLEM_REPORT') ||
            msgType.includes('REPORT_SUBMITTED') ||
            msgType.includes('USERS_UPDATED') ||
            msgType.includes('ROSTER_UPDATED') ||
            msgType.includes('INVENTORY') ||
            msgType.includes('ANALYTICS_CRITICAL')
          ) {
            void fetchNotifications(false);
          }
        };
      }
    } catch {}

    const handleStorage = (e: StorageEvent) => {
      if (
        e.key === CROSS_NOTIF_KEY ||
        e.key === SHARED_RESERVATIONS_KEY ||
        e.key === SHARED_MAINT_TASKS_KEY
      ) {
        void fetchNotifications(false);
      }
    };

    const handleCustomRefresh = () => void fetchNotifications(false);

    window.addEventListener('storage', handleStorage);
    window.addEventListener('labtrack:notifications-updated', handleCustomRefresh);
    window.addEventListener('labtrack:realtime-sync', handleCustomRefresh);

    const timer = window.setInterval(() => {
      void fetchNotifications(false);
    }, 15000);

    return () => {
      if (channel) channel.close();
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('labtrack:notifications-updated', handleCustomRefresh);
      window.removeEventListener('labtrack:realtime-sync', handleCustomRefresh);
      window.clearInterval(timer);
    };
  }, [fetchNotifications, isAdmin]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const unreadCount = items.filter((i) => !i.isRead).length;
  const displayedItems = filterMode === 'unread' ? items.filter((i) => !i.isRead) : items;

  const markCrossNotifReadInStorage = (crossIds: Set<string>, remove = false) => {
    try {
      const raw = JSON.parse(localStorage.getItem(CROSS_NOTIF_KEY) || '[]');
      if (!Array.isArray(raw)) return;
      const updated = remove
        ? raw.filter((x: any) => !crossIds.has(String(x.id)))
        : raw.map((x: any) => (crossIds.has(String(x.id)) ? { ...x, isRead: true } : x));
      localStorage.setItem(CROSS_NOTIF_KEY, JSON.stringify(updated));
    } catch {}
  };

  const handleMarkAsRead = async (item: NotificationItem, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    localReadIdsRef.current.add(item.id);
    if (item.dbId) localReadIdsRef.current.add(item.dbId);
    writeStoredIdSet(readStorageKey, localReadIdsRef.current);

    if (item.crossId) {
      markCrossNotifReadInStorage(new Set([item.crossId]), false);
    }

    setItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, isRead: true } : x)));
    window.dispatchEvent(new CustomEvent('labtrack:notifications-updated'));

    if (item.dbId && UUID_REGEX.test(item.dbId)) {
      apiClient.patch(`/api/v1/notifications/${item.dbId}/read`).catch(() => {});
    }
  };

  // Single unified click handler: marks read, closes dropdown/toast, emits deep-link context & navigates to exact tab
  const handleNavigateNotification = useCallback(
    (item: NotificationItem) => {
      void handleMarkAsRead(item);
      setIsOpen(false);
      setLiveToast(null);

      const resolvedTab = resolveSmartTargetTab(
        isAdmin,
        item.targetTab,
        item.source,
        item.title,
        item.message,
        item.entityType
      );

      try {
        window.dispatchEvent(
          new CustomEvent('labtrack:notification-navigate', {
            detail: {
              tab: resolvedTab,
              id: item.id,
              entityId: item.entityId,
              entityType: item.entityType,
              source: item.source,
              title: item.title,
              ts: Date.now(),
            },
          })
        );
      } catch {}

      onNavigateTab(resolvedTab);
    },
    [isAdmin, onNavigateTab]
  );

  const handleMarkAllRead = async () => {
    const crossIds = new Set<string>();
    items.forEach((x) => {
      localReadIdsRef.current.add(x.id);
      if (x.dbId) localReadIdsRef.current.add(x.dbId);
      if (x.crossId) crossIds.add(x.crossId);
    });
    writeStoredIdSet(readStorageKey, localReadIdsRef.current);
    if (crossIds.size > 0) markCrossNotifReadInStorage(crossIds, false);

    setItems((prev) => prev.map((x) => ({ ...x, isRead: true })));
    window.dispatchEvent(new CustomEvent('labtrack:notifications-updated'));

    apiClient.post('/api/v1/notifications/read-all').catch(() =>
      apiClient.patch('/api/v1/notifications/read-all').catch(() => {})
    );
  };

  const handleDeleteNotification = async (item: NotificationItem, e: React.MouseEvent) => {
    e.stopPropagation();
    localDeletedIdsRef.current.add(item.id);
    if (item.dbId) localDeletedIdsRef.current.add(item.dbId);
    if (item.entityId) localDeletedIdsRef.current.add(`entity:${item.source}:${item.entityId}`);
    writeStoredIdSet(deletedStorageKey, localDeletedIdsRef.current);

    if (item.crossId) {
      markCrossNotifReadInStorage(new Set([item.crossId]), true);
    }

    setItems((prev) => prev.filter((x) => x.id !== item.id));
    window.dispatchEvent(new CustomEvent('labtrack:notifications-updated'));

    if (item.dbId && UUID_REGEX.test(item.dbId)) {
      apiClient.delete(`/api/v1/notifications/${item.dbId}`).catch(() => {});
    }
  };

  const formatTimeAgo = (ms: number) => {
    const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
    if (diffSec < 60) return 'Just now';
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
    return `${Math.floor(diffSec / 86400)}d ago`;
  };

  const getTypeStyle = (item: NotificationItem) => {
    if (item.source === 'Account') {
      return {
        icon: <UserCheck className="w-4 h-4 text-amber-300" />,
        badgeClass:
          'bg-gradient-to-b from-amber-500/30 to-amber-950/80 border-t-amber-300/40 border-b-amber-950 shadow-[0_6px_14px_rgba(245,158,11,0.25)]',
      };
    }
    const t = item.type.toLowerCase();
    if (t.includes('alert') || t.includes('error') || t.includes('crit') || item.source === 'Problem Report') {
      return {
        icon: <AlertTriangle className="w-4 h-4 text-rose-300" />,
        badgeClass:
          'bg-gradient-to-b from-rose-500/30 to-rose-950/80 border-t-rose-300/40 border-b-rose-950 shadow-[0_6px_14px_rgba(244,63,94,0.25)]',
      };
    }
    if (item.source === 'Maintenance' || t.includes('warn') || t.includes('maint')) {
      return {
        icon: <Wrench className="w-4 h-4 text-amber-300" />,
        badgeClass:
          'bg-gradient-to-b from-amber-500/30 to-amber-950/80 border-t-amber-300/40 border-b-amber-950 shadow-[0_6px_14px_rgba(245,158,11,0.25)]',
      };
    }
    if (item.source === 'Reservation' || t.includes('sched') || t.includes('reserv')) {
      return {
        icon: <Calendar className="w-4 h-4 text-cyan-300" />,
        badgeClass:
          'bg-gradient-to-b from-cyan-500/30 to-cyan-950/80 border-t-cyan-300/40 border-b-cyan-950 shadow-[0_6px_14px_rgba(6,182,212,0.25)]',
      };
    }
    return {
      icon: <Sparkles className="w-4 h-4 text-sky-300" />,
      badgeClass:
        'bg-gradient-to-b from-sky-500/30 to-blue-950/80 border-t-sky-300/40 border-b-blue-950 shadow-[0_6px_14px_rgba(56,189,248,0.25)]',
    };
  };

  return (
    <div className="relative" ref={dropdownRef}>
      {/* 3D TACTILE NOTIFICATION BELL BUTTON */}
      <button
        type="button"
        onClick={() => {
          setIsOpen((prev) => {
            const next = !prev;
            if (next) {
              setLiveToast(null);
              void fetchNotifications(false);
            }
            return next;
          });
        }}
        title={soundEnabled ? 'Notifications (Music On)' : 'Notifications (Muted)'}
        className={`relative p-2.5 rounded-2xl border border-white/15 border-t-white/30 border-b-[4px] border-b-slate-950 bg-gradient-to-b from-slate-800/90 to-slate-900/95 text-slate-100 hover:from-slate-700 hover:to-slate-800 hover:text-white shadow-[0_8px_20px_rgba(0,0,0,0.5),inset_0_1px_0_rgba(255,255,255,0.2)] transition-all duration-150 cursor-pointer active:translate-y-[2px] active:border-b-[2px] ${
          isRinging
            ? 'ring-2 ring-cyan-400/80 shadow-[0_0_24px_rgba(34,211,238,0.55)]'
            : ''
        }`}
      >
        <Bell className={`w-5 h-5 ${isRinging ? 'animate-bounce text-cyan-300' : ''}`} />
        {unreadCount > 0 && (
          <span className="absolute -top-1.5 -right-1.5 min-w-[20px] h-[20px] px-1 rounded-full bg-gradient-to-b from-rose-500 to-rose-700 border border-rose-300/60 border-b-2 border-b-rose-950 text-white text-[10px] font-black flex items-center justify-center shadow-[0_4px_12px_rgba(244,63,94,0.7)] animate-pulse">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {/* 3D FLOATING LIVE ALERT TOAST */}
      {liveToast && !isOpen && (
        <div
          onClick={() => handleNavigateNotification(liveToast)}
          className="fixed sm:absolute right-3 sm:right-0 top-16 sm:top-14 w-[calc(100vw-1.5rem)] sm:w-[355px] rounded-2xl bg-gradient-to-br from-slate-900/95 via-slate-950/95 to-sky-950/95 backdrop-blur-xl border border-cyan-400/40 border-t-2 border-t-cyan-300 border-b-[5px] border-b-black p-3.5 shadow-[0_22px_50px_rgba(0,0,0,0.85),0_0_25px_rgba(34,211,238,0.25)] z-[9998] cursor-pointer animate-in fade-in slide-in-from-top-2 duration-300"
        >
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl border border-cyan-400/40 border-b-[3px] border-b-cyan-950 bg-gradient-to-b from-cyan-500/30 to-sky-900/80 flex items-center justify-center shrink-0">
              <Music className="w-4 h-4 text-cyan-300 animate-pulse" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-black uppercase tracking-wider text-cyan-300">
                  {liveToast.source} • Go to {getTabDestinationLabel(isAdmin, liveToast.targetTab)}
                </span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setLiveToast(null);
                  }}
                  className="text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <p className="text-xs font-black text-white truncate mt-0.5">{liveToast.title}</p>
              <p className="text-[11px] text-slate-300 line-clamp-2 mt-0.5">{liveToast.message}</p>
            </div>
          </div>
        </div>
      )}

      {/* 3D LAYERED GLASS NOTIFICATION DROPDOWN */}
      {isOpen && (
        <div className="fixed sm:absolute right-3 sm:right-0 top-16 sm:top-14 w-[calc(100vw-1.5rem)] sm:w-[445px] max-h-[82vh] rounded-3xl bg-gradient-to-b from-[#0f172a]/98 via-[#090f1e]/98 to-[#050914]/98 backdrop-blur-2xl border border-sky-400/25 border-t-2 border-t-cyan-400/70 border-b-[6px] border-b-black shadow-[0_32px_80px_rgba(0,0,0,0.92),0_0_40px_rgba(14,165,233,0.16)] z-[9999] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-200">
          {/* 3D Header */}
          <div className="px-5 py-4 border-b border-slate-800/90 flex items-center justify-between gap-2 bg-gradient-to-r from-[#0d2240]/90 via-slate-900/95 to-[#0b172e]/95">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-gradient-to-b from-cyan-400 to-blue-700 border-t border-cyan-200/80 border-b-[3px] border-b-blue-950 flex items-center justify-center shrink-0 shadow-[0_6px_14px_rgba(6,182,212,0.4)]">
                <Bell className="w-4 h-4 text-white" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-black text-white tracking-wide">Notifications</h3>
                  {unreadCount > 0 && (
                    <span className="text-[10px] font-mono font-black px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-400/40">
                      {unreadCount} new
                    </span>
                  )}
                </div>
                <p className="text-[10px] font-semibold text-cyan-300/85 truncate">
                  {audioStatus === 'playing'
                    ? 'Playing notification music...'
                    : audioStatus === 'blocked'
                    ? 'Click Test to enable browser audio'
                    : soundEnabled
                    ? 'Live Cross-Portal Sync Active'
                    : 'Sound Muted'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  const next = !soundEnabled;
                  setSoundEnabled(next);
                  if (next) void playNotificationMusic('normal', true);
                }}
                title={soundEnabled ? 'Mute notification music' : 'Enable notification music'}
                className={`p-1.5 rounded-xl border-b-[3px] transition-all cursor-pointer active:translate-y-[1px] ${
                  soundEnabled
                    ? 'bg-gradient-to-b from-cyan-500/30 to-cyan-800/50 border border-cyan-400/40 border-b-cyan-950 text-cyan-200 hover:brightness-110'
                    : 'bg-slate-800/90 border border-slate-700 border-b-slate-950 text-slate-500 hover:text-slate-300'
                }`}
              >
                {soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
              </button>

              <button
                type="button"
                onClick={() => void playNotificationMusic('normal', true)}
                title="Test notification music now"
                className="px-2.5 py-1.5 rounded-xl bg-gradient-to-b from-indigo-500 to-indigo-700 hover:from-indigo-400 hover:to-indigo-600 border border-indigo-300/40 border-b-[3px] border-b-indigo-950 text-[10px] font-extrabold text-white flex items-center gap-1 transition-all cursor-pointer active:translate-y-[1px]"
              >
                <Music className="w-3 h-3" /> Test
              </button>

              <button
                type="button"
                onClick={() => void handleMarkAllRead()}
                disabled={unreadCount === 0}
                title="Mark all as read"
                className="px-2 py-1.5 rounded-xl bg-gradient-to-b from-slate-700 to-slate-800 hover:from-blue-500 hover:to-blue-700 disabled:opacity-40 border border-white/10 border-b-[3px] border-b-slate-950 text-[10px] font-bold text-slate-100 flex items-center gap-1 transition-all cursor-pointer active:translate-y-[1px]"
              >
                <CheckCheck className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => void fetchNotifications(false)}
                title="Refresh"
                className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 border-b-[3px] border-b-slate-950 text-slate-300 cursor-pointer active:translate-y-[1px]"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-cyan-400' : ''}`} />
              </button>

              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* 3D Filter Pills Row */}
          <div className="px-5 py-2.5 bg-slate-950/90 border-b border-slate-800/80 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setFilterMode('all')}
                className={`px-3.5 py-1 rounded-full text-xs font-black border-b-[3px] transition-all cursor-pointer active:translate-y-[1px] ${
                  filterMode === 'all'
                    ? 'bg-gradient-to-b from-white to-slate-200 text-slate-950 border-b-slate-400 shadow-[0_4px_12px_rgba(255,255,255,0.2)]'
                    : 'bg-slate-900 text-slate-300 border-b-black hover:bg-slate-800'
                }`}
              >
                All ({items.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('unread')}
                className={`px-3.5 py-1 rounded-full text-xs font-black border-b-[3px] transition-all cursor-pointer active:translate-y-[1px] ${
                  filterMode === 'unread'
                    ? 'bg-gradient-to-b from-cyan-400 to-sky-500 text-slate-950 border-b-sky-800 shadow-[0_4px_14px_rgba(56,189,248,0.35)]'
                    : 'bg-slate-900 text-slate-300 border-b-black hover:bg-slate-800'
                }`}
              >
                Unread ({unreadCount})
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                setIsOpen(false);
                onNavigateTab('notifications');
              }}
              className="text-[11px] font-bold text-cyan-400 hover:text-cyan-300 hover:underline flex items-center gap-1 cursor-pointer"
            >
              <span>View Center</span>
              <ExternalLink className="w-3 h-3" />
            </button>
          </div>

          {/* 3D Elevated Cards Stream */}
          <div className="flex-1 overflow-y-auto p-3 space-y-2.5 max-h-[410px] bg-slate-950/60">
            {displayedItems.length === 0 ? (
              <div className="py-12 px-6 text-center space-y-2.5">
                <div className="w-12 h-12 rounded-2xl bg-gradient-to-b from-slate-800 to-slate-900 border border-slate-700 border-b-4 border-b-black flex items-center justify-center mx-auto shadow-lg">
                  <Bell className="w-6 h-6 text-slate-500" />
                </div>
                <p className="text-xs font-bold text-slate-300">No notifications in this view</p>
                <p className="text-[11px] text-slate-500">
                  Live alerts for lab reservations, preventive maintenance, problem reports, and approvals appear here.
                </p>
              </div>
            ) : (
              displayedItems.map((item) => {
                const style = getTypeStyle(item);
                const destinationLabel = getTabDestinationLabel(isAdmin, item.targetTab);
                return (
                  <div
                    key={item.id}
                    onClick={() => handleNavigateNotification(item)}
                    className={`p-3.5 rounded-2xl flex items-start gap-3 border transition-all duration-150 cursor-pointer group hover:-translate-y-0.5 ${
                      !item.isRead
                        ? 'bg-gradient-to-r from-[#102442]/90 via-slate-900/95 to-slate-900/90 border-sky-500/35 border-t-sky-300/30 border-b-[4px] border-b-black shadow-[0_10px_24px_rgba(0,0,0,0.45)]'
                        : 'bg-slate-900/65 border-slate-800/90 border-b-[3px] border-b-black/90 hover:bg-slate-900/95'
                    }`}
                  >
                    <div className="pt-3 shrink-0">
                      <span
                        className={`block w-2 h-2 rounded-full ${
                          !item.isRead
                            ? 'bg-cyan-400 shadow-[0_0_10px_rgba(34,211,238,0.95)]'
                            : 'bg-transparent'
                        }`}
                      />
                    </div>

                    <div
                      className={`w-9 h-9 rounded-xl border border-white/10 border-b-[3px] flex items-center justify-center shrink-0 mt-0.5 ${style.badgeClass}`}
                    >
                      {style.icon}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5 mb-0.5 flex-wrap">
                        <span className="px-1.5 py-0.2 rounded bg-slate-800 border border-slate-700 font-mono text-[9px] font-black uppercase text-sky-300">
                          {item.source}
                        </span>
                        <span className="text-[10px] font-mono text-slate-400">
                          {formatTimeAgo(item.timestampMs)}
                        </span>
                        <span className="text-[9px] font-mono text-cyan-400/90 inline-flex items-center gap-0.5">
                          <ExternalLink className="w-2.5 h-2.5" />
                          {destinationLabel}
                        </span>
                      </div>
                      <p
                        className={`text-xs leading-snug ${
                          !item.isRead ? 'font-black text-white' : 'font-bold text-slate-300'
                        }`}
                      >
                        {item.title}
                      </p>
                      <p className="text-[11px] text-slate-400 line-clamp-2 mt-0.5 leading-relaxed">
                        {item.message}
                      </p>
                    </div>

                    <div className="flex flex-col items-center gap-1 opacity-85 group-hover:opacity-100 shrink-0">
                      {!item.isRead && (
                        <button
                          type="button"
                          onClick={(e) => void handleMarkAsRead(item, e)}
                          title="Mark as read"
                          className="p-1.5 rounded-lg bg-slate-800/80 hover:bg-cyan-600/30 border-b-2 border-b-black text-cyan-300 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={(e) => void handleDeleteNotification(item, e)}
                        title="Remove notification"
                        className="p-1.5 rounded-lg bg-slate-800/80 hover:bg-rose-600/30 border-b-2 border-b-black text-slate-400 hover:text-rose-300 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default YouTubeNotificationBell;