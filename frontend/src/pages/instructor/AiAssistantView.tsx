import { SkeletonLoader3D } from '@/components/SkeletonLoader3D';
import { AiRichMessageRenderer } from '@/components/AiRichMessageRenderer';
import apiClient from '@/lib/api-client';
import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import {
  Bot, Send, Trash2, Plus, User, RefreshCw, Copy, CheckCircle2,
  Activity, Wrench, Calendar, Search,
  MessageSquare, ChevronRight, Terminal, Cpu, AlertTriangle,
  ShieldCheck, Edit3, Check, Download, Monitor, Zap, X
} from 'lucide-react';

export interface ChatMessage {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  timestamp: string;
  codeSnippet?: string;
  suggestedActions?: string[];
}

export interface ChatSession {
  id: string;
  title: string;
  createdAt: string;
  msgCount?: number;
  messages: ChatMessage[];
}

export interface PresetAction {
  id: string;
  title: string;
  subtitle: string;
  badge: string;
  promptText: string;
  icon: React.ElementType;
}

export interface DeleteModalState {
  isOpen: boolean;
  type: 'session' | 'message' | 'clear_all';
  targetId?: string;
  title?: string;
}

export interface AiAssistantViewProps {
  campusName?: string;
  userRole?: 'ADMIN' | 'TECHNICIAN' | 'INSTRUCTOR' | 'STUDENT' | 'GUEST';
  userEmail?: string;
  onTriggerNotification?: (msg: string) => void;
}

interface LiveLabSnapshot {
  totalPCs: number;
  availableCount: number;
  inUseCount: number;
  maintenanceCount: number;
  activeSessionsCount: number;
  openTicketsCount: number;
  reservationsCount: number;
  openTickets: any[];
  reservations: any[];
}

