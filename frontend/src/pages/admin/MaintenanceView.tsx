import apiClient from '@/lib/api-client';
import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import {
  Wrench, Calendar, CheckCircle2, Plus,
  Download, RefreshCw, X, Search, Check, Trash2,
  ChevronLeft, ChevronRight, Edit3, Eye, Sparkles, Monitor,
  User, Printer, QrCode, ShieldAlert, Bell,
  ShieldCheck, PowerOff, XCircle, Server,
  Lock, Unlock
} from 'lucide-react';
import { useRealtime } from '@/hooks/useRealtime';

export type AvailabilityState = 'Available' | 'In Use' | 'Maintenance' | 'Offline';
export type ReservationStatus =
  | 'Pending'
  | 'Approved'
  | 'In Progress'
  | 'Rejected'
  | 'Under Maintenance';

export interface Workstation {
  id: string;
  dbId?: string;
  laboratoryId?: string;
  lab: string;
  status: 'OPERATIONAL' | 'UNDER_MAINTENANCE' | 'OUT_OF_ORDER';
  availabilityStatus?: AvailabilityState;
  cpu: string;
  ram: string;
  storage: string;
  ping: string;
  activeUser: string;
  adminNote?: string;
  ip: string;
  temp: string;
  cpuLoad?: number;
  tempC?: number;
  power: string;
  score: string;
  scheduleDay?: string;
  scheduleTime?: string;
}

export interface DeskScheduleSlot {
  id: string;
  pcId: string;
  lab?: string;
  user: string;
  purpose?: string;
  day: string;
  dateString?: string;
  time?: string;
  status: 'Approved' | 'Pending' | 'Rejected' | 'In Progress';
}

export interface SharedReservationItem {
  id: string;
  dbId?: string;
  laboratoryId?: string;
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
}

export interface MaintenanceTask {
  id: string;
  dbId?: string;
  laboratoryId?: string;
  title: string;
  lab: string;
  pcRange: string;
  category: 'PREVENTIVE' | 'SOFTWARE' | 'HARDWARE' | 'CLEANING' | 'INSPECTION';
  scheduledDate: string;
  status: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED';
  color: string;
  notes?: string;
}

interface MaintenanceViewProps {
  campusName?: string;
  selectedCampus?: string;
  campusInfo?: any;
  workstations?: Workstation[];
  setWorkstations?: React.Dispatch<React.SetStateAction<Workstation[]>>;
  selectedAssetCard?: Workstation | null;
  setSelectedAssetCard?: (pc: Workstation) => void;
  deskSchedules?: DeskScheduleSlot[];
  searchQuery?: string;
  setSearchQuery?: (q: string) => void;
  setIsAddAssetOpen?: (open: boolean) => void;
  setIsQrModalOpen?: (open: boolean) => void;
  onDrilldown?: (info: string) => void;
  onTriggerNotification?: (msg: string) => void;
  triggerNotification?: (msg: string) => void;
}

type MaintenanceScopeMode = 'ALL_LAB' | 'SPECIFIC_PCS' | 'CUSTOM_RANGE';

const SHARED_RESERVATIONS_KEY = 'labtrack_reservations_shared_v4';
const DELETED_RES_IDS_KEY = 'labtrack_deleted_reservation_ids_v1';
const DELETED_MAINT_IDS_KEY = 'labtrack_deleted_maint_ids_v1';
const CROSS_NOTIF_KEY = 'labtrack_cross_notifications_v1';
const REALTIME_CHANNEL_NAME = 'labtrack_realtime_bus';
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMPTY_GUID = '00000000-0000-0000-0000-000000000000';
const ALL_LABS_VALUE = 'ALL_LABS';

const getDeletedMaintIds = (): Set<string> => {
  try {
    const saved = JSON.parse(localStorage.getItem(DELETED_MAINT_IDS_KEY) || '[]');
    return new Set(Array.isArray(saved) ? saved.map((x: any) => String(x).toLowerCase()) : []);
  } catch {
    return new Set();
  }
};

const markMaintIdDeleted = (...ids: Array<string | undefined | null>) => {
  try {
    const set = getDeletedMaintIds();
    ids.forEach((id) => {
      const s = String(id || '').trim().toLowerCase();
      if (s) set.add(s);
    });
    localStorage.setItem(DELETED_MAINT_IDS_KEY, JSON.stringify(Array.from(set).slice(-300)));
  } catch {}
};

const getDeletedReservationIds = (): Set<string> => {
  try {
    const saved = JSON.parse(localStorage.getItem(DELETED_RES_IDS_KEY) || '[]');
    return new Set(Array.isArray(saved) ? saved.map((x: any) => String(x).toLowerCase()) : []);
  } catch {
    return new Set();
  }
};

const markReservationIdDeleted = (...ids: Array<string | undefined | null>) => {
  try {
    const set = getDeletedReservationIds();
    ids.forEach((id) => {
      const s = String(id || '').trim().toLowerCase();
      if (s) set.add(s);
    });
    localStorage.setItem(DELETED_RES_IDS_KEY, JSON.stringify(Array.from(set).slice(-300)));
  } catch {}
};

const isValidGuid = (val: unknown): boolean => {
  const s = String(val || '').trim().toLowerCase();
  return Boolean(s && UUID_REGEX.test(s) && s !== EMPTY_GUID);
};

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

const getDayNameFromIso = (isoDate: string): string => {
  const parts = (isoDate || '').split('-').map(Number);
  if (parts.length !== 3 || !parts[0]) return 'Mon';
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return DAY_NAMES[d.getDay()] || 'Mon';
};

const getCategoryBadgeColor = (cat: string): string => {
  const c = (cat || '').toUpperCase();
  if (c === 'HARDWARE') return 'bg-amber-500';
  if (c === 'CLEANING') return 'bg-emerald-500';
  if (c === 'INSPECTION') return 'bg-purple-500';
  if (c === 'SOFTWARE') return 'bg-cyan-500';
  return 'bg-blue-600';
};

const parsePcNumber = (val: string): number | null => {
  const m = String(val || '').match(/\d+/);
  return m ? parseInt(m[0], 10) : null;
};

const incrementPcTag = (baseTag: string, offset: number): string => {
  const clean = baseTag.trim().toUpperCase();
  const match = clean.match(/^(.*?)(\d+)$/);
  if (match) {
    const prefix = match[1] || 'PC-';
    const digits = match[2];
    const nextNum = parseInt(digits, 10) + offset;
    return `${prefix}${String(nextNum).padStart(digits.length, '0')}`;
  }
  return `PC-${String(offset + 1).padStart(3, '0')}`;
};

const incrementIpAddress = (baseIp: string, offset: number): string | null => {
  const clean = baseIp.trim();
  if (!clean) return null;
  if (offset === 0) return clean;
  const match = clean.match(/^(\d+\.\d+\.\d+\.)(\d+)$/);
  if (match) {
    const octet = Math.min(254, parseInt(match[2], 10) + offset);
    return `${match[1]}${octet}`;
  }
  return clean;
};

const labsMatch = (labA: string, labB: string): boolean => {
  const a = String(labA || '').split('(')[0].trim().toLowerCase();
  const b = String(labB || '').split('(')[0].trim().toLowerCase();
  if (!a || !b || a === 'all' || b === 'all' || a === 'all labs' || b === 'all labs') {
    return true;
  }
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

const formatDisplayTime = (raw: unknown): string => {
  const str = String(raw || '').trim();
  if (!str) return '';
  if (/^\d{1,2}:\d{2}(\s*[AP]M)?$/i.test(str)) return str;
  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
  }
  return str;
};

const normalizeReservationStatus = (raw: unknown): ReservationStatus => {
  const s = String(raw || 'Pending').trim().toLowerCase();
  if (s.includes('maint')) return 'Under Maintenance';
  if (s.includes('approv') || s.includes('confirm')) return 'Approved';
  if (s.includes('prog') || s.includes('active')) return 'In Progress';
  if (s.includes('rej') || s.includes('cancel') || s.includes('declin')) return 'Rejected';
  return 'Pending';
};

