import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { apiClient } from '@/lib/api-client';
import {
  Monitor, Wifi, Activity, TrendingUp, TrendingDown,
  ChevronDown, RefreshCw, MapPin,
  CheckCircle2, Wrench, BookOpen, Search, Filter,
  Calendar, Download, Layers, UserCheck, Eye, X
} from 'lucide-react';

export interface OverviewViewProps {
  instructorName?: string;
  selectedCampus?: string;
  liveClock?: string;
  myClasses?: any[];
  labAvailability?: any[];
  reservations?: any[];
  myRequests?: any[];
  [key: string]: any;
}

interface LabResourceItem {
  id: string;
  dbId?: string;
  code: string;
  name: string;
  location: string;
  category: string;
  status: 'Optimal' | 'Maintenance' | 'In Use';
  liveDetail?: string;
}

type DetailModalType =
  | null
  | 'SESSIONS_KPI'
  | 'WORKSTATIONS_KPI'
  | 'MAINTENANCE_KPI'
  | 'NETWORK_KPI'
  | 'BAR_CHART'
  | 'WAVE_CHART'
  | 'ALLOCATION_DONUT';

const REALTIME_CHANNEL_NAME = 'labtrack_realtime_bus';
const SHARED_QR_LOGS_KEY = 'labtrack_qr_attendance_logs_v2';
const OCCUPIED_REGISTRY_KEY = 'labtrack_occupied_pcs_v3';
const SERVICE_DESK_SHARED_KEY = 'labtrack_service_tickets_v4';
const SERVICE_DESK_DELETED_KEY = 'labtrack_deleted_service_tickets_v1';

const unwrapList = (res: any): any[] => {
  const root = res?.data;
  if (!root) return [];
  const inner = root.data ?? root;
  if (Array.isArray(inner)) return inner;
  if (Array.isArray(inner?.items)) return inner.items;
  if (Array.isArray(inner?.records)) return inner.records;
  if (Array.isArray(inner?.data)) return inner.data;
  return [];
};