interface StoredChatVault {
  sessions: ChatSession[];
  activeSessionId: string;
  deletedSessionIds: string[];
  updatedAt: number;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IDB_NAME = 'labtrack_faculty_ai_vault_db';
const IDB_STORE = 'chat_vaults';

// ============================================================================
// PERSISTENT INDEXEDDB VAULT (SURVIVES REFRESH, TAB CLOSE, LOGOUT & RE-LOGIN)
// ============================================================================
const openFacultyAiDb = (): Promise<IDBDatabase | null> => {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
};

const readFacultyAiVault = async (vaultKey: string): Promise<StoredChatVault | null> => {
  const db = await openFacultyAiDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(vaultKey);
      req.onsuccess = () => {
        const val = req.result;
        if (val && typeof val === 'object' && Array.isArray(val.sessions)) {
          resolve(val as StoredChatVault);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
};

const writeFacultyAiVault = async (vaultKey: string, payload: StoredChatVault): Promise<void> => {
  const db = await openFacultyAiDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put(payload, vaultKey);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
};

const formatShortTime = (raw?: string | null): string => {
  if (!raw) return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const d = new Date(raw);
  if (!isNaN(d.getTime())) {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return String(raw);
};

const formatSessionDate = (raw?: string | null): string => {
  if (!raw) return new Date().toLocaleString([], { dateStyle: 'short', timeStyle: 'short' });
  const d = new Date(raw);
  if (!isNaN(d.getTime())) {
    return d.toLocaleString([], { dateStyle: 'short', timeStyle: 'short' });
  }
  return String(raw);
};

const mapApiMessage = (m: any, idx: number): ChatMessage => {
  const senderRaw = String(m?.sender || m?.role || 'assistant').toLowerCase();
  return {
    id: String(m?.id || m?.messageId || `msg-${Date.now()}-${idx}`),
    sender: senderRaw === 'user' ? 'user' : 'assistant',
    text: String(m?.text || m?.content || m?.message || m?.response || ''),
    timestamp: formatShortTime(m?.timestamp || m?.createdAtUtc || m?.createdAt),
    codeSnippet: m?.codeSnippet || undefined,
    suggestedActions: Array.isArray(m?.suggestedActions) ? m.suggestedActions : undefined
  };
};

const mapApiSession = (item: any, idx: number): ChatSession => {
  const rawMsgs = Array.isArray(item?.messages) ? item.messages : [];
  const mappedMessages = rawMsgs.map((m: any, i: number) => mapApiMessage(m, i));
  return {
    id: String(item?.id || item?.sessionId || `ses-${idx}`),
    title: String(item?.title || item?.sessionTitle || `Diagnostic Session #${idx + 1}`),
    createdAt: formatSessionDate(item?.createdAt || item?.createdAtUtc || item?.updatedAtUtc),
    msgCount: Number(item?.msgCount ?? mappedMessages.length),
    messages: mappedMessages
  };
};

// ============================================================================
// LEVITATING 3D ISOMETRIC AI NEURAL CORE & WORKSTATION DIAGNOSTIC RIG
// ============================================================================
const IsometricAiDeskRig: React.FC<{ isTyping: boolean; activeRole: string }> = ({
  isTyping,
  activeRole
}) => {
  const primaryHex = isTyping ? '#f59e0b' : '#38bdf8';
  const secondaryHex = isTyping ? '#d97706' : '#2563eb';
  const accentHex = isTyping ? '#fde047' : '#34d399';
  const fanSpeed = isTyping ? '0.6s' : '2.2s';

  return (
    <div className="w-20 h-16 shrink-0 relative flex items-center justify-center">
      <div
        className="absolute inset-2 rounded-full blur-lg opacity-40 pointer-events-none transition-colors duration-500"
        style={{ background: `radial-gradient(circle, ${primaryHex} 0%, transparent 72%)` }}
      />
      <svg
        viewBox="0 0 140 120"
        className="w-full h-full ai-rig-float drop-shadow-[0_10px_14px_rgba(15,23,42,0.55)] relative z-10"
      >
        <defs>
          <linearGradient id="instAiDeskGrad3D" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={primaryHex} stopOpacity="0.96" />
            <stop offset="55%" stopColor={secondaryHex} stopOpacity="0.92" />
            <stop offset="100%" stopColor="#0f172a" stopOpacity="0.98" />
          </linearGradient>
        </defs>

        <polygon points="70,108 8,84 70,58 132,84" fill="#1e293b" stroke={primaryHex} strokeWidth="1.6" />
        <polygon points="8,84 70,108 70,117 8,92" fill="#0f172a" />
        <polygon points="132,84 70,108 70,117 132,92" fill="#020617" />

        <polyline
          points="40,84 70,96 104,80"
          fill="none"
          stroke={accentHex}
          strokeWidth="1.6"
          strokeDasharray="4 3"
          className="ai-circuit-flow"
        />

        <g>
          <polygon points="96,20 116,12 131,18 111,26" fill="#334155" stroke="#93c5fd" strokeWidth="0.9" />
          <polygon points="96,20 111,26 111,77 96,71" fill="#0f172a" stroke={primaryHex} strokeWidth="1.3" />
          <polygon points="111,26 131,18 131,69 111,77" fill="#1e293b" stroke="#3b82f6" strokeWidth="1.1" />

          <g className="ai-fan-spin" style={{ transformOrigin: '103.5px 39px', animationDuration: fanSpeed }}>
            <circle cx="103.5" cy="39" r="5" fill="none" stroke={primaryHex} strokeWidth="1.5" strokeDasharray="3 2" />
            <line x1="103.5" y1="35" x2="103.5" y2="43" stroke={primaryHex} strokeWidth="1.2" />
            <line x1="99.5" y1="39" x2="107.5" y2="39" stroke={primaryHex} strokeWidth="1.2" />
          </g>

          <g className="ai-fan-spin" style={{ transformOrigin: '103.5px 57px', animationDuration: fanSpeed }}>
            <circle cx="103.5" cy="57" r="5" fill="none" stroke={accentHex} strokeWidth="1.5" strokeDasharray="3 2" />
            <line x1="103.5" y1="53" x2="103.5" y2="61" stroke={accentHex} strokeWidth="1.2" />
            <line x1="99.5" y1="57" x2="107.5" y2="57" stroke={accentHex} strokeWidth="1.2" />
          </g>

          <line x1="121" y1="26" x2="121" y2="67" stroke={primaryHex} strokeWidth="2.4" strokeLinecap="round" />
          <circle cx="121" cy="23" r="2" fill="#ffffff" className="animate-ping" />
          <circle cx="121" cy="23" r="2" fill="#ffffff" />
        </g>

        <g>
          <polygon points="50,81 68,74 78,78 60,85" fill="#475569" />
          <polygon points="58,60 65,58 65,79 58,81" fill="#334155" />
          <polygon points="20,22 84,8 89,11 25,25" fill="#64748b" />
          <polygon points="84,8 89,11 89,55 84,52" fill="#1e293b" />
          <polygon points="20,22 84,8 84,53 20,67" fill="#0f172a" stroke="#bfdbfe" strokeWidth="1.5" />
          <polygon points="23,25 81,12 81,50 23,63" fill="url(#instAiDeskGrad3D)" />
          <line x1="28" y1="30" x2="54" y2="24" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" />
          <line x1="28" y1="36" x2="70" y2="27" stroke="#dbeafe" strokeWidth="1.6" strokeOpacity="0.9" strokeLinecap="round" />
          <line x1="28" y1="42" x2="60" y2="35" stroke={accentHex} strokeWidth="1.8" strokeLinecap="round" />
          <text
            x="52"
            y="52"
            textAnchor="middle"
            fill="#ffffff"
            fontSize="8.2"
            fontWeight="900"
            fontFamily="monospace"
            transform="skewY(-12)"
          >
            {isTyping ? 'THINKING' : activeRole.slice(0, 8)}
          </text>
        </g>

        <polygon points="30,85 74,70 82,75 38,90" fill="#0f172a" stroke={primaryHex} strokeWidth="1.1" />
        <line x1="35" y1="85" x2="73" y2="72" stroke="#dbeafe" strokeWidth="1.6" strokeDasharray="3 2" />
        <ellipse cx="90" cy="76" rx="4.5" ry="3" fill="#0f172a" stroke={accentHex} strokeWidth="1.1" />
      </svg>
    </div>
  );
};

export const AiAssistantView: React.FC<AiAssistantViewProps> = ({
  campusName = 'JRMSU Dapitan Main Campus',
  userRole: propUserRole,
  userEmail: propUserEmail,
  onTriggerNotification
}) => {
  const activeCampus = campusName || 'JRMSU Dapitan Main Campus';
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  // Stable authenticated user context (per-account vault key survives logout & re-login)
  const userContext = useMemo(() => {
    try {
      const savedUserStr = sessionStorage.getItem('labtrack_user');
      if (savedUserStr) {
        const parsed = JSON.parse(savedUserStr);
        return {
          id: String(parsed.id || parsed.userId || '').trim(),
          role: String(propUserRole || parsed.role || 'INSTRUCTOR').toUpperCase(),
          email: String(propUserEmail || parsed.email || 'instructor@jrmsu.edu.ph').trim().toLowerCase()
        };
      }
    } catch {}
    return {
      id: '',
      role: String(propUserRole || 'INSTRUCTOR').toUpperCase(),
      email: String(propUserEmail || 'instructor@jrmsu.edu.ph').trim().toLowerCase()
    };
  }, [propUserRole, propUserEmail]);

  const activeRole = userContext.role;
  const vaultKey = `faculty_ai_vault:${userContext.email}`;

  // 100% Live Backend Telemetry & Campus Snapshot
  const [snapshot, setSnapshot] = useState<LiveLabSnapshot>({
    totalPCs: 0,
    availableCount: 0,
    inUseCount: 0,
    maintenanceCount: 0,
    activeSessionsCount: 0,
    openTicketsCount: 0,
    reservationsCount: 0,
    openTickets: [],
    reservations: []
  });
  const [cpuTelemetry, setCpuTelemetry] = useState<number>(0);
  const [ramTelemetry, setRamTelemetry] = useState<number>(100);
  const [apiLatencyMs, setApiLatencyMs] = useState<number>(0);
  const [isRefreshingTelemetry, setIsRefreshingTelemetry] = useState<boolean>(false);

  // Persistent Sessions & Chat UI States (IndexedDB + Backend Database Sync)
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [isLoadingData, setIsLoadingData] = useState<boolean>(true);
  const [activeSessionId, setActiveSessionId] = useState<string>('');
  const [sessionSearch, setSessionSearch] = useState<string>('');
  const [inputQuery, setInputQuery] = useState<string>('');
  const [isTyping, setIsTyping] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState<string>('');
  const [removingSessionId, setRemovingSessionId] = useState<string | null>(null);
  const [deletingMessageId, setDeletingMessageId] = useState<string | null>(null);

  // Track refs so IndexedDB always saves the freshest state atomically
  const sessionsRef = useRef<ChatSession[]>([]);
  const activeSessionIdRef = useRef<string>('');
  const deletedSessionIdsRef = useRef<string[]>([]);
  const hydratedRef = useRef<boolean>(false);

  useEffect(() => {
    sessionsRef.current = sessions;
  }, [sessions]);

  useEffect(() => {
    activeSessionIdRef.current = activeSessionId;
  }, [activeSessionId]);

  const persistVaultNow = useCallback(
    (nextSessions: ChatSession[], nextActiveId: string, nextDeletedIds?: string[]) => {
      if (nextDeletedIds) {
        deletedSessionIdsRef.current = nextDeletedIds;
      }
      sessionsRef.current = nextSessions;
      activeSessionIdRef.current = nextActiveId;
      void writeFacultyAiVault(vaultKey, {
        sessions: nextSessions,
        activeSessionId: nextActiveId,
        deletedSessionIds: deletedSessionIdsRef.current,
        updatedAt: Date.now()
      });
    },
    [vaultKey]
  );

  // Fast & Smooth 60FPS Streaming Reveal State
  const [streamingState, setStreamingState] = useState<{
    msgId: string;
    visibleText: string;
  } | null>(null);
  const streamRafRef = useRef<number | null>(null);

  // Custom Delete Confirmation Modal State
  const [deleteModal, setDeleteModal] = useState<DeleteModalState>({
    isOpen: false,
    type: 'session'
  });

  const showToast = useCallback(
    (msg: string) => {
      if (onTriggerNotification) onTriggerNotification(msg);
      setToastMessage(msg);
      setTimeout(() => setToastMessage(null), 3000);
    },
    [onTriggerNotification]
  );

  // Fast 60FPS Smooth Streaming Reply
  const runFastReplyStream = useCallback((msgId: string, fullText: string) => {
    if (streamRafRef.current) {
      cancelAnimationFrame(streamRafRef.current);
      streamRafRef.current = null;
    }
    const totalLen = fullText.length;
    if (totalLen <= 12) {
      setStreamingState(null);
      return;
    }

    const durationMs = Math.min(820, Math.max(300, totalLen * 2.3));
    const startTime = performance.now();

    const step = (now: number) => {
      const progress = Math.min(1, (now - startTime) / durationMs);
      const eased = 1 - Math.pow(1 - progress, 2.2);
      const charCount = Math.max(1, Math.floor(totalLen * eased));

      if (progress < 1) {
        setStreamingState({ msgId, visibleText: fullText.slice(0, charCount) });
        streamRafRef.current = requestAnimationFrame(step);
      } else {
        setStreamingState(null);
        streamRafRef.current = null;
      }
    };

    setStreamingState({ msgId, visibleText: fullText.slice(0, 6) });
    streamRafRef.current = requestAnimationFrame(step);
  }, []);

  useEffect(() => {
    return () => {
      if (streamRafRef.current) cancelAnimationFrame(streamRafRef.current);
    };
  }, []);

  // ============================================================================
  // LIVE TELEMETRY & CAMPUS SNAPSHOT SYNC FROM BACKEND APIs
  // ============================================================================
  const syncLiveSnapshot = useCallback(async (showSpin = false): Promise<LiveLabSnapshot> => {
    if (showSpin) setIsRefreshingTelemetry(true);
    const t0 = performance.now();

    const [telRes, assetsRes, activeSesRes, ticketsRes, reservationsRes] = await Promise.allSettled([
      apiClient.get('/api/v1/enterprise/telemetry'),
      apiClient.get('/api/v1/assets?pageNumber=1&pageSize=200'),
      apiClient.get('/api/v1/pc-usage/active?pageNumber=1&pageSize=100'),
      apiClient
        .get('/api/v1/problem-reports/mine')
        .catch(() => apiClient.get('/api/v1/problem-reports?pageNumber=1&pageSize=100')),
      apiClient.get('/api/v1/reservations?pageNumber=1&pageSize=100')
    ]);

    const ms = Math.max(1, Math.round(performance.now() - t0));
    setApiLatencyMs(ms);

    const unwrapList = (res: PromiseSettledResult<any>): any[] => {
      if (res.status !== 'fulfilled' || !res.value) return [];
      const d = res.value.data?.data ?? res.value.data;
      if (Array.isArray(d)) return d;
      if (Array.isArray(d?.items)) return d.items;
      return [];
    };

    if (telRes.status === 'fulfilled' && telRes.value) {
      const d = telRes.value.data?.data || telRes.value.data || {};
      setCpuTelemetry(Math.round(Number(d.occupancyRatePct ?? 0)));
      setRamTelemetry(Math.round(Number(d.fleetHealthPct ?? 100)));
    }

    const assets = unwrapList(assetsRes);
    const activeSessions = unwrapList(activeSesRes);
    const tickets = unwrapList(ticketsRes);
    const reservations = unwrapList(reservationsRes);

    const openTickets = tickets.filter((t: any) => {
      const st = String(t.status || '').toUpperCase();
      return st !== 'RESOLVED' && st !== 'CLOSED' && st !== 'CANCELLED';
    });

    const maintenanceCount = assets.filter((a: any) => {
      const st = String(a.status || '').toUpperCase();
      return st.includes('MAINT') || st.includes('FAULT') || st.includes('OFFLINE') || st.includes('BROKEN');
    }).length;

    const inUseCount = activeSessions.length;
    const totalPCs = assets.length;
    const availableCount = Math.max(0, totalPCs - inUseCount - maintenanceCount);

    const nextSnap: LiveLabSnapshot = {
      totalPCs,
      availableCount,
      inUseCount,
      maintenanceCount,
      activeSessionsCount: activeSessions.length,
      openTicketsCount: openTickets.length,
      reservationsCount: reservations.length,
      openTickets,
      reservations
    };

    setSnapshot(nextSnap);
    if (showSpin) setIsRefreshingTelemetry(false);
    return nextSnap;
  }, []);

  useEffect(() => {
    void syncLiveSnapshot(false);
    const timer = setInterval(() => void syncLiveSnapshot(false), 10000);
    return () => clearInterval(timer);
  }, [syncLiveSnapshot]);

  // ============================================================================
  // RESTORE & SYNC SESSIONS FROM INDEXEDDB + BACKEND DATABASE
  // Survives page refresh, logout, and re-login seamlessly!
  // ============================================================================
  const loadSessionMessages = useCallback(
    async (sessionId: string) => {
      if (!sessionId) return;
      try {
        const res = await apiClient
          .get(`/api/v1/ai/sessions/${sessionId}/messages`)
          .catch(() => apiClient.get(`/api/v1/ai/sessions/${sessionId}`))
          .catch(() => null);

        const raw = res?.data?.data?.messages || res?.data?.data?.items || res?.data?.messages || res?.data?.data;
        if (Array.isArray(raw) && raw.length > 0) {
          const mapped = raw.map((m: any, idx: number) => mapApiMessage(m, idx));
          setSessions(prev => {
            const next = prev.map(s => {
              if (s.id !== sessionId) return s;
              const bestMessages = mapped.length >= s.messages.length ? mapped : s.messages;
              return { ...s, messages: bestMessages, msgCount: bestMessages.length };
            });
            persistVaultNow(next, activeSessionIdRef.current);
            return next;
          });
        }
      } catch {}
    },
    [persistVaultNow]
  );

  const fetchAndRestoreSessions = useCallback(async () => {
    try {
      setIsLoadingData(true);

      // 1. Read persistent IndexedDB vault first (instant restore across refresh & logout/login)
      const [idbVault, apiRes] = await Promise.all([
        readFacultyAiVault(vaultKey),
        apiClient
          .get(`/api/v1/ai/sessions?role=${encodeURIComponent(activeRole)}`)
          .catch(() => apiClient.get('/api/v1/ai/sessions'))
          .catch(() => null)
      ]);

      const deletedSet = new Set<string>(idbVault?.deletedSessionIds || []);
      deletedSessionIdsRef.current = Array.from(deletedSet);

      const mergedMap = new Map<string, ChatSession>();

      // Hydrate saved IndexedDB conversations first
      if (idbVault?.sessions && idbVault.sessions.length > 0) {
        for (const s of idbVault.sessions) {
          if (s && s.id && !deletedSet.has(s.id)) {
            mergedMap.set(s.id, {
              ...s,
              messages: Array.isArray(s.messages) ? s.messages : [],
              msgCount: Array.isArray(s.messages) ? s.messages.length : Number(s.msgCount || 0)
            });
          }
        }
      }

      // Merge any sessions returned by backend PostgreSQL API (never wiping saved messages)
      const rawApi = apiRes?.data?.data?.items || apiRes?.data?.data || apiRes?.data || [];
      const apiItems = Array.isArray(rawApi) ? rawApi : [];
      apiItems.forEach((item: any, idx: number) => {
        const mapped = mapApiSession(item, idx);
        if (deletedSet.has(mapped.id)) return;
        const existing = mergedMap.get(mapped.id);
        if (existing) {
          const keepMessages =
            mapped.messages.length >= existing.messages.length ? mapped.messages : existing.messages;
          mergedMap.set(mapped.id, {
            ...existing,
            title: existing.title || mapped.title,
            messages: keepMessages,
            msgCount: Math.max(keepMessages.length, mapped.msgCount || 0)
          });
        } else {
          mergedMap.set(mapped.id, mapped);
        }
      });

      const finalSessions = Array.from(mergedMap.values());
      const preferredActiveId =
        (idbVault?.activeSessionId && finalSessions.some(s => s.id === idbVault.activeSessionId)
          ? idbVault.activeSessionId
          : finalSessions[0]?.id) || '';

      setSessions(finalSessions);
      setActiveSessionId(preferredActiveId);
      hydratedRef.current = true;
      persistVaultNow(finalSessions, preferredActiveId, Array.from(deletedSet));
    } catch {
      hydratedRef.current = true;
    } finally {
      setIsLoadingData(false);
    }
  }, [activeRole, vaultKey, persistVaultNow]);

  useEffect(() => {
    void fetchAndRestoreSessions();
  }, [fetchAndRestoreSessions]);

  // Persist activeSessionId selection whenever user switches threads
  const handleSelectSession = (id: string) => {
    setActiveSessionId(id);
    if (hydratedRef.current) {
      persistVaultNow(sessionsRef.current, id);
    }
  };

  useEffect(() => {
    if (!activeSessionId) return;
    const current = sessions.find(s => s.id === activeSessionId);
    if (current && current.messages.length === 0 && (current.msgCount || 0) > 0) {
      void loadSessionMessages(activeSessionId);
    }
  }, [activeSessionId, sessions, loadSessionMessages]);

  const currentSession: ChatSession =
    sessions.find(s => s.id === activeSessionId) ||
    sessions[0] || {
      id: '',
      title: 'New Faculty Consultation',
      createdAt: formatSessionDate(),
      messages: []
    };

  const filteredSessions = useMemo(() => {
    const q = sessionSearch.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter(s => s.title.toLowerCase().includes(q));
  }, [sessions, sessionSearch]);

  // Smooth auto-scroll on new messages or active stream
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: streamingState ? 'auto' : 'smooth' });
  }, [currentSession.messages.length, isTyping, streamingState]);