const broadcastRealtimeEvent = (type: string, payload?: any) => {
  const msg = {
    type,
    ...(payload && typeof payload === 'object' ? payload : {}),
    payload,
    _localSource: 'admin_maintenance_view',
    ts: Date.now()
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

const resolveAvailabilityState = (pc: Partial<Workstation>): AvailabilityState => {
  if (pc.availabilityStatus) return pc.availabilityStatus;
  if (pc.status === 'UNDER_MAINTENANCE') return 'Maintenance';
  if (pc.status === 'OUT_OF_ORDER') return 'Offline';
  const userStr = (pc.activeUser || '').toLowerCase();
  if (
    userStr &&
    !userStr.includes('available') &&
    !userStr.includes('ready') &&
    !userStr.includes('none') &&
    !userStr.includes('idle')
  ) {
    return 'In Use';
  }
  return 'Available';
};

const mapAvailabilityToAdminStatus = (avail: AvailabilityState): Workstation['status'] => {
  if (avail === 'Maintenance') return 'UNDER_MAINTENANCE';
  if (avail === 'Offline') return 'OUT_OF_ORDER';
  return 'OPERATIONAL';
};

export const MaintenanceView: React.FC<MaintenanceViewProps> = ({
  campusName,
  selectedCampus,
  workstations: propWorkstations = [],
  setWorkstations: propSetWorkstations,
  onTriggerNotification,
  triggerNotification
}) => {
  const activeCampus = selectedCampus || campusName || '';
  const [liveToast, setLiveToast] = useState<string | null>(null);
  const [incomingAlertBanner, setIncomingAlertBanner] = useState<string | null>(null);

  const notify = useCallback(
    (msg: string) => {
      setLiveToast(msg);
      setTimeout(() => setLiveToast(null), 3800);
      if (onTriggerNotification) onTriggerNotification(msg);
      else if (triggerNotification) triggerNotification(msg);
    },
    [onTriggerNotification, triggerNotification]
  );

  // Calendar States
  const [activeMonthDate, setActiveMonthDate] = useState<Date>(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [selectedDate, setSelectedDate] = useState<string>(() => getTodayIsoDate());

  // Filters & Tabs (PC Rigs & Workstation Table removed — focused on Maintenance & Instructor Requests)
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [resFilterStatus, setResFilterStatus] = useState<'ALL' | ReservationStatus>('ALL');
  const [activeBottomTab, setActiveBottomTab] = useState<'MAINTENANCE' | 'REQUESTS'>('MAINTENANCE');

  // 100% Real PostgreSQL + Shared Sync States
  const [apiLabs, setApiLabs] = useState<any[]>([]);
  const [localWorkstations, setLocalWorkstations] = useState<Workstation[]>(
    propWorkstations && propWorkstations.length > 0 ? propWorkstations : []
  );
  const [instructorReservations, setInstructorReservations] = useState<SharedReservationItem[]>(() => {
    try {
      const deleted = getDeletedReservationIds();
      const raw = JSON.parse(localStorage.getItem(SHARED_RESERVATIONS_KEY) || '[]');
      if (Array.isArray(raw)) {
        return raw
          .filter(
            (r: any) =>
              r &&
              !deleted.has(String(r.id || '').toLowerCase()) &&
              (!r.dbId || !deleted.has(String(r.dbId).toLowerCase()))
          )
          .map((r: any) => ({
            ...r,
            date: toLocalIsoDate(r.date || r.startTime || r.startTimeUtc),
            startTime: formatDisplayTime(r.startTime || r.startTimeUtc) || '08:00 AM',
            endTime: formatDisplayTime(r.endTime || r.endTimeUtc) || '10:00 AM',
            status: normalizeReservationStatus(r.status)
          }));
      }
    } catch {}
    return [];
  });
  const [tasks, setTasks] = useState<MaintenanceTask[]>([]);
  const [isLoadingData, setIsLoadingData] = useState(false);

  const fetchSeqRef = useRef<number>(0);
  const isFetchingRef = useRef<boolean>(false);
  const pendingRefetchRef = useRef<boolean>(false);

  const updateWorkstationsList = useCallback(
    (updater: Workstation[] | ((prev: Workstation[]) => Workstation[]), emit = true) => {
      setLocalWorkstations((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        if (propSetWorkstations) queueMicrotask(() => propSetWorkstations(next));
        if (emit) broadcastRealtimeEvent('WORKSTATIONS_UPDATED', { count: next.length });
        return next;
      });
    },
    [propSetWorkstations]
  );

  const saveSharedReservations = useCallback((nextList: SharedReservationItem[]) => {
    try {
      localStorage.setItem(SHARED_RESERVATIONS_KEY, JSON.stringify(nextList));
      localStorage.setItem('labtrack_reservations_v3', JSON.stringify(nextList));
    } catch {}
  }, []);

  // Modals
  const [inspectingRequest, setInspectingRequest] = useState<SharedReservationItem | null>(null);
  const [decisionNote, setDecisionNote] = useState<string>('');
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<MaintenanceTask | null>(null);
  const [inspectingTask, setInspectingTask] = useState<MaintenanceTask | null>(null);
  const [deletingTask, setDeletingTask] = useState<MaintenanceTask | null>(null);
  const [deletingReservationId, setDeletingReservationId] = useState<string | null>(null);

  const [isRegisterAssetModalOpen, setIsRegisterAssetModalOpen] = useState(false);
  const [isQrModalOpenLocal, setIsQrModalOpenLocal] = useState(false);

  // Form States: New Maintenance Task
  const [newTask, setNewTask] = useState<{
    title: string;
    lab: string;
    category: MaintenanceTask['category'];
    scheduledDate: string;
    notes: string;
  }>({
    title: '',
    lab: '',
    category: 'PREVENTIVE',
    scheduledDate: getTodayIsoDate(),
    notes: ''
  });
  const [newTaskScope, setNewTaskScope] = useState<MaintenanceScopeMode>('ALL_LAB');
  const [newTaskSelectedPcs, setNewTaskSelectedPcs] = useState<string[]>([]);
  const [newTaskCustomRange, setNewTaskCustomRange] = useState<string>('');

  // Form States: Register New Workstation (Auto-Tag per Lab + Dual Single/Multi + All Labs)
  const [newAssetCode, setNewAssetCode] = useState('');
  const [newAssetLab, setNewAssetLab] = useState('');
  const [newAssetCount, setNewAssetCount] = useState<number>(1);
  const [newAssetAvailability, setNewAssetAvailability] = useState<AvailabilityState>('Available');
  const [newAssetCpu, setNewAssetCpu] = useState('');
  const [newAssetRam, setNewAssetRam] = useState('');
  const [newAssetStorage, setNewAssetStorage] = useState('');
  const [newAssetIp, setNewAssetIp] = useState('');
  const [isRegisteringAsset, setIsRegisteringAsset] = useState(false);

  // Dynamic Labs derived strictly from PostgreSQL /api/v1/laboratories + workstations
  const dynamicLabNames = useMemo(() => {
    const map = new Map<string, string>();
    apiLabs.forEach((l: any) => {
      const name = String(l?.labName || l?.name || l?.roomNumber || '').trim();
      const room = String(l?.roomNumber || '').trim().toUpperCase();
      if (!name) return;
      const full = room && !name.toLowerCase().includes(room.toLowerCase()) ? `${name} (${room})` : name;
      const short = full.split('(')[0].trim().toLowerCase();
      if (!map.has(short)) map.set(short, full);
    });
    localWorkstations.forEach((w) => {
      const full = w.lab.trim();
      const short = full.split('(')[0].trim().toLowerCase();
      if (short && !map.has(short)) map.set(short, full);
    });
    return Array.from(map.values());
  }, [apiLabs, localWorkstations]);

  const resolveLabGuid = useCallback(
    (labName: string, fallbackGuid?: string): string | undefined => {
      if (isValidGuid(fallbackGuid)) return String(fallbackGuid);
      const matched = apiLabs.find((l: any) => {
        const name = String(l?.labName || l?.name || '').trim();
        const room = String(l?.roomNumber || '').trim();
        const combined = room ? `${name} (${room})` : name;
        return labsMatch(combined, labName) || labsMatch(name, labName) || labsMatch(room, labName);
      });
      if (matched?.id && isValidGuid(matched.id)) return String(matched.id);
      if (apiLabs[0]?.id && isValidGuid(apiLabs[0].id)) return String(apiLabs[0].id);
      return undefined;
    },
    [apiLabs]
  );

  // Get exact PC count & next automatic Workstation Tag for any chosen lab
  const getLabPcInfo = useCallback(
    (labName: string) => {
      const matchedApiLab = apiLabs.find((l: any) => {
        const name = String(l?.labName || l?.name || '').trim();
        const room = String(l?.roomNumber || '').trim();
        const combined = room ? `${name} (${room})` : name;
        return labsMatch(combined, labName) || labsMatch(name, labName) || labsMatch(room, labName);
      });

      const labPcs = localWorkstations.filter((w) => {
        if (matchedApiLab?.id && w.laboratoryId && String(matchedApiLab.id).toLowerCase() === w.laboratoryId.toLowerCase()) {
          return true;
        }
        return labsMatch(w.lab, labName);
      });

      let maxNum = 0;
      let prefix = 'PC-';
      let padLen = 3;

      labPcs.forEach((w) => {
        const m = String(w.id || '').trim().toUpperCase().match(/^(.*?)(\d+)$/);
        if (m) {
          const n = parseInt(m[2], 10);
          if (n >= maxNum) {
            maxNum = n;
            prefix = m[1] || 'PC-';
            padLen = Math.max(3, m[2].length);
          }
        }
      });

      const nextNum = Math.max(labPcs.length, maxNum) + 1;
      const nextCode = `${prefix}${String(nextNum).padStart(padLen, '0')}`;
      return { count: labPcs.length, nextCode };
    },
    [apiLabs, localWorkstations]
  );

  const handleAssignedLabChange = useCallback(
    (selectedLab: string) => {
      setNewAssetLab(selectedLab);
      if (!selectedLab || selectedLab === ALL_LABS_VALUE) {
        setNewAssetCode('AUTO (Per Lab)');
        return;
      }
      const info = getLabPcInfo(selectedLab);
      setNewAssetCode(info.nextCode);
    },
    [getLabPcInfo]
  );

  useEffect(() => {
    if (dynamicLabNames.length > 0) {
      setNewTask((prev) => (prev.lab ? prev : { ...prev, lab: dynamicLabNames[0] }));
      setNewAssetLab((prev) => prev || dynamicLabNames[0]);
    }
  }, [dynamicLabNames]);

  const pcsForNewTaskLab = useMemo(() => {
    if (!newTask.lab || newTask.lab.toLowerCase() === 'all labs') return localWorkstations;
    return localWorkstations.filter((w) => labsMatch(w.lab, newTask.lab));
  }, [localWorkstations, newTask.lab]);

  const computedNewTaskPcRange = useMemo(() => {
    if (newTaskScope === 'ALL_LAB') return 'ALL';
    if (newTaskScope === 'SPECIFIC_PCS') {
      return newTaskSelectedPcs.length > 0 ? newTaskSelectedPcs.join(', ') : '';
    }
    return newTaskCustomRange.trim();
  }, [newTaskScope, newTaskSelectedPcs, newTaskCustomRange]);

  const previewAffectedPcs = useMemo(() => {
    if (!newTask.lab || !computedNewTaskPcRange) return [];
    return localWorkstations.filter((w) =>
      doesPcMatchMaintenanceTask(w.id, w.lab, computedNewTaskPcRange, newTask.lab)
    );
  }, [localWorkstations, newTask.lab, computedNewTaskPcRange]);

  // ============================================================================
  // 100% REAL POSTGRESQL + SHARED RESERVATION SYNCHRONIZATION
  // ============================================================================
  const fetchAllData = useCallback(
    async (showSpin = false) => {
      if (isFetchingRef.current && !showSpin) {
        pendingRefetchRef.current = true;
        return;
      }
      isFetchingRef.current = true;
      const mySeq = ++fetchSeqRef.current;

      try {
        if (showSpin) setIsLoadingData(true);
        const bust = Date.now();

        const [labsRes, wsRes, activeQrRes, mntRes, resvRes] = await Promise.allSettled([
          apiClient.get(`/api/v1/laboratories?pageNumber=1&pageSize=100&_t=${bust}`),
          apiClient.get(`/api/v1/workstations?pageNumber=1&pageSize=200&_t=${bust}`),
          apiClient.get(`/api/v1/pc-usage/active?pageNumber=1&pageSize=200&_t=${bust}`),
          apiClient.get(`/api/v1/maintenance/records?pageNumber=1&pageSize=200&_t=${bust}`),
          apiClient.get(`/api/v1/reservations?pageNumber=1&pageSize=200&_t=${bust}`)
        ]);

        if (mySeq !== fetchSeqRef.current) return;

        const unwrapList = (settled: PromiseSettledResult<any>): any[] => {
          if (settled.status !== 'fulfilled') return [];
          const raw = settled.value;
          const d = raw?.data?.data?.items ?? raw?.data?.data ?? raw?.data?.items ?? raw?.data ?? [];
          return Array.isArray(d) ? d : [];
        };

        const dbLabs = unwrapList(labsRes).filter((l: any) => l && !l.isDeleted && !l.deletedAtUtc);
        const dbWorkstations = unwrapList(wsRes).filter((w: any) => w && !w.isDeleted && !w.deletedAtUtc);
        const activeQrList = unwrapList(activeQrRes).filter((s: any) => s && s.isActive !== false);
        const dbMaint = unwrapList(mntRes).filter((m: any) => m && !m.isDeleted && !m.deletedAtUtc);

        if (labsRes.status === 'fulfilled') setApiLabs(dbLabs);

        const labById = new Map<string, any>();
        const labDisplayById = new Map<string, string>();
        dbLabs.forEach((l: any) => {
          if (!l?.id) return;
          const idKey = String(l.id).toLowerCase();
          labById.set(idKey, l);
          const n = String(l.labName || l.name || l.roomNumber || '').trim();
          const rm = String(l.roomNumber || '').trim().toUpperCase();
          const display = rm && !n.toLowerCase().includes(rm.toLowerCase()) ? `${n} (${rm})` : n;
          if (display) labDisplayById.set(idKey, display);
        });

        const activeQrMap = new Map<string, string>();
        activeQrList.forEach((s: any) => {
          const code = String(s?.workstationCode || s?.workstationName || s?.pcNumber || '')
            .trim()
            .toUpperCase();
          if (code) {
            const stuName = String(s.studentName || s.userName || s.fullName || 'Student').trim();
            const stuId = String(s.studentNumber || s.studentId || '').trim();
            activeQrMap.set(code, stuId && !UUID_REGEX.test(stuId) ? `${stuId} (${stuName})` : stuName);
          }
        });

        // 1. Live Maintenance Tasks from PostgreSQL
        let activeMaintForFleet: MaintenanceTask[] = [];
        if (mntRes.status === 'fulfilled') {
          const deletedMaintIds = getDeletedMaintIds();
          const mappedMaint: MaintenanceTask[] = dbMaint
            .filter((raw: any) => {
              const st = String(raw.status || '').toUpperCase();
              const rawIdLower = String(raw.id || '').trim().toLowerCase();
              if (rawIdLower && deletedMaintIds.has(rawIdLower)) return false;
              return st !== 'DELETED' && st !== 'CANCELLED';
            })
            .map((raw: any, idx: number) => {
              const labGuid = isValidGuid(raw.laboratoryId) ? String(raw.laboratoryId) : undefined;
              const rawLabStr = String(
                raw.laboratoryName ||
                  raw.labName ||
                  (labGuid ? labDisplayById.get(labGuid.toLowerCase()) || '' : '') ||
                  raw.lab ||
                  ''
              ).trim();
              const parts = rawLabStr.includes('|')
                ? rawLabStr.split('|').map((s: string) => s.trim())
                : [rawLabStr, ''];
              const resolvedLab = parts[0] || 'All Labs';
              const resolvedRange = String(
                raw.pcRange || raw.workstationCode || raw.workstationCodes || raw.targetPcs || parts[1] || 'ALL'
              ).trim();
              const cat = String(raw.category || 'PREVENTIVE').toUpperCase() as MaintenanceTask['category'];
              const rawStatus = String(raw.status || 'IN_PROGRESS').toUpperCase();
              const dbIdStr = raw.id ? String(raw.id) : undefined;
              const taskId =
                typeof raw.id === 'string' && raw.id.startsWith('MNT-')
                  ? raw.id
                  : `MNT-${String(raw.id || idx + 1).slice(0, 6).toUpperCase()}`;

              return {
                id: taskId,
                dbId: dbIdStr,
                laboratoryId: labGuid,
                title: String(raw.title || raw.description || 'Scheduled Maintenance').trim(),
                lab: resolvedLab,
                pcRange: resolvedRange,
                category: ['PREVENTIVE', 'SOFTWARE', 'HARDWARE', 'CLEANING', 'INSPECTION'].includes(cat)
                  ? cat
                  : 'PREVENTIVE',
                scheduledDate: raw.scheduledDate
                  ? String(raw.scheduledDate).split('T')[0]
                  : getTodayIsoDate(),
                status:
                  rawStatus === 'COMPLETED'
                    ? 'COMPLETED'
                    : rawStatus === 'IN_PROGRESS'
                    ? 'IN_PROGRESS'
                    : 'PENDING',
                color: getCategoryBadgeColor(cat),
                notes: String(raw.notes || raw.description || '').trim()
              };
            });

          setTasks(mappedMaint);
          activeMaintForFleet = mappedMaint.filter((m) => m.status !== 'COMPLETED');
        }

        // 2. Live Workstations from PostgreSQL
        if (wsRes.status === 'fulfilled') {
          const mappedFleet: Workstation[] = dbWorkstations.map((ws: any, idx: number) => {
            const code = String(
              ws?.workstationCode || ws?.code || ws?.pcNumber || ws?.name || `PC-${String(idx + 1).padStart(3, '0')}`
            )
              .trim()
              .toUpperCase();
            const labGuid = isValidGuid(ws?.laboratoryId) ? String(ws.laboratoryId) : undefined;
            const labName =
              (labGuid ? labDisplayById.get(labGuid.toLowerCase()) || '' : '') ||
              String(ws?.laboratoryName || ws?.labName || ws?.labRoom || 'Unassigned Lab').trim();

            const activeMaintHit = activeMaintForFleet.find((mt) =>
              doesPcMatchMaintenanceTask(code, labName, mt.pcRange, mt.lab)
            );

            const rawSt = String(ws?.availabilityStatus || ws?.status || 'Available').toUpperCase();
            let avail: AvailabilityState = 'Available';
            if (
              rawSt.includes('OFFLINE') ||
              rawSt.includes('OUT_OF_ORDER') ||
              rawSt.includes('FAULT') ||
              rawSt.includes('BROKEN')
            ) {
              avail = 'Offline';
            } else if (
              activeMaintHit ||
              rawSt.includes('MAINT') ||
              rawSt.includes('PROGRESS') ||
              rawSt.includes('REPAIR')
            ) {
              avail = 'Maintenance';
            } else if (
              activeQrMap.has(code) ||
              rawSt.includes('USE') ||
              rawSt.includes('OCCUP') ||
              rawSt.includes('BUSY')
            ) {
              avail = 'In Use';
            }

            const specsStr = String(ws?.specifications || ws?.specs || ws?.osVersion || '').trim();
            const specParts = specsStr ? specsStr.split('/').map((s: string) => s.trim()) : [];
            const cpuText = String(ws?.cpuModel || ws?.cpu || specParts[0] || '').trim();
            const ramText = String(ws?.ramSize || ws?.ram || specParts[1] || '').trim();
            const storageText = String(ws?.storageSize || ws?.storage || specParts.slice(2).join(' / ') || '').trim();
            const tempVal = Number(ws?.tempC ?? ws?.temperature ?? 0);
            const cpuVal = Number(ws?.cpuLoad ?? ws?.cpuUsage ?? 0);

            return {
              id: code,
              dbId: ws?.id ? String(ws.id) : undefined,
              laboratoryId: labGuid,
              lab: labName,
              status: mapAvailabilityToAdminStatus(avail),
              availabilityStatus: avail,
              cpu: cpuText || 'Standard CPU',
              ram: ramText || 'Standard RAM',
              storage: storageText || 'Standard Storage',
              ping: avail === 'Offline' ? 'TIMEOUT' : String(ws?.ping || '1ms'),
              activeUser:
                avail === 'In Use'
                  ? activeQrMap.get(code) || String(ws?.activeUser || ws?.currentUser || 'Active Session')
                  : avail === 'Maintenance'
                  ? activeMaintHit
                    ? `Maint: ${activeMaintHit.title}`
                    : 'Locked (Under Maintenance)'
                  : avail === 'Offline'
                  ? 'Offline / Powered Down'
                  : 'Available / Ready',
              adminNote: activeMaintHit
                ? `Under Maintenance: ${activeMaintHit.title}`
                : `PostgreSQL Live: ${avail}`,
              ip: String(ws?.ipAddress || ws?.ip || '').trim() || 'DHCP',
              temp: tempVal > 0 ? `${tempVal}°C` : '--',
              cpuLoad: cpuVal,
              tempC: tempVal,
              power: avail === 'Offline' ? '0W' : String(ws?.power || '--'),
              score: avail === 'Offline' ? '0%' : avail === 'Maintenance' ? '76%' : '100%'
            };
          });

          setLocalWorkstations(mappedFleet);
          if (propSetWorkstations) queueMicrotask(() => propSetWorkstations(mappedFleet));
        }

        // 3. Live Instructor Reservations (PostgreSQL + Shared Storage Merge)
        const deletedResIds = getDeletedReservationIds();
        const mergedResMap = new Map<string, SharedReservationItem>();
        const dbIdToKey = new Map<string, string>();

        let sharedLocalRes: any[] = [];
        try {
          const parsed = JSON.parse(localStorage.getItem(SHARED_RESERVATIONS_KEY) || '[]');
          if (Array.isArray(parsed)) sharedLocalRes = parsed;
        } catch {}

        sharedLocalRes.forEach((r: any, idx: number) => {
          if (!r) return;
          const idStr = String(r.id || `RES-LOC-${idx + 1}`).trim();
          const dbIdStr = r.dbId ? String(r.dbId).trim() : undefined;
          if (
            deletedResIds.has(idStr.toLowerCase()) ||
            (dbIdStr && deletedResIds.has(dbIdStr.toLowerCase()))
          ) {
            return;
          }
          const item: SharedReservationItem = {
            id: idStr,
            dbId: dbIdStr,
            laboratoryId: r.laboratoryId ? String(r.laboratoryId) : undefined,
            title: String(r.title || 'Lab Reservation').trim(),
            labRoom: String(r.labRoom || r.laboratoryName || 'ComLab 1').trim(),
            reservedBy: String(r.reservedBy || r.instructorName || 'Faculty Instructor').trim(),
            instructorEmail: r.instructorEmail || undefined,
            date: toLocalIsoDate(r.date || r.startTime || r.startTimeUtc),
            startTime: formatDisplayTime(r.startTime || r.startTimeUtc) || '08:00 AM',
            endTime: formatDisplayTime(r.endTime || r.endTimeUtc) || '10:00 AM',
            purpose: String(r.purpose || 'Laboratory Class Session').trim(),
            status: normalizeReservationStatus(r.status),
            pcsReserved: Number(r.pcsReserved) || 6,
            adminNote: r.adminNote ? String(r.adminNote).trim() : undefined,
            createdAtMs: Number(r.createdAtMs) || 0
          };
          mergedResMap.set(idStr.toLowerCase(), item);
          if (dbIdStr) dbIdToKey.set(dbIdStr.toLowerCase(), idStr.toLowerCase());
        });

        if (resvRes.status === 'fulfilled') {
          const rItems = unwrapList(resvRes).filter(
            (r: any) =>
              r &&
              !r.isDeleted &&
              !r.deletedAtUtc &&
              !deletedResIds.has(String(r.id || '').toLowerCase())
          );

          rItems.forEach((r: any, idx: number) => {
            const dbId = r.id ? String(r.id).trim() : undefined;
            const idStr = dbId || `RES-${idx + 1}`;
            const labGuid = isValidGuid(r.laboratoryId || r.labId)
              ? String(r.laboratoryId || r.labId)
              : undefined;
            const resolvedLabRoom =
              String(r.labRoom || r.labName || r.laboratoryName || '').trim() ||
              (labGuid ? labDisplayById.get(labGuid.toLowerCase()) || '' : '') ||
              'ComLab 1';

            const purposeRaw = String(r.purpose || r.description || '');
            const titleGuess =
              String(r.title || '').trim() ||
              (purposeRaw.includes(' - ') ? purposeRaw.split(' - ')[0].trim() : purposeRaw.trim()) ||
              'Laboratory Class Session';

            const startRaw = r.startTime || r.startTimeUtc || r.startDate;
            const endRaw = r.endTime || r.endTimeUtc || r.endDate;
            const dateStr = toLocalIsoDate(r.date || r.reservationDate || startRaw);
            const createdMs = r.createdAtUtc ? new Date(r.createdAtUtc).getTime() : 0;

            const existingKey =
              (dbId && dbIdToKey.get(dbId.toLowerCase())) ||
              (mergedResMap.has(idStr.toLowerCase()) ? idStr.toLowerCase() : null);

            if (existingKey && mergedResMap.has(existingKey)) {
              const existing = mergedResMap.get(existingKey)!;
              mergedResMap.set(existingKey, {
                ...existing,
                dbId: dbId || existing.dbId,
                laboratoryId: labGuid || existing.laboratoryId,
                title: titleGuess || existing.title,
                labRoom: resolvedLabRoom || existing.labRoom,
                reservedBy:
                  String(r.reservedBy || r.requestedByName || r.instructorName || r.userName || '').trim() ||
                  existing.reservedBy,
                date: dateStr || existing.date,
                startTime: formatDisplayTime(startRaw) || existing.startTime,
                endTime: formatDisplayTime(endRaw) || existing.endTime,
                purpose: purposeRaw || existing.purpose,
                status: normalizeReservationStatus(r.status),
                pcsReserved: Number(r.pcsReserved || r.workstationCount || r.seatsRequested) || existing.pcsReserved,
                adminNote:
                  String(r.adminNote || r.remarks || r.notes || '').trim() || existing.adminNote,
                createdAtMs: existing.createdAtMs || (Number.isNaN(createdMs) ? 0 : createdMs)
              });
            } else {
              mergedResMap.set(idStr.toLowerCase(), {
                id: idStr,
                dbId,
                laboratoryId: labGuid,
                title: titleGuess,
                labRoom: resolvedLabRoom,
                reservedBy: String(
                  r.reservedBy || r.requestedByName || r.instructorName || r.userName || 'Faculty Instructor'
                ).trim(),
                instructorEmail: r.instructorEmail || r.email || undefined,
                date: dateStr,
                startTime: formatDisplayTime(startRaw) || '08:00 AM',
                endTime: formatDisplayTime(endRaw) || '10:00 AM',
                purpose: purposeRaw || 'Laboratory Class Session',
                status: normalizeReservationStatus(r.status),
                pcsReserved: Number(r.pcsReserved || r.workstationCount || r.seatsRequested) || 6,
                adminNote: String(r.adminNote || r.remarks || r.notes || '').trim() || undefined,
                createdAtMs: Number.isNaN(createdMs) ? 0 : createdMs
              });
            }
          });
        }

        const finalReservations = Array.from(mergedResMap.values()).sort(
          (a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0)
        );
        setInstructorReservations(finalReservations);
        saveSharedReservations(finalReservations);
      } catch {
      } finally {
        isFetchingRef.current = false;
        if (showSpin) setIsLoadingData(false);
        if (pendingRefetchRef.current) {
          pendingRefetchRef.current = false;
          void fetchAllData(false);
        }
      }
    },
    [propSetWorkstations, saveSharedReservations]
  );

  // Memoized SignalR push callback
  const handleSignalRPush = useCallback(() => {
    void fetchAllData(false);
  }, [fetchAllData]);

  useRealtime(handleSignalRPush);

  // Real-time Cross-Portal Event Bus + Storage + Live Poll
  useEffect(() => {
    void fetchAllData(false);

    let channel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel(REALTIME_CHANNEL_NAME);
        channel.onmessage = (evt) => {
          if (evt?.data?._localSource === 'admin_maintenance_view') return;
          const msgType = String(evt?.data?.type || '').toUpperCase();
          if (
            msgType.includes('RESERVATION') ||
            msgType.includes('WORKSTATION') ||
            msgType.includes('MAINT') ||
            msgType.includes('LAB') ||
            msgType.includes('SESSION')
          ) {
            void fetchAllData(false);
          } else if (msgType === 'NOTIFICATION_PUSH') {
            const p = evt?.data?.payload || evt?.data;
            if (p?.targetRole === 'ADMIN') {
              setIncomingAlertBanner(`${p.title || 'New Alert'} — ${p.message || ''}`);
              void fetchAllData(false);
            }
          }
        };
      }
    } catch {}

    const onRealtime = (e: any) => {
      if (e?.detail?._localSource === 'admin_maintenance_view') return;
      void fetchAllData(false);
    };
    const onStorage = (e: StorageEvent) => {
      if (
        !e.key ||
        e.key === SHARED_RESERVATIONS_KEY ||
        e.key === DELETED_RES_IDS_KEY ||
        e.key === DELETED_MAINT_IDS_KEY ||
        e.key === CROSS_NOTIF_KEY
      ) {
        void fetchAllData(false);
      }
    };
    const onVisibility = () => {
      if (!document.hidden) void fetchAllData(false);
    };
    const onFocus = () => void fetchAllData(false);

    window.addEventListener('labtrack:realtime-sync', onRealtime);
    window.addEventListener('storage', onStorage);
    window.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);

    const poll = setInterval(() => {
      if (!document.hidden) void fetchAllData(false);
    }, 3500);

    return () => {
      if (channel) channel.close();
      window.removeEventListener('labtrack:realtime-sync', onRealtime);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
      clearInterval(poll);
    };
  }, [fetchAllData]);

  // Computed Stats
  const wsSummary = useMemo(() => {
    const total = localWorkstations.length;
    const available = localWorkstations.filter((w) => resolveAvailabilityState(w) === 'Available').length;
    const inUse = localWorkstations.filter((w) => resolveAvailabilityState(w) === 'In Use').length;
    const maintenance = localWorkstations.filter((w) => resolveAvailabilityState(w) === 'Maintenance').length;
    const offline = localWorkstations.filter((w) => resolveAvailabilityState(w) === 'Offline').length;
    return { total, available, inUse, maintenance, offline };
  }, [localWorkstations]);

  const pendingReservationCount = useMemo(
    () => instructorReservations.filter((r) => r.status === 'Pending').length,
    [instructorReservations]
  );

  const completedCount = useMemo(() => tasks.filter((t) => t.status === 'COMPLETED').length, [tasks]);
  const activeTaskCount = useMemo(() => tasks.filter((t) => t.status !== 'COMPLETED').length, [tasks]);

  // Live Per-Lab Readiness Cards
  const labReadinessCards = useMemo(() => {
    const entries: Array<{
      id: string;
      shortName: string;
      roomCode: string;
      labStatus: string;
      capacity: number;
      registered: number;
      available: number;
      inUse: number;
      maintenance: number;
      offline: number;
      activeMaintTasks: number;
      selectedDateBookings: number;
    }> = [];

    const seen = new Set<string>();

    apiLabs.forEach((lab: any, idx: number) => {
      const shortName = String(lab?.labName || lab?.name || lab?.roomNumber || `Lab ${idx + 1}`).trim();
      const roomCode = String(lab?.roomNumber || shortName).trim().toUpperCase();
      const key = shortName.toLowerCase();
      seen.add(key);

      const labPcs = localWorkstations.filter((w) => {
        if (lab?.id && w.laboratoryId && String(lab.id).toLowerCase() === w.laboratoryId.toLowerCase()) {
          return true;
        }
        const wl = w.lab.toLowerCase();
        return wl.includes(key) || wl.includes(roomCode.toLowerCase());
      });
      const activeMaintTasks = tasks.filter(
        (t) => t.status !== 'COMPLETED' && labsMatch(shortName, t.lab)
      ).length;
      const selectedDateBookings = instructorReservations.filter(
        (r) => r.date === selectedDate && r.status !== 'Rejected' && labsMatch(r.labRoom, shortName)
      ).length;

      entries.push({
        id: String(lab?.id || `lab-${idx}`),
        shortName,
        roomCode,
        labStatus: String(lab?.status || 'Active'),
        capacity: Math.max(0, Number(lab?.capacity) || 0),
        registered: labPcs.length,
        available: labPcs.filter((w) => resolveAvailabilityState(w) === 'Available').length,
        inUse: labPcs.filter((w) => resolveAvailabilityState(w) === 'In Use').length,
        maintenance: labPcs.filter((w) => resolveAvailabilityState(w) === 'Maintenance').length,
        offline: labPcs.filter((w) => resolveAvailabilityState(w) === 'Offline').length,
        activeMaintTasks,
        selectedDateBookings
      });
    });

    localWorkstations.forEach((w) => {
      const shortName = w.lab.split('(')[0].trim();
      const key = shortName.toLowerCase();
      if (!shortName || seen.has(key)) return;
      seen.add(key);
      const labPcs = localWorkstations.filter((x) => x.lab.toLowerCase().includes(key));
      entries.push({
        id: `ws-lab-${key}`,
        shortName,
        roomCode: shortName.toUpperCase(),
        labStatus: 'Active',
        capacity: labPcs.length,
        registered: labPcs.length,
        available: labPcs.filter((x) => resolveAvailabilityState(x) === 'Available').length,
        inUse: labPcs.filter((x) => resolveAvailabilityState(x) === 'In Use').length,
        maintenance: labPcs.filter((x) => resolveAvailabilityState(x) === 'Maintenance').length,
        offline: labPcs.filter((x) => resolveAvailabilityState(x) === 'Offline').length,
        activeMaintTasks: tasks.filter((t) => t.status !== 'COMPLETED' && labsMatch(shortName, t.lab)).length,
        selectedDateBookings: instructorReservations.filter(
          (r) => r.date === selectedDate && r.status !== 'Rejected' && labsMatch(r.labRoom, shortName)
        ).length
      });
    });

    return entries;
  }, [apiLabs, localWorkstations, tasks, instructorReservations, selectedDate]);

  // Calendar Days
  const calendarDays = useMemo(() => {
    const year = activeMonthDate.getFullYear();
    const month = activeMonthDate.getMonth();
    const firstDayIndex = new Date(year, month, 1).getDay();
    const totalDaysInMonth = new Date(year, month + 1, 0).getDate();
    const daysArray: Array<{ dayNumber: number; dateString: string; dayName: string } | null> = [];
    for (let i = 0; i < firstDayIndex; i++) daysArray.push(null);
    for (let day = 1; day <= totalDaysInMonth; day++) {
      const dateString = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      daysArray.push({
        dayNumber: day,
        dateString,
        dayName: DAY_NAMES[new Date(year, month, day).getDay()] || 'Mon'
      });
    }
    return daysArray;
  }, [activeMonthDate]);

  const currentMonthYearHeader = useMemo(
    () => activeMonthDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
    [activeMonthDate]
  );

  const selectedDateMaintenanceTasks = useMemo(
    () => tasks.filter((t) => t.scheduledDate === selectedDate),
    [tasks, selectedDate]
  );

  const selectedDateReservations = useMemo(
    () => instructorReservations.filter((r) => r.date === selectedDate),
    [instructorReservations, selectedDate]
  );

  const filteredTasks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tasks.filter((t) => {
      const matchesSearch =
        !q ||
        t.title.toLowerCase().includes(q) ||
        t.lab.toLowerCase().includes(q) ||
        t.pcRange.toLowerCase().includes(q) ||
        t.id.toLowerCase().includes(q);
      const matchesCategory = categoryFilter === 'ALL' || t.category === categoryFilter;
      const matchesStatus = statusFilter === 'ALL' || t.status === statusFilter;
      return matchesSearch && matchesCategory && matchesStatus;
    });
  }, [tasks, searchQuery, categoryFilter, statusFilter]);

  const filteredReservations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return instructorReservations.filter((r) => {
      if (resFilterStatus !== 'ALL' && r.status !== resFilterStatus) return false;
      if (!q) return true;
      return (
        r.title.toLowerCase().includes(q) ||
        r.reservedBy.toLowerCase().includes(q) ||
        r.labRoom.toLowerCase().includes(q) ||
        r.purpose.toLowerCase().includes(q)
      );
    });
  }, [instructorReservations, resFilterStatus, searchQuery]);

  const getLabPcSummary = useCallback(
    (labRoom: string) => {
      const labPcs = localWorkstations.filter((w) => labsMatch(w.lab, labRoom));
      const available = labPcs.filter((w) => resolveAvailabilityState(w) === 'Available').length;
      const maintenance = labPcs.filter((w) => resolveAvailabilityState(w) === 'Maintenance').length;
      const offline = labPcs.filter((w) => resolveAvailabilityState(w) === 'Offline').length;
      return { total: labPcs.length, available, maintenance, offline };
    },
    [localWorkstations]
  );

  // Persist notification to PostgreSQL + localStorage + broadcast real-time to Instructor & Student Portals
  const sendCrossPortalNotification = useCallback(
    async (entry: {
      targetRole: 'ADMIN' | 'INSTRUCTOR' | 'STUDENT';
      targetTab?: string;
      title: string;
      message: string;
      lab: string;
      severity: 'INFO' | 'WARNING' | 'CRITICAL' | 'SUCCESS';
      category: string;
      reservationId?: string;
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
      } catch {}

      broadcastRealtimeEvent('NOTIFICATION_PUSH', entry);
      window.dispatchEvent(new CustomEvent('labtrack:notifications-updated', { detail: entry }));
      await apiClient
        .post('/api/v1/notifications', {
          title: entry.title,
          message: entry.message,
          severity: entry.severity,
          category: entry.category,
          targetRole: entry.targetRole,
          labName: entry.lab
        })
        .catch(() => {});
    },
    []
  );

  // Sync workstation status straight to PostgreSQL so Instructor & Student portals mirror immediately
  const syncWorkstationsStatusToBackend = useCallback(
    async (targets: Workstation[], nextAvail: AvailabilityState, reason?: string) => {
      await Promise.allSettled(
        targets.map((pc) => {
          if (!pc.dbId || !isValidGuid(pc.dbId)) return Promise.resolve();
          return apiClient
            .patch(`/api/v1/workstations/${pc.dbId}/status`, {
              status: nextAvail,
              availabilityStatus: nextAvail,
              maintenanceReason: nextAvail === 'Maintenance' ? reason || 'Under Maintenance' : undefined
            })
            .catch(() =>
              apiClient
                .put(`/api/v1/workstations/${pc.dbId}`, {
                  code: pc.id,
                  workstationCode: pc.id,
                  name: `Workstation ${pc.id}`,
                  status: nextAvail,
                  availabilityStatus: nextAvail,
                  ipAddress: pc.ip,
                  specifications: `${pc.cpu} / ${pc.ram} / ${pc.storage}`,
                  osVersion: `${pc.cpu} / ${pc.ram} / ${pc.storage}`
                })
                .catch(() => {})
            );
        })
      );
    },
    []
  );

  // Delete Reservation (Real PostgreSQL DELETE + Shared Storage + Cross-Portal Sync)
  const handleDeleteReservation = async (id: string) => {
    const target = instructorReservations.find((r) => r.id === id);
    const apiId = target?.dbId || (isValidGuid(id) ? id : null);

    markReservationIdDeleted(id, target?.dbId);
    setDeletingReservationId(null);

    const remaining = instructorReservations.filter((r) => r.id !== id);
    setInstructorReservations(remaining);
    saveSharedReservations(remaining);
    if (inspectingRequest?.id === id) setInspectingRequest(null);

    if (apiId) {
      await apiClient
        .delete(`/api/v1/reservations/${apiId}`)
        .catch(() => apiClient.delete(`/api/v1/enterprise/soft-delete/Reservations/${apiId}`))
        .catch(() => {});
    }

    broadcastRealtimeEvent('RESERVATIONS_UPDATED', { deletedId: apiId || id });
    notify(`Deleted reservation "${target?.title || id}" & synced across portals.`);
  };

  // Admin Reservation Decision (Instant Shared Storage + PostgreSQL PATCH + Instructor/Student Notification)
  const handleAdminReservationDecision = async (
    req: SharedReservationItem,
    action: 'APPROVE' | 'REJECT' | 'UNDER_MAINTENANCE' | 'SET_LAB_AVAILABLE' | 'SET_LAB_OFFLINE'
  ) => {
    const noteText = decisionNote.trim();
    const shortLab = req.labRoom.split('(')[0].trim();

    let nextResStatus: ReservationStatus = 'Approved';
    let backendResStatus = 'Approved';
    let defaultNote = '';
    let labPcOverride: AvailabilityState | null = null;
    let severity: 'SUCCESS' | 'WARNING' | 'CRITICAL' | 'INFO' = 'SUCCESS';

    if (action === 'APPROVE') {
      nextResStatus = 'Approved';
      backendResStatus = 'Approved';
      defaultNote = noteText || `Approved by Admin — ${shortLab} ready for class.`;
      severity = 'SUCCESS';
    } else if (action === 'SET_LAB_AVAILABLE') {
      nextResStatus = 'Approved';
      backendResStatus = 'Approved';
      defaultNote = noteText || `Admin marked ${shortLab} AVAILABLE & Approved reservation.`;
      labPcOverride = 'Available';
      severity = 'SUCCESS';
    } else if (action === 'UNDER_MAINTENANCE') {
      nextResStatus = 'Under Maintenance';
      backendResStatus = 'UnderMaintenance';
      defaultNote = noteText || `${shortLab} placed UNDER MAINTENANCE by Admin.`;
      labPcOverride = 'Maintenance';
      severity = 'WARNING';
    } else if (action === 'SET_LAB_OFFLINE') {
      nextResStatus = 'Rejected';
      backendResStatus = 'Rejected';
      defaultNote = noteText || `${shortLab} is currently OFFLINE / unavailable.`;
      labPcOverride = 'Offline';
      severity = 'CRITICAL';
    } else {
      nextResStatus = 'Rejected';
      backendResStatus = 'Rejected';
      defaultNote = noteText || 'Reservation declined by Admin.';
      severity = 'WARNING';
    }

    // 1. Instant 0ms update to state + shared localStorage so Instructor Portal receives decision immediately
    const updatedReservations = instructorReservations.map((r) =>
      r.id === req.id ? { ...r, status: nextResStatus, adminNote: defaultNote } : r
    );
    setInstructorReservations(updatedReservations);
    saveSharedReservations(updatedReservations);
    setInspectingRequest(null);
    setDecisionNote('');

    const apiId = req.dbId || (isValidGuid(req.id) ? req.id : null);
    if (apiId) {
      await apiClient
        .patch(`/api/v1/reservations/${apiId}/status`, {
          status: backendResStatus,
          remarks: defaultNote,
          adminNote: defaultNote
        })
        .catch(() =>
          apiClient
            .put(`/api/v1/reservations/${apiId}`, {
              status: backendResStatus,
              remarks: defaultNote,
              adminNote: defaultNote
            })
            .catch(() => {})
        );
    }

    if (labPcOverride) {
      const affected = localWorkstations.filter((pc) => labsMatch(pc.lab, shortLab));
      updateWorkstationsList((prev) =>
        prev.map((pc) => {
          if (!labsMatch(pc.lab, shortLab)) return pc;
          return {
            ...pc,
            status: mapAvailabilityToAdminStatus(labPcOverride!),
            availabilityStatus: labPcOverride!,
            activeUser:
              labPcOverride === 'Available'
                ? 'Available / Ready'
                : labPcOverride === 'Maintenance'
                ? `Admin Maintenance: ${defaultNote}`
                : 'Offline / Powered Down',
            adminNote: defaultNote
          };
        })
      );
      await syncWorkstationsStatusToBackend(affected, labPcOverride, defaultNote);
    }

    await Promise.all([
      sendCrossPortalNotification({
        targetRole: 'INSTRUCTOR',
        targetTab: 'reservations',
        title: `Reservation ${nextResStatus}: ${req.title}`,
        message: `${shortLab} (${req.date} • ${req.startTime} - ${req.endTime}) — ${defaultNote}`,
        lab: req.labRoom,
        severity,
        category: 'schedule',
        reservationId: req.id
      }),
      sendCrossPortalNotification({
        targetRole: 'STUDENT',
        title:
          labPcOverride === 'Maintenance'
            ? `Lab Under Maintenance: ${shortLab}`
            : labPcOverride === 'Offline'
            ? `Lab Offline: ${shortLab}`
            : `Lab Schedule ${nextResStatus}: ${shortLab}`,
        message: `${req.title} (${req.reservedBy}) on ${req.date} (${req.startTime} - ${req.endTime}) • ${defaultNote}`,
        lab: req.labRoom,
        severity,
        category: 'schedule',
        reservationId: req.id
      })
    ]);

    broadcastRealtimeEvent('RESERVATIONS_UPDATED', { id: apiId || req.id, status: nextResStatus, adminNote: defaultNote });
    await fetchAllData(false);
    notify(`Decision saved: "${req.title}" -> ${nextResStatus.toUpperCase()} (Instructor & Student synced!).`);
  };

  // Register New Workstation(s) — Auto per-lab Workstation Tag + Dual Single/Multi + All Labs
  const handleRegisterAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isRegisteringAsset) return;

    const targetLab = newAssetLab.trim();
    const qty = Math.max(1, Math.min(60, Number(newAssetCount) || 1));
    if (!targetLab) {
      notify('Please select an assigned laboratory.');
      return;
    }

    const specsJoined = [newAssetCpu.trim(), newAssetRam.trim(), newAssetStorage.trim()]
      .filter(Boolean)
      .join(' / ');

    const jobs: Array<{ lab: string; code: string; ip: string | null }> = [];
    if (targetLab === ALL_LABS_VALUE) {
      let ipOffset = 0;
      dynamicLabNames.forEach((labName) => {
        const info = getLabPcInfo(labName);
        for (let i = 0; i < qty; i++) {
          jobs.push({
            lab: labName,
            code: incrementPcTag(info.nextCode, i),
            ip: incrementIpAddress(newAssetIp, ipOffset++)
          });
        }
      });
    } else {
      const info = getLabPcInfo(targetLab);
      const baseCode =
        newAssetCode.trim() && !newAssetCode.toUpperCase().startsWith('AUTO')
          ? newAssetCode.trim().toUpperCase()
          : info.nextCode;
      for (let i = 0; i < qty; i++) {
        jobs.push({
          lab: targetLab,
          code: incrementPcTag(baseCode, i),
          ip: incrementIpAddress(newAssetIp, i)
        });
      }
    }

    if (jobs.length === 0) {
      notify('No laboratories available to register workstations.');
      return;
    }

    setIsRegisteringAsset(true);
    try {
      const results = await Promise.allSettled(
        jobs.map((item) => {
          const labGuid = resolveLabGuid(item.lab);
          return apiClient.post('/api/v1/workstations', {
            laboratoryId: labGuid || EMPTY_GUID,
            laboratoryName: item.lab,
            code: item.code,
            workstationCode: item.code,
            pcNumber: item.code,
            name: `Workstation ${item.code}`,
            status: newAssetAvailability,
            availabilityStatus: newAssetAvailability,
            ipAddress: item.ip,
            specifications: specsJoined || null,
            osVersion: specsJoined || null
          });
        })
      );

      const succeeded = results.filter((r) => r.status === 'fulfilled').length;
      if (succeeded === 0) {
        const err: any = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')?.reason;
        notify(
          err?.response?.data?.error?.message ||
            err?.response?.data?.message ||
            'Failed to register workstation in PostgreSQL.'
        );
        return;
      }

      setIsRegisterAssetModalOpen(false);
      setNewAssetCode('');
      setNewAssetCount(1);
      setNewAssetCpu('');
      setNewAssetRam('');
      setNewAssetStorage('');
      setNewAssetIp('');
      broadcastRealtimeEvent('WORKSTATIONS_UPDATED', { addedCount: succeeded, lab: targetLab });
      broadcastRealtimeEvent('LABS_UPDATED', { lab: targetLab });
      await fetchAllData(false);

      const whereText =
        targetLab === ALL_LABS_VALUE
          ? `across ${dynamicLabNames.length} labs`
          : `in ${targetLab.split('(')[0].trim()}`;
      notify(
        `Registered ${succeeded} workstation(s) (${newAssetAvailability}) ${whereText} — synced live to PostgreSQL & Instructor Portal!`
      );
    } finally {
      setIsRegisteringAsset(false);
    }
  };

  // Maintenance Lock / Unlock directly in PostgreSQL Workstations
  const applyMaintenanceLockToFleet = useCallback(
    async (task: MaintenanceTask, lockMode: 'LOCK' | 'UNLOCK', remainingActiveTasks: MaintenanceTask[]) => {
      const affectedForBackend: Workstation[] = [];

      localWorkstations.forEach((pc) => {
        if (!doesPcMatchMaintenanceTask(pc.id, pc.lab, task.pcRange, task.lab)) return;
        if (lockMode === 'LOCK') {
          affectedForBackend.push(pc);
          return;
        }
        const stillCovered = remainingActiveTasks.find(
          (other) =>
            other.status !== 'COMPLETED' &&
            doesPcMatchMaintenanceTask(pc.id, pc.lab, other.pcRange, other.lab)
        );
        if (!stillCovered) affectedForBackend.push(pc);
      });

      const affectedIds = new Set(affectedForBackend.map((p) => p.id));
      if (affectedIds.size > 0) {
        updateWorkstationsList((prev) =>
          prev.map((pc) => {
            if (!affectedIds.has(pc.id)) return pc;
            if (lockMode === 'LOCK') {
              return {
                ...pc,
                status: 'UNDER_MAINTENANCE',
                availabilityStatus: 'Maintenance',
                activeUser: `Admin Maint: ${task.category}`,
                adminNote: `Under Maintenance (${task.scheduledDate}): ${task.title}`
              };
            }
            return {
              ...pc,
              status: 'OPERATIONAL',
              availabilityStatus: 'Available',
              activeUser: 'Available / Ready',
              adminNote: 'Admin Fleet: Authorized & Available'
            };
          })
        );
        await syncWorkstationsStatusToBackend(
          affectedForBackend,
          lockMode === 'LOCK' ? 'Maintenance' : 'Available',
          task.title
        );
      }

      return affectedForBackend.length;
    },
    [localWorkstations, updateWorkstationsList, syncWorkstationsStatusToBackend]
  );

  // CREATE Maintenance Task (Real PostgreSQL POST + Lock PCs + Notify Instructor & Student)
  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const finalPcRange = computedNewTaskPcRange.trim();
    if (!newTask.title.trim() || !newTask.lab.trim() || !finalPcRange) {
      notify('Please complete the task title, laboratory, and PC scope.');
      return;
    }

    const labGuid = newTask.lab === 'All Labs' ? undefined : resolveLabGuid(newTask.lab);
    const createdTemp: MaintenanceTask = {
      id: `MNT-${Date.now().toString().slice(-4)}`,
      laboratoryId: labGuid,
      title: newTask.title.trim(),
      lab: newTask.lab.trim(),
      pcRange: finalPcRange,
      category: newTask.category,
      scheduledDate: newTask.scheduledDate,
      status: 'IN_PROGRESS',
      color: getCategoryBadgeColor(newTask.category),
      notes: newTask.notes.trim()
    };

    try {
      await apiClient.post('/api/v1/maintenance/records', {
        title: createdTemp.title,
        Title: createdTemp.title,
        laboratoryId: labGuid || undefined,
        laboratoryName: createdTemp.lab,
        labName: createdTemp.lab,
        lab: `${createdTemp.lab} | ${createdTemp.pcRange}`,
        Lab: `${createdTemp.lab} | ${createdTemp.pcRange}`,
        pcRange: createdTemp.pcRange,
        workstationCode: createdTemp.pcRange,
        workstationCodes: createdTemp.pcRange,
        targetPcs: createdTemp.pcRange,
        category: createdTemp.category,
        Category: createdTemp.category,
        description: createdTemp.notes || createdTemp.title,
        notes: createdTemp.notes || '',
        Notes: createdTemp.notes || '',
        scheduledDate: createdTemp.scheduledDate,
        ScheduledDate: createdTemp.scheduledDate,
        status: createdTemp.status,
        Status: createdTemp.status
      });
    } catch (err: any) {
      notify(
        err?.response?.data?.error?.message ||
          err?.response?.data?.message ||
          'Failed to save maintenance task to PostgreSQL.'
      );
      return;
    }

    setSelectedDate(createdTemp.scheduledDate);
    setIsAddModalOpen(false);

    const lockedCount = await applyMaintenanceLockToFleet(createdTemp, 'LOCK', [createdTemp, ...tasks]);

    await Promise.all([
      sendCrossPortalNotification({
        targetRole: 'INSTRUCTOR',
        targetTab: 'lab_availability',
        title: `Under Maintenance: ${createdTemp.lab.split('(')[0].trim()}`,
        message: `${createdTemp.title} (${createdTemp.pcRange}) on ${createdTemp.scheduledDate} — ${lockedCount} workstation(s) locked.`,
        lab: createdTemp.lab,
        severity: 'WARNING',
        category: 'maintenance'
      }),
      sendCrossPortalNotification({
        targetRole: 'STUDENT',
        title: `Workstation Maintenance Notice: ${createdTemp.pcRange}`,
        message: `${createdTemp.lab.split('(')[0].trim()} (${createdTemp.pcRange}) is under maintenance: "${createdTemp.title}" (${createdTemp.scheduledDate}). QR check-in is temporarily locked.`,
        lab: createdTemp.lab,
        severity: 'WARNING',
        category: 'maintenance'
      })
    ]);

    broadcastRealtimeEvent('MAINTENANCE_UPDATED', { lab: createdTemp.lab, pcRange: createdTemp.pcRange });
    broadcastRealtimeEvent('WORKSTATIONS_UPDATED', { lockedCount });

    setNewTaskScope('ALL_LAB');
    setNewTaskSelectedPcs([]);
    setNewTaskCustomRange('');
    setNewTask({
      title: '',
      lab: dynamicLabNames[0] || 'All Labs',
      category: 'PREVENTIVE',
      scheduledDate: selectedDate,
      notes: ''
    });

    await fetchAllData(false);
    notify(`Maintenance saved to PostgreSQL — Locked ${lockedCount} PC(s) across Instructor & Student Portals.`);
  };

  // EDIT Maintenance Task (Real PostgreSQL PUT + Re-sync PC Locks)
  const handleSaveEditTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTask || !editingTask.title.trim() || !editingTask.lab.trim() || !editingTask.pcRange.trim()) {
      return;
    }

    const previousTask = tasks.find((t) => t.id === editingTask.id);
    const updated: MaintenanceTask = {
      ...editingTask,
      title: editingTask.title.trim(),
      lab: editingTask.lab.trim(),
      pcRange: editingTask.pcRange.trim(),
      notes: (editingTask.notes || '').trim(),
      color: getCategoryBadgeColor(editingTask.category)
    };

    const apiId = updated.dbId || (isValidGuid(updated.id) ? updated.id : null);
    if (apiId) {
      try {
        await apiClient.put(`/api/v1/maintenance/records/${apiId}`, {
          title: updated.title,
          Title: updated.title,
          laboratoryId: resolveLabGuid(updated.lab, updated.laboratoryId),
          laboratoryName: updated.lab,
          labName: updated.lab,
          lab: `${updated.lab} | ${updated.pcRange}`,
          Lab: `${updated.lab} | ${updated.pcRange}`,
          pcRange: updated.pcRange,
          workstationCode: updated.pcRange,
          category: updated.category,
          Category: updated.category,
          description: updated.notes || updated.title,
          notes: updated.notes || '',
          Notes: updated.notes || '',
          scheduledDate: updated.scheduledDate,
          ScheduledDate: updated.scheduledDate,
          status: updated.status,
          Status: updated.status
        });
      } catch (err: any) {
        notify(err?.response?.data?.error?.message || 'Failed to update maintenance task in PostgreSQL.');
        return;
      }
    }

    const nextTasks = tasks.map((t) => (t.id === updated.id ? updated : t));
    setTasks(nextTasks);
    setEditingTask(null);

    if (previousTask && (previousTask.pcRange !== updated.pcRange || previousTask.lab !== updated.lab)) {
      await applyMaintenanceLockToFleet(previousTask, 'UNLOCK', nextTasks);
    }
    if (updated.status === 'COMPLETED') {
      await applyMaintenanceLockToFleet(updated, 'UNLOCK', nextTasks);
    } else {
      await applyMaintenanceLockToFleet(updated, 'LOCK', nextTasks);
    }

    broadcastRealtimeEvent('MAINTENANCE_UPDATED', { id: apiId || updated.id });
    await fetchAllData(false);
    notify(`Updated Maintenance Task ${updated.id} in PostgreSQL & synced workstation locks.`);
  };

  // COMPLETE / REOPEN Maintenance Task (Real PostgreSQL PUT + Unlock/Lock PCs)
  const handleToggleStatus = async (task: MaintenanceTask) => {
    const nextStatus: MaintenanceTask['status'] =
      task.status === 'COMPLETED' ? 'IN_PROGRESS' : 'COMPLETED';

    const apiId = task.dbId || (isValidGuid(task.id) ? task.id : null);
    if (apiId) {
      try {
        await apiClient.put(`/api/v1/maintenance/records/${apiId}`, {
          title: task.title,
          Title: task.title,
          laboratoryId: resolveLabGuid(task.lab, task.laboratoryId),
          laboratoryName: task.lab,
          lab: `${task.lab} | ${task.pcRange}`,
          Lab: `${task.lab} | ${task.pcRange}`,
          pcRange: task.pcRange,
          category: task.category,
          Category: task.category,
          notes: task.notes || '',
          Notes: task.notes || '',
          scheduledDate: task.scheduledDate,
          ScheduledDate: task.scheduledDate,
          status: nextStatus,
          Status: nextStatus
        });
      } catch (err: any) {
        notify(err?.response?.data?.error?.message || 'Failed to update task status in PostgreSQL.');
        return;
      }
    }

    const nextTasks = tasks.map((t) => (t.id === task.id ? { ...t, status: nextStatus } : t));
    setTasks(nextTasks);

    if (nextStatus === 'COMPLETED') {
      await applyMaintenanceLockToFleet(task, 'UNLOCK', nextTasks);
      await sendCrossPortalNotification({
        targetRole: 'INSTRUCTOR',
        targetTab: 'lab_availability',
        title: `Maintenance Completed: ${task.lab.split('(')[0].trim()}`,
        message: `"${task.title}" (${task.pcRange}) is completed. Workstations are now Available.`,
        lab: task.lab,
        severity: 'SUCCESS',
        category: 'maintenance'
      });
    } else {
      await applyMaintenanceLockToFleet(task, 'LOCK', nextTasks);
    }

    broadcastRealtimeEvent('MAINTENANCE_UPDATED', { id: apiId || task.id, status: nextStatus });
    await fetchAllData(false);
    notify(
      nextStatus === 'COMPLETED'
        ? `Task ${task.id} COMPLETED — Workstations (${task.pcRange}) restored to Available!`
        : `Task ${task.id} reopened — Workstations (${task.pcRange}) locked for Maintenance.`
    );
  };

  // DIRECT DELETE Maintenance Task (Real PostgreSQL DELETE + Fallbacks + Unlock PCs)
  const handleConfirmDeleteTask = async () => {
    if (!deletingTask) return;
    const target = deletingTask;
    const apiId = target.dbId || (isValidGuid(target.id) ? target.id : null);

    markMaintIdDeleted(target.id, target.dbId);

    const remainingActive = tasks.filter((t) => t.id !== target.id);
    setTasks(remainingActive);
    if (inspectingTask?.id === target.id) setInspectingTask(null);
    setDeletingTask(null);

    try {
      const rawShared = JSON.parse(localStorage.getItem('labtrack_admin_maint_tasks_v4') || '[]');
      if (Array.isArray(rawShared)) {
        const cleaned = rawShared.filter((x: any) => {
          const xid = String(x?.id || '').toLowerCase();
          return xid !== target.id.toLowerCase() && (!apiId || xid !== apiId.toLowerCase());
        });
        localStorage.setItem('labtrack_admin_maint_tasks_v4', JSON.stringify(cleaned));
      }
    } catch {}

    if (apiId) {
      await apiClient
        .delete(`/api/v1/maintenance/records/${apiId}`)
        .catch(() => apiClient.delete(`/api/v1/maintenance/${apiId}`))
        .catch(() => apiClient.delete(`/api/v1/enterprise/soft-delete/MaintenanceRecords/${apiId}`))
        .catch(() =>
          apiClient.put(`/api/v1/maintenance/records/${apiId}`, {
            title: target.title,
            Title: target.title,
            laboratoryId: resolveLabGuid(target.lab, target.laboratoryId),
            laboratoryName: target.lab,
            lab: `${target.lab} | ${target.pcRange}`,
            Lab: `${target.lab} | ${target.pcRange}`,
            pcRange: target.pcRange,
            category: target.category,
            Category: target.category,
            notes: target.notes || '',
            Notes: target.notes || '',
            scheduledDate: target.scheduledDate,
            ScheduledDate: target.scheduledDate,
            status: 'CANCELLED',
            Status: 'CANCELLED',
            isDeleted: true
          })
        )
        .catch(() => {});
    }

    const unlockedCount = await applyMaintenanceLockToFleet(target, 'UNLOCK', remainingActive);

    await sendCrossPortalNotification({
      targetRole: 'INSTRUCTOR',
      targetTab: 'lab_availability',
      title: `Maintenance Removed: ${target.lab.split('(')[0].trim()}`,
      message: `"${target.title}" (${target.pcRange}) was deleted. ${unlockedCount} PC(s) restored to Available.`,
      lab: target.lab,
      severity: 'INFO',
      category: 'maintenance'
    });

    broadcastRealtimeEvent('MAINTENANCE_UPDATED', { deletedId: apiId || target.id });
    await fetchAllData(false);
    notify(`Deleted "${target.title}" & unlocked ${unlockedCount} PC(s).`);
  };

  const handleExportCsv = () => {
    const csvRows = [
      ['PC Number', 'Laboratory', 'Status', 'Assigned User', 'IP Address', 'CPU', 'RAM', 'Storage'],
      ...localWorkstations.map((w) => [
        w.id,
        `"${w.lab}"`,
        resolveAvailabilityState(w),
        `"${w.activeUser}"`,
        w.ip,
        `"${w.cpu}"`,
        `"${w.ram}"`,
        `"${w.storage}"`
      ])
    ];
    const csvContent = 'data:text/csv;charset=utf-8,' + csvRows.map((e) => e.join(',')).join('\n');
    const link = document.createElement('a');
    link.setAttribute('href', encodeURI(csvContent));
    link.setAttribute('download', `JRMSU_Synced_Fleet_${selectedDate}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    notify('Exported Synchronized Fleet CSV.');
  };

  const getResBadgeCls = (status: ReservationStatus) => {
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

  const selectedAssignLabStats =
    newAssetLab && newAssetLab !== ALL_LABS_VALUE ? getLabPcInfo(newAssetLab) : null;

  return (
    <div className="deck-extruded-shell p-5 sm:p-7 rounded-[2.5rem] space-y-6 font-sans select-none relative">
      <style>{`
        .deck-extruded-shell {
          background: linear-gradient(180deg, #ffffff 0%, #eaf0f7 100%);
          border: 2px solid #cbd5e1;
          box-shadow:
            0 12px 0 #94a3b8,
            0 28px 56px -12px rgba(15, 23, 42, 0.26),
            inset 0 2px 0 #ffffff;
        }
        .card-extruded-lift {
          transition: transform 0.22s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.22s ease;
          transform: perspective(900px) translateZ(0);
        }
        .card-extruded-lift:hover {
          transform: perspective(900px) translate3d(0, -3px, 8px);
        }
        .keycap-tactile {
          box-shadow: 0 4px 0 #cbd5e1, 0 6px 12px rgba(15, 23, 42, 0.08);
          transition: transform 0.15s ease, box-shadow 0.15s ease;
        }
        .keycap-tactile:hover {
          transform: translateY(-2px);
          box-shadow: 0 6px 0 #94a3b8, 0 10px 18px rgba(15, 23, 42, 0.14);
        }
        .keycap-tactile-active {
          box-shadow: 0 5px 0 #1e3a8a, 0 12px 24px rgba(37, 99, 235, 0.4);
          transform: translateY(-3px);
        }
        .vault-obsidian-dark {
          background: linear-gradient(145deg, #0f172a 0%, #020617 100%);
          border: 2px solid #334155;
          box-shadow: 0 8px 0 #020617, 0 18px 35px rgba(2, 6, 23, 0.4);
        }
        .btn-press-bevel {
          box-shadow: 0 4px 0 #1e3a8a, 0 8px 16px rgba(37, 99, 235, 0.28);
          transition: transform 0.15s ease, box-shadow 0.15s ease;
        }
        .btn-press-bevel:hover {
          transform: translateY(-2px);
          box-shadow: 0 6px 0 #1e3a8a, 0 12px 22px rgba(37, 99, 235, 0.35);
        }
        .btn-press-bevel:active {
          transform: translateY(3px);
          box-shadow: 0 1px 0 #1e3a8a;
        }
      `}</style>

      <datalist id="mnt-lab-list">
        <option value="All Labs" />
        {dynamicLabNames.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>

      <datalist id="workstation-node-datalist">
        {localWorkstations.map((w) => (
          <option key={w.id} value={w.id}>
            {w.id} • {w.lab} ({resolveAvailabilityState(w)})
          </option>
        ))}
        <option value="ALL" />
      </datalist>

      {incomingAlertBanner && (
        <div className="bg-gradient-to-r from-amber-500 via-orange-500 to-rose-600 text-white p-3.5 px-6 rounded-2xl shadow-[0_6px_0_#7c2d12] flex items-center justify-between border-2 border-amber-200 animate-in slide-in-from-top duration-300">
          <div className="flex items-center gap-3">
            <Bell className="w-5 h-5 text-yellow-100 animate-bounce shrink-0" />
            <span className="text-xs font-black font-mono">{incomingAlertBanner}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setActiveBottomTab('REQUESTS');
                setIncomingAlertBanner(null);
              }}
              className="text-[10px] bg-slate-950 text-amber-300 px-3 py-1 rounded-xl font-black cursor-pointer"
            >
              Review Now
            </button>
            <button
              type="button"
              onClick={() => setIncomingAlertBanner(null)}
              className="text-[10px] bg-white/20 hover:bg-white/30 px-2.5 py-1 rounded-xl font-bold cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      )}

      {liveToast && !incomingAlertBanner && (
        <div className="bg-gradient-to-r from-slate-950 via-blue-950 to-slate-900 text-white p-3.5 px-6 rounded-2xl shadow-xl flex items-center justify-between border-2 border-cyan-400 animate-in slide-in-from-top duration-300">
          <div className="flex items-center gap-3">
            <Sparkles className="w-5 h-5 text-amber-300" />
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

      {/* 1. OBSIDIAN COMMAND HEADER */}
      <div className="p-5 sm:p-6 rounded-3xl bg-gradient-to-r from-slate-950 via-blue-950 to-slate-900 text-white border-2 border-cyan-500/45 shadow-[0_9px_0_#0b1224,0_22px_38px_rgba(2,6,23,0.45)] flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="p-3.5 bg-gradient-to-br from-amber-400 to-orange-500 text-slate-950 rounded-2xl shadow-[0_5px_0_#78350f,0_0_24px_rgba(245,158,11,0.45)]">
            <Wrench className="w-7 h-7 stroke-[2.5]" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-xl sm:text-2xl font-black text-white tracking-tight">
                Assets, Reservations &amp; Preventive Maintenance
              </h3>
              <span className="px-3 py-0.5 rounded-full text-[10px] font-mono font-black bg-emerald-500/20 text-emerald-300 border border-emerald-400/50">
                ● LIVE POSTGRESQL SYNC: INSTRUCTOR + STUDENT
              </span>
            </div>
            <p className="text-xs text-slate-300 mt-1 font-medium">
              Schedule maintenance locks, register workstations &amp; approve instructor lab bookings
              {activeCampus ? ` • ${activeCampus}` : ''}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              void fetchAllData(true);
              notify('Synchronized Fleet, Instructor Reservations & Maintenance Tasks from PostgreSQL.');
            }}
            className="px-3.5 py-2.5 bg-slate-800 hover:bg-slate-700 text-cyan-300 font-black text-xs rounded-2xl border border-slate-600 shadow-[0_4px_0_#020617] active:translate-y-0.5 transition cursor-pointer flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingData ? 'animate-spin' : ''}`} />
            <span>Sync</span>
          </button>

          <button
            type="button"
            onClick={() => {
              const targetLab = dynamicLabNames[0] || '';
              const info = targetLab ? getLabPcInfo(targetLab) : { count: 0, nextCode: 'PC-001' };
              setNewAssetLab(targetLab);
              setNewAssetCode(info.nextCode);
              setNewAssetCount(1);
              setIsRegisterAssetModalOpen(true);
            }}
            className="btn-press-bevel px-4 py-2.5 bg-blue-600 hover:bg-blue-500 text-white font-black text-xs rounded-2xl transition cursor-pointer flex items-center gap-1.5"
          >
            <Monitor className="w-4 h-4" />
            <span>Add / Register Workstation</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setNewTask((prev) => ({
                ...prev,
                lab: prev.lab || dynamicLabNames[0] || 'All Labs',
                scheduledDate: selectedDate
              }));
              setNewTaskScope('ALL_LAB');
              setNewTaskSelectedPcs([]);
              setIsAddModalOpen(true);
            }}
            className="px-4 py-2.5 bg-gradient-to-r from-cyan-400 to-blue-500 hover:from-cyan-300 hover:to-blue-400 text-slate-950 font-black text-xs rounded-2xl shadow-[0_5px_0_#1e3a8a] active:translate-y-0.5 transition cursor-pointer flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4 stroke-[3]" />
            <span>Add Maintenance Task</span>
          </button>
        </div>
      </div>

      {/* 2. 5 INTERACTIVE KPI CUBES */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
        <button
          type="button"
          onClick={() => {
            setActiveBottomTab('MAINTENANCE');
            setStatusFilter('ALL');
          }}
          className="card-extruded-lift text-left p-4 sm:p-5 rounded-3xl bg-gradient-to-br from-purple-600 via-indigo-700 to-slate-900 text-white border-2 border-purple-400/50 shadow-[0_8px_0_#312e81] cursor-pointer flex items-center justify-between"
        >
          <div>
            <span className="text-[10px] font-mono font-black uppercase text-purple-200 block">
              WORK ORDERS
            </span>
            <p className="text-2xl sm:text-3xl font-black font-mono mt-0.5">{activeTaskCount} Open</p>
            <span className="text-[10px] text-purple-200 font-bold">
              {completedCount} Completed • {tasks.length} Total
            </span>
          </div>
          <div className="p-3 rounded-2xl bg-white/15 border border-white/25">
            <Calendar className="w-5 h-5 text-purple-200" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveBottomTab('REQUESTS');
            setResFilterStatus('Pending');
          }}
          className="card-extruded-lift text-left p-4 sm:p-5 rounded-3xl bg-gradient-to-br from-amber-500 via-orange-600 to-rose-700 text-white border-2 border-amber-300/70 shadow-[0_8px_0_#7c2d12] cursor-pointer flex items-center justify-between"
        >
          <div>
            <span className="text-[10px] font-mono font-black uppercase text-amber-100 block">
              PENDING REQUESTS
            </span>
            <p className="text-2xl sm:text-3xl font-black font-mono mt-0.5">
              {pendingReservationCount} New
            </p>
            <span className="text-[10px] text-amber-100 font-bold">Instructor Bookings</span>
          </div>
          <div className="p-3 rounded-2xl bg-white/15 border border-white/25">
            <Bell className={`w-5 h-5 text-yellow-200 ${pendingReservationCount > 0 ? 'animate-bounce' : ''}`} />
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveBottomTab('MAINTENANCE');
            setStatusFilter('ALL');
          }}
          className="card-extruded-lift text-left p-4 sm:p-5 rounded-3xl bg-gradient-to-br from-slate-800 via-blue-950 to-slate-900 text-white border-2 border-cyan-400/50 shadow-[0_8px_0_#0f172a] cursor-pointer flex items-center justify-between"
        >
          <div>
            <span className="text-[10px] font-mono font-black uppercase text-cyan-300 block">
              TOTAL FLEET
            </span>
            <p className="text-2xl sm:text-3xl font-black font-mono mt-0.5">{wsSummary.total} PCs</p>
            <span className="text-[10px] text-slate-300 font-bold">{labReadinessCards.length} Active Labs</span>
          </div>
          <div className="p-3 rounded-2xl bg-white/10 border border-white/20">
            <Monitor className="w-5 h-5 text-cyan-300" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveBottomTab('REQUESTS');
            setResFilterStatus('Approved');
          }}
          className="card-extruded-lift text-left p-4 sm:p-5 rounded-3xl bg-gradient-to-br from-emerald-600 via-teal-700 to-emerald-900 text-white border-2 border-emerald-400/50 shadow-[0_8px_0_#064e3b] cursor-pointer flex items-center justify-between"
        >
          <div>
            <span className="text-[10px] font-mono font-black uppercase text-emerald-200 block">
              AVAILABLE PCS
            </span>
            <p className="text-2xl sm:text-3xl font-black font-mono mt-0.5">{wsSummary.available} Free</p>
            <span className="text-[10px] text-emerald-200 font-bold">Ready for Students</span>
          </div>
          <div className="p-3 rounded-2xl bg-white/15 border border-white/25">
            <CheckCircle2 className="w-5 h-5 text-emerald-200" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveBottomTab('MAINTENANCE');
            setStatusFilter('IN_PROGRESS');
          }}
          className="card-extruded-lift text-left p-4 sm:p-5 rounded-3xl bg-gradient-to-br from-blue-600 via-indigo-700 to-slate-900 text-white border-2 border-blue-400/50 shadow-[0_8px_0_#1e3a8a] cursor-pointer flex items-center justify-between col-span-2 sm:col-span-1"
        >
          <div>
            <span className="text-[10px] font-mono font-black uppercase text-sky-200 block">
              LOCKED / MAINT
            </span>
            <p className="text-2xl sm:text-3xl font-black font-mono mt-0.5">
              {wsSummary.maintenance + wsSummary.offline} PCs
            </p>
            <span className="text-[10px] text-sky-200 font-bold">
              {wsSummary.maintenance} Maint • {wsSummary.offline} Off
            </span>
          </div>
          <div className="p-3 rounded-2xl bg-white/15 border border-white/25">
            <Wrench className="w-5 h-5 text-sky-200" />
          </div>
        </button>
      </div>

      {/* 3. 3-COLUMN COMMAND MATRIX */}
      <div className="bg-slate-100/90 p-5 rounded-[2rem] border-2 border-slate-300 shadow-inner">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          {/* LEFT (4 COLS): LIVE CAMPUS LAB READINESS */}
          <div className="lg:col-span-4 bg-white p-5 rounded-3xl border-2 border-slate-300 shadow-[0_7px_0_#cbd5e1] flex flex-col justify-between space-y-3">
            <div className="space-y-3">
              <div className="flex items-center justify-between border-b-2 border-slate-100 pb-2.5">
                <div>
                  <span className="text-[10px] font-mono font-black text-blue-600 uppercase block">
                    LIVE POSTGRESQL LAB FLEET
                  </span>
                  <h4 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
                    <Server className="w-4 h-4 text-blue-600" />
                    <span>Campus Lab Readiness</span>
                  </h4>
                </div>
                <span className="px-2.5 py-0.5 rounded-full bg-slate-900 text-cyan-300 font-mono text-[10px] font-black">
                  {labReadinessCards.length} {labReadinessCards.length === 1 ? 'Lab' : 'Labs'}
                </span>
              </div>

              <div className="space-y-2.5 max-h-[340px] overflow-y-auto pr-1">
                {labReadinessCards.length === 0 ? (
                  <div className="p-8 text-center rounded-2xl bg-slate-50 border-2 border-dashed border-slate-200 text-slate-400 space-y-1.5">
                    <Monitor className="w-7 h-7 mx-auto text-slate-300" />
                    <p className="text-xs font-black text-slate-600">No laboratories registered yet</p>
                    <p className="text-[10.5px]">
                      Campus Labs from PostgreSQL will appear here automatically with live workstation counts.
                    </p>
                  </div>
                ) : (
                  labReadinessCards.map((lab) => {
                    const isInactive =
                      lab.labStatus.toUpperCase() === 'INACTIVE' ||
                      lab.labStatus.toUpperCase() === 'OFFLINE';
                    const isMaint =
                      lab.labStatus.toUpperCase().includes('MAINT') ||
                      lab.maintenance > 0 ||
                      lab.activeMaintTasks > 0;
                    const totalRef = lab.registered > 0 ? lab.registered : lab.capacity;
                    const pctReady = totalRef > 0 ? Math.round((lab.available / totalRef) * 100) : 0;

                    return (
                      <div
                        key={lab.id}
                        onClick={() => {
                          setSearchQuery(lab.shortName);
                          setActiveBottomTab(lab.selectedDateBookings > 0 ? 'REQUESTS' : 'MAINTENANCE');
                        }}
                        className="card-extruded-lift p-3.5 rounded-2xl border-2 border-slate-200 hover:border-blue-500 bg-slate-50/90 shadow-[0_3px_0_#cbd5e1] cursor-pointer space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-black text-slate-900 truncate">{lab.shortName}</p>
                            <span className="text-[10px] font-mono font-bold text-slate-500">
                              {lab.roomCode} • Capacity: {lab.capacity || lab.registered} PCs
                            </span>
                          </div>
                          <span
                            className={`px-2 py-0.5 rounded-lg text-[9px] font-mono font-black uppercase shrink-0 ${
                              isInactive
                                ? 'bg-rose-600 text-white'
                                : isMaint
                                ? 'bg-amber-400 text-slate-950'
                                : 'bg-emerald-600 text-white'
                            }`}
                          >
                            {isInactive ? 'Offline' : isMaint ? 'Under Maint' : lab.labStatus}
                          </span>
                        </div>

                        <div className="grid grid-cols-4 gap-1 text-center text-[9.5px] font-mono font-black">
                          <div className="bg-emerald-50 border border-emerald-200 rounded-lg py-1 text-emerald-700">
                            {lab.available} Avail
                          </div>
                          <div className="bg-blue-50 border border-blue-200 rounded-lg py-1 text-blue-700">
                            {lab.inUse} Use
                          </div>
                          <div className="bg-amber-50 border border-amber-200 rounded-lg py-1 text-amber-800">
                            {lab.maintenance} Maint
                          </div>
                          <div className="bg-rose-50 border border-rose-200 rounded-lg py-1 text-rose-700">
                            {lab.offline} Off
                          </div>
                        </div>

                        <div className="space-y-1">
                          <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-gradient-to-r from-emerald-500 to-blue-500 rounded-full transition-all"
                              style={{ width: `${Math.min(100, pctReady)}%` }}
                            />
                          </div>
                          <div className="flex items-center justify-between text-[9.5px] font-mono text-slate-500">
                            <span>
                              {lab.activeMaintTasks} Maint Task(s) • {lab.selectedDateBookings} Booking(s)
                            </span>
                            <span className="text-blue-600 font-black">Filter Lab &rarr;</span>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setActiveBottomTab('REQUESTS');
              }}
              className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 text-cyan-300 font-black text-xs rounded-2xl shadow-[0_4px_0_#020617] cursor-pointer transition"
            >
              View Instructor Requests ({instructorReservations.length})
            </button>
          </div>

          {/* CENTER (5 COLS): UNIFIED TACTILE KEYCAP CALENDAR */}
          <div className="lg:col-span-5 bg-white p-5 rounded-3xl border-2 border-slate-300 shadow-[0_7px_0_#cbd5e1] flex flex-col justify-between space-y-4">
            <div className="space-y-3">
              <div className="flex justify-between items-center">
                <div>
                  <span className="text-[10px] font-mono font-black text-blue-600 uppercase block">
                    UNIFIED MAINTENANCE &amp; RESERVATION CALENDAR
                  </span>
                  <h4 className="text-lg font-black text-slate-900">{currentMonthYearHeader}</h4>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setActiveMonthDate((p) => new Date(p.getFullYear(), p.getMonth() - 1, 1))
                    }
                    className="p-2 bg-slate-100 hover:bg-slate-200 rounded-xl border border-slate-300 shadow-[0_3px_0_#94a3b8] cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4 text-slate-800" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const now = new Date();
                      setActiveMonthDate(new Date(now.getFullYear(), now.getMonth(), 1));
                      setSelectedDate(getTodayIsoDate());
                    }}
                    className="px-2.5 py-1.5 bg-blue-600 text-white rounded-xl font-mono text-[10px] font-black shadow-[0_3px_0_#1e3a8a] cursor-pointer"
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setActiveMonthDate((p) => new Date(p.getFullYear(), p.getMonth() + 1, 1))
                    }
                    className="p-2 bg-slate-100 hover:bg-slate-200 rounded-xl border border-slate-300 shadow-[0_3px_0_#94a3b8] cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4 text-slate-800" />
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between text-[10px] font-mono font-black bg-slate-900 text-white px-3.5 py-2 rounded-2xl border border-slate-700">
                <span className="flex items-center gap-1.5 text-amber-300">
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-500 inline-block" />
                  MAINTENANCE TASK
                </span>
                <span className="flex items-center gap-1.5 text-emerald-300">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 inline-block" />
                  INSTRUCTOR RESERVATION
                </span>
              </div>

              <div className="grid grid-cols-7 gap-1.5 text-center text-xs font-black">
                {DAY_NAMES.map((day) => (
                  <span key={day} className="text-[10px] font-mono text-slate-500 py-1 uppercase">
                    {day}
                  </span>
                ))}

                {calendarDays.map((item, idx) => {
                  if (!item) return <div key={`empty-${idx}`} className="py-2" />;
                  const { dayNumber, dateString } = item;
                  const hasMaint = tasks.some((t) => t.scheduledDate === dateString);
                  const hasRes = instructorReservations.some((r) => r.date === dateString);
                  const isSelected = selectedDate === dateString;

                  return (
                    <button
                      key={dateString}
                      type="button"
                      onClick={() => setSelectedDate(dateString)}
                      className={`py-2 rounded-2xl text-xs font-mono font-black cursor-pointer relative flex flex-col items-center justify-center border ${
                        isSelected
                          ? 'bg-gradient-to-b from-blue-500 to-blue-700 text-white border-blue-400 keycap-tactile-active z-10'
                          : hasMaint && hasRes
                          ? 'bg-gradient-to-b from-amber-50 to-emerald-50 text-slate-900 border-blue-300 keycap-tactile'
                          : hasMaint
                          ? 'bg-amber-50 text-amber-900 border-amber-300 keycap-tactile'
                          : hasRes
                          ? 'bg-emerald-50 text-emerald-900 border-emerald-300 keycap-tactile'
                          : 'bg-slate-50 text-slate-800 border-slate-200 keycap-tactile'
                      }`}
                    >
                      <span>{dayNumber}</span>
                      <div className="flex items-center gap-1 absolute bottom-1">
                        {hasMaint && (
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              isSelected ? 'bg-amber-300' : 'bg-rose-500'
                            }`}
                          />
                        )}
                        {hasRes && (
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              isSelected ? 'bg-cyan-200' : 'bg-emerald-500'
                            }`}
                          />
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* DAILY AGENDA WELL */}
            <div className="bg-slate-950 text-white p-3.5 rounded-2xl border-2 border-slate-800 shadow-inner space-y-2">
              <div className="flex items-center justify-between text-[10.5px] font-mono border-b border-slate-800 pb-1.5">
                <span className="font-black text-cyan-300">
                  AGENDA // {selectedDate} ({getDayNameFromIso(selectedDate).toUpperCase()})
                </span>
                <span className="text-slate-400">
                  {selectedDateMaintenanceTasks.length} Maint • {selectedDateReservations.length} Res
                </span>
              </div>

              <div className="space-y-1.5 max-h-32 overflow-y-auto pr-1">
                {selectedDateMaintenanceTasks.map((m) => (
                  <div
                    key={m.id}
                    onClick={() => setInspectingTask(m)}
                    className="p-2 rounded-xl bg-slate-900 border border-rose-500/40 hover:border-rose-400 flex items-center justify-between gap-2 text-[10.5px] cursor-pointer"
                  >
                    <span className="truncate font-bold">
                      <strong className="text-rose-400 mr-1.5">{m.pcRange}</strong>
                      {m.title}
                    </span>
                    <span className="font-mono text-[9.5px] text-amber-300 shrink-0">{m.status}</span>
                  </div>
                ))}

                {selectedDateReservations.map((r) => (
                  <div
                    key={r.id}
                    onClick={() => {
                      setInspectingRequest(r);
                      setDecisionNote(r.adminNote || '');
                    }}
                    className="p-2 rounded-xl bg-slate-900 border border-emerald-500/40 hover:border-emerald-400 flex items-center justify-between gap-2 text-[10.5px] cursor-pointer"
                  >
                    <span className="truncate font-bold">
                      <strong className="text-emerald-300 mr-1.5">{r.labRoom.split('(')[0].trim()}</strong>
                      {r.title} ({r.reservedBy})
                    </span>
                    <span className="font-mono text-[9.5px] text-cyan-300 shrink-0">{r.status}</span>
                  </div>
                ))}

                {selectedDateMaintenanceTasks.length === 0 &&
                  selectedDateReservations.length === 0 && (
                    <p className="text-center py-3 text-[10.5px] font-mono text-slate-500">
                      No maintenance tasks or reservations on {selectedDate}.
                    </p>
                  )}
              </div>
            </div>
          </div>

          {/* RIGHT (3 COLS): OBSIDIAN LIVE SYNC & TOOLS VAULT */}
          <div className="lg:col-span-3 vault-obsidian-dark text-white p-5 rounded-3xl space-y-4 flex flex-col justify-between">
            <div className="space-y-4">
              <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
                <span className="text-[10px] font-mono font-black text-cyan-400 uppercase tracking-widest">
                  Live Sync &amp; Tools Vault
                </span>
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
              </div>

              <div className="space-y-2.5 text-xs font-mono">
                <div className="p-3 rounded-2xl bg-slate-900 border border-slate-800 flex justify-between items-center">
                  <span className="text-slate-300">Available PCs</span>
                  <strong className="text-emerald-400">{wsSummary.available}/{wsSummary.total}</strong>
                </div>
                <div className="p-3 rounded-2xl bg-slate-900 border border-slate-800 flex justify-between items-center">
                  <span className="text-slate-300">In Use (QR)</span>
                  <strong className="text-sky-300">{wsSummary.inUse} Active</strong>
                </div>
                <div className="p-3 rounded-2xl bg-slate-900 border border-slate-800 flex justify-between items-center">
                  <span className="text-slate-300">Maint Locked</span>
                  <strong className="text-amber-300">{wsSummary.maintenance} Blocked</strong>
                </div>
                <div className="p-3 rounded-2xl bg-slate-900 border border-slate-800 flex justify-between items-center">
                  <span className="text-slate-300">Reservations</span>
                  <strong className="text-cyan-300">{instructorReservations.length} Live</strong>
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <button
                type="button"
                onClick={() => setIsQrModalOpenLocal(true)}
                className="w-full py-2.5 bg-slate-800 hover:bg-slate-700 text-white font-black text-xs rounded-2xl border border-slate-600 cursor-pointer flex items-center justify-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5 text-cyan-300" /> Print QR Tags
              </button>
              <button
                type="button"
                onClick={handleExportCsv}
                className="w-full py-2.5 bg-slate-800 hover:bg-slate-700 text-cyan-300 font-black text-xs rounded-2xl border border-slate-600 cursor-pointer flex items-center justify-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" /> Export Fleet CSV
              </button>
              <button
                type="button"
                onClick={() => {
                  broadcastRealtimeEvent('WORKSTATIONS_UPDATED', { count: localWorkstations.length });
                  broadcastRealtimeEvent('MAINTENANCE_UPDATED', { count: tasks.length });
                  broadcastRealtimeEvent('RESERVATIONS_UPDATED', { count: instructorReservations.length });
                  void fetchAllData(true);
                  notify('Synchronized PostgreSQL Fleet, Maintenance & Reservations across all portals!');
                }}
                className="w-full py-3 bg-gradient-to-r from-cyan-400 to-blue-500 hover:from-cyan-300 hover:to-blue-400 text-slate-950 font-black text-xs rounded-2xl shadow-[0_4px_0_#1e3a8a] active:translate-y-0.5 transition cursor-pointer flex items-center justify-center gap-1.5"
              >
                <CheckCircle2 className="w-4 h-4" /> Sync All Portals
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* 4. ORGANIZED BOTTOM WORKSPACE NAVIGATION TABS + SEARCH (PC RIGS & WORKSTATION TABLE REMOVED) */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveBottomTab('MAINTENANCE')}
            className={`px-4 py-2 rounded-xl text-xs font-black transition cursor-pointer flex items-center gap-1.5 ${
              activeBottomTab === 'MAINTENANCE'
                ? 'bg-slate-900 text-amber-300 shadow-[0_4px_0_#b45309]'
                : 'bg-white text-slate-700 border border-slate-300 shadow-[0_3px_0_#cbd5e1]'
            }`}
          >
            <Wrench className="w-3.5 h-3.5" />
            <span>Maintenance Work Orders ({tasks.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveBottomTab('REQUESTS')}
            className={`px-4 py-2 rounded-xl text-xs font-black transition cursor-pointer flex items-center gap-1.5 ${
              activeBottomTab === 'REQUESTS'
                ? 'bg-slate-900 text-cyan-300 shadow-[0_4px_0_#0284c7]'
                : 'bg-white text-slate-700 border border-slate-300 shadow-[0_3px_0_#cbd5e1]'
            }`}
          >
            <Bell className="w-3.5 h-3.5" />
            <span>Instructor Requests ({instructorReservations.length})</span>
          </button>
        </div>

        <div className="flex items-center gap-2 bg-white px-3.5 py-2 rounded-2xl border-2 border-slate-300 shadow-inner w-full md:w-72 focus-within:border-blue-600">
          <Search className="w-4 h-4 text-blue-600 shrink-0" />
          <input
            type="text"
            placeholder="Search request, task, lab..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="bg-transparent border-none text-xs font-bold outline-none w-full text-slate-900 placeholder-slate-400"
          />
        </div>
      </div>

      {/* 5A. TAB: SCHEDULED MAINTENANCE WORK ORDERS */}
      {activeBottomTab === 'MAINTENANCE' && (
        <div className="bg-white p-5 sm:p-6 rounded-3xl border-2 border-slate-300 shadow-[0_7px_0_#cbd5e1] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-slate-100 pb-4">
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-black">
              {['ALL', 'PREVENTIVE', 'HARDWARE', 'SOFTWARE', 'CLEANING', 'INSPECTION'].map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`px-3 py-1.5 rounded-xl cursor-pointer ${
                    categoryFilter === cat
                      ? 'bg-blue-600 text-white shadow-[0_3px_0_#1e3a8a]'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-1.5 bg-slate-100 border-2 border-slate-300 rounded-xl text-xs font-black text-slate-800 outline-none cursor-pointer"
            >
              <option value="ALL">All Status</option>
              <option value="PENDING">Pending</option>
              <option value="IN_PROGRESS">In Progress</option>
              <option value="COMPLETED">Completed</option>
            </select>
          </div>

          <div className="overflow-x-auto rounded-2xl border-2 border-slate-200">
            <table className="w-full text-left text-xs font-semibold">
              <thead className="bg-slate-900 font-mono font-black uppercase text-[10px] text-cyan-300">
                <tr>
                  <th className="p-3.5">Task ID</th>
                  <th className="p-3.5">Title &amp; Category</th>
                  <th className="p-3.5">Laboratory &amp; Locked PCs</th>
                  <th className="p-3.5">Date</th>
                  <th className="p-3.5 text-center">Status</th>
                  <th className="p-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {filteredTasks.length > 0 ? (
                  filteredTasks.map((t) => (
                    <tr key={t.id} className="hover:bg-blue-50/50">
                      <td className="p-3.5 font-mono font-black text-blue-700">{t.id}</td>
                      <td className="p-3.5">
                        <div className="font-black text-slate-900">{t.title}</div>
                        <span className="text-[10px] font-mono text-slate-500">{t.category}</span>
                      </td>
                      <td className="p-3.5">
                        <div className="font-extrabold text-slate-900">{t.lab}</div>
                        <span className="inline-flex items-center gap-1 mt-0.5 px-2 py-0.5 rounded-lg bg-amber-50 border border-amber-300 font-mono text-[10.5px] font-black text-amber-800">
                          {t.status === 'COMPLETED' ? (
                            <Unlock className="w-3 h-3 text-emerald-600" />
                          ) : (
                            <Lock className="w-3 h-3 text-amber-600" />
                          )}
                          {t.pcRange === 'ALL' ? 'ALL PCs IN LAB' : t.pcRange}
                        </span>
                      </td>
                      <td className="p-3.5 font-mono text-slate-600">{t.scheduledDate}</td>
                      <td className="p-3.5 text-center">
                        <span
                          className={`px-2.5 py-1 rounded-xl font-mono text-[10px] font-black ${
                            t.status === 'COMPLETED'
                              ? 'bg-emerald-500 text-white'
                              : t.status === 'IN_PROGRESS'
                              ? 'bg-amber-500 text-slate-950'
                              : 'bg-blue-600 text-white'
                          }`}
                        >
                          {t.status}
                        </span>
                      </td>
                      <td className="p-3.5 text-right">
                        <div className="flex items-center justify-end gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => setInspectingTask(t)}
                            className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-900 text-slate-700 hover:text-cyan-300 rounded-xl border border-slate-300 font-black text-[10.5px] cursor-pointer inline-flex items-center gap-1 transition"
                          >
                            <Eye className="w-3.5 h-3.5" /> View
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingTask(t)}
                            className="px-2.5 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-xl font-black text-[10.5px] shadow-[0_2px_0_#1e3a8a] cursor-pointer inline-flex items-center gap-1 transition"
                          >
                            <Edit3 className="w-3.5 h-3.5" /> Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleToggleStatus(t)}
                            className="px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-600 text-emerald-700 hover:text-white rounded-xl border border-emerald-300 font-black text-[10.5px] cursor-pointer inline-flex items-center gap-1 transition"
                            title="Mark Completed or Reopen (Auto-Unlocks PCs)"
                          >
                            <Check className="w-3.5 h-3.5" />
                            {t.status === 'COMPLETED' ? 'Reopen' : 'Done'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeletingTask(t)}
                            className="px-2.5 py-1.5 bg-rose-50 hover:bg-rose-600 text-rose-600 hover:text-white rounded-xl border border-rose-300 font-black text-[10.5px] cursor-pointer inline-flex items-center gap-1 transition"
                            title="Delete Maintenance Order"
                          >
                            <Trash2 className="w-3.5 h-3.5" /> Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-slate-400 font-bold">
                      No maintenance work orders yet. Click &ldquo;Add Maintenance Task&rdquo; above to schedule maintenance and lock PCs.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 5B. TAB: INCOMING INSTRUCTOR RESERVATION REQUESTS (AUTO-SYNCED WITH INSTRUCTOR PORTAL) */}
      {activeBottomTab === 'REQUESTS' && (
        <div className="bg-white p-5 sm:p-6 rounded-3xl border-2 border-slate-300 shadow-[0_7px_0_#cbd5e1] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-slate-100 pb-4">
            <div>
              <span className="text-[10px] font-mono font-black text-amber-600 uppercase">
                INSTRUCTOR RESERVATION APPROVAL DESK
              </span>
              <h4 className="text-lg font-black text-slate-900">
                Incoming Lab Reservation Requests ({filteredReservations.length})
              </h4>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(['ALL', 'Pending', 'Approved', 'Under Maintenance', 'Rejected'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setResFilterStatus(st)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-black cursor-pointer transition ${
                    resFilterStatus === st
                      ? 'bg-slate-900 text-amber-300 shadow-[0_3px_0_#b45309]'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>

          {filteredReservations.length === 0 ? (
            <div className="p-10 text-center rounded-2xl bg-slate-50 border-2 border-dashed border-slate-200 text-slate-400 space-y-1.5">
              <Calendar className="w-8 h-8 mx-auto text-slate-300" />
              <p className="text-xs font-black text-slate-700">No reservation requests match this filter.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {filteredReservations.map((req) => {
                const labSummary = getLabPcSummary(req.labRoom);
                return (
                  <div
                    key={req.id}
                    onClick={() => {
                      setInspectingRequest(req);
                      setDecisionNote(req.adminNote || '');
                    }}
                    className={`card-extruded-lift p-4 rounded-2xl border-2 cursor-pointer flex flex-col justify-between space-y-3 ${
                      req.status === 'Pending'
                        ? 'bg-amber-50/70 border-amber-400 shadow-[0_6px_0_#fcd34d]'
                        : 'bg-white border-slate-200 hover:border-blue-400 shadow-[0_5px_0_#cbd5e1]'
                    }`}
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`px-2.5 py-0.5 rounded-lg text-[10px] font-mono font-black uppercase ${getResBadgeCls(
                            req.status
                          )}`}
                        >
                          {req.status}
                        </span>
                        <span className="font-mono text-[10px] font-black text-slate-500">
                          {req.date}
                        </span>
                      </div>

                      <h5 className="text-sm font-black text-slate-900 leading-snug">{req.title}</h5>
                      <p className="text-xs text-slate-600 line-clamp-2 font-medium">{req.purpose}</p>

                      {req.adminNote && (
                        <p className="text-[10.5px] font-mono font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg truncate">
                          Admin Note: {req.adminNote}
                        </p>
                      )}

                      <div className="p-2.5 rounded-xl bg-slate-900 text-white text-[10.5px] font-mono space-y-1">
                        <div className="flex justify-between">
                          <span className="text-sky-300 font-black">{req.labRoom.split('(')[0].trim()}</span>
                          <span className="text-emerald-300 font-black">
                            {labSummary.available}/{labSummary.total} PCs Free
                          </span>
                        </div>
                        <div className="flex justify-between text-slate-300">
                          <span className="flex items-center gap-1 truncate">
                            <User className="w-3 h-3 text-cyan-300 shrink-0" />
                            {req.reservedBy}
                          </span>
                          <span className="shrink-0">
                            {req.startTime} - {req.endTime}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div
                      className="grid grid-cols-4 gap-1.5 pt-1"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => void handleAdminReservationDecision(req, 'APPROVE')}
                        className="py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-[10px] shadow-[0_3px_0_#064e3b] cursor-pointer"
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleAdminReservationDecision(req, 'UNDER_MAINTENANCE')}
                        className="py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-[10px] shadow-[0_3px_0_#78350f] cursor-pointer"
                      >
                        Maint
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setInspectingRequest(req);
                          setDecisionNote(req.adminNote || '');
                        }}
                        className="py-1.5 rounded-xl bg-slate-900 hover:bg-blue-600 text-sky-300 hover:text-white font-black text-[10px] cursor-pointer"
                      >
                        Inspect
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeletingReservationId(req.id)}
                        title="Delete Reservation"
                        className="py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-black text-[10px] shadow-[0_3px_0_#881337] cursor-pointer flex items-center justify-center gap-1"
                      >
                        <Trash2 className="w-3 h-3" /> Delete
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* MODAL A: ADMIN RESERVATION REQUEST DECISION INSPECTOR */}
      {inspectingRequest && (() => {
        const labStats = getLabPcSummary(inspectingRequest.labRoom);
        return (
          <div className="fixed inset-0 z-[100] bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-3xl p-6 w-full max-w-lg max-h-[92vh] overflow-y-auto border-2 border-amber-400 shadow-[0_12px_0_#78350f,0_25px_50px_rgba(0,0,0,0.55)] space-y-4">
              <div className="flex justify-between items-center border-b border-slate-200 pb-3">
                <div className="flex items-center gap-2">
                  <Bell className="w-5 h-5 text-amber-600" />
                  <h3 className="text-base font-black text-slate-900">
                    Instructor Reservation Request
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setInspectingRequest(null)}
                  className="text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-4 rounded-2xl bg-gradient-to-r from-slate-900 via-blue-950 to-slate-900 text-white border border-blue-400/40 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <h4 className="text-sm font-black text-white">{inspectingRequest.title}</h4>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-mono font-black shrink-0 ${getResBadgeCls(
                      inspectingRequest.status
                    )}`}
                  >
                    {inspectingRequest.status}
                  </span>
                </div>
                <p className="text-xs text-slate-300 leading-relaxed">{inspectingRequest.purpose}</p>
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                  <span className="text-[10px] text-slate-400 font-mono uppercase block">Instructor</span>
                  <strong className="text-slate-900 font-black">{inspectingRequest.reservedBy}</strong>
                </div>
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                  <span className="text-[10px] text-slate-400 font-mono uppercase block">Laboratory</span>
                  <strong className="text-blue-700 font-black">{inspectingRequest.labRoom}</strong>
                </div>
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                  <span className="text-[10px] text-slate-400 font-mono uppercase block">Date &amp; Time</span>
                  <strong className="font-mono text-slate-900 font-black">
                    {inspectingRequest.date} • {inspectingRequest.startTime} - {inspectingRequest.endTime}
                  </strong>
                </div>
                <div className="p-3 bg-emerald-50 rounded-xl border border-emerald-200">
                  <span className="text-[10px] text-emerald-700 font-mono uppercase block">Live PC Readiness</span>
                  <strong className="font-mono text-emerald-800 font-black">
                    {labStats.available}/{labStats.total} Free (Req: {inspectingRequest.pcsReserved})
                  </strong>
                </div>
              </div>

              <div className="text-xs font-bold text-slate-700">
                <label className="block mb-1">Admin Response Note (Sent to Instructor &amp; Student)</label>
                <input
                  type="text"
                  placeholder="e.g. Approved — all PCs ready, or Under Maintenance until 2 PM..."
                  value={decisionNote}
                  onChange={(e) => setDecisionNote(e.target.value)}
                  className="w-full bg-slate-50 border-2 border-slate-300 p-2.5 rounded-xl text-slate-900 outline-none focus:border-blue-600"
                />
              </div>

              <div className="space-y-2 pt-2 border-t border-slate-200">
                <span className="text-[10px] font-mono font-black text-slate-500 uppercase block">
                  Select Admin Action (Updates PostgreSQL &amp; Notifies Instructor &amp; Student)
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => void handleAdminReservationDecision(inspectingRequest, 'APPROVE')}
                    className="py-2.5 px-3 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-black shadow-[0_4px_0_#064e3b] cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    <CheckCircle2 className="w-4 h-4" /> Approve Booking
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleAdminReservationDecision(inspectingRequest, 'SET_LAB_AVAILABLE')}
                    className="py-2.5 px-3 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-black shadow-[0_4px_0_#1e3a8a] cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    <Monitor className="w-4 h-4" /> Set Lab Available &amp; Approve
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleAdminReservationDecision(inspectingRequest, 'UNDER_MAINTENANCE')}
                    className="py-2.5 px-3 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-xl text-xs font-black shadow-[0_4px_0_#78350f] cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    <Wrench className="w-4 h-4" /> Under Maintenance (Lock PCs)
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleAdminReservationDecision(inspectingRequest, 'SET_LAB_OFFLINE')}
                    className="py-2.5 px-3 bg-slate-900 hover:bg-slate-800 text-rose-300 rounded-xl text-xs font-black shadow-[0_4px_0_#020617] cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    <PowerOff className="w-4 h-4" /> Set Lab Offline
                  </button>
                </div>

                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => void handleAdminReservationDecision(inspectingRequest, 'REJECT')}
                    className="flex-1 py-2.5 bg-rose-600 hover:bg-rose-500 text-white rounded-xl text-xs font-black shadow-[0_4px_0_#881337] cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    <XCircle className="w-4 h-4" /> Reject
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeletingReservationId(inspectingRequest.id)}
                    className="px-4 py-2.5 bg-rose-100 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-300 rounded-xl text-xs font-black cursor-pointer flex items-center justify-center gap-1"
                  >
                    <Trash2 className="w-4 h-4" /> Delete
                  </button>
                  <button
                    type="button"
                    onClick={() => setInspectingRequest(null)}
                    className="px-5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-black cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODAL B: ADD MAINTENANCE TASK */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-[100] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-6 w-full max-w-lg max-h-[92vh] overflow-y-auto shadow-[0_12px_0_#1e3a8a,0_25px_50px_rgba(0,0,0,0.5)] space-y-4 border-2 border-blue-400">
            <div className="flex justify-between items-center border-b border-slate-200 pb-3">
              <h4 className="text-base font-black text-slate-900 flex items-center gap-2">
                <Plus className="w-4 h-4 text-blue-600" />
                <span>Add Preventive Maintenance Task</span>
              </h4>
              <button type="button" onClick={() => setIsAddModalOpen(false)} className="cursor-pointer text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleCreateTask(e)} className="space-y-3.5 text-xs font-bold text-slate-700">
              <div>
                <label className="block mb-1">
                  Maintenance Reason / Task Title <span className="text-rose-600">*</span>
                </label>
                <input
                  type="text"
                  autoFocus
                  placeholder="e.g. Thermal Paste Servicing, OS Re-imaging, Network Check"
                  value={newTask.title}
                  onChange={(e) => setNewTask({ ...newTask, title: e.target.value })}
                  className="w-full px-3 py-2.5 bg-slate-50 border-2 border-slate-300 rounded-xl outline-none focus:border-blue-600 font-black text-slate-900"
                  required
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block mb-1">
                    Target Laboratory <span className="text-rose-600">*</span>
                  </label>
                  <select
                    value={newTask.lab}
                    onChange={(e) => {
                      setNewTask({ ...newTask, lab: e.target.value });
                      setNewTaskSelectedPcs([]);
                    }}
                    className="w-full px-3 py-2.5 bg-slate-50 border-2 border-slate-300 rounded-xl outline-none focus:border-blue-600 font-bold text-slate-900 cursor-pointer"
                    required
                  >
                    <option value="All Labs">All Labs (Campus-Wide)</option>
                    {dynamicLabNames.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block mb-1">Category</label>
                  <select
                    value={newTask.category}
                    onChange={(e) =>
                      setNewTask({ ...newTask, category: e.target.value as MaintenanceTask['category'] })
                    }
                    className="w-full px-2.5 py-2.5 bg-slate-50 border-2 border-slate-300 rounded-xl font-bold text-slate-900 cursor-pointer"
                  >
                    <option value="PREVENTIVE">PREVENTIVE</option>
                    <option value="HARDWARE">HARDWARE</option>
                    <option value="SOFTWARE">SOFTWARE</option>
                    <option value="CLEANING">CLEANING</option>
                    <option value="INSPECTION">INSPECTION</option>
                  </select>
                </div>
              </div>

              <div className="space-y-2">
                <label className="block">Workstation Lock Scope</label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'ALL_LAB', label: 'Entire Lab (ALL)' },
                      { id: 'SPECIFIC_PCS', label: 'Select PCs' },
                      { id: 'CUSTOM_RANGE', label: 'Custom Range' }
                    ] as const
                  ).map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => setNewTaskScope(mode.id)}
                      className={`py-2 px-2 rounded-xl font-mono text-[10.5px] font-black border-2 cursor-pointer transition ${
                        newTaskScope === mode.id
                          ? 'bg-slate-900 text-cyan-300 border-slate-900 shadow-[0_3px_0_#020617]'
                          : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>

                {newTaskScope === 'SPECIFIC_PCS' && (
                  <div className="p-3 rounded-2xl bg-slate-50 border-2 border-slate-200 space-y-2">
                    <div className="flex items-center justify-between text-[10.5px] font-mono">
                      <span className="text-slate-600 font-black">
                        Pick PCs ({newTaskSelectedPcs.length} selected)
                      </span>
                      {pcsForNewTaskLab.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setNewTaskSelectedPcs(
                              newTaskSelectedPcs.length === pcsForNewTaskLab.length
                                ? []
                                : pcsForNewTaskLab.map((p) => p.id)
                            )
                          }
                          className="text-blue-600 hover:underline font-black cursor-pointer"
                        >
                          {newTaskSelectedPcs.length === pcsForNewTaskLab.length ? 'Clear All' : 'Select All'}
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                      {pcsForNewTaskLab.length === 0 ? (
                        <p className="text-[11px] text-slate-400">
                          No PCs listed in this lab yet. Use &quot;Entire Lab (ALL)&quot; or &quot;Custom Range&quot;.
                        </p>
                      ) : (
                        pcsForNewTaskLab.map((pc) => {
                          const picked = newTaskSelectedPcs.includes(pc.id);
                          return (
                            <button
                              key={pc.id}
                              type="button"
                              onClick={() =>
                                setNewTaskSelectedPcs((prev) =>
                                  prev.includes(pc.id) ? prev.filter((x) => x !== pc.id) : [...prev, pc.id]
                                )
                              }
                              className={`px-2.5 py-1 rounded-xl font-mono text-[10.5px] font-black border cursor-pointer inline-flex items-center gap-1 ${
                                picked
                                  ? 'bg-amber-500 text-slate-950 border-amber-600'
                                  : 'bg-white text-slate-700 border-slate-300 hover:border-amber-400'
                              }`}
                            >
                              {picked && <Check className="w-3 h-3" />}
                              {pc.id}
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}

                {newTaskScope === 'CUSTOM_RANGE' && (
                  <input
                    type="text"
                    list="workstation-node-datalist"
                    value={newTaskCustomRange}
                    onChange={(e) => setNewTaskCustomRange(e.target.value)}
                    placeholder="e.g. PC-001 to PC-005 or PC-002, PC-005"
                    className="w-full px-3 py-2.5 bg-slate-50 border-2 border-slate-300 rounded-xl outline-none focus:border-blue-600 font-mono font-bold text-slate-900"
                    required
                  />
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                <div>
                  <label className="block mb-1">Scheduled Date</label>
                  <input
                    type="date"
                    value={newTask.scheduledDate}
                    onChange={(e) => setNewTask({ ...newTask, scheduledDate: e.target.value })}
                    className="w-full px-3 py-2.5 bg-slate-50 border-2 border-slate-300 rounded-xl font-mono text-slate-900"
                    required
                  />
                </div>

                <div className="p-3 rounded-2xl bg-amber-50 border-2 border-amber-300 text-[10.5px] text-amber-950">
                  <span className="font-mono font-black uppercase text-amber-800 flex items-center gap-1">
                    <Lock className="w-3 h-3" /> Live Student QR Banner
                  </span>
                  <span className="block mt-0.5 font-bold">
                    {newTaskScope === 'ALL_LAB'
                      ? `Locks ALL PCs in ${newTask.lab || 'Lab'} (${previewAffectedPcs.length} matched)`
                      : `${previewAffectedPcs.length} workstation(s) will show Under Maintenance`}
                  </span>
                </div>
              </div>

              <div>
                <label className="block mb-1">Notes / Maintenance Details</label>
                <textarea
                  value={newTask.notes}
                  onChange={(e) => setNewTask({ ...newTask, notes: e.target.value })}
                  placeholder="Additional servicing details shown when a student scans a locked PC..."
                  className="w-full px-3 py-2 bg-slate-50 border-2 border-slate-300 rounded-xl h-16 resize-none outline-none focus:border-blue-600 text-slate-900"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="px-4 py-2 bg-slate-100 text-slate-700 font-bold rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!newTask.title.trim() || !newTask.lab.trim() || !computedNewTaskPcRange}
                  className="btn-press-bevel px-5 py-2 bg-blue-600 disabled:opacity-50 text-white font-black rounded-xl cursor-pointer inline-flex items-center gap-1.5"
                >
                  <Lock className="w-3.5 h-3.5" /> Save &amp; Lock PCs
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL C: EDIT MAINTENANCE TASK */}
      {editingTask && (
        <div className="fixed inset-0 z-[100] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-6 w-full max-w-md max-h-[90vh] overflow-y-auto shadow-[0_12px_0_#1e3a8a,0_25px_50px_rgba(0,0,0,0.5)] space-y-4 border-2 border-blue-400">
            <div className="flex justify-between items-center border-b border-slate-200 pb-3">
              <h4 className="text-base font-black text-slate-900">Edit Task ({editingTask.id})</h4>
              <button type="button" onClick={() => setEditingTask(null)} className="cursor-pointer text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveEditTask(e)} className="space-y-3 text-xs font-bold text-slate-700">
              <div>
                <label className="block mb-1">Task Title</label>
                <input
                  type="text"
                  value={editingTask.title}
                  onChange={(e) => setEditingTask({ ...editingTask, title: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 border-2 border-slate-300 rounded-xl font-black text-slate-900"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1">Laboratory</label>
                  <input
                    type="text"
                    list="mnt-lab-list"
                    value={editingTask.lab}
                    onChange={(e) => setEditingTask({ ...editingTask, lab: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border-2 border-slate-300 rounded-xl text-slate-900"
                    required
                  />
                </div>
                <div>
                  <label className="block mb-1">PC Scope / Range</label>
                  <input
                    type="text"
                    list="workstation-node-datalist"
                    value={editingTask.pcRange}
                    onChange={(e) => setEditingTask({ ...editingTask, pcRange: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border-2 border-slate-300 rounded-xl font-mono text-slate-900"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block mb-1">Category</label>
                  <select
                    value={editingTask.category}
                    onChange={(e) =>
                      setEditingTask({ ...editingTask, category: e.target.value as MaintenanceTask['category'] })
                    }
                    className="w-full px-2 py-2 bg-slate-50 border-2 border-slate-300 rounded-xl"
                  >
                    <option value="PREVENTIVE">PREVENTIVE</option>
                    <option value="HARDWARE">HARDWARE</option>
                    <option value="SOFTWARE">SOFTWARE</option>
                    <option value="CLEANING">CLEANING</option>
                    <option value="INSPECTION">INSPECTION</option>
                  </select>
                </div>
                <div>
                  <label className="block mb-1">Status</label>
                  <select
                    value={editingTask.status}
                    onChange={(e) => setEditingTask({ ...editingTask, status: e.target.value as MaintenanceTask['status'] })}
                    className="w-full px-2 py-2 bg-slate-50 border-2 border-slate-300 rounded-xl"
                  >
                    <option value="PENDING">PENDING</option>
                    <option value="IN_PROGRESS">IN_PROGRESS</option>
                    <option value="COMPLETED">COMPLETED</option>
                  </select>
                </div>
                <div>
                  <label className="block mb-1">Date</label>
                  <input
                    type="date"
                    value={editingTask.scheduledDate}
                    onChange={(e) => setEditingTask({ ...editingTask, scheduledDate: e.target.value })}
                    className="w-full px-2 py-2 bg-slate-50 border-2 border-slate-300 rounded-xl font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block mb-1">Notes</label>
                <textarea
                  value={editingTask.notes || ''}
                  onChange={(e) => setEditingTask({ ...editingTask, notes: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 border-2 border-slate-300 rounded-xl h-16 resize-none outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setEditingTask(null)}
                  className="px-4 py-2 bg-slate-100 text-slate-700 font-bold rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn-press-bevel px-5 py-2 bg-blue-600 text-white font-black rounded-xl cursor-pointer"
                >
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL D: REGISTER NEW WORKSTATION ASSET (AUTO PER-LAB TAG + DUAL SINGLE/MULTI + ALL LABS) */}
      {isRegisterAssetModalOpen && (
        <div className="fixed inset-0 z-[100] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white p-6 rounded-3xl shadow-[0_12px_0_#1e3a8a,0_25px_50px_rgba(0,0,0,0.5)] max-w-md w-full max-h-[90vh] overflow-y-auto space-y-4 border-2 border-blue-400">
            <div className="flex justify-between items-center border-b border-slate-200 pb-3">
              <h3 className="font-black text-slate-900 text-base flex items-center gap-2">
                <Monitor className="w-5 h-5 text-blue-600" />
                <span>Add / Register Workstation</span>
              </h3>
              <button type="button" onClick={() => setIsRegisterAssetModalOpen(false)} className="cursor-pointer text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={(e) => void handleRegisterAsset(e)} className="space-y-3 text-xs font-bold text-slate-700">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label>Assigned Laboratory</label>
                    {selectedAssignLabStats && (
                      <span className="text-[10px] font-mono font-black text-blue-600">
                        {selectedAssignLabStats.count} PCs
                      </span>
                    )}
                  </div>
                  <select
                    value={newAssetLab}
                    onChange={(e) => handleAssignedLabChange(e.target.value)}
                    className="w-full bg-slate-50 border-2 border-slate-300 p-2.5 rounded-xl font-bold text-slate-900 cursor-pointer"
                    required
                  >
                    <option value="">Select laboratory...</option>
                    {dynamicLabNames.length > 0 && (
                      <option value={ALL_LABS_VALUE}>
                        All Labs ({dynamicLabNames.length} Labs)
                      </option>
                    )}
                    {dynamicLabNames.map((name) => {
                      const info = getLabPcInfo(name);
                      return (
                        <option key={name} value={name}>
                          {name} ({info.count} PCs)
                        </option>
                      );
                    })}
                  </select>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label>Workstation Tag</label>
                    {selectedAssignLabStats && newAssetCode !== selectedAssignLabStats.nextCode && (
                      <button
                        type="button"
                        onClick={() => setNewAssetCode(selectedAssignLabStats.nextCode)}
                        className="text-[9.5px] font-mono text-blue-600 hover:underline cursor-pointer"
                      >
                        Next: {selectedAssignLabStats.nextCode}
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    placeholder="e.g. PC-001"
                    value={newAssetCode}
                    onChange={(e) => setNewAssetCode(e.target.value)}
                    readOnly={newAssetLab === ALL_LABS_VALUE}
                    className="w-full bg-slate-50 border-2 border-slate-300 p-2.5 rounded-xl font-mono font-black text-slate-900"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 items-end">
                <div>
                  <label className="block mb-1">
                    {newAssetLab === ALL_LABS_VALUE ? 'PCs to Add (Per Lab)' : 'PCs to Add (Single / Multiple)'}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={60}
                    value={newAssetCount}
                    onChange={(e) => setNewAssetCount(Math.max(1, Math.min(60, Number(e.target.value) || 1)))}
                    className="w-full bg-slate-50 border-2 border-slate-300 p-2.5 rounded-xl font-mono font-black text-slate-900"
                    required
                  />
                </div>

                <div className="p-2.5 rounded-xl bg-slate-900 text-cyan-300 font-mono text-[10px] border border-slate-700">
                  {newAssetLab === ALL_LABS_VALUE ? (
                    <span>
                      Adding <strong>{newAssetCount}</strong> PC(s) in each of{' '}
                      <strong>{dynamicLabNames.length}</strong> labs ({newAssetCount * dynamicLabNames.length} total)
                    </span>
                  ) : newAssetCount > 1 ? (
                    <span>
                      Range: <strong>{newAssetCode || 'PC-001'}</strong> &rarr;{' '}
                      <strong>{incrementPcTag(newAssetCode || 'PC-001', newAssetCount - 1)}</strong>
                    </span>
                  ) : (
                    <span>
                      Single PC: <strong>{newAssetCode || 'PC-001'}</strong>
                    </span>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {(['Available', 'In Use', 'Maintenance', 'Offline'] as const).map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => setNewAssetAvailability(opt)}
                    className={`py-2 px-2.5 rounded-xl font-mono text-[10.5px] font-black border-2 cursor-pointer ${
                      newAssetAvailability === opt
                        ? 'bg-blue-600 text-white border-blue-700'
                        : 'bg-slate-50 text-slate-600 border-slate-200'
                    }`}
                  >
                    {opt}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1">CPU</label>
                  <input
                    type="text"
                    placeholder="e.g. Core i7-13700"
                    value={newAssetCpu}
                    onChange={(e) => setNewAssetCpu(e.target.value)}
                    className="w-full bg-slate-50 border-2 border-slate-300 p-2.5 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block mb-1">RAM</label>
                  <input
                    type="text"
                    placeholder="e.g. 32GB DDR5"
                    value={newAssetRam}
                    onChange={(e) => setNewAssetRam(e.target.value)}
                    className="w-full bg-slate-50 border-2 border-slate-300 p-2.5 rounded-xl"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1">GPU / Storage</label>
                  <input
                    type="text"
                    placeholder="e.g. 1TB NVMe SSD"
                    value={newAssetStorage}
                    onChange={(e) => setNewAssetStorage(e.target.value)}
                    className="w-full bg-slate-50 border-2 border-slate-300 p-2.5 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block mb-1">Static IP</label>
                  <input
                    type="text"
                    placeholder="e.g. 10.101.0.101"
                    value={newAssetIp}
                    onChange={(e) => setNewAssetIp(e.target.value)}
                    className="w-full bg-slate-50 border-2 border-slate-300 p-2.5 rounded-xl font-mono"
                  />
                </div>
              </div>

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setIsRegisterAssetModalOpen(false)}
                  className="w-1/2 py-2.5 bg-slate-100 text-slate-700 font-black rounded-2xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isRegisteringAsset}
                  className="btn-press-bevel w-1/2 py-2.5 bg-blue-600 disabled:opacity-50 text-white font-black rounded-2xl cursor-pointer"
                >
                  {isRegisteringAsset ? 'Saving...' : 'Save & Sync'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL F: INSPECT TASK */}
      {inspectingTask && (
        <div className="fixed inset-0 z-[100] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-6 w-full max-w-sm shadow-[0_12px_0_#1e3a8a,0_25px_50px_rgba(0,0,0,0.5)] border-2 border-blue-400 space-y-4">
            <div className="flex justify-between items-center border-b border-slate-200 pb-3">
              <h4 className="text-base font-black text-slate-900">Task ({inspectingTask.id})</h4>
              <button
                type="button"
                onClick={() => setInspectingTask(null)}
                className="cursor-pointer text-slate-400"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 text-xs space-y-2">
              <div className="flex justify-between gap-2"><span className="text-slate-400">Title:</span><strong className="text-right">{inspectingTask.title}</strong></div>
              <div className="flex justify-between gap-2"><span className="text-slate-400">Category:</span><strong>{inspectingTask.category}</strong></div>
              <div className="flex justify-between gap-2"><span className="text-slate-400">Lab:</span><strong className="text-blue-700 text-right">{inspectingTask.lab}</strong></div>
              <div className="flex justify-between gap-2"><span className="text-slate-400">Locked PCs:</span><strong className="font-mono text-amber-700">{inspectingTask.pcRange}</strong></div>
              <div className="flex justify-between gap-2"><span className="text-slate-400">Date:</span><strong className="font-mono">{inspectingTask.scheduledDate}</strong></div>
              <div className="flex justify-between gap-2"><span className="text-slate-400">Status:</span><strong className="font-mono text-emerald-700">{inspectingTask.status}</strong></div>
              {inspectingTask.notes && (
                <div className="pt-2 border-t border-slate-200">
                  <span className="text-slate-400 block mb-0.5">Notes:</span>
                  <p className="text-slate-700 font-medium">{inspectingTask.notes}</p>
                </div>
              )}
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  const target = inspectingTask;
                  setInspectingTask(null);
                  setEditingTask(target);
                }}
                className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-500 text-white font-black rounded-2xl text-xs cursor-pointer"
              >
                Edit
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = inspectingTask;
                  setInspectingTask(null);
                  setDeletingTask(target);
                }}
                className="flex-1 py-2.5 bg-rose-600 hover:bg-rose-500 text-white font-black rounded-2xl text-xs cursor-pointer"
              >
                Delete
              </button>
              <button
                type="button"
                onClick={() => setInspectingTask(null)}
                className="px-4 py-2.5 bg-slate-900 text-white font-black rounded-2xl text-xs cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL G: DIRECT DELETE CONFIRMATIONS */}
      {(deletingTask || deletingReservationId) && (
        <div className="fixed inset-0 z-[100] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-6 max-w-sm w-full space-y-4 text-center shadow-[0_10px_0_#9f1239,0_25px_50px_rgba(0,0,0,0.5)] border-2 border-rose-400">
            <div className="w-12 h-12 bg-rose-50 text-rose-600 rounded-2xl flex items-center justify-center mx-auto border border-rose-200">
              <ShieldAlert className="w-6 h-6" />
            </div>
            <div>
              <h4 className="font-black text-slate-900 text-base">
                {deletingTask ? `Delete Task ${deletingTask.id}?` : 'Delete Lab Reservation?'}
              </h4>
              <p className="text-xs text-slate-500 mt-1">
                {deletingTask
                  ? 'This permanently removes the maintenance order from PostgreSQL and unlocks all covered workstations.'
                  : 'This permanently deletes the lab reservation from PostgreSQL and syncs across portals.'}
              </p>
            </div>
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setDeletingTask(null);
                  setDeletingReservationId(null);
                }}
                className="flex-1 py-2.5 bg-slate-100 text-slate-700 font-bold text-xs rounded-2xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  if (deletingTask) void handleConfirmDeleteTask();
                  else if (deletingReservationId) void handleDeleteReservation(deletingReservationId);
                }}
                className="flex-1 py-2.5 bg-rose-600 text-white font-black text-xs rounded-2xl shadow-[0_4px_0_#881337] cursor-pointer"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL H: PRINT QR TAGS */}
      {isQrModalOpenLocal && (
        <div className="fixed inset-0 z-[100] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-6 max-w-lg w-full max-h-[90vh] overflow-y-auto space-y-4 shadow-[0_12px_0_#1e3a8a,0_25px_50px_rgba(0,0,0,0.5)] border-2 border-blue-400">
            <div className="flex justify-between items-center border-b border-slate-200 pb-3">
              <h4 className="text-base font-black text-slate-900 flex items-center gap-2">
                <QrCode className="w-5 h-5 text-blue-600" />
                <span>Workstation QR Tags ({localWorkstations.length})</span>
              </h4>
              <button type="button" onClick={() => setIsQrModalOpenLocal(false)} className="cursor-pointer text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-3 max-h-72 overflow-y-auto p-1">
              {localWorkstations.map((pc) => (
                <div key={pc.id} className="p-3 rounded-2xl border-2 border-slate-200 text-center space-y-1 bg-slate-50">
                  <QrCode className="w-10 h-10 text-slate-900 mx-auto" />
                  <p className="text-xs font-mono font-black text-blue-700">{pc.id}</p>
                  <p className="text-[10px] font-bold text-slate-500">{pc.lab.split('(')[0].trim()}</p>
                </div>
              ))}
            </div>

            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={() => setIsQrModalOpenLocal(false)}
                className="w-1/2 py-2.5 bg-slate-100 text-slate-700 font-black rounded-2xl text-xs cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => {
                  window.print();
                  setIsQrModalOpenLocal(false);
                }}
                className="btn-press-bevel w-1/2 py-2.5 bg-blue-600 text-white font-black rounded-2xl text-xs cursor-pointer flex items-center justify-center gap-1.5"
              >
                <Printer className="w-4 h-4" /> Print
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default MaintenanceView;