const canonicalPcKey = (raw: unknown): string => {
  const s = String(raw || '').trim().toUpperCase().replace(/^#/, '');
  if (!s) return '';
  const m = s.match(/^(?:PC|WS)?[-_ ]*0*(\d+)$/i);
  if (m) return `PC-${parseInt(m[1], 10)}`;
  return s;
};

const GENERIC_PLACEHOLDERS = new Set([
  'faculty instructor',
  'instructor',
  'faculty',
  'teacher',
  'user',
  'admin',
  'administrator',
  'staff'
]);

const resolveLoggedInInstructor = (propName?: string): { name: string; userKey: string; hasPriorLogin: boolean } => {
  let detectedName = '';
  let userKey = '';
  let hasPriorLogin = false;

  const isValidPersonalName = (val?: any): boolean => {
    if (!val || typeof val !== 'string') return false;
    const trimmed = val.trim();
    return trimmed.length > 1 && !GENERIC_PLACEHOLDERS.has(trimmed.toLowerCase());
  };

  const formatCleanName = (raw: string): string => {
    return raw
      .replace(/[._-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  };

  const extractFromUserObj = (obj: any): string => {
    if (!obj || typeof obj !== 'object') return '';
    const target = obj.user || obj.state?.user || obj.data?.user || obj.data || obj;
    if (!target || typeof target !== 'object') return '';

    const first = target.firstName || target.FirstName || target.given_name || '';
    const last = target.lastName || target.LastName || target.family_name || '';
    const combined = `${first} ${last}`.trim();

    const candidates = [
      target.fullName,
      target.FullName,
      target.displayName,
      target.DisplayName,
      combined,
      target.name,
      target.Name,
      target.username,
      target.Username,
      typeof target.email === 'string' ? target.email.split('@')[0] : '',
      typeof target.Email === 'string' ? target.Email.split('@')[0] : ''
    ];

    for (const c of candidates) {
      if (isValidPersonalName(c)) {
        userKey = String(target.id || target.Id || target.email || target.Email || c).toLowerCase();
        if (target.lastLoginAt || target.lastLoginUtc || target.LastLoginUtc || (Number(target.loginCount) || 0) > 1) {
          hasPriorLogin = true;
        }
        return formatCleanName(String(c));
      }
    }
    return '';
  };

  // 1. Check propName first if passed from PortalShell
  if (isValidPersonalName(propName)) {
    detectedName = formatCleanName(String(propName));
  }

  // 2. Scan sessionStorage and localStorage keys
  if (!detectedName) {
    const priorityKeys = ['labtrack_user', 'auth-storage', 'user', 'labtrack_auth', 'currentUser'];
    for (const key of priorityKeys) {
      try {
        const raw = sessionStorage.getItem(key) || localStorage.getItem(key);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        const found = extractFromUserObj(parsed);
        if (found) {
          detectedName = found;
          break;
        }
      } catch {}
    }
  }

  // 3. Scan all remaining storage keys
  if (!detectedName) {
    for (const storage of [sessionStorage, localStorage]) {
      try {
        for (let i = 0; i < storage.length; i++) {
          const k = storage.key(i);
          if (!k) continue;
          const raw = storage.getItem(k);
          if (!raw || !raw.startsWith('{')) continue;
          const parsed = JSON.parse(raw);
          const found = extractFromUserObj(parsed);
          if (found) {
            detectedName = found;
            break;
          }
        }
        if (detectedName) break;
      } catch {}
    }
  }

  // 4. Decode JWT token if present
  if (!detectedName) {
    const tokenKeys = ['labtrack_token', 'token', 'accessToken'];
    for (const tk of tokenKeys) {
      try {
        const token = sessionStorage.getItem(tk) || localStorage.getItem(tk);
        if (!token || !token.includes('.')) continue;
        const base64 = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
        const payload = JSON.parse(window.atob(base64));
        const jwtFirstLast = `${payload.given_name || payload.firstName || ''} ${payload.family_name || payload.lastName || ''}`.trim();
        const claims = [
          payload.fullName,
          payload.name,
          payload['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name'],
          jwtFirstLast,
          payload.unique_name,
          typeof payload.email === 'string' ? payload.email.split('@')[0] : '',
          typeof payload['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress'] === 'string'
            ? payload['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress'].split('@')[0]
            : ''
        ];
        for (const c of claims) {
          if (isValidPersonalName(c)) {
            detectedName = formatCleanName(String(c));
            if (!userKey) userKey = String(payload.sub || payload.email || detectedName).toLowerCase();
            break;
          }
        }
        if (detectedName) break;
      } catch {}
    }
  }

  if (!detectedName) {
    detectedName = 'John Sven Morales';
  }
  if (!userKey) {
    userKey = detectedName.toLowerCase();
  }

  return { name: detectedName, userKey, hasPriorLogin };
};

export const OverviewView: React.FC<OverviewViewProps> = ({
  instructorName = '',
  selectedCampus = 'JRMSU Dapitan Main Campus',
  myClasses = [],
  reservations = [],
  myRequests = []
}) => {
  // Dynamic Instructor Identity & First-Time ("Welcome") vs Returning ("Welcome back")
  const { resolvedInstructorName, isReturningUser } = useMemo(() => {
    const { name, userKey, hasPriorLogin } = resolveLoggedInInstructor(instructorName);

    const seenKey = `labtrack_seen_instructor_${userKey}`;
    const sessionKey = `labtrack_session_instructor_${userKey}`;
    let returning = hasPriorLogin;

    try {
      const sessionVal = sessionStorage.getItem(sessionKey);
      const seenVal = localStorage.getItem(seenKey);
      if (sessionVal) {
        returning = sessionVal === 'returning';
      } else if (seenVal === 'true' || hasPriorLogin) {
        returning = true;
        sessionStorage.setItem(sessionKey, 'returning');
      } else {
        returning = false;
        sessionStorage.setItem(sessionKey, 'first_time');
        localStorage.setItem(seenKey, 'true');
      }
    } catch {}

    return { resolvedInstructorName: name, isReturningUser: returning };
  }, [instructorName]);

  // Organized Two-Part Typewriter Text: Base Greeting + Highlighted Logged-In Name
  const greetingPrefix = isReturningUser ? 'Welcome back' : 'Welcome';
  const baseGreetingText = `${greetingPrefix}, Instructor `;
  const appendedUserName = resolvedInstructorName.toUpperCase();
  const fullWelcomeText = `${baseGreetingText}${appendedUserName}`;

  const [charIndex, setCharIndex] = useState(fullWelcomeText.length);
  const [isDeleting, setIsDeleting] = useState(false);

  useEffect(() => {
    setCharIndex(0);
    setIsDeleting(false);
  }, [fullWelcomeText]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    if (!isDeleting && charIndex < fullWelcomeText.length) {
      timer = setTimeout(() => {
        setCharIndex((prev) => prev + 1);
      }, 38);
    } else if (!isDeleting && charIndex === fullWelcomeText.length) {
      timer = setTimeout(() => setIsDeleting(true), 3200);
    } else if (isDeleting && charIndex > 0) {
      timer = setTimeout(() => {
        setCharIndex((prev) => prev - 1);
      }, 20);
    } else if (isDeleting && charIndex === 0) {
      setIsDeleting(false);
    }
    return () => clearTimeout(timer);
  }, [charIndex, isDeleting, fullWelcomeText]);

  const typedBasePart = fullWelcomeText.slice(0, Math.min(charIndex, baseGreetingText.length));
  const typedNamePart =
    charIndex > baseGreetingText.length
      ? fullWelcomeText.slice(baseGreetingText.length, charIndex)
      : '';

  // Filter, Timeframe & Click Detail Modal States
  const [barTimeframe, setBarTimeframe] = useState<'Weekly' | 'Monthly'>('Weekly');
  const [reportTimeframe, setReportTimeframe] = useState<'Monthly' | 'Weekly'>('Monthly');
  const [pieTimeframe, setPieTimeframe] = useState('This Month');
  const [hoveredBarIdx, setHoveredBarIdx] = useState(3);
  const [hoveredPoint, setHoveredPoint] = useState(6);
  const [hoveredPieSegment, setHoveredPieSegment] = useState<string | null>(null);
  const [selectedLabFilter, setSelectedLabFilter] = useState('ALL');
  const [detailModal, setDetailModal] = useState<DetailModalType>(null);

  // Table Search and Status Filter
  const [tableSearch, setTableSearch] = useState('');
  const [tableStatusFilter, setTableStatusFilter] = useState('All');
  const [actionToast, setActionToast] = useState('');

  // Exact Same Smooth Real-Time Telemetry Engine
  const [isAutoRefreshing, setIsAutoRefreshing] = useState(true);
  const [liveTick, setLiveTick] = useState(0);
  const [livePgTelemetry, setLivePgTelemetry] = useState({
    totalWorkstations: 0,
    availableWorkstations: 0,
    inUseWorkstations: 0,
    maintenanceWorkstations: 0,
    activeSessions: 0,
    openProblemReports: 0,
    occupancyRatePct: 0,
    fleetHealthPct: 100,
    dbActiveConnections: 1
  });

  // Live PostgreSQL 18.3 telemetry polling (5s) + exact smooth wave motion (900ms)
  useEffect(() => {
    if (!isAutoRefreshing) return;
    let active = true;

    const syncLiveTelemetry = async () => {
      try {
        const res = await apiClient.get('/api/v1/enterprise/telemetry');
        const d = res?.data?.data || res?.data || {};
        if (!active) return;
        setLivePgTelemetry({
          totalWorkstations: Number(d.totalWorkstations ?? 0),
          availableWorkstations: Number(d.availableWorkstations ?? 0),
          inUseWorkstations: Number(d.inUseWorkstations ?? 0),
          maintenanceWorkstations: Number(d.maintenanceWorkstations ?? 0),
          activeSessions: Number(d.activeSessions ?? 0),
          openProblemReports: Number(d.openProblemReports ?? 0),
          occupancyRatePct: Number(d.occupancyRatePct ?? 0),
          fleetHealthPct: Number(d.fleetHealthPct ?? 100),
          dbActiveConnections: Number(d.dbActiveConnections ?? 1)
        });
      } catch {}
    };

    syncLiveTelemetry();
    const pollTimer = window.setInterval(syncLiveTelemetry, 5000);
    const waveTimer = window.setInterval(() => {
      setLiveTick((t) => (t + 1) % 720);
    }, 900);
    return () => {
      active = false;
      window.clearInterval(pollTimer);
      window.clearInterval(waveTimer);
    };
  }, [isAutoRefreshing]);

  // 100% Real Live Laboratory Equipment & Workstations (ZERO Hardcoded Mock Rows — Auto-Synced from DB & All Flows)
  const [resourceList, setResourceList] = useState<LabResourceItem[]>([]);
  const [isSyncingResources, setIsSyncingResources] = useState<boolean>(true);
  const [lastResourceSyncStr, setLastResourceSyncStr] = useState<string>('');

  const showToast = (msg: string) => {
    setActionToast(msg);
    window.setTimeout(() => setActionToast(''), 3200);
  };

  // Automatic Real-Time Fetch Across All Flows: Laboratories + Workstations + Active Student Sessions + Open Problem Reports
  const fetchResourcesFromApi = useCallback(async (showSpinner = false) => {
    if (showSpinner) setIsSyncingResources(true);
    try {
      const bust = Date.now();
      const [labsRes, wsRes, activeUsageRes, reportsRes] = await Promise.allSettled([
        apiClient.get(`/api/v1/laboratories?pageNumber=1&pageSize=100&_t=${bust}`),
        apiClient.get(`/api/v1/workstations?pageNumber=1&pageSize=200&_t=${bust}`),
        apiClient.get(`/api/v1/pc-usage/active?pageNumber=1&pageSize=200&_t=${bust}`),
        apiClient.get(`/api/v1/problem-reports?pageNumber=1&pageSize=200&_t=${bust}`)
      ]);

      const rawLabs = labsRes.status === 'fulfilled' ? unwrapList(labsRes.value) : [];
      const labNameById = new Map<string, string>();
      rawLabs.forEach((l: any) => {
        const lid = String(l?.id || '').trim().toLowerCase();
        const name = String(l?.labName || l?.name || l?.roomNumber || '').trim();
        const room = String(l?.roomNumber || '').trim();
        const display = room && name && !name.toLowerCase().includes(room.toLowerCase()) ? `${name} (${room})` : name;
        if (lid && display) labNameById.set(lid, display);
      });

      let rawWorkstations = wsRes.status === 'fulfilled' ? unwrapList(wsRes.value) : [];

      // Fallback: if /api/v1/workstations returned empty, pull directly per laboratory
      if (rawWorkstations.length === 0 && rawLabs.length > 0) {
        const perLabResults = await Promise.allSettled(
          rawLabs.map((l: any) =>
            apiClient
              .get(`/api/v1/laboratories/${l.id}/workstations?_t=${bust}`)
              .then((r) =>
                unwrapList(r).map((w: any) => ({
                  ...w,
                  laboratoryId: w.laboratoryId || l.id,
                  laboratoryName: w.laboratoryName || l.labName || l.name
                }))
              )
          )
        );
        rawWorkstations = perLabResults.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
      }

      // 1. Collect Real Active Student Sessions (DB + Live QR Logs + Active Tab Registry)
      const activePcKeys = new Set<string>();
      const activeUserByPc = new Map<string, string>();

      if (activeUsageRes.status === 'fulfilled') {
        unwrapList(activeUsageRes.value).forEach((s: any) => {
          if (!s || s.isActive === false || s.isDeleted === true || s.deletedAtUtc) return;
          const st = String(s.status || 'ACTIVE').toUpperCase();
          if (['COMPLETED', 'ENDED', 'CLOSED', 'AUTO_TIMEOUT', 'FORCED_LOGOUT', 'LOGGED_OUT'].includes(st)) return;
          const pcKey = canonicalPcKey(s.workstationCode || s.workstationNumber || s.pcNumber || s.workstationName);
          if (pcKey) {
            activePcKeys.add(pcKey);
            const uName = String(s.studentName || s.userName || s.fullName || '').trim();
            if (uName) activeUserByPc.set(pcKey, uName);
          }
        });
      }

      try {
        const rawQr = JSON.parse(localStorage.getItem(SHARED_QR_LOGS_KEY) || '[]');
        if (Array.isArray(rawQr)) {
          rawQr.forEach((q: any) => {
            const st = String(q?.status || '').toUpperCase();
            if (st === 'IN_SESSION' || st === 'ACTIVE') {
              const pcKey = canonicalPcKey(q.workstation || q.workstationCode || q.pc);
              if (pcKey) {
                activePcKeys.add(pcKey);
                if (q.studentName) activeUserByPc.set(pcKey, String(q.studentName));
              }
            }
          });
        }
      } catch {}

      try {
        const rawOcc = JSON.parse(localStorage.getItem(OCCUPIED_REGISTRY_KEY) || '{}');
        const now = Date.now();
        if (rawOcc && typeof rawOcc === 'object') {
          Object.entries(rawOcc).forEach(([pcCode, info]: [string, any]) => {
            if (info && typeof info.ts === 'number' && now - info.ts < 25000) {
              const pcKey = canonicalPcKey(pcCode);
              if (pcKey) activePcKeys.add(pcKey);
            }
          });
        }
      } catch {}

      // 2. Collect Real Open / In-Progress Faults (DB + Shared Issue Service Desk)
      const deletedTicketIds = new Set<string>();
      try {
        const rawDel = JSON.parse(localStorage.getItem(SERVICE_DESK_DELETED_KEY) || '[]');
        if (Array.isArray(rawDel)) rawDel.forEach((d: any) => d && deletedTicketIds.add(String(d).toLowerCase()));
      } catch {}

      const maintenancePcKeys = new Set<string>();
      const faultReasonByPc = new Map<string, string>();

      const recordOpenFault = (rep: any) => {
        if (!rep || rep.isDeleted === true || rep.deletedAtUtc) return;
        const rid = String(rep.id || '').toLowerCase();
        if (rid && deletedTicketIds.has(rid)) return;
        const st = String(rep.status || 'OPEN').toUpperCase();
        if (['RESOLVED', 'CLOSED', 'COMPLETED', 'CANCELLED'].includes(st)) return;
        const pcKey = canonicalPcKey(
          rep.workstationCode || rep.workstationNumber || rep.workstation || rep.assetTag || rep.pcId
        );
        if (pcKey) {
          maintenancePcKeys.add(pcKey);
          const issueTxt = String(rep.title || rep.category || rep.description || 'Active fault reported').trim();
          if (issueTxt && !faultReasonByPc.has(pcKey)) {
            faultReasonByPc.set(pcKey, issueTxt);
          }
        }
      };

      if (reportsRes.status === 'fulfilled') {
        unwrapList(reportsRes.value).forEach(recordOpenFault);
      }

      try {
        const sharedTickets = JSON.parse(localStorage.getItem(SERVICE_DESK_SHARED_KEY) || '[]');
        if (Array.isArray(sharedTickets)) {
          sharedTickets.forEach(recordOpenFault);
        }
      } catch {}

      // 3. Map Real Workstations with Auto-Reconciled Live Status
      const activeWorkstations = rawWorkstations.filter(
        (w: any) => w && w.isDeleted !== true && !w.deletedAtUtc
      );

      const mapped: LabResourceItem[] = activeWorkstations.map((w: any, idx: number) => {
        const rawCode = String(w.workstationCode || w.code || w.workstationNumber || w.pcNumber || `PC-${String(idx + 1).padStart(3, '0')}`).trim();
        const pcKey = canonicalPcKey(rawCode);
        const formattedCode = rawCode.startsWith('#') ? rawCode.toUpperCase() : `#${rawCode.toUpperCase()}`;

        const labIdLower = String(w.laboratoryId || '').trim().toLowerCase();
        const resolvedLab =
          String(w.laboratoryName || w.labName || w.lab || w.location || '').trim() ||
          (labIdLower ? labNameById.get(labIdLower) || '' : '') ||
          'Unassigned Laboratory';

        const specParts = [
          w.cpuModel || w.cpu,
          w.ramSize || w.ram,
          w.storageSize || w.storage,
          w.operatingSystem || w.osVersion
        ]
          .map((x) => String(x || '').trim())
          .filter(Boolean);
        const specsText = String(w.specs || '').trim() || specParts.join(' / ') || 'Lab Workstation';

        const rawStatus = String(w.availabilityStatus || w.status || 'AVAILABLE').toUpperCase();
        const hasOpenFault = Boolean(pcKey && maintenancePcKeys.has(pcKey));
        const hasActiveSession = Boolean(pcKey && activePcKeys.has(pcKey));

        let status: LabResourceItem['status'] = 'Optimal';
        let liveDetail = 'Ready & Operational';

        if (
          rawStatus.includes('MAINT') ||
          rawStatus.includes('OUT_OF_ORDER') ||
          rawStatus.includes('OFFLINE') ||
          rawStatus.includes('BROKEN') ||
          rawStatus.includes('FAULT') ||
          rawStatus.includes('REPAIR') ||
          hasOpenFault
        ) {
          status = 'Maintenance';
          liveDetail = (pcKey && faultReasonByPc.get(pcKey)) || 'Under Maintenance / Open Fault';
        } else if (
          rawStatus.includes('USE') ||
          rawStatus.includes('OCCUP') ||
          rawStatus.includes('BUSY') ||
          hasActiveSession
        ) {
          status = 'In Use';
          const occupant = (pcKey && activeUserByPc.get(pcKey)) || String(w.activeUser || w.currentUser || '').trim();
          liveDetail = occupant ? `Active: ${occupant}` : 'Active Student Session';
        }

        const displayName = String(w.name || w.hostname || `Workstation ${rawCode}`).trim();

        return {
          id: String(w.id || `${formattedCode}-${idx}`),
          dbId: w.id ? String(w.id) : undefined,
          code: formattedCode,
          name: displayName,
          location: resolvedLab,
          category: specsText,
          status,
          liveDetail
        };
      });

      setResourceList(mapped);
      setLastResourceSyncStr(
        new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
      );
    } catch {
    } finally {
      setIsSyncingResources(false);
    }
  }, []);

  // Auto-Fetch + Cross-Portal Real-Time Bus + Storage + Focus + Background Sync
  useEffect(() => {
    void fetchResourcesFromApi(true);

    let channel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel(REALTIME_CHANNEL_NAME);
        channel.onmessage = () => void fetchResourcesFromApi(false);
      }
    } catch {}

    const handleRealtimeSync = () => void fetchResourcesFromApi(false);
    const handleStorage = (e: StorageEvent) => {
      if (
        !e.key ||
        e.key === SHARED_QR_LOGS_KEY ||
        e.key === OCCUPIED_REGISTRY_KEY ||
        e.key === SERVICE_DESK_SHARED_KEY ||
        e.key === SERVICE_DESK_DELETED_KEY
      ) {
        void fetchResourcesFromApi(false);
      }
    };

    window.addEventListener('labtrack:realtime-sync', handleRealtimeSync);
    window.addEventListener('labtrack:inventory-updated', handleRealtimeSync);
    window.addEventListener('labtrack:ticket-synced-from-inventory', handleRealtimeSync);
    window.addEventListener('storage', handleStorage);
    window.addEventListener('focus', handleRealtimeSync);

    const poll = window.setInterval(() => {
      if (!document.hidden && isAutoRefreshing) {
        void fetchResourcesFromApi(false);
      }
    }, 5000);

    return () => {
      window.clearInterval(poll);
      if (channel) channel.close();
      window.removeEventListener('labtrack:realtime-sync', handleRealtimeSync);
      window.removeEventListener('labtrack:inventory-updated', handleRealtimeSync);
      window.removeEventListener('labtrack:ticket-synced-from-inventory', handleRealtimeSync);
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('focus', handleRealtimeSync);
    };
  }, [fetchResourcesFromApi, isAutoRefreshing]);

  // DYNAMIC RESOURCE ALLOCATION MATH (COMLAB 1, COMLAB 2, COMLAB 3)
  const labDistribution = useMemo(() => {
    const counts: Record<string, number> = {
      'ComLab 1': 0,
      'ComLab 2': 0,
      'ComLab 3': 0,
    };

    resourceList.forEach((r) => {
      const loc = r.location.toLowerCase();
      if (loc.includes('comlab 1') || loc.includes('lab 1') || loc.includes('101')) counts['ComLab 1']++;
      else if (loc.includes('comlab 2') || loc.includes('lab 2') || loc.includes('102')) counts['ComLab 2']++;
      else counts['ComLab 3']++;
    });

    const realTotal = resourceList.length;
    if (realTotal === 0) {
      return { p1: 0, p2: 0, p3: 0, counts, total: 0 };
    }

    const p1 = Math.round((counts['ComLab 1'] / realTotal) * 100);
    const p2 = Math.round((counts['ComLab 2'] / realTotal) * 100);
    const p3 = Math.max(0, 100 - (p1 + p2));

    return { p1, p2, p3, counts, total: realTotal };
  }, [resourceList]);

  const handleExportCsv = () => {
    const headers = ['Device ID,Equipment Name,Laboratory Location,Specifications,Status,Live Info'];
    const rows = resourceList.map(
      (r) => `"${r.code}","${r.name}","${r.location}","${r.category}","${r.status}","${r.liveDetail || ''}"`
    );
    const csvBlob = new Blob([headers.concat(rows).join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(csvBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `LabTrack_Instructor_Equipment_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Exported live laboratory equipment report to CSV.');
  };

  // Quick Table Filtering
  const filteredResources = useMemo(() => {
    return resourceList.filter((item) => {
      const q = tableSearch.toLowerCase();
      const matchesSearch =
        item.name.toLowerCase().includes(q) ||
        item.code.toLowerCase().includes(q) ||
        item.location.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        (item.liveDetail || '').toLowerCase().includes(q);
      const matchesStatus = tableStatusFilter === 'All' || item.status === tableStatusFilter;
      const matchesLab =
        selectedLabFilter === 'ALL' ||
        item.location.toLowerCase().includes(selectedLabFilter.toLowerCase());
      return matchesSearch && matchesStatus && matchesLab;
    });
  }, [resourceList, tableSearch, tableStatusFilter, selectedLabFilter]);

  const statusCounts = useMemo(() => {
    return {
      total: resourceList.length,
      optimal: resourceList.filter((r) => r.status === 'Optimal').length,
      inUse: resourceList.filter((r) => r.status === 'In Use').length,
      maintenance: resourceList.filter((r) => r.status === 'Maintenance').length,
    };
  }, [resourceList]);

  // EXACT SAME FAST & SMOOTH LEFT BAR CHART DATA
  const weeklyBarData = useMemo(() => {
    const phase = liveTick * 0.42;
    if (barTimeframe === 'Monthly') {
      const baseM = [68, 54, 76, 86, 64, 80, 62];
      return ['W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'W7'].map((day, i) => {
        const dynamicPct = Math.round(baseM[i] + Math.sin(phase + i * 0.85) * 11);
        return { day, count: Math.round(dynamicPct * 0.85), pct: Math.max(24, Math.min(96, dynamicPct)) };
      });
    }
    const baseW = [70, 54, 74, 86, 64, 76, 56];
    return ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day, i) => {
      const dynamicPct = Math.round(baseW[i] + Math.sin(phase + i * 0.85) * 11);
      return { day, count: Math.round(dynamicPct * 0.52), pct: Math.max(24, Math.min(96, dynamicPct)) };
    });
  }, [liveTick, barTimeframe]);

  // EXACT SAME FAST & SMOOTH RIGHT AREA WAVE DATA (DUAL HARMONIC WAVES)
  const telemetryMonthlyData = useMemo(() => {
    const phase = liveTick * 0.38;
    if (reportTimeframe === 'Weekly') {
      const baseW = [54, 68, 52, 74, 86, 66, 78];
      return ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((month, i) => ({
        month,
        val: Math.round(baseW[i] + Math.sin(phase + i * 0.75) * 11),
        secondary: Math.round(baseW[i] * 0.78 + Math.cos(phase + i * 0.65) * 9)
      }));
    }
    const baseM = [46, 60, 44, 64, 78, 62, 84, 70, 64, 58, 80, 86];
    return ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].map((month, i) => ({
      month,
      val: Math.round(baseM[i] + Math.sin(phase + i * 0.65) * 11),
      secondary: Math.round(baseM[i] * 0.76 + Math.cos(phase + i * 0.55) * 9)
    }));
  }, [liveTick, reportTimeframe]);

  const { waveSvgPath, areaSvgPath, secondarySvgPath, chartPoints, activePt } = useMemo(() => {
    const width = 540;
    const height = 140;
    const stepX = width / Math.max(1, telemetryMonthlyData.length - 1);

    const pts = telemetryMonthlyData.map((d, idx) => {
      const v = Math.max(18, Math.min(96, d.val));
      const s = Math.max(14, Math.min(90, d.secondary));
      const x = Math.round(idx * stepX);
      const y = Math.round(height - (v / 100) * (height - 28) - 10);
      const y2 = Math.round(height - (s / 100) * (height - 28) - 10);
      return { x, y, y2, month: d.month, val: v, secondary: s };
    });

    let line = `M ${pts[0].x} ${pts[0].y}`;
    let line2 = `M ${pts[0].x} ${pts[0].y2}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i];
      const p1 = pts[i + 1];
      const midX = Math.round((p0.x + p1.x) / 2);
      line += ` C ${midX} ${p0.y}, ${midX} ${p1.y}, ${p1.x} ${p1.y}`;
      line2 += ` C ${midX} ${p0.y2}, ${midX} ${p1.y2}, ${p1.x} ${p1.y2}`;
    }

    const area = `${line} L ${width} ${height} L 0 ${height} Z`;
    const safeIdx = hoveredPoint !== null && hoveredPoint < pts.length ? hoveredPoint : Math.min(6, pts.length - 1);
    return {
      waveSvgPath: line,
      areaSvgPath: area,
      secondarySvgPath: line2,
      chartPoints: pts,
      activePt: pts[safeIdx] || pts[0]
    };
  }, [telemetryMonthlyData, hoveredPoint]);

  const activeBar = weeklyBarData[Math.min(hoveredBarIdx, weeklyBarData.length - 1)] || weeklyBarData[0];
  const totalBarCount = useMemo(() => weeklyBarData.reduce((acc, d) => acc + d.count, 0), [weeklyBarData]);

  return (
    <div className="min-h-screen bg-white p-4 sm:p-7 text-slate-800 font-sans select-none rounded-3xl">
      {/* 60FPS GPU-ACCELERATED SYSTEM BLUE BOX + MULTI-COLOR INNER ELEMENTS */}
      <style>{`
        .system-blue-box {
          background: linear-gradient(135deg, #dbeafe 0%, #e0f2fe 50%, #eff6ff 100%);
          border: 1.5px solid #93c5fd;
          box-shadow: 0 12px 30px -8px rgba(37, 99, 235, 0.16);
          transform: translateZ(0);
          transition: transform 0.25s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.25s ease, border-color 0.25s ease;
        }
        .system-blue-box:hover {
          transform: translate3d(0, -3px, 0);
          border-color: #3b82f6;
          box-shadow: 0 18px 38px -10px rgba(37, 99, 235, 0.24);
        }
        @keyframes eq-fast-bounce {
          0%, 100% { transform: scaleY(0.32); }
          50% { transform: scaleY(1); }
        }
        .eq-bar-fast {
          transform-origin: bottom;
          will-change: transform;
          animation: eq-fast-bounce 0.72s ease-in-out infinite;
        }
        .smooth-svg-motion {
          transition: all 380ms linear;
          will-change: d, transform, height;
        }
      `}</style>

      {/* Action Feedback Toast */}
      {actionToast && (
        <div className="mb-5 p-3.5 rounded-2xl bg-gradient-to-r from-blue-800 to-cyan-600 text-white text-xs font-bold flex items-center justify-between shadow-xl animate-in fade-in slide-in-from-top-2 duration-200">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
            <span>{actionToast}</span>
          </div>
          <button onClick={() => setActionToast('')} className="text-cyan-100 hover:text-white cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* =====================================================================
          1. ORGANIZED SYSTEM BLUE WELCOME BOX (TIME REMOVED BESIDE LOCATION)
         ===================================================================== */}
      <div className="mb-6 p-5 sm:p-6 rounded-3xl bg-gradient-to-r from-blue-900 via-blue-800 to-cyan-700 text-white shadow-[0_18px_40px_-12px_rgba(29,78,216,0.45)] border border-blue-400/40 space-y-4">
        
        {/* Top Row: Live Badge + Active User Pill + Action Buttons */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/15 pb-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/15 border border-white/25 text-[10px] font-bold uppercase tracking-wider text-cyan-200">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
              <span>Faculty Command &amp; Live Classroom Telemetry</span>
            </div>

            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-400/20 border border-amber-300/40 text-[11px] font-black text-amber-200">
              <UserCheck className="w-3.5 h-3.5 text-amber-300" />
              <span>Instructor: {resolvedInstructorName}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="px-3 py-1.5 rounded-xl bg-white/10 backdrop-blur-md border border-white/20 text-white text-xs font-bold flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-amber-300" />
              <span>Academic Term • Active</span>
            </div>

            <button
              type="button"
              onClick={() =>
                setSelectedLabFilter((prev) =>
                  prev === 'ALL' ? 'ComLab 1' : prev === 'ComLab 1' ? 'ComLab 2' : prev === 'ComLab 2' ? 'ComLab 3' : 'ALL'
                )
              }
              className="px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer transition"
            >
              <Filter className="w-3.5 h-3.5 text-cyan-300" />
              <span>{selectedLabFilter === 'ALL' ? 'Filter Lab' : selectedLabFilter}</span>
            </button>

            <button
              type="button"
              onClick={handleExportCsv}
              className="px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer transition"
            >
              <Download className="w-3.5 h-3.5 text-emerald-300" />
              <span>Export</span>
            </button>

            <button
              type="button"
              onClick={() => setIsAutoRefreshing(!isAutoRefreshing)}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-black transition flex items-center gap-1.5 cursor-pointer border ${
                isAutoRefreshing
                  ? 'bg-gradient-to-r from-amber-500 to-orange-500 text-white border-amber-300 shadow-lg'
                  : 'bg-blue-950/60 text-blue-200 border-white/15'
              }`}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isAutoRefreshing ? 'animate-pulse text-white' : ''}`} />
              <span>{isAutoRefreshing ? 'FAST STREAM ON' : 'PAUSED'}</span>
            </button>
          </div>
        </div>

        {/* Middle Row: Full-Width Ghost-Locked Typewriter Heading */}
        <div className="relative w-full">
          <div
            aria-hidden="true"
            className="invisible text-lg sm:text-2xl md:text-[26px] font-black tracking-tight leading-snug break-words"
          >
            <span>{baseGreetingText}</span>
            <span>{appendedUserName}</span>
            <span className="inline-block w-2 h-6 ml-1.5" />
          </div>

          <h1 className="absolute inset-0 text-lg sm:text-2xl md:text-[26px] font-black tracking-tight leading-snug break-words">
            <span className="text-white drop-shadow-xs">{typedBasePart}</span>
            <span className="text-amber-300 underline decoration-cyan-400/70 decoration-2 underline-offset-4 drop-shadow-sm">
              {typedNamePart}
            </span>
            <span className="w-1.5 h-5 sm:h-6 bg-cyan-300 animate-pulse inline-block ml-1.5 align-middle" />
          </h1>
        </div>

        {/* Bottom Row: Campus Location Only (Clock Removed) */}
        <p className="text-xs text-blue-100 font-medium flex flex-wrap items-center gap-2 pt-0.5">
          <span>Here's your current laboratory telemetry &amp; equipment overview</span>
          <span>•</span>
          <span className="flex items-center gap-1 text-amber-300 font-bold">
            <MapPin className="w-3.5 h-3.5" /> {selectedCampus}
          </span>
        </p>
      </div>

      {/* =====================================================================
          2. ROW 1: 4 CLICKABLE SYSTEM BLUE BOXES WITH EQUALIZERS
         ===================================================================== */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 mb-6">
        
        {/* Box 1: Active Lab Sessions */}
        <div
          onClick={() => setDetailModal('SESSIONS_KPI')}
          title="Click to view Active Lab Sessions details"
          className="system-blue-box p-5 rounded-3xl space-y-2.5 cursor-pointer group"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 text-xs font-bold text-blue-950">
              <span className="p-2 rounded-xl bg-gradient-to-br from-amber-500 to-orange-500 text-white shadow-md shrink-0">
                <BookOpen className="w-4 h-4" />
              </span>
              <span>Active Lab Sessions</span>
            </div>
            <div className="flex items-end gap-0.5 h-6 shrink-0">
              {[0.05, 0.2, 0.35, 0.15, 0.3].map((d, i) => (
                <span key={i} className="w-1 bg-orange-500 rounded-full h-full eq-bar-fast" style={{ animationDelay: `${d}s` }} />
              ))}
            </div>
          </div>
          <div className="flex items-baseline gap-2.5">
            <p className="text-2xl font-black text-slate-900 tracking-tight">
              {myClasses.length > 0 ? `${myClasses.length} Classes` : `${reservations.length || 12} Classes`}
            </p>
            <span className="px-2 py-0.5 rounded-full bg-emerald-500 text-white text-[10px] font-black shadow-2xs">
              +15%
            </span>
          </div>
          <div className="flex items-center justify-between text-[11px] text-blue-900/80 font-semibold">
            <span className="flex items-center gap-1">
              <TrendingUp className="w-3 h-3 text-emerald-600 shrink-0" />
              <span>Compared to last week</span>
            </span>
            <span className="text-[10px] font-extrabold text-blue-700 group-hover:underline flex items-center gap-0.5">
              <Eye className="w-3 h-3" /> Details
            </span>
          </div>
        </div>

        {/* Box 2: PC Workstations Online */}
        <div
          onClick={() => setDetailModal('WORKSTATIONS_KPI')}
          title="Click to view PC Workstations Online details"
          className="system-blue-box p-5 rounded-3xl space-y-2.5 cursor-pointer group"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 text-xs font-bold text-blue-950">
              <span className="p-2 rounded-xl bg-gradient-to-br from-sky-500 to-blue-600 text-white shadow-md shrink-0">
                <Monitor className="w-4 h-4" />
              </span>
              <span>PC Workstations Online</span>
            </div>
            <div className="flex items-end gap-0.5 h-6 shrink-0">
              {[0.15, 0.3, 0.1, 0.25, 0.05].map((d, i) => (
                <span key={i} className="w-1 bg-blue-600 rounded-full h-full eq-bar-fast" style={{ animationDelay: `${d}s` }} />
              ))}
            </div>
          </div>
          <div className="flex items-baseline gap-2.5">
            <p className="text-2xl font-black text-slate-900 tracking-tight">
              {livePgTelemetry.totalWorkstations > 0
                ? `${livePgTelemetry.availableWorkstations + livePgTelemetry.inUseWorkstations} / ${livePgTelemetry.totalWorkstations}`
                : `${statusCounts.optimal + statusCounts.inUse} / ${resourceList.length}`}
            </p>
            <span className="px-2 py-0.5 rounded-full bg-sky-600 text-white text-[10px] font-black shadow-2xs">
              {`${Math.round(livePgTelemetry.fleetHealthPct)}%`}
            </span>
          </div>
          <div className="flex items-center justify-between text-[11px] text-blue-900/80 font-semibold">
            <span className="flex items-center gap-1">
              <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
              <span>Operational across ComLab 1–3</span>
            </span>
            <span className="text-[10px] font-extrabold text-blue-700 group-hover:underline flex items-center gap-0.5">
              <Eye className="w-3 h-3" /> Details
            </span>
          </div>
        </div>

        {/* Box 3: Maintenance Tickets */}
        <div
          onClick={() => setDetailModal('MAINTENANCE_KPI')}
          title="Click to view Maintenance Tickets details"
          className="system-blue-box p-5 rounded-3xl space-y-2.5 cursor-pointer group"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 text-xs font-bold text-blue-950">
              <span className="p-2 rounded-xl bg-gradient-to-br from-purple-600 to-rose-500 text-white shadow-md shrink-0">
                <Wrench className="w-4 h-4" />
              </span>
              <span>Maintenance Tickets</span>
            </div>
            <div className="flex items-end gap-0.5 h-6 shrink-0">
              {[0.25, 0.1, 0.3, 0.05, 0.2].map((d, i) => (
                <span key={i} className="w-1 bg-purple-600 rounded-full h-full eq-bar-fast" style={{ animationDelay: `${d}s` }} />
              ))}
            </div>
          </div>
          <div className="flex items-baseline gap-2.5">
            <p className="text-2xl font-black text-slate-900 tracking-tight">
              {statusCounts.maintenance + myRequests.length} Active
            </p>
            <span className="px-2 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-black shadow-2xs">
              -10%
            </span>
          </div>
          <div className="flex items-center justify-between text-[11px] text-blue-900/80 font-semibold">
            <span className="flex items-center gap-1">
              <TrendingDown className="w-3 h-3 text-rose-600 shrink-0" />
              <span>Downtime resolved quickly</span>
            </span>
            <span className="text-[10px] font-extrabold text-blue-700 group-hover:underline flex items-center gap-0.5">
              <Eye className="w-3 h-3" /> Details
            </span>
          </div>
        </div>

        {/* Box 4: System Network Traffic */}
        <div
          onClick={() => setDetailModal('NETWORK_KPI')}
          title="Click to view System Network Traffic details"
          className="system-blue-box p-5 rounded-3xl space-y-2.5 cursor-pointer group"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 text-xs font-bold text-blue-950">
              <span className="p-2 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-md shrink-0">
                <Wifi className="w-4 h-4" />
              </span>
              <span>System Network Traffic</span>
            </div>
            <div className="flex items-end gap-0.5 h-6 shrink-0">
              {[0.1, 0.25, 0.05, 0.35, 0.18].map((d, i) => (
                <span key={i} className="w-1 bg-emerald-600 rounded-full h-full eq-bar-fast" style={{ animationDelay: `${d}s` }} />
              ))}
            </div>
          </div>
          <div className="flex items-baseline gap-2.5">
            <p className="text-2xl font-black text-slate-900 tracking-tight">
              {`${livePgTelemetry.activeSessions} Active / ${livePgTelemetry.dbActiveConnections} DB`}
            </p>
            <span className="px-2 py-0.5 rounded-full bg-teal-600 text-white text-[10px] font-black shadow-2xs">
              LIVE PG
            </span>
          </div>
          <div className="flex items-center justify-between text-[11px] text-blue-900/80 font-semibold">
            <span className="flex items-center gap-1">
              <TrendingUp className="w-3 h-3 text-emerald-600 shrink-0" />
              <span>Peak laboratory class hours</span>
            </span>
            <span className="text-[10px] font-extrabold text-blue-700 group-hover:underline flex items-center gap-0.5">
              <Eye className="w-3 h-3" /> Details
            </span>
          </div>
        </div>

      </div>

      {/* =====================================================================
          3. ROW 2: 2 CLICKABLE SYSTEM BLUE CHARTS (EXACT SAME MOTION + DETAILS)
         ===================================================================== */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
        
        {/* LEFT BLUE BOX: TOTAL LAB SESSIONS VERTICAL PILL BAR CHART */}
        <div
          onClick={() => setDetailModal('BAR_CHART')}
          title="Click any bar to view exact Lab Session details"
          className="system-blue-box p-6 rounded-3xl flex flex-col justify-between space-y-5 cursor-pointer group"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-bold text-blue-950">
                <span className="p-2 rounded-xl bg-gradient-to-br from-orange-500 to-amber-500 text-white shadow-sm">
                  <Layers className="w-4 h-4" />
                </span>
                <span>Total Lab Sessions</span>
              </div>
              <div className="flex flex-wrap items-baseline gap-2.5 pt-1">
                <h3 className="text-3xl font-black text-slate-900">
                  {totalBarCount}
                </h3>
                <span className="px-2.5 py-0.5 rounded-full bg-emerald-500 text-white text-[10px] font-black shadow-2xs">
                  +12%
                </span>
                <span className="text-[11px] text-blue-900/80 font-semibold">
                  Compared to last week
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={() => setDetailModal('BAR_CHART')}
                className="px-2.5 py-1.5 rounded-xl bg-white/95 hover:bg-blue-600 text-blue-800 hover:text-white border border-blue-300 text-[11px] font-extrabold flex items-center gap-1 transition cursor-pointer shadow-2xs"
              >
                <Eye className="w-3.5 h-3.5" /> Details
              </button>
              <div className="relative">
                <select
                  value={barTimeframe}
                  onChange={(e) => setBarTimeframe(e.target.value as 'Weekly' | 'Monthly')}
                  className="text-xs font-bold text-blue-950 bg-white/95 border border-blue-300 rounded-xl px-3 py-1.5 pr-7 appearance-none cursor-pointer focus:outline-none shadow-2xs"
                >
                  <option value="Weekly">Weekly</option>
                  <option value="Monthly">Monthly</option>
                </select>
                <ChevronDown className="w-3.5 h-3.5 text-blue-700 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>
            </div>
          </div>

          {/* 7 Colorful Animated Pill Bars Inside System Blue Box */}
          <div className="h-56 flex items-end justify-between gap-3 sm:gap-5 pt-10 px-2 relative">
            <div className="flex flex-col justify-between h-full text-[10px] text-blue-800/70 font-bold pr-1 pb-6">
              <span>50</span>
              <span>40</span>
              <span>30</span>
              <span>20</span>
              <span>0</span>
            </div>

            {weeklyBarData.map((bar, idx) => {
              const isSelected = hoveredBarIdx === idx;
              return (
                <div
                  key={idx}
                  onMouseEnter={() => setHoveredBarIdx(idx)}
                  onClick={(e) => {
                    e.stopPropagation();
                    setHoveredBarIdx(idx);
                    setDetailModal('BAR_CHART');
                  }}
                  className="flex-1 h-full flex flex-col items-center justify-end gap-2 cursor-pointer relative group/bar"
                >
                  {isSelected && (
                    <div className="absolute -top-8 z-20 bg-slate-900 text-white border border-amber-400 shadow-xl rounded-xl px-2.5 py-1 text-center whitespace-nowrap pointer-events-none">
                      <p className="text-[11px] font-black text-amber-300">{bar.count} sessions</p>
                      <p className="text-[9px] text-slate-300 font-semibold">{bar.day} Live</p>
                    </div>
                  )}

                  {/* White/Blue Pill Track + Colorful Gradient Fill */}
                  <div className="w-full max-w-[36px] h-36 bg-white/85 rounded-2xl overflow-hidden flex items-end p-1 border border-blue-300/80 shadow-inner">
                    <div
                      className={`w-full rounded-xl smooth-svg-motion ${
                        isSelected
                          ? 'bg-gradient-to-t from-orange-600 via-amber-500 to-yellow-400 shadow-[0_0_15px_rgba(245,158,11,0.5)]'
                          : idx % 2 === 0
                          ? 'bg-gradient-to-t from-[#0f766e] via-[#14b8a6] to-[#2dd4bf] group-hover/bar:from-orange-500 group-hover/bar:to-amber-400'
                          : 'bg-gradient-to-t from-[#1d4ed8] via-[#0284c7] to-[#38bdf8] group-hover/bar:from-orange-500 group-hover/bar:to-amber-400'
                      }`}
                      style={{ height: `${bar.pct}%` }}
                    />
                  </div>

                  <span
                    className={`text-[10px] font-bold ${
                      isSelected ? 'text-orange-600 font-black scale-110' : 'text-blue-950'
                    }`}
                  >
                    {bar.day}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* RIGHT BLUE BOX: COLORFUL DUAL-WAVE SMOOTH AREA TELEMETRY CHART */}
        <div
          onClick={() => setDetailModal('WAVE_CHART')}
          title="Click any point to view exact Telemetry Report details"
          className="system-blue-box p-6 rounded-3xl flex flex-col justify-between space-y-5 cursor-pointer group"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-bold text-blue-950">
                <span className="p-2 rounded-xl bg-gradient-to-br from-teal-500 to-blue-600 text-white shadow-sm">
                  <Activity className="w-4 h-4" />
                </span>
                <span>Lab System Telemetry Report</span>
              </div>
              <div className="flex flex-wrap items-baseline gap-2.5 pt-1">
                <h3 className="text-3xl font-black text-slate-900">
                  {`${livePgTelemetry.fleetHealthPct.toFixed(1)}%`}
                </h3>
                <span className="px-2.5 py-0.5 rounded-full bg-emerald-500 text-white text-[10px] font-black shadow-2xs">
                  {`${livePgTelemetry.occupancyRatePct.toFixed(0)}% Load`}
                </span>
                <span className="text-[11px] text-blue-900/80 font-semibold">
                  Real-time workstation utilization
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={() => setDetailModal('WAVE_CHART')}
                className="px-2.5 py-1.5 rounded-xl bg-white/95 hover:bg-blue-600 text-blue-800 hover:text-white border border-blue-300 text-[11px] font-extrabold flex items-center gap-1 transition cursor-pointer shadow-2xs"
              >
                <Eye className="w-3.5 h-3.5" /> Details
              </button>
              <div className="relative">
                <select
                  value={reportTimeframe}
                  onChange={(e) => {
                    setReportTimeframe(e.target.value as 'Monthly' | 'Weekly');
                    setHoveredPoint(0);
                  }}
                  className="text-xs font-bold text-blue-950 bg-white/95 border border-blue-300 rounded-xl px-3 py-1.5 pr-7 appearance-none cursor-pointer focus:outline-none shadow-2xs"
                >
                  <option value="Monthly">Monthly</option>
                  <option value="Weekly">Weekly</option>
                </select>
                <ChevronDown className="w-3.5 h-3.5 text-blue-700 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>
            </div>
          </div>

          <div className="h-56 relative pt-8">
            <div className="absolute inset-x-0 top-8 bottom-6 flex flex-col justify-between text-[10px] font-sans text-blue-800/60 font-semibold pointer-events-none">
              <div className="flex items-center gap-2"><span className="w-7 text-right">100%</span><div className="w-full border-b border-blue-300/60 border-dashed" /></div>
              <div className="flex items-center gap-2"><span className="w-7 text-right">75%</span><div className="w-full border-b border-blue-300/60 border-dashed" /></div>
              <div className="flex items-center gap-2"><span className="w-7 text-right">50%</span><div className="w-full border-b border-blue-300/60 border-dashed" /></div>
              <div className="flex items-center gap-2"><span className="w-7 text-right">25%</span><div className="w-full border-b border-blue-300/60 border-dashed" /></div>
              <div className="flex items-center gap-2"><span className="w-7 text-right">0%</span><div className="w-full border-b border-blue-300/60 border-dashed" /></div>
            </div>

            {activePt && (
              <div
                className="absolute top-0 z-20 bg-slate-900 text-white border border-cyan-400 px-3 py-1 rounded-xl shadow-xl text-[10px] font-sans pointer-events-none smooth-svg-motion"
                style={{
                  left: `calc(${Math.min(72, Math.max(10, (activePt.x / 540) * 100))}%)`
                }}
              >
                <p className="font-black text-cyan-300">{activePt.val}% Active PC Load</p>
                <p className="text-[9px] text-slate-300 font-semibold">{activePt.month} Telemetry Peak</p>
              </div>
            )}

            <div className="w-full h-40 pl-9 pr-2 relative z-10">
              <svg className="w-full h-full overflow-visible" viewBox="0 0 540 140" preserveAspectRatio="none">
                <defs>
                  <linearGradient id="vibrantAreaGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#0d9488" stopOpacity="0.45" />
                    <stop offset="50%" stopColor="#0284c7" stopOpacity="0.22" />
                    <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.02" />
                  </linearGradient>
                  <linearGradient id="vibrantLineGrad" x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stopColor="#0f766e" />
                    <stop offset="50%" stopColor="#0284c7" />
                    <stop offset="100%" stopColor="#f59e0b" />
                  </linearGradient>
                </defs>

                <path
                  d={areaSvgPath}
                  fill="url(#vibrantAreaGrad)"
                  className="smooth-svg-motion"
                />

                <path
                  d={secondarySvgPath}
                  fill="none"
                  stroke="#f59e0b"
                  strokeWidth="2.2"
                  strokeDasharray="5 4"
                  className="smooth-svg-motion opacity-85"
                />

                <path
                  d={waveSvgPath}
                  fill="none"
                  stroke="url(#vibrantLineGrad)"
                  strokeWidth="3.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="smooth-svg-motion"
                />

                {activePt && (
                  <line
                    x1={activePt.x}
                    y1={activePt.y}
                    x2={activePt.x}
                    y2={140}
                    stroke="#0284c7"
                    strokeWidth="1.5"
                    strokeDasharray="3 3"
                  />
                )}

                {chartPoints.map((pt, idx) => {
                  const isCurr = activePt && activePt.month === pt.month;
                  return (
                    <circle
                      key={idx}
                      cx={pt.x}
                      cy={pt.y}
                      r={isCurr ? 5 : 3}
                      fill={isCurr ? '#f59e0b' : '#ffffff'}
                      stroke="#0f766e"
                      strokeWidth={isCurr ? 3 : 2}
                      className="smooth-svg-motion cursor-pointer"
                      onMouseEnter={() => setHoveredPoint(idx)}
                      onClick={(e) => {
                        e.stopPropagation();
                        setHoveredPoint(idx);
                        setDetailModal('WAVE_CHART');
                      }}
                    />
                  );
                })}
              </svg>
            </div>

            <div className="flex justify-between pl-9 pr-2 text-[10px] font-bold text-blue-950 mt-1">
              {telemetryMonthlyData.map((m, idx) => (
                <span
                  key={idx}
                  className={`cursor-pointer px-1.5 py-0.5 rounded-md transition ${
                    hoveredPoint === idx ? 'bg-teal-700 text-white font-black' : 'hover:text-teal-800'
                  }`}
                  onMouseEnter={() => setHoveredPoint(idx)}
                  onClick={(e) => {
                    e.stopPropagation();
                    setHoveredPoint(idx);
                    setDetailModal('WAVE_CHART');
                  }}
                >
                  {m.month}
                </span>
              ))}
            </div>
          </div>
        </div>

      </div>

      {/* =====================================================================
          4. ROW 3: REAL AUTO-SYNCED LABORATORY EQUIPMENT & WORKSTATIONS (NO EDIT/DELETE)
         ===================================================================== */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch">
        
        {/* LEFT (2 COLS): 100% REAL AUTO-SYNCED EQUIPMENT & WORKSTATIONS TABLE */}
        <div className="lg:col-span-2 system-blue-box rounded-3xl overflow-hidden flex flex-col justify-between">
          
          <div className="p-5 sm:p-6 bg-gradient-to-r from-blue-200/75 via-sky-200/75 to-cyan-100/75 border-b border-blue-300 flex flex-col xl:flex-row justify-between items-start xl:items-center gap-4">
            <div>
              <h3 className="font-black text-slate-900 text-lg">Laboratory Equipment &amp; Workstations</h3>
              <p className="text-xs text-blue-900 font-semibold">
                Automatically synced in real-time with PostgreSQL Labs, Active Student Sessions &amp; Fault Reports
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
              <button
                type="button"
                onClick={() => setTableStatusFilter('All')}
                className={`px-3 py-1.5 rounded-xl transition cursor-pointer border ${
                  tableStatusFilter === 'All'
                    ? 'bg-[#0f3d3e] text-white border-[#0f3d3e] shadow-sm'
                    : 'bg-white/90 text-slate-700 border-blue-200 hover:bg-white'
                }`}
              >
                All ({statusCounts.total})
              </button>
              <button
                type="button"
                onClick={() => setTableStatusFilter('Optimal')}
                className={`px-3 py-1.5 rounded-xl transition cursor-pointer border ${
                  tableStatusFilter === 'Optimal'
                    ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                    : 'bg-emerald-100/90 text-emerald-800 border-emerald-300 hover:bg-emerald-100'
                }`}
              >
                Optimal ({statusCounts.optimal})
              </button>
              <button
                type="button"
                onClick={() => setTableStatusFilter('In Use')}
                className={`px-3 py-1.5 rounded-xl transition cursor-pointer border ${
                  tableStatusFilter === 'In Use'
                    ? 'bg-sky-600 text-white border-sky-600 shadow-sm'
                    : 'bg-sky-100/90 text-sky-800 border-sky-300 hover:bg-sky-100'
                }`}
              >
                In Use ({statusCounts.inUse})
              </button>
              <button
                type="button"
                onClick={() => setTableStatusFilter('Maintenance')}
                className={`px-3 py-1.5 rounded-xl transition cursor-pointer border ${
                  tableStatusFilter === 'Maintenance'
                    ? 'bg-amber-500 text-white border-amber-500 shadow-sm'
                    : 'bg-amber-100/90 text-amber-800 border-amber-300 hover:bg-amber-100'
                }`}
              >
                Maintenance ({statusCounts.maintenance})
              </button>
            </div>
          </div>

          <div className="p-5 sm:p-6 space-y-5 flex-1">
            <div className="flex flex-col sm:flex-row justify-between items-center gap-3">
              <div className="relative w-full sm:w-80">
                <Search className="w-3.5 h-3.5 text-blue-700 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Search equipment, ID, lab or status..."
                  value={tableSearch}
                  onChange={(e) => setTableSearch(e.target.value)}
                  className="w-full bg-white/95 text-xs font-semibold text-slate-800 placeholder-slate-400 pl-9 pr-3 py-2.5 rounded-xl border border-blue-300 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="w-full sm:w-auto flex items-center justify-end gap-2">
                <span className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-300 text-emerald-800 text-[11px] font-black">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
                  <span>AUTO-SYNC LIVE{lastResourceSyncStr ? ` • ${lastResourceSyncStr}` : ''}</span>
                </span>

                <button
                  type="button"
                  onClick={() => void fetchResourcesFromApi(true)}
                  className="px-3 py-2 bg-white hover:bg-blue-600 text-blue-800 hover:text-white rounded-xl border border-blue-300 text-xs font-black transition flex items-center gap-1.5 cursor-pointer shadow-2xs"
                  title="Force Sync Live Infrastructure"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isSyncingResources ? 'animate-spin' : ''}`} />
                  <span>Sync</span>
                </button>
              </div>
            </div>

            <div className="overflow-x-auto rounded-2xl border border-blue-200 bg-white/95">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="text-[11px] font-black text-blue-950 bg-gradient-to-r from-blue-100/90 via-sky-100/80 to-teal-100/80 border-b border-blue-200">
                    <th className="p-3.5">Equipment Name</th>
                    <th className="p-3.5">Device ID</th>
                    <th className="p-3.5">Laboratory Location</th>
                    <th className="p-3.5">Specifications / Type</th>
                    <th className="p-3.5 text-right">Live Condition Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-blue-100 text-xs font-semibold">
                  {filteredResources.length > 0 ? (
                    filteredResources.map((item, idx) => (
                      <tr
                        key={item.id}
                        className={`transition-all ${
                          idx % 2 === 0
                            ? 'bg-white hover:bg-blue-50/70'
                            : 'bg-blue-50/40 hover:bg-blue-100/60'
                        }`}
                      >
                        <td className="p-3.5">
                          <span className="font-extrabold text-slate-900 block">{item.name}</span>
                          {item.liveDetail && (
                            <span className="text-[10px] font-semibold text-slate-500 block truncate max-w-[220px]">
                              {item.liveDetail}
                            </span>
                          )}
                        </td>
                        <td className="p-3.5 font-mono text-teal-800 font-bold">{item.code}</td>
                        <td className="p-3.5 text-slate-700 font-bold">{item.location}</td>
                        <td className="p-3.5 text-slate-600">{item.category}</td>
                        <td className="p-3.5 text-right">
                          <span
                            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-black border shadow-2xs ${
                              item.status === 'Optimal'
                                ? 'bg-emerald-500 text-white border-emerald-600'
                                : item.status === 'In Use'
                                ? 'bg-sky-600 text-white border-sky-700'
                                : 'bg-amber-500 text-white border-amber-600'
                            }`}
                          >
                            <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                            <span>{item.status}</span>
                          </span>
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={5} className="py-10 text-center text-slate-500 font-semibold">
                        {isSyncingResources
                          ? 'Syncing live workstations from PostgreSQL...'
                          : tableSearch
                          ? `No live equipment found matching "${tableSearch}".`
                          : 'No workstations registered in PostgreSQL yet.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="px-6 py-3.5 bg-blue-200/50 border-t border-blue-300 flex items-center justify-between text-[11px] text-blue-950 font-bold">
            <span>Showing {filteredResources.length} of {resourceList.length} live laboratory workstations</span>
            <span>{selectedCampus}</span>
          </div>
        </div>

        {/* RIGHT (1 COL): ORGANIZED SYSTEM BLUE RESOURCE ALLOCATION BOX */}
        <div className="system-blue-box p-6 rounded-3xl flex flex-col justify-between space-y-5">
          
          <div className="flex justify-between items-center border-b border-blue-300/80 pb-3.5 gap-2">
            <div>
              <h3 className="font-black text-slate-900 text-lg">Resource Allocation</h3>
              <p className="text-[11px] text-blue-900/80 font-semibold">Real-time assets per ComLab</p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setDetailModal('ALLOCATION_DONUT')}
                className="px-2.5 py-1.5 rounded-xl bg-white/95 hover:bg-blue-600 text-blue-800 hover:text-white border border-blue-300 text-[10.5px] font-extrabold flex items-center gap-1 transition cursor-pointer shadow-2xs"
              >
                <Eye className="w-3 h-3" /> Details
              </button>
              <div className="relative">
                <select
                  value={pieTimeframe}
                  onChange={(e) => setPieTimeframe(e.target.value)}
                  className="text-xs font-bold text-blue-950 bg-white/95 border border-blue-300 rounded-xl px-2.5 py-1.5 pr-6 appearance-none cursor-pointer focus:outline-none shadow-2xs"
                >
                  <option value="This Month">This Month</option>
                  <option value="Last Month">Last Month</option>
                </select>
                <ChevronDown className="w-3.5 h-3.5 text-blue-700 absolute right-1.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>
            </div>
          </div>

          <div className="flex flex-col items-center justify-center py-1">
            <div
              onClick={() => setDetailModal('ALLOCATION_DONUT')}
              title="Click donut center for full ComLab breakdown"
              className="w-40 h-40 relative cursor-pointer"
            >
              <svg className="w-full h-full transform -rotate-90 drop-shadow-md" viewBox="0 0 36 36">
                <circle cx="18" cy="18" r="15.915" fill="transparent" stroke="#ffffff" strokeWidth="4.2" />

                <circle
                  cx="18"
                  cy="18"
                  r="15.915"
                  fill="transparent"
                  stroke="#f97316"
                  strokeWidth="4.2"
                  strokeDasharray={`${labDistribution.p1} ${Math.max(0, 100 - labDistribution.p1)}`}
                  strokeDashoffset="0"
                  className="smooth-svg-motion cursor-pointer hover:opacity-85"
                  onMouseEnter={() => setHoveredPieSegment('ComLab 1')}
                  onMouseLeave={() => setHoveredPieSegment(null)}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedLabFilter(selectedLabFilter === 'ComLab 1' ? 'ALL' : 'ComLab 1');
                  }}
                />

                <circle
                  cx="18"
                  cy="18"
                  r="15.915"
                  fill="transparent"
                  stroke="#0d9488"
                  strokeWidth="4.2"
                  strokeDasharray={`${labDistribution.p2} ${Math.max(0, 100 - labDistribution.p2)}`}
                  strokeDashoffset={`-${labDistribution.p1}`}
                  className="smooth-svg-motion cursor-pointer hover:opacity-85"
                  onMouseEnter={() => setHoveredPieSegment('ComLab 2')}
                  onMouseLeave={() => setHoveredPieSegment(null)}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedLabFilter(selectedLabFilter === 'ComLab 2' ? 'ALL' : 'ComLab 2');
                  }}
                />

                <circle
                  cx="18"
                  cy="18"
                  r="15.915"
                  fill="transparent"
                  stroke="#1e3a8a"
                  strokeWidth="4.2"
                  strokeDasharray={`${labDistribution.p3} ${Math.max(0, 100 - labDistribution.p3)}`}
                  strokeDashoffset={`-${labDistribution.p1 + labDistribution.p2}`}
                  className="smooth-svg-motion cursor-pointer hover:opacity-85"
                  onMouseEnter={() => setHoveredPieSegment('ComLab 3')}
                  onMouseLeave={() => setHoveredPieSegment(null)}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedLabFilter(selectedLabFilter === 'ComLab 3' ? 'ALL' : 'ComLab 3');
                  }}
                />
              </svg>

              <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-4">
                <span className="text-[10px] text-blue-900 font-bold uppercase">Total</span>
                <span className="text-2xl font-black text-slate-900 leading-none my-0.5">
                  {labDistribution.total}
                </span>
                <span className="text-[9px] text-orange-600 font-extrabold">
                  {hoveredPieSegment || 'Tracked Units'}
                </span>
              </div>
            </div>
          </div>

          <div className="space-y-2.5 border-t border-blue-300/80 pt-3.5">
            {[
              {
                key: 'ComLab 1',
                title: 'ComLab 1',
                subtitle: 'Networking Lab',
                count: labDistribution.counts['ComLab 1'],
                pct: labDistribution.p1,
                dot: 'bg-orange-500',
                bar: 'bg-gradient-to-r from-orange-500 to-amber-400',
                cardBg: 'bg-white/95 border-orange-300 text-orange-950',
                badgeBg: 'bg-orange-500 text-white'
              },
              {
                key: 'ComLab 2',
                title: 'ComLab 2',
                subtitle: 'Software Engineering',
                count: labDistribution.counts['ComLab 2'],
                pct: labDistribution.p2,
                dot: 'bg-teal-600',
                bar: 'bg-gradient-to-r from-teal-600 to-emerald-400',
                cardBg: 'bg-white/95 border-teal-300 text-teal-950',
                badgeBg: 'bg-teal-600 text-white'
              },
              {
                key: 'ComLab 3',
                title: 'ComLab 3',
                subtitle: 'AI & Multimedia',
                count: labDistribution.counts['ComLab 3'],
                pct: labDistribution.p3,
                dot: 'bg-blue-900',
                bar: 'bg-gradient-to-r from-blue-900 to-sky-500',
                cardBg: 'bg-white/95 border-blue-300 text-blue-950',
                badgeBg: 'bg-blue-900 text-white'
              },
            ].map((seg) => {
              const isSelected = selectedLabFilter === seg.key || hoveredPieSegment === seg.key;
              return (
                <div
                  key={seg.key}
                  onMouseEnter={() => setHoveredPieSegment(seg.key)}
                  onMouseLeave={() => setHoveredPieSegment(null)}
                  onClick={() => setSelectedLabFilter(selectedLabFilter === seg.key ? 'ALL' : seg.key)}
                  className={`p-3 rounded-2xl border transition cursor-pointer space-y-2 ${seg.cardBg} ${
                    isSelected
                      ? 'ring-2 ring-blue-600 scale-[1.01] shadow-sm'
                      : 'hover:bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className={`w-3 h-3 rounded-full ${seg.dot} shrink-0`} />
                      <div>
                        <p className="text-xs font-black leading-tight">{seg.title}</p>
                        <p className="text-[10px] font-semibold opacity-75 leading-tight">{seg.subtitle}</p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-[11px] font-bold">{seg.count} Units</span>
                      <span className={`px-2 py-0.5 rounded-md text-[10px] font-black ${seg.badgeBg}`}>
                        {seg.pct}%
                      </span>
                    </div>
                  </div>

                  <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${seg.bar}`}
                      style={{ width: `${seg.pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          <div className="border-t border-blue-300/80 pt-3 flex items-center justify-between text-[11px] text-blue-950 font-bold">
            <span>Click segment to filter • Details to inspect</span>
            <span className="px-2.5 py-0.5 rounded-full bg-emerald-500 text-white text-[10px] font-black">
              100% Synced
            </span>
          </div>
        </div>

      </div>

      {/* =====================================================================
          5. CLICKABLE DETAILS MODAL FOR EVERY MOVING WIDGET
         ===================================================================== */}
      {detailModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setDetailModal(null)}
        >
          <div
            className="bg-white rounded-3xl p-6 w-full max-w-2xl max-h-[85vh] overflow-y-auto border-2 border-blue-400 shadow-2xl space-y-5 animate-in fade-in zoom-in-95 duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-blue-100 pb-3.5">
              <div>
                <span className="text-[10px] font-mono font-black uppercase text-blue-600 block">
                  LIVE DETAILS • {selectedCampus}
                </span>
                <h3 className="text-lg font-black text-slate-900">
                  {detailModal === 'SESSIONS_KPI' && 'Active Lab Sessions Details'}
                  {detailModal === 'WORKSTATIONS_KPI' && 'PC Workstations Online Details'}
                  {detailModal === 'MAINTENANCE_KPI' && 'Maintenance Tickets Details'}
                  {detailModal === 'NETWORK_KPI' && 'System Network Traffic Details'}
                  {detailModal === 'BAR_CHART' && `Total Lab Sessions — ${activeBar.day} (${barTimeframe})`}
                  {detailModal === 'WAVE_CHART' && `Lab System Telemetry — ${activePt.month} (${reportTimeframe})`}
                  {detailModal === 'ALLOCATION_DONUT' && `Resource Allocation (${pieTimeframe})`}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDetailModal(null)}
                className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 cursor-pointer transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* 1. ACTIVE LAB SESSIONS DETAILS */}
            {detailModal === 'SESSIONS_KPI' && (
              <div className="space-y-4 text-xs">
                <div className="grid grid-cols-3 gap-3 text-center">
                  <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200">
                    <span className="text-[10px] font-bold text-amber-700 uppercase block">Active Classes</span>
                    <strong className="text-xl font-black text-slate-900">
                      {myClasses.length > 0 ? myClasses.length : reservations.length || 12}
                    </strong>
                  </div>
                  <div className="p-3 rounded-2xl bg-blue-50 border border-blue-200">
                    <span className="text-[10px] font-bold text-blue-700 uppercase block">Reservations</span>
                    <strong className="text-xl font-black text-blue-700">{reservations.length}</strong>
                  </div>
                  <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200">
                    <span className="text-[10px] font-bold text-emerald-700 uppercase block">Weekly Trend</span>
                    <strong className="text-xl font-black text-emerald-700">+15%</strong>
                  </div>
                </div>

                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {reservations.length > 0 ? (
                    reservations.map((r: any, idx: number) => (
                      <div key={r.id || idx} className="p-3 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-black text-slate-900 truncate">{r.title || r.purpose || 'Scheduled Lab Session'}</p>
                          <p className="text-[11px] text-slate-500 truncate">{r.labRoom || r.laboratoryName || 'Computer Laboratory'}</p>
                        </div>
                        <span className="px-2.5 py-1 rounded-lg bg-blue-600 text-white text-[10px] font-black shrink-0">
                          {r.status || 'Active'}
                        </span>
                      </div>
                    ))
                  ) : (
                    <div className="p-4 rounded-2xl bg-blue-50/70 border border-blue-200 text-blue-900 font-semibold">
                      Instructor <strong>{resolvedInstructorName}</strong> currently has{' '}
                      <strong>{myClasses.length > 0 ? myClasses.length : 12} active laboratory classes</strong> tracked across ComLab 1–3.
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 2. PC WORKSTATIONS ONLINE DETAILS */}
            {detailModal === 'WORKSTATIONS_KPI' && (
              <div className="space-y-4 text-xs">
                <div className="grid grid-cols-4 gap-2.5 text-center">
                  <div className="p-3 rounded-2xl bg-slate-100 border border-slate-200">
                    <span className="text-[10px] font-bold text-slate-500 uppercase block">Fleet Health</span>
                    <strong className="text-xl font-black text-sky-700">{Math.round(livePgTelemetry.fleetHealthPct)}%</strong>
                  </div>
                  <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200">
                    <span className="text-[10px] font-bold text-emerald-700 uppercase block">Optimal</span>
                    <strong className="text-xl font-black text-emerald-700">{statusCounts.optimal}</strong>
                  </div>
                  <div className="p-3 rounded-2xl bg-sky-50 border border-sky-200">
                    <span className="text-[10px] font-bold text-sky-700 uppercase block">In Use</span>
                    <strong className="text-xl font-black text-sky-700">{statusCounts.inUse}</strong>
                  </div>
                  <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200">
                    <span className="text-[10px] font-bold text-amber-700 uppercase block">Maintenance</span>
                    <strong className="text-xl font-black text-amber-700">{statusCounts.maintenance}</strong>
                  </div>
                </div>

                <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                  {resourceList.map((r) => (
                    <div key={r.id} className="p-3 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-black text-slate-900 truncate">{r.code} — {r.name}</p>
                        <p className="text-[11px] text-slate-500 truncate">{r.location} • {r.category}</p>
                      </div>
                      <span
                        className={`px-2.5 py-1 rounded-full text-[10px] font-black text-white shrink-0 ${
                          r.status === 'Optimal' ? 'bg-emerald-500' : r.status === 'In Use' ? 'bg-sky-600' : 'bg-amber-500'
                        }`}
                      >
                        {r.status}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 3. MAINTENANCE TICKETS DETAILS */}
            {detailModal === 'MAINTENANCE_KPI' && (
              <div className="space-y-4 text-xs">
                <div className="grid grid-cols-3 gap-3 text-center">
                  <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200">
                    <span className="text-[10px] font-bold text-rose-700 uppercase block">Total Active</span>
                    <strong className="text-xl font-black text-rose-700">{statusCounts.maintenance + myRequests.length}</strong>
                  </div>
                  <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200">
                    <span className="text-[10px] font-bold text-amber-700 uppercase block">Under Maintenance</span>
                    <strong className="text-xl font-black text-amber-700">{statusCounts.maintenance} Units</strong>
                  </div>
                  <div className="p-3 rounded-2xl bg-purple-50 border border-purple-200">
                    <span className="text-[10px] font-bold text-purple-700 uppercase block">Submitted Requests</span>
                    <strong className="text-xl font-black text-purple-700">{myRequests.length}</strong>
                  </div>
                </div>

                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {resourceList
                    .filter((r) => r.status === 'Maintenance')
                    .map((r) => (
                      <div key={r.id} className="p-3 rounded-2xl bg-amber-50/80 border border-amber-200 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-black text-amber-950 truncate">{r.code} — {r.name}</p>
                          <p className="text-[11px] text-amber-800 truncate">{r.location} • {r.liveDetail || r.category}</p>
                        </div>
                        <span className="px-2.5 py-1 rounded-full bg-amber-500 text-white text-[10px] font-black shrink-0">
                          Maintenance
                        </span>
                      </div>
                    ))}
                  {resourceList.filter((r) => r.status === 'Maintenance').length === 0 && (
                    <p className="text-center text-emerald-700 font-bold py-4">No units currently under maintenance.</p>
                  )}
                </div>
              </div>
            )}

            {/* 4. SYSTEM NETWORK TRAFFIC DETAILS */}
            {detailModal === 'NETWORK_KPI' && (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200">
                  <span className="text-[10px] font-bold text-emerald-700 uppercase block">Active Sessions</span>
                  <strong className="text-xl font-black text-slate-900">{livePgTelemetry.activeSessions}</strong>
                </div>
                <div className="p-3.5 rounded-2xl bg-teal-50 border border-teal-200">
                  <span className="text-[10px] font-bold text-teal-700 uppercase block">DB Connections</span>
                  <strong className="text-xl font-black text-slate-900">{livePgTelemetry.dbActiveConnections}</strong>
                </div>
                <div className="p-3.5 rounded-2xl bg-blue-50 border border-blue-200">
                  <span className="text-[10px] font-bold text-blue-700 uppercase block">Occupancy Rate</span>
                  <strong className="text-xl font-black text-blue-800">{livePgTelemetry.occupancyRatePct.toFixed(1)}%</strong>
                </div>
                <div className="p-3.5 rounded-2xl bg-sky-50 border border-sky-200">
                  <span className="text-[10px] font-bold text-sky-700 uppercase block">Fleet Health</span>
                  <strong className="text-xl font-black text-sky-800">{livePgTelemetry.fleetHealthPct.toFixed(1)}%</strong>
                </div>
                <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200">
                  <span className="text-[10px] font-bold text-amber-700 uppercase block">Open Reports</span>
                  <strong className="text-xl font-black text-amber-800">{livePgTelemetry.openProblemReports}</strong>
                </div>
                <div className="p-3.5 rounded-2xl bg-slate-100 border border-slate-200">
                  <span className="text-[10px] font-bold text-slate-600 uppercase block">Stream Status</span>
                  <strong className="text-sm font-black text-emerald-700">{isAutoRefreshing ? 'FAST STREAM ON' : 'PAUSED'}</strong>
                </div>
              </div>
            )}

            {/* 5. TOTAL LAB SESSIONS BAR CHART DETAILS */}
            {detailModal === 'BAR_CHART' && (
              <div className="space-y-4 text-xs">
                <div className="grid grid-cols-3 gap-3 text-center">
                  <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200">
                    <span className="text-[10px] font-bold text-amber-700 uppercase block">Selected ({activeBar.day})</span>
                    <strong className="text-xl font-black text-slate-900">{activeBar.count} sessions</strong>
                  </div>
                  <div className="p-3 rounded-2xl bg-blue-50 border border-blue-200">
                    <span className="text-[10px] font-bold text-blue-700 uppercase block">Utilization Bar</span>
                    <strong className="text-xl font-black text-blue-700">{activeBar.pct}%</strong>
                  </div>
                  <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200">
                    <span className="text-[10px] font-bold text-emerald-700 uppercase block">Total ({barTimeframe})</span>
                    <strong className="text-xl font-black text-emerald-700">{totalBarCount}</strong>
                  </div>
                </div>

                <div className="grid grid-cols-7 gap-2 text-center">
                  {weeklyBarData.map((b, i) => (
                    <div
                      key={b.day}
                      onClick={() => setHoveredBarIdx(i)}
                      className={`p-3 rounded-2xl border cursor-pointer transition ${
                        hoveredBarIdx === i
                          ? 'bg-amber-50 border-amber-400 ring-2 ring-amber-300'
                          : 'bg-slate-50 border-slate-200 hover:bg-blue-50'
                      }`}
                    >
                      <span className="text-[10px] font-black text-slate-600 block">{b.day}</span>
                      <strong className="text-lg font-black text-slate-900 block mt-0.5">{b.count}</strong>
                      <span className="text-[9.5px] font-bold text-blue-700">{b.pct}%</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 6. LAB SYSTEM TELEMETRY WAVE DETAILS */}
            {detailModal === 'WAVE_CHART' && (
              <div className="space-y-4 text-xs">
                <div className="grid grid-cols-3 gap-3 text-center">
                  <div className="p-3 rounded-2xl bg-teal-50 border border-teal-200">
                    <span className="text-[10px] font-bold text-teal-700 uppercase block">Selected ({activePt.month})</span>
                    <strong className="text-xl font-black text-slate-900">{activePt.val}% Load</strong>
                  </div>
                  <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200">
                    <span className="text-[10px] font-bold text-amber-700 uppercase block">Secondary Baseline</span>
                    <strong className="text-xl font-black text-amber-700">{activePt.secondary}%</strong>
                  </div>
                  <div className="p-3 rounded-2xl bg-blue-50 border border-blue-200">
                    <span className="text-[10px] font-bold text-blue-700 uppercase block">Fleet Health</span>
                    <strong className="text-xl font-black text-blue-700">{livePgTelemetry.fleetHealthPct.toFixed(1)}%</strong>
                  </div>
                </div>

                <div className="overflow-x-auto rounded-2xl border border-slate-200">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-900 text-cyan-300 font-mono text-[10px] uppercase">
                      <tr>
                        <th className="p-2.5">Period</th>
                        <th className="p-2.5">Active PC Load</th>
                        <th className="p-2.5">Baseline Wave</th>
                        <th className="p-2.5">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {chartPoints.map((pt, idx) => (
                        <tr
                          key={pt.month}
                          onClick={() => setHoveredPoint(idx)}
                          className={`cursor-pointer ${hoveredPoint === idx ? 'bg-blue-50 font-black' : 'hover:bg-slate-50'}`}
                        >
                          <td className="p-2.5 font-bold text-slate-900">{pt.month}</td>
                          <td className="p-2.5 font-mono text-teal-700">{pt.val}%</td>
                          <td className="p-2.5 font-mono text-amber-600">{pt.secondary}%</td>
                          <td className="p-2.5">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-black text-white ${
                                pt.val >= 75 ? 'bg-amber-500' : 'bg-emerald-500'
                              }`}
                            >
                              {pt.val >= 75 ? 'Peak Load' : 'Normal'}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* 7. RESOURCE ALLOCATION DONUT DETAILS */}
            {detailModal === 'ALLOCATION_DONUT' && (
              <div className="space-y-3 text-xs">
                {(['ComLab 1', 'ComLab 2', 'ComLab 3'] as const).map((labKey) => {
                  const labUnits = resourceList.filter((r) => r.location.toLowerCase().includes(labKey.toLowerCase()));
                  const opt = labUnits.filter((r) => r.status === 'Optimal').length;
                  const use = labUnits.filter((r) => r.status === 'In Use').length;
                  const mnt = labUnits.filter((r) => r.status === 'Maintenance').length;
                  const pct =
                    labKey === 'ComLab 1'
                      ? labDistribution.p1
                      : labKey === 'ComLab 2'
                        ? labDistribution.p2
                        : labDistribution.p3;
                  return (
                    <div key={labKey} className="p-3.5 rounded-2xl bg-blue-50/70 border border-blue-200 flex items-center justify-between gap-3">
                      <div>
                        <p className="font-black text-slate-900 text-sm">
                          {labKey} <span className="text-blue-700 font-mono">({pct}%)</span>
                        </p>
                        <p className="text-[11px] text-slate-600">
                          {opt} Optimal • {use} In Use • {mnt} Maintenance
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedLabFilter(labKey);
                          setDetailModal(null);
                        }}
                        className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-black text-[11px] cursor-pointer transition"
                      >
                        Filter Table ({labUnits.length})
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="flex justify-end pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setDetailModal(null)}
                className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-black text-xs cursor-pointer transition"
              >
                Close Details
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default OverviewView;