  // Clean Presets
  const presetActions: PresetAction[] = [
    {
      id: 'p-1',
      title: 'System & Fleet Health',
      subtitle: 'Check vacant PCs, active sessions & latency',
      badge: `${snapshot.availableCount} FREE`,
      promptText: 'Run a full system health check and summarize available workstations across labs.',
      icon: Activity
    },
    {
      id: 'p-2',
      title: 'Hardware Fault Audit',
      subtitle: 'Review open workstation problem reports',
      badge: `${snapshot.openTicketsCount} OPEN`,
      promptText: 'Summarize open hardware fault reports and priority maintenance tickets.',
      icon: Wrench
    },
    {
      id: 'p-3',
      title: 'Software & Code Debug',
      subtitle: 'Troubleshoot Python, CUDA, React & .NET setup',
      badge: 'CLI FIX',
      promptText: 'Help debug classroom lab software issues like Python venv, CUDA drivers, or API timeouts.',
      icon: Terminal
    },
    {
      id: 'p-4',
      title: 'Lab Schedule Sync',
      subtitle: 'Verify upcoming ComLab reservations & slots',
      badge: `${snapshot.reservationsCount} SCHED`,
      promptText: 'Verify laboratory schedule availability and upcoming reservations across ComLabs.',
      icon: Calendar
    }
  ];

  // Live API-Grounded Fallback Response
  const buildLiveFallbackResponse = async (
    query: string
  ): Promise<{ text: string; codeSnippet?: string; suggestedActions?: string[] }> => {
    const q = query.toLowerCase();
    const snap = await syncLiveSnapshot(false);

    if (q.includes('health') || q.includes('status') || q.includes('available') || q.includes('vacant') || q.includes('fleet')) {
      return {
        text:
          `**JRMSU LabTrack Live Fleet Summary (${activeCampus})**\n\n` +
          `• **Available Workstations:** **${snap.availableCount}** of ${snap.totalPCs} units ready\n` +
          `• **Active Student Sessions:** **${snap.activeSessionsCount}** online\n` +
          `• **Under Maintenance / Offline:** **${snap.maintenanceCount}** units\n` +
          `• **Open Problem Reports:** **${snap.openTicketsCount}** active tickets\n` +
          `• **System Telemetry:** Occupancy **${cpuTelemetry}%** | Fleet Health **${ramTelemetry}%** | Latency **${apiLatencyMs}ms**`,
        suggestedActions: [
          'Summarize open hardware fault reports',
          'Verify laboratory schedule availability'
        ]
      };
    }

    if (q.includes('hardware') || q.includes('fault') || q.includes('ticket') || q.includes('problem') || q.includes('report')) {
      const list =
        snap.openTickets.length > 0
          ? snap.openTickets
              .slice(0, 4)
              .map(
                (t: any, idx: number) =>
                  `${idx + 1}. **${t.ticketNo || t.id} — ${t.laboratoryName || t.labName || 'Lab'} (${t.workstationNumber || t.workstationId || 'PC'}):** ${t.title || t.description || 'Fault reported'} (*${t.priority || 'Medium'} • ${t.status || 'Open'}*)`
              )
              .join('\n')
          : '• **All Clear:** No open workstation fault tickets at this time.';

      return {
        text:
          `**Open Hardware Fault Audit (${activeCampus})**\n\n` +
          `${list}\n\n` +
          `✓ *Live count: ${snap.openTicketsCount} open report(s) synchronized with Service Desk.*`,
        suggestedActions: ['Run a full system health check', 'Help debug classroom lab software issues']
      };
    }

    if (q.includes('code') || q.includes('python') || q.includes('cuda') || q.includes('react') || q.includes('debug')) {
      return {
        text:
          `**Lab Software & Environment Advisory**\n\n` +
          `Recommended quick verification commands for workstation Python / CUDA and API connectivity:`,
        codeSnippet:
          `# Verify Python virtual environment & core services\npython --version\npip list | findstr /I "fastapi torch uvicorn"\nTest-NetConnection -ComputerName localhost -Port 5000`,
        suggestedActions: ['Run a full system health check', 'Summarize open hardware fault reports']
      };
    }

    if (q.includes('schedule') || q.includes('booking') || q.includes('reservation') || q.includes('timetable')) {
      const schedList =
        snap.reservations.length > 0
          ? snap.reservations
              .slice(0, 4)
              .map(
                (r: any) =>
                  `• **${r.laboratoryName || r.labRoom || 'ComLab'}:** ${r.title || r.purpose || 'Scheduled Class'} (${r.startTime || r.startTimeUtc || 'Scheduled'}) — **${r.status || 'Active'}**`
              )
              .join('\n')
          : '• No active reservations found in the current schedule window.';

      return {
        text:
          `**Laboratory Schedule Summary (${activeCampus})**\n\n` +
          `${schedList}\n\n` +
          `• **Total Scheduled Entries:** **${snap.reservationsCount}** | **Ready Workstations:** **${snap.availableCount}**`,
        suggestedActions: ['Run a full system health check', 'Summarize open hardware fault reports']
      };
    }

    return {
      text:
        `**JRMSU LabTrack Faculty AI Assistant (${activeCampus})**\n\n` +
        `Live overview for **"${query}"**:\n` +
        `• **Ready Workstations:** ${snap.availableCount} / ${snap.totalPCs}\n` +
        `• **Active Student Sessions:** ${snap.activeSessionsCount}\n` +
        `• **Open Fault Tickets:** ${snap.openTicketsCount}\n` +
        `• **Upcoming Reservations:** ${snap.reservationsCount}`,
      suggestedActions: [
        'Run a full system health check',
        'Summarize open hardware fault reports',
        'Verify laboratory schedule availability'
      ]
    };
  };

  // ============================================================================
  // CREATE NEW SESSION (SAVED IMMEDIATELY TO INDEXEDDB + BACKEND)
  // ============================================================================
  const handleCreateNewSession = async (): Promise<ChatSession | null> => {
    const title = `Diagnostic Session #${sessionsRef.current.length + 1}`;
    try {
      const res = await apiClient
        .post('/api/v1/ai/sessions', {
          title,
          category: 'Faculty Assistant',
          role: activeRole,
          campus: activeCampus,
          userId: userContext.id || undefined,
          userEmail: userContext.email
        })
        .catch(() => null);

      const created = res?.data?.data || res?.data;
      const newSession: ChatSession = created?.id
        ? mapApiSession({ ...created, title: created.title || title }, 0)
        : {
            id: crypto.randomUUID ? crypto.randomUUID() : `ses-${Date.now()}`,
            title,
            createdAt: formatSessionDate(),
            msgCount: 0,
            messages: []
          };

      const nextSessions = [newSession, ...sessionsRef.current];
      setSessions(nextSessions);
      setActiveSessionId(newSession.id);
      setStreamingState(null);
      persistVaultNow(nextSessions, newSession.id);
      showToast('New session created.');
      return newSession;
    } catch {
      showToast('Unable to create new session.');
      return null;
    }
  };

  // ============================================================================
  // RENAME SESSION (SAVED TO INDEXEDDB + BACKEND)
  // ============================================================================
  const handleRenameSession = async (id: string) => {
    const trimmed = renameText.trim();
    if (!trimmed) {
      setEditingSessionId(null);
      return;
    }

    const nextSessions = sessionsRef.current.map(s => (s.id === id ? { ...s, title: trimmed } : s));
    setSessions(nextSessions);
    setEditingSessionId(null);
    setRenameText('');
    persistVaultNow(nextSessions, activeSessionIdRef.current);

    try {
      await apiClient
        .patch(`/api/v1/ai/sessions/${id}`, { title: trimmed })
        .catch(() => apiClient.put(`/api/v1/ai/sessions/${id}`, { title: trimmed }))
        .catch(() => {});
      showToast('Session renamed.');
    } catch {}
  };

  // ============================================================================
  // SEND MESSAGE WITH FAST STREAMING REPLY (PERSISTED ON EVERY STEP)
  // ============================================================================
  const handleSendMessage = async (customText?: string) => {
    const textToSend = (customText || inputQuery).trim();
    if (!textToSend || isTyping) return;

    let targetSessionId = activeSessionIdRef.current;
    if (!targetSessionId || !sessionsRef.current.some(s => s.id === targetSessionId)) {
      const created = await handleCreateNewSession();
      if (!created) return;
      targetSessionId = created.id;
    }

    const tempUserId = `usr-${Date.now()}`;
    const userMessage: ChatMessage = {
      id: tempUserId,
      sender: 'user',
      text: textToSend,
      timestamp: formatShortTime()
    };

    const withUserMsg = sessionsRef.current.map(s =>
      s.id === targetSessionId
        ? { ...s, messages: [...s.messages, userMessage], msgCount: s.messages.length + 1 }
        : s
    );
    setSessions(withUserMsg);
    persistVaultNow(withUserMsg, targetSessionId);

    if (!customText) setInputQuery('');
    setIsTyping(true);

    try {
      let resolvedSessionId = targetSessionId;
      let resolvedUserMsgId = tempUserId;
      let aiMessage: ChatMessage;

      try {
        const resp = await apiClient.post('/api/v1/ai/chat/query', {
          prompt: textToSend,
          sessionId: targetSessionId,
          role: activeRole,
          campus_id: activeCampus,
          userId: userContext.id || undefined,
          user_email: userContext.email,
          systemContext: JSON.stringify({
            role: activeRole,
            userEmail: userContext.email,
            campus: activeCampus,
            path: '/instructor/ai-assistant'
          })
        });

        const payload = resp?.data?.data || resp?.data || {};
        const answer = payload.response || payload.answer || payload.text;
        if (payload.sessionId) resolvedSessionId = String(payload.sessionId);
        if (payload.userMessageId) resolvedUserMsgId = String(payload.userMessageId);

        if (answer) {
          aiMessage = {
            id: String(payload.assistantMessageId || payload.messageId || `ai-${Date.now()}`),
            sender: 'assistant',
            text: String(answer),
            suggestedActions: ['Run a full system health check', 'Summarize open hardware fault reports'],
            timestamp: formatShortTime()
          };
        } else {
          const fallback = await buildLiveFallbackResponse(textToSend);
          aiMessage = {
            id: `ai-${Date.now()}`,
            sender: 'assistant',
            text: fallback.text,
            codeSnippet: fallback.codeSnippet,
            suggestedActions: fallback.suggestedActions,
            timestamp: formatShortTime()
          };
        }
      } catch {
        const fallback = await buildLiveFallbackResponse(textToSend);
        aiMessage = {
          id: `ai-${Date.now()}`,
          sender: 'assistant',
          text: fallback.text,
          codeSnippet: fallback.codeSnippet,
          suggestedActions: fallback.suggestedActions,
          timestamp: formatShortTime()
        };
      }

      const withAiReply = sessionsRef.current.map(s => {
        if (s.id !== targetSessionId) return s;
        const updatedMsgs = s.messages.map(m =>
          m.id === tempUserId ? { ...m, id: resolvedUserMsgId } : m
        );
        return {
          ...s,
          id: resolvedSessionId,
          messages: [...updatedMsgs, aiMessage],
          msgCount: updatedMsgs.length + 1
        };
      });

      setSessions(withAiReply);
      if (resolvedSessionId !== targetSessionId) {
        setActiveSessionId(resolvedSessionId);
      }
      persistVaultNow(withAiReply, resolvedSessionId);

      setIsTyping(false);
      runFastReplyStream(aiMessage.id, aiMessage.text);
    } catch {
      setIsTyping(false);
    }
  };

  // ============================================================================
  // DELETE SESSION / CLEAR CONVERSATION / DELETE MESSAGE (PERSISTED TO IDB + API)
  // ============================================================================
  const openDeleteModal = (
    type: 'session' | 'message' | 'clear_all',
    targetId?: string,
    title?: string,
    e?: React.MouseEvent
  ) => {
    if (e) e.stopPropagation();
    setDeleteModal({
      isOpen: true,
      type,
      targetId,
      title: title || (type === 'clear_all' ? 'Clear Conversation' : 'Confirm Delete')
    });
  };

  const confirmDeleteAction = async () => {
    const { type, targetId } = deleteModal;
    setDeleteModal({ isOpen: false, type: 'session' });

    if (type === 'session' && targetId) {
      setRemovingSessionId(targetId);
      try {
        await apiClient
          .delete(`/api/v1/ai/sessions/${targetId}`)
          .catch(() => {
            if (UUID_REGEX.test(targetId)) {
              return apiClient.delete(`/api/v1/enterprise/soft-delete/AiChatSessions/${targetId}`);
            }
            return null;
          });
      } catch {}

      setTimeout(() => {
        const filtered = sessionsRef.current.filter(s => s.id !== targetId);
        const nextActive =
          activeSessionIdRef.current === targetId ? filtered[0]?.id || '' : activeSessionIdRef.current;
        const nextDeleted = Array.from(new Set([...deletedSessionIdsRef.current, targetId]));

        setSessions(filtered);
        setActiveSessionId(nextActive);
        setRemovingSessionId(null);
        persistVaultNow(filtered, nextActive, nextDeleted);
        showToast('Session deleted.');
      }, 220);
      return;
    }

    if (type === 'message' && targetId && currentSession.id) {
      setDeletingMessageId(targetId);
      try {
        await apiClient
          .delete(`/api/v1/ai/messages/${targetId}`)
          .catch(() => apiClient.delete(`/api/v1/ai/sessions/${currentSession.id}/messages/${targetId}`))
          .catch(() => {
            if (UUID_REGEX.test(targetId)) {
              return apiClient.delete(`/api/v1/enterprise/soft-delete/AiChatMessages/${targetId}`);
            }
            return null;
          });
      } catch {}

      setTimeout(() => {
        const nextSessions = sessionsRef.current.map(s => {
          if (s.id !== currentSession.id) return s;
          const remaining = s.messages.filter(m => m.id !== targetId);
          return { ...s, messages: remaining, msgCount: remaining.length };
        });
        setSessions(nextSessions);
        setDeletingMessageId(null);
        persistVaultNow(nextSessions, activeSessionIdRef.current);
        showToast('Message deleted.');
      }, 180);
      return;
    }

    if (type === 'clear_all' && currentSession.id) {
      try {
        await apiClient
          .delete(`/api/v1/ai/sessions/${currentSession.id}/messages`)
          .catch(() => apiClient.delete(`/api/v1/ai/sessions/${currentSession.id}`))
          .catch(() => {
            if (UUID_REGEX.test(currentSession.id)) {
              return apiClient.delete(`/api/v1/enterprise/soft-delete/AiChatSessions/${currentSession.id}`);
            }
            return null;
          });
      } catch {}

      setStreamingState(null);
      const nextSessions = sessionsRef.current.map(s =>
        s.id === currentSession.id ? { ...s, messages: [], msgCount: 0 } : s
      );
      setSessions(nextSessions);
      persistVaultNow(nextSessions, activeSessionIdRef.current);
      showToast('Conversation cleared.');
    }
  };

  const handleExportTranscript = () => {
    const content = currentSession.messages
      .map(m => `[${m.timestamp}] ${m.sender.toUpperCase()}: ${m.text}`)
      .join('\n\n');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `JRMSU_AI_${currentSession.title.replace(/\s+/g, '_')}.txt`;
    link.click();
    showToast('Transcript exported.');
  };

  const handleCopyMessage = (id: string, text: string) => {
    navigator.clipboard?.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
    showToast('Copied to clipboard.');
  };

  return (
    <div className="ai-3d-shell p-4 sm:p-6 rounded-[2.5rem] text-slate-800 font-sans select-none space-y-5 relative">
      {/* CLEAN 3D DEPTH & SMOOTH ANIMATIONS */}
      <style>{`
        .ai-3d-shell {
          background: linear-gradient(180deg, #ffffff 0%, #eef2f7 100%);
          border: 2px solid #cbd5e1;
          box-shadow:
            0 12px 0 #94a3b8,
            0 28px 55px -12px rgba(15, 23, 42, 0.24),
            inset 0 2px 0 #ffffff;
        }
        .ai-panel-3d {
          background: linear-gradient(180deg, #ffffff 0%, #f8fafc 100%);
          border: 2px solid #cbd5e1;
          box-shadow:
            0 8px 0 #cbd5e1,
            0 16px 28px rgba(15, 23, 42, 0.08),
            inset 0 2px 0 #ffffff;
        }
        .ai-card-3d-lift {
          transition: transform 0.22s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.22s ease, opacity 0.22s ease, border-color 0.2s ease;
          transform: perspective(900px) translateZ(0);
        }
        .ai-card-3d-lift:hover {
          transform: perspective(900px) translate3d(0, -3px, 10px) rotateX(1.8deg);
        }
        .ai-session-removing {
          opacity: 0 !important;
          transform: translate3d(-36px, 0, 0) scale(0.92) !important;
          pointer-events: none;
        }
        .ai-btn-3d {
          box-shadow: 0 4px 0 #1e3a8a, 0 8px 16px rgba(37, 99, 235, 0.25);
          transition: transform 0.15s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.15s ease;
        }
        .ai-btn-3d:hover {
          transform: translateY(-2px);
          box-shadow: 0 6px 0 #1e3a8a, 0 12px 22px rgba(37, 99, 235, 0.35);
        }
        .ai-btn-3d:active {
          transform: translateY(3px);
          box-shadow: 0 1px 0 #1e3a8a;
        }
        @keyframes aiRigFloat3D {
          0%, 100% { transform: translateY(0px) rotate(0deg); }
          50% { transform: translateY(-4px) rotate(1deg); }
        }
        .ai-rig-float {
          animation: aiRigFloat3D 3s ease-in-out infinite;
        }
        @keyframes aiFanSpin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        .ai-fan-spin {
          animation: aiFanSpin 2.2s linear infinite;
        }
        @keyframes aiCircuitDash {
          to { stroke-dashoffset: -28; }
        }
        .ai-circuit-flow {
          animation: aiCircuitDash 1.3s linear infinite;
        }
        @keyframes aiHoloSweep {
          0% { transform: translateX(-130%) skewX(-22deg); }
          55%, 100% { transform: translateX(230%) skewX(-22deg); }
        }
        .ai-holo-shimmer::after {
          content: '';
          position: absolute;
          top: 0;
          left: 0;
          width: 38%;
          height: 100%;
          background: linear-gradient(90deg, transparent, rgba(147, 197, 253, 0.15), rgba(255, 255, 255, 0.2), transparent);
          animation: aiHoloSweep 4.6s ease-in-out infinite;
          pointer-events: none;
        }
        @keyframes msgSpring3D {
          0% {
            opacity: 0;
            transform: perspective(800px) translate3d(0, 14px, -20px) rotateX(-6deg) scale(0.96);
          }
          100% {
            opacity: 1;
            transform: perspective(800px) translate3d(0, 0, 0) rotateX(0deg) scale(1);
          }
        }
        .ai-msg-pop {
          animation: msgSpring3D 0.28s cubic-bezier(0.16, 1, 0.3, 1) forwards;
        }
        @keyframes aiCursorBlink {
          0%, 49% { opacity: 1; }
          50%, 100% { opacity: 0; }
        }
        .ai-stream-cursor {
          display: inline-block;
          width: 6px;
          height: 12px;
          margin-left: 3px;
          vertical-align: -2px;
          border-radius: 2px;
          background: linear-gradient(180deg, #06b6d4, #2563eb);
          animation: aiCursorBlink 0.65s infinite;
        }
        @keyframes eqBounce {
          0%, 100% { height: 5px; }
          50% { height: 19px; }
        }
        .ai-eq-bar {
          animation: eqBounce 0.68s ease-in-out infinite;
        }
        .ai-cyber-grid {
          background-color: #f1f5f9;
          background-image: radial-gradient(rgba(59, 130, 246, 0.14) 1px, transparent 1px);
          background-size: 18px 18px;
        }
      `}</style>

      {/* TOAST BANNER */}
      {toastMessage && (
        <div className="fixed top-5 right-5 z-50 bg-gradient-to-r from-slate-900 via-blue-900 to-slate-900 text-white px-5 py-3 rounded-2xl shadow-xl border-2 border-blue-400/50 flex items-center gap-2.5 animate-in slide-in-from-top duration-300">
          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          <span className="text-xs font-mono font-black">{toastMessage}</span>
        </div>
      )}

      {/* =====================================================================
          1. CLEAN 3D COMMAND HEADER (UNIFIED TELEMETRY PILLS)
         ===================================================================== */}
      <div className="ai-holo-shimmer relative overflow-hidden p-4 sm:p-5 rounded-3xl bg-gradient-to-r from-slate-900 via-blue-950 to-slate-900 text-white border-2 border-blue-400/40 shadow-[0_8px_0_#0f172a,0_20px_35px_rgba(15,23,42,0.4)] flex flex-col xl:flex-row items-start xl:items-center justify-between gap-4">
        <div className="flex items-center gap-4 relative z-10">
          <IsometricAiDeskRig isTyping={isTyping} activeRole={activeRole} />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl sm:text-2xl font-black text-white tracking-tight flex items-center gap-2">
                <Bot className="w-5 h-5 text-sky-300" />
                <span>Faculty AI Assistant</span>
              </h1>
              <span className="px-2.5 py-0.5 rounded-full bg-blue-500/20 text-sky-200 border border-blue-400/40 text-[10px] font-mono font-black flex items-center gap-1">
                <ShieldCheck className="w-3 h-3 text-sky-300" />
                {activeRole}
              </span>
            </div>
            <p className="text-xs text-slate-300 font-medium mt-1 flex flex-wrap items-center gap-2">
              <span>Smart Lab Diagnostics &amp; Schedule Support • {activeCampus}</span>
              <span className="text-emerald-300 font-mono font-black inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                Online ({apiLatencyMs}ms)
              </span>
            </p>
          </div>
        </div>

        {/* Clean Unified Live Metrics Strip */}
        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] relative z-10">
          <div className="px-3 py-1.5 rounded-xl bg-slate-950/80 border border-slate-700 text-emerald-300 font-black flex items-center gap-1.5 shadow-[0_3px_0_#020617]">
            <Monitor className="w-3.5 h-3.5" />
            <span>{snapshot.availableCount}/{snapshot.totalPCs} Ready PCs</span>
          </div>
          <div className="px-3 py-1.5 rounded-xl bg-slate-950/80 border border-slate-700 text-amber-300 font-black flex items-center gap-1.5 shadow-[0_3px_0_#020617]">
            <Wrench className="w-3.5 h-3.5" />
            <span>{snapshot.openTicketsCount} Open Faults</span>
          </div>
          <div className="px-3 py-1.5 rounded-xl bg-slate-950/80 border border-slate-700 text-sky-300 font-black flex items-center gap-1.5 shadow-[0_3px_0_#020617]">
            <Cpu className="w-3.5 h-3.5" />
            <span>Load {cpuTelemetry}%</span>
          </div>
          <button
            type="button"
            onClick={() => {
              void syncLiveSnapshot(true);
              showToast('Telemetry refreshed.');
            }}
            className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-sky-200 shadow-[0_3px_0_#020617] active:translate-y-0.5 transition cursor-pointer"
            title="Refresh Live Metrics"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingTelemetry ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* =====================================================================
          2. BALANCED 2-COLUMN WORKSPACE (EQUAL HEIGHT, PERSISTENT ACROSS LOGOUT)
         ===================================================================== */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* LEFT COLUMN (4 COLS): CONVERSATIONS MANAGER */}
        <div className="lg:col-span-4 ai-panel-3d p-4 sm:p-5 rounded-3xl flex flex-col lg:h-[620px] space-y-4">
          <div className="flex items-center justify-between border-b-2 border-slate-100 pb-3">
            <h2 className="text-xs font-black text-slate-900 uppercase tracking-wider font-mono flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-blue-600" />
              <span>Conversations ({filteredSessions.length})</span>
            </h2>
            <button
              type="button"
              onClick={() => void handleCreateNewSession()}
              className="ai-btn-3d px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-[11px] font-black flex items-center gap-1 transition cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 stroke-[3]" />
              <span>New Chat</span>
            </button>
          </div>

          {/* Search Sessions */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-blue-600" />
            <input
              type="text"
              placeholder="Search conversations..."
              value={sessionSearch}
              onChange={e => setSessionSearch(e.target.value)}
              className="w-full pl-8 pr-8 py-2 text-xs font-bold bg-slate-50 focus:bg-white border-2 border-slate-200 focus:border-blue-500 rounded-xl outline-none text-slate-900 transition"
            />
            {sessionSearch && (
              <button
                type="button"
                onClick={() => setSessionSearch('')}
                className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Sessions List */}
          <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
            {isLoadingData ? (
              <SkeletonLoader3D compact />
            ) : filteredSessions.length === 0 ? (
              <div className="p-6 text-center rounded-2xl bg-slate-50 border-2 border-dashed border-slate-200 text-slate-400 space-y-1.5">
                <MessageSquare className="w-6 h-6 mx-auto text-slate-300" />
                <p className="text-xs font-black text-slate-600">No conversations yet</p>
                <p className="text-[11px]">Click New Chat or send a message to begin.</p>
              </div>
            ) : (
              filteredSessions.map(session => {
                const isActive = session.id === activeSessionId;
                const isEditingThis = editingSessionId === session.id;
                const isRemoving = removingSessionId === session.id;

                return (
                  <div
                    key={session.id}
                    onClick={() => handleSelectSession(session.id)}
                    className={`ai-card-3d-lift p-3 rounded-2xl border-2 text-xs flex items-center justify-between gap-2 cursor-pointer ${
                      isRemoving ? 'ai-session-removing' : ''
                    } ${
                      isActive
                        ? 'bg-gradient-to-r from-slate-900 via-blue-950 to-slate-900 text-white border-sky-400 shadow-[0_5px_0_#1e3a8a]'
                        : 'bg-white border-slate-200 text-slate-700 hover:border-blue-300 shadow-[0_3px_0_#e2e8f0]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <div
                        className={`w-7 h-7 rounded-xl flex items-center justify-center shrink-0 ${
                          isActive
                            ? 'bg-sky-400 text-slate-950 shadow-[0_2px_0_#0369a1]'
                            : 'bg-blue-50 text-blue-600 border border-blue-200'
                        }`}
                      >
                        <Bot className="w-3.5 h-3.5" />
                      </div>

                      <div className="min-w-0 flex-1">
                        {isEditingThis ? (
                          <input
                            type="text"
                            defaultValue={session.title}
                            autoFocus
                            onClick={e => e.stopPropagation()}
                            onChange={e => setRenameText(e.target.value)}
                            onBlur={() => void handleRenameSession(session.id)}
                            onKeyDown={e => {
                              if (e.key === 'Enter') void handleRenameSession(session.id);
                            }}
                            className="text-xs font-bold px-2 py-0.5 rounded bg-slate-800 text-white border border-sky-400 outline-none w-full"
                          />
                        ) : (
                          <>
                            <p className="font-black truncate">{session.title}</p>
                            <span
                              className={`text-[10px] font-mono block truncate ${
                                isActive ? 'text-sky-300/80' : 'text-slate-400'
                              }`}
                            >
                              {session.createdAt} • {session.messages.length} msg{session.messages.length === 1 ? '' : 's'}
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          setEditingSessionId(session.id);
                          setRenameText(session.title);
                        }}
                        className={`p-1 rounded-lg transition cursor-pointer ${
                          isActive ? 'text-slate-300 hover:text-sky-300' : 'text-slate-400 hover:text-blue-600'
                        }`}
                        title="Rename Session"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={e => openDeleteModal('session', session.id, session.title, e)}
                        className={`p-1 rounded-lg transition cursor-pointer ${
                          isActive ? 'text-rose-300 hover:text-rose-400' : 'text-slate-400 hover:text-rose-600'
                        }`}
                        title="Delete Session"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Compact Live Lab Health Footer */}
          <div className="pt-3 border-t-2 border-slate-100 grid grid-cols-2 gap-2 font-mono text-[10px]">
            <div className="p-2.5 rounded-xl bg-slate-900 text-white border border-slate-700 space-y-1">
              <div className="flex justify-between text-sky-300">
                <span>FLEET HEALTH</span>
                <strong>{ramTelemetry}%</strong>
              </div>
              <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-blue-500 to-sky-300 transition-all duration-500"
                  style={{ width: `${Math.max(4, ramTelemetry)}%` }}
                />
              </div>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-900 text-white border border-slate-700 space-y-1">
              <div className="flex justify-between text-emerald-300">
                <span>ACTIVE USES</span>
                <strong>{snapshot.activeSessionsCount} LIVE</strong>
              </div>
              <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-emerald-500 to-teal-300 transition-all duration-500"
                  style={{
                    width: `${Math.max(
                      6,
                      Math.min(100, Math.round((snapshot.activeSessionsCount / Math.max(1, snapshot.totalPCs)) * 100))
                    )}%`
                  }}
                />
              </div>
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN (8 COLS): INTERACTIVE CHAT STAGE */}
        <div className="lg:col-span-8 ai-panel-3d rounded-3xl flex flex-col lg:h-[620px] overflow-hidden">
          {/* Chat Header */}
          <div className="px-5 py-3.5 border-b-2 border-slate-200 flex items-center justify-between gap-2 bg-slate-50">
            <div className="flex items-center gap-3 min-w-0">
              <div className="relative p-2 bg-gradient-to-br from-slate-900 to-blue-900 text-sky-300 rounded-2xl border border-blue-400/40 shadow-[0_3px_0_#0f172a] shrink-0">
                <Bot className="w-5 h-5" />
                <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 border-2 border-slate-900" />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm font-black text-slate-900 truncate">{currentSession.title}</h2>
                <p className="text-[10px] text-slate-500 font-mono font-bold">
                  {currentSession.messages.length} Message{currentSession.messages.length === 1 ? '' : 's'} • {activeCampus}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleExportTranscript}
                disabled={currentSession.messages.length === 0}
                className="px-3 py-1.5 bg-blue-50 hover:bg-blue-600 disabled:opacity-45 text-blue-700 hover:text-white border border-blue-200 text-xs font-black rounded-xl transition flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Export</span>
              </button>
              <button
                type="button"
                onClick={() => openDeleteModal('clear_all')}
                disabled={!currentSession.id || currentSession.messages.length === 0}
                className="px-3 py-1.5 bg-rose-50 hover:bg-rose-600 disabled:opacity-45 text-rose-600 hover:text-white border border-rose-200 text-xs font-black rounded-xl transition flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Clear Chat</span>
              </button>
            </div>
          </div>

          {/* Chat Stream Area */}
          <div className="ai-cyber-grid flex-1 p-5 overflow-y-auto space-y-4 shadow-inner">
            {currentSession.messages.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center space-y-5 py-4">
                <div className="space-y-2">
                  <div className="w-14 h-14 mx-auto rounded-2xl bg-gradient-to-br from-slate-900 via-blue-900 to-blue-700 border-2 border-sky-400 shadow-[0_6px_0_#0f172a] flex items-center justify-center text-sky-300 ai-rig-float">
                    <Bot className="w-7 h-7" />
                  </div>
                  <h3 className="text-base font-black text-slate-900">How can I help with your labs today?</h3>
                  <p className="text-xs text-slate-500 font-medium max-w-md mx-auto">
                    Ask about available workstations, open fault reports, software troubleshooting, or ComLab schedules.
                  </p>
                </div>

                {/* Clean 2x2 Quick Diagnostic Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full max-w-xl text-left">
                  {presetActions.map(action => {
                    const IconComponent = action.icon;
                    return (
                      <button
                        key={action.id}
                        type="button"
                        onClick={() => void handleSendMessage(action.promptText)}
                        className="ai-card-3d-lift p-3.5 bg-white hover:bg-blue-50/70 rounded-2xl border-2 border-slate-200 hover:border-blue-400 shadow-[0_4px_0_#cbd5e1] space-y-1.5 group cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <div className="p-1.5 rounded-xl bg-blue-50 text-blue-600 border border-blue-200 group-hover:bg-blue-600 group-hover:text-white transition">
                              <IconComponent className="w-3.5 h-3.5" />
                            </div>
                            <span className="text-xs font-black text-slate-900 group-hover:text-blue-700">
                              {action.title}
                            </span>
                          </div>
                          <span className="text-[9px] font-mono font-black px-2 py-0.5 rounded-md bg-slate-900 text-sky-300 shrink-0">
                            {action.badge}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 font-medium line-clamp-1">{action.subtitle}</p>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              currentSession.messages.map((msg: ChatMessage) => {
                const isStreaming = streamingState?.msgId === msg.id;
                const displayedText = isStreaming ? streamingState.visibleText : msg.text;
                const isDeletingMsg = deletingMessageId === msg.id;

                return (
                  <div
                    key={msg.id}
                    className={`ai-msg-pop flex items-start gap-3 transition-opacity ${
                      isDeletingMsg ? 'opacity-25 pointer-events-none' : ''
                    } ${msg.sender === 'user' ? 'flex-row-reverse' : 'flex-row'}`}
                  >
                    {/* 3D Avatar */}
                    <div
                      className={`relative w-9 h-9 rounded-2xl flex items-center justify-center shrink-0 font-black text-xs border-2 ${
                        msg.sender === 'user'
                          ? 'bg-slate-900 border-sky-400/60 text-sky-300 shadow-[0_4px_0_#020617]'
                          : 'bg-gradient-to-br from-slate-900 via-blue-950 to-slate-900 border-sky-400 text-sky-300 shadow-[0_4px_0_#1e3a8a]'
                      }`}
                    >
                      {msg.sender === 'user' ? (
                        <User className="w-4 h-4" />
                      ) : (
                        <>
                          <Bot className={`w-4 h-4 ${isStreaming ? 'animate-pulse' : ''}`} />
                          <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 border-2 border-slate-900" />
                        </>
                      )}
                    </div>

                    {/* Message Bubble */}
                    <div
                      className={`max-w-[84%] rounded-2xl p-3.5 text-xs space-y-2 relative group ${
                        msg.sender === 'user'
                          ? 'bg-gradient-to-r from-blue-600 to-indigo-700 text-white rounded-tr-none border-2 border-blue-400/60 shadow-[0_5px_0_#1e3a8a]'
                          : 'bg-white border-2 border-slate-300 text-slate-800 rounded-tl-none shadow-[0_5px_0_#cbd5e1]'
                      }`}
                    >
                      <div
                        className={`flex items-center justify-between gap-4 border-b pb-1.5 text-[10px] ${
                          msg.sender === 'user' ? 'border-white/15' : 'border-slate-100'
                        }`}
                      >
                        <span className={`font-black ${msg.sender === 'user' ? 'text-sky-200' : 'text-blue-700'}`}>
                          {msg.sender === 'user' ? `You (${activeRole})` : 'LabTrack AI Assistant'}
                        </span>
                        <span className={msg.sender === 'user' ? 'text-blue-100 font-mono' : 'text-slate-400 font-mono'}>
                          {msg.timestamp}
                        </span>
                      </div>

                      <div className="whitespace-pre-line leading-relaxed font-medium">
                        <AiRichMessageRenderer text={displayedText} />
                        {isStreaming && <span className="ai-stream-cursor" />}
                      </div>

                      {msg.codeSnippet && !isStreaming && (
                        <div className="mt-2 p-3 bg-slate-950 text-emerald-400 rounded-xl font-mono text-[11px] overflow-x-auto border-2 border-slate-800 relative">
                          <pre>{msg.codeSnippet}</pre>
                          <button
                            type="button"
                            onClick={() => handleCopyMessage(msg.id + '-code', msg.codeSnippet || '')}
                            className="absolute top-2 right-2 bg-slate-800 hover:bg-slate-700 text-sky-300 px-2 py-1 rounded-lg transition text-[10px] font-mono font-bold cursor-pointer"
                          >
                            {copiedId === msg.id + '-code' ? 'Copied' : 'Copy'}
                          </button>
                        </div>
                      )}

                      {msg.sender === 'assistant' &&
                        msg.suggestedActions &&
                        msg.suggestedActions.length > 0 &&
                        !isStreaming && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {msg.suggestedActions.map((act, i) => (
                              <button
                                key={i}
                                type="button"
                                onClick={() => void handleSendMessage(act)}
                                className="px-2.5 py-1 rounded-xl bg-slate-50 hover:bg-blue-600 text-blue-700 hover:text-white border border-blue-200 font-mono text-[10px] font-black transition cursor-pointer flex items-center gap-1"
                              >
                                <ChevronRight className="w-3 h-3" />
                                <span>{act}</span>
                              </button>
                            ))}
                          </div>
                        )}

                      <div
                        className={`pt-0.5 flex items-center justify-end gap-1 opacity-75 group-hover:opacity-100 transition ${
                          msg.sender === 'user' ? 'text-white/80' : 'text-slate-400'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => handleCopyMessage(msg.id, msg.text)}
                          className="p-1 hover:bg-black/10 rounded-md transition cursor-pointer"
                          title="Copy Message"
                        >
                          {copiedId === msg.id ? (
                            <Check className="w-3 h-3 text-emerald-500" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => openDeleteModal('message', msg.id)}
                          className="p-1 hover:bg-rose-500/20 rounded-md transition cursor-pointer hover:text-rose-600"
                          title="Delete Message"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}

            {/* 3D Neural Wave Thinking Indicator */}
            {isTyping && (
              <div className="ai-msg-pop flex items-center gap-3">
                <div className="w-9 h-9 rounded-2xl bg-slate-900 border-2 border-sky-400 flex items-center justify-center text-sky-300 shrink-0 shadow-[0_4px_0_#020617]">
                  <Bot className="w-4 h-4 animate-pulse" />
                </div>
                <div className="bg-slate-900 text-white border-2 border-blue-400 px-4 py-3 rounded-2xl rounded-tl-none text-xs flex items-center gap-3 shadow-[0_5px_0_#1e3a8a]">
                  <div className="flex items-end gap-1 h-4">
                    {[0, 0.12, 0.24, 0.1, 0.2].map((d, i) => (
                      <span
                        key={i}
                        className="w-1 bg-sky-400 rounded-full ai-eq-bar block"
                        style={{ animationDelay: `${d}s` }}
                      />
                    ))}
                  </div>
                  <span className="text-[11px] text-sky-200 font-mono font-black">
                    Generating fast response...
                  </span>
                </div>
              </div>
            )}

            <div ref={chatEndRef} />
          </div>

          {/* Compact Quick Action Strip + Input Form */}
          <div className="p-3.5 bg-white border-t-2 border-slate-200 space-y-2.5">
            {currentSession.messages.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
                {presetActions.map(action => {
                  const IconComponent = action.icon;
                  return (
                    <button
                      key={action.id}
                      type="button"
                      onClick={() => void handleSendMessage(action.promptText)}
                      className="px-2.5 py-1 rounded-xl bg-slate-50 hover:bg-blue-600 text-slate-700 hover:text-white border border-slate-300 hover:border-blue-600 text-[10px] font-mono font-black whitespace-nowrap transition cursor-pointer flex items-center gap-1"
                    >
                      <IconComponent className="w-3 h-3" />
                      <span>{action.title}</span>
                    </button>
                  );
                })}
              </div>
            )}

            <form
              onSubmit={e => {
                e.preventDefault();
                void handleSendMessage();
              }}
              className="flex items-center gap-2 bg-slate-50 p-1.5 rounded-2xl border-2 border-slate-300 focus-within:border-blue-600 focus-within:bg-white transition"
            >
              <input
                type="text"
                placeholder={`Ask LabTrack AI as ${activeRole} (available PCs, fault tickets, schedules, code debug)...`}
                value={inputQuery}
                onChange={e => setInputQuery(e.target.value)}
                disabled={isTyping}
                className="flex-1 bg-transparent px-3 py-2 text-xs font-bold text-slate-900 placeholder:text-slate-400 outline-none"
              />
              <button
                type="submit"
                disabled={!inputQuery.trim() || isTyping}
                className="ai-btn-3d px-4 py-2.5 bg-blue-600 hover:bg-blue-500 disabled:bg-slate-200 disabled:shadow-none disabled:text-slate-400 text-white font-black rounded-xl transition cursor-pointer flex items-center gap-1.5 text-xs"
              >
                <Zap className="w-3.5 h-3.5 hidden sm:inline" />
                <Send className="w-3.5 h-3.5 sm:hidden" />
                <span className="hidden sm:inline">Send</span>
              </button>
            </form>
          </div>
        </div>
      </div>

      {/* DELETE CONFIRMATION 3D MODAL */}
      {deleteModal.isOpen && (
        <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-6 w-full max-w-sm border-2 border-rose-400 shadow-[0_10px_0_#9f1239,0_25px_50px_rgba(0,0,0,0.5)] space-y-4 animate-in fade-in zoom-in-95 duration-200">
            <div className="flex items-center gap-3 border-b border-slate-100 pb-3">
              <div className="p-2.5 bg-rose-100 text-rose-600 rounded-2xl">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-black text-slate-900">
                  {deleteModal.type === 'clear_all' ? 'Clear Conversation' : 'Delete Confirmation'}
                </h3>
                <p className="text-[10px] text-slate-400 font-bold">This action cannot be undone.</p>
              </div>
            </div>

            <p className="text-xs text-slate-600 font-medium leading-relaxed">
              {deleteModal.type === 'clear_all' &&
                'Are you sure you want to clear all messages in this conversation?'}
              {deleteModal.type === 'session' &&
                `Are you sure you want to delete conversation "${deleteModal.title}"?`}
              {deleteModal.type === 'message' && 'Are you sure you want to delete this message?'}
            </p>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setDeleteModal({ isOpen: false, type: 'session' })}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-black rounded-xl transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void confirmDeleteAction()}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white text-xs font-black rounded-xl transition cursor-pointer flex items-center gap-1.5 shadow-[0_4px_0_#881337]"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AiAssistantView;