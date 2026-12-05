import { AiRichMessageRenderer } from '@/components/AiRichMessageRenderer';
import apiClient from '@/lib/api-client';
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  Bot, Send, Plus, Trash2, Search,
  MessageSquare, Copy, Check, Activity,
  ShieldCheck, Terminal, Cpu, HardDrive, Download, Edit3,
  DollarSign, Users, Wrench, Key,
  Zap, Globe, ChevronRight, ShieldAlert, UserCheck, AlertTriangle, X
} from 'lucide-react';

export interface AiAssistantViewProps {
  campusName?: string;
  userRole?: 'ADMIN';
  userEmail?: string;
  onTriggerNotification?: (msg: string) => void;
}

export interface Message {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  timestamp: string;
  tokens?: number;
  mode?: 'text' | 'image' | 'code' | 'telemetry' | 'financial' | 'auth' | 'admin';
  codeSnippet?: string;
  suggestedActions?: string[];
}

export interface Thread {
  id: string;
  title: string;
  category: 'General AI Core' | 'System Diagnostics' | 'Maintenance & Audit' | 'Financial & Clearance' | 'User Management';
  lastActive: string;
  msgCount: number;
  messages: Message[];
}

interface StoredAdminAiVault {
  threads: Thread[];
  activeThreadId: string;
  deletedThreadIds: string[];
  updatedAt: number;
}

const THREAD_CATEGORIES = [
  'ALL',
  'General AI Core',
  'System Diagnostics',
  'Maintenance & Audit',
  'Financial & Clearance',
  'User Management'
] as const;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IDB_NAME = 'labtrack_admin_ai_vault_db';
const IDB_STORE = 'admin_chat_vaults';

// ============================================================================
// PERSISTENT INDEXEDDB VAULT (SURVIVES REFRESH, TAB CLOSE, LOGOUT & RE-LOGIN)
// ============================================================================
const openAdminAiDb = (): Promise<IDBDatabase | null> => {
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

const readAdminAiVault = async (vaultKey: string): Promise<StoredAdminAiVault | null> => {
  const db = await openAdminAiDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(vaultKey);
      req.onsuccess = () => {
        const val = req.result;
        if (val && typeof val === 'object' && Array.isArray(val.threads)) {
          resolve(val as StoredAdminAiVault);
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

const writeAdminAiVault = async (vaultKey: string, payload: StoredAdminAiVault): Promise<void> => {
  const db = await openAdminAiDb();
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
  const parsed = new Date(raw);
  if (!isNaN(parsed.getTime())) {
    return parsed.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return String(raw);
};

const normalizeCategory = (raw?: string): Thread['category'] => {
  const val = String(raw || '').toLowerCase();
  if (val.includes('diag') || val.includes('system')) return 'System Diagnostics';
  if (val.includes('maint') || val.includes('audit')) return 'Maintenance & Audit';
  if (val.includes('finan') || val.includes('clear')) return 'Financial & Clearance';
  if (val.includes('user') || val.includes('access')) return 'User Management';
  return 'General AI Core';
};

const mapApiMessage = (m: any, idx: number): Message => {
  const senderRaw = String(m?.sender || m?.role || 'assistant').toLowerCase();
  const sender: 'user' | 'assistant' = senderRaw === 'user' ? 'user' : 'assistant';
  return {
    id: String(m?.id || m?.messageId || `msg-${Date.now()}-${idx}`),
    sender,
    text: String(m?.text || m?.content || m?.message || m?.response || ''),
    timestamp: formatShortTime(m?.timestamp || m?.createdAtUtc || m?.createdAt),
    tokens: typeof m?.tokens === 'number' ? m.tokens : undefined,
    mode: m?.mode || (sender === 'assistant' ? 'admin' : undefined),
    codeSnippet: m?.codeSnippet || undefined,
    suggestedActions: Array.isArray(m?.suggestedActions) ? m.suggestedActions : undefined
  };
};

const mapApiThread = (item: any, idx: number): Thread => {
  const rawMsgs = Array.isArray(item?.messages) ? item.messages : [];
  const mappedMessages = rawMsgs.map((m: any, i: number) => mapApiMessage(m, i));
  return {
    id: String(item?.id || item?.sessionId || `th-${idx}`),
    title: String(item?.title || item?.sessionTitle || `Admin Session #${idx + 1}`),
    category: normalizeCategory(item?.category),
    lastActive: formatShortTime(item?.lastActive || item?.updatedAtUtc || item?.createdAtUtc),
    msgCount: Number(item?.msgCount ?? mappedMessages.length),
    messages: mappedMessages
  };
};

// ============================================================================
// LEVITATING 3D ISOMETRIC AI NEURAL CORE & SERVER RIG ILLUSTRATION
// ============================================================================
const IsometricAiCoreRig: React.FC<{ isGenerating: boolean }> = ({ isGenerating }) => {
  const primaryHex = isGenerating ? '#f59e0b' : '#38bdf8';
  const secondaryHex = isGenerating ? '#d97706' : '#2563eb';
  const accentHex = isGenerating ? '#fde047' : '#34d399';
  return (
    <div className="w-20 h-16 shrink-0 relative flex items-center justify-center">
      <svg
        viewBox="0 0 140 118"
        className="w-full h-full ai-rig-float drop-shadow-[0_10px_14px_rgba(0,0,0,0.65)]"
      >
        <defs>
          <linearGradient id="aiCoreGrad3D" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={primaryHex} stopOpacity="0.98" />
            <stop offset="55%" stopColor={secondaryHex} stopOpacity="0.9" />
            <stop offset="100%" stopColor="#020617" stopOpacity="0.98" />
          </linearGradient>
          <linearGradient id="aiBaseGlow3D" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#0f172a" />
            <stop offset="50%" stopColor="#1e293b" />
            <stop offset="100%" stopColor="#0f172a" />
          </linearGradient>
        </defs>

        {/* 3D Isometric Extruded Platform Base */}
        <polygon
          points="70,106 8,82 70,56 132,82"
          fill="url(#aiBaseGlow3D)"
          stroke={primaryHex}
          strokeWidth="1.6"
        />
        <polygon points="8,82 70,106 70,115 8,90" fill="#0f172a" stroke="#1e293b" strokeWidth="0.6" />
        <polygon points="132,82 70,106 70,115 132,90" fill="#020617" stroke="#0f172a" strokeWidth="0.6" />

        {/* Glowing Isometric Circuit Traces on Deck */}
        <polyline
          points="42,82 70,93 102,78"
          fill="none"
          stroke={accentHex}
          strokeWidth="1.5"
          strokeDasharray="4 3"
          className="ai-circuit-flow"
        />

        {/* 3D Tempered-Glass AI Processing Tower */}
        <g>
          <polygon points="96,18 116,10 131,16 111,24" fill="#334155" stroke="#94a3b8" strokeWidth="0.9" />
          <polygon points="96,18 111,24 111,75 96,69" fill="#020617" stroke={primaryHex} strokeWidth="1.3" />
          <polygon points="111,24 131,16 131,67 111,75" fill="#0f172a" stroke="#475569" strokeWidth="1.1" />

          {/* Dual Spinning Quantum Turbine Rings */}
          <ellipse
            cx="103.5"
            cy="37"
            rx="4.5"
            ry="7"
            fill="none"
            stroke={primaryHex}
            strokeWidth="1.7"
            strokeDasharray="3 2"
            className="animate-pulse"
            style={{ transformOrigin: '103.5px 37px', animationDuration: isGenerating ? '0.55s' : '2.2s' }}
          />
          <ellipse
            cx="103.5"
            cy="55"
            rx="4.5"
            ry="7"
            fill="none"
            stroke={accentHex}
            strokeWidth="1.7"
            strokeDasharray="3 2"
            className="animate-pulse"
            style={{ transformOrigin: '103.5px 55px', animationDuration: isGenerating ? '0.55s' : '2.2s' }}
          />

          {/* Vertical Neon Coolant Tube */}
          <line x1="121" y1="24" x2="121" y2="65" stroke={primaryHex} strokeWidth="2.4" strokeLinecap="round" />
          <circle cx="121" cy="21" r="2" fill="#ffffff" className="animate-ping" />
          <circle cx="121" cy="21" r="2" fill="#ffffff" />
        </g>

        {/* 3D Isometric Curved Holographic Monitor */}
        <g>
          <polygon points="50,79 68,72 78,76 60,83" fill="#475569" />
          <polygon points="58,58 65,56 65,77 58,79" fill="#334155" />
          <polygon points="20,20 84,6 89,9 25,23" fill="#64748b" />
          <polygon points="84,6 89,9 89,53 84,50" fill="#1e293b" />
          <polygon points="20,20 84,6 84,51 20,65" fill="#0f172a" stroke="#cbd5e1" strokeWidth="1.5" />
          <polygon points="23,23 81,10 81,48 23,61" fill="url(#aiCoreGrad3D)" />

          <line x1="28" y1="28" x2="54" y2="22" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" />
          <line
            x1="28"
            y1="34"
            x2="70"
            y2="25"
            stroke="#e2e8f0"
            strokeWidth="1.6"
            strokeOpacity="0.85"
            strokeLinecap="round"
          />
          <line x1="28" y1="40" x2="60" y2="33" stroke={accentHex} strokeWidth="1.8" strokeLinecap="round" />

          <text
            x="52"
            y="50"
            textAnchor="middle"
            fill="#ffffff"
            fontSize="8.8"
            fontWeight="900"
            fontFamily="monospace"
            transform="skewY(-12)"
          >
            {isGenerating ? 'THINKING' : 'AI CORE'}
          </text>
        </g>

        {/* 3D Isometric Keyboard & Mouse */}
        <polygon points="30,83 74,68 82,73 38,88" fill="#0f172a" stroke={primaryHex} strokeWidth="1.1" />
        <line x1="35" y1="83" x2="73" y2="70" stroke="#e2e8f0" strokeWidth="1.6" strokeDasharray="3 2" />
        <ellipse cx="90" cy="74" rx="4.5" ry="3" fill="#0f172a" stroke={accentHex} strokeWidth="1.1" />
      </svg>
    </div>
  );
};

export const AiAssistantView: React.FC<AiAssistantViewProps> = ({
  campusName = 'JRMSU Dapitan Main Campus',
  userEmail: propUserEmail = 'admin@jrmsu.edu.ph',
  onTriggerNotification
}) => {
  const activeCampus = campusName || 'JRMSU Dapitan Main Campus';

  // Stable authenticated admin context (per-account vault survives refresh, logout & re-login)
  const currentAuth = useMemo(() => {
    try {
      const savedUserStr = sessionStorage.getItem('labtrack_user');
      if (savedUserStr) {
        const parsed = JSON.parse(savedUserStr);
        return {
          id: String(parsed.id || parsed.userId || '').trim(),
          role: 'ADMIN' as const,
          email: String(parsed.email || propUserEmail || 'admin@jrmsu.edu.ph').trim().toLowerCase()
        };
      }
    } catch {}
    return {
      id: '',
      role: 'ADMIN' as const,
      email: String(propUserEmail || 'admin@jrmsu.edu.ph').trim().toLowerCase()
    };
  }, [propUserEmail]);

  const activeRole = currentAuth.role;
  const vaultKey = `admin_ai_vault:${currentAuth.email}`;

  // Real-Time System Telemetry State
  const [cpuUsage, setCpuUsage] = useState<number>(0);
  const [ramUsage, setRamUsage] = useState<number>(100);
  const [activeUsersCount, setActiveUsersCount] = useState<number>(0);
  const [latencyMs, setLatencyMs] = useState<number>(0);
  const [totalTokensUsed, setTotalTokensUsed] = useState<number>(0);

  // Interactive UI & Thread Management States
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editingThreadId, setEditingThreadId] = useState<string | null>(null);
  const [newThreadTitle, setNewThreadTitle] = useState<string>('');
  const [activeCategoryFilter, setActiveCategoryFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [inputText, setInputText] = useState<string>('');
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [isLoadingData, setIsLoadingData] = useState<boolean>(true);
  const [removingThreadId, setRemovingThreadId] = useState<string | null>(null);
  const [deletingMessageId, setDeletingMessageId] = useState<string | null>(null);
  const [deleteConfirmModal, setDeleteConfirmModal] = useState<{
    isOpen: boolean;
    threadId?: string;
    mode?: 'thread' | 'conversation';
  }>({
    isOpen: false
  });

  // Smooth & Fast Reply Streaming State
  const [streamingState, setStreamingState] = useState<{
    msgId: string;
    visibleText: string;
  } | null>(null);
  const streamRafRef = useRef<number | null>(null);

  const [threads, setThreads] = useState<Thread[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string>('');
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Refs for atomic IndexedDB persistence (zero stale closures)
  const threadsRef = useRef<Thread[]>([]);
  const activeThreadIdRef = useRef<string>('');
  const deletedThreadIdsRef = useRef<string[]>([]);
  const hydratedRef = useRef<boolean>(false);

  useEffect(() => {
    threadsRef.current = threads;
  }, [threads]);

  useEffect(() => {
    activeThreadIdRef.current = activeThreadId;
  }, [activeThreadId]);

  const persistVaultNow = useCallback(
    (nextThreads: Thread[], nextActiveId: string, nextDeletedIds?: string[]) => {
      if (nextDeletedIds) {
        deletedThreadIdsRef.current = nextDeletedIds;
      }
      threadsRef.current = nextThreads;
      activeThreadIdRef.current = nextActiveId;
      void writeAdminAiVault(vaultKey, {
        threads: nextThreads,
        activeThreadId: nextActiveId,
        deletedThreadIds: deletedThreadIdsRef.current,
        updatedAt: Date.now()
      });
    },
    [vaultKey]
  );

  const triggerToast = useCallback(
    (msg: string) => {
      if (onTriggerNotification) onTriggerNotification(msg);
    },
    [onTriggerNotification]
  );

  // Fast 60FPS Smooth Reply Reveal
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

    const durationMs = Math.min(820, Math.max(320, totalLen * 2.4));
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
  // RESTORE & SYNC AI SESSIONS (INDEXEDDB VAULT + BACKEND API MERGE)
  // Survives page refresh, tab close, logout, and re-login!
  // ============================================================================
  const loadThreadMessagesFromDb = useCallback(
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
          setThreads(prev => {
            const next = prev.map(t => {
              if (t.id !== sessionId) return t;
              const bestMessages = mapped.length >= t.messages.length ? mapped : t.messages;
              return { ...t, messages: bestMessages, msgCount: bestMessages.length };
            });
            persistVaultNow(next, activeThreadIdRef.current);
            return next;
          });
        }
      } catch {}
    },
    [persistVaultNow]
  );

  const fetchSessionsFromDb = useCallback(async () => {
    try {
      setIsLoadingData(true);

      const [idbVault, apiRes] = await Promise.all([
        readAdminAiVault(vaultKey),
        apiClient
          .get('/api/v1/ai/sessions?role=ADMIN')
          .catch(() => apiClient.get('/api/v1/ai/sessions'))
          .catch(() => null)
      ]);

      const deletedSet = new Set<string>(idbVault?.deletedThreadIds || []);
      deletedThreadIdsRef.current = Array.from(deletedSet);

      const mergedMap = new Map<string, Thread>();

      // 1. Hydrate saved IndexedDB threads first (survives refresh & logout/login)
      if (idbVault?.threads && idbVault.threads.length > 0) {
        for (const t of idbVault.threads) {
          if (t && t.id && !deletedSet.has(t.id)) {
            mergedMap.set(t.id, {
              ...t,
              messages: Array.isArray(t.messages) ? t.messages : [],
              msgCount: Array.isArray(t.messages) ? t.messages.length : Number(t.msgCount || 0)
            });
          }
        }
      }

      // 2. Merge backend sessions without ever wiping saved IndexedDB messages
      const raw = apiRes?.data?.data?.items || apiRes?.data?.data || apiRes?.data || [];
      const items = Array.isArray(raw) ? raw : [];
      items.forEach((item: any, idx: number) => {
        const mapped = mapApiThread(item, idx);
        if (deletedSet.has(mapped.id)) return;
        const existing = mergedMap.get(mapped.id);
        if (existing) {
          const keepMessages =
            mapped.messages.length >= existing.messages.length ? mapped.messages : existing.messages;
          mergedMap.set(mapped.id, {
            ...existing,
            title: existing.title || mapped.title,
            category: existing.category || mapped.category,
            messages: keepMessages,
            msgCount: Math.max(keepMessages.length, mapped.msgCount || 0)
          });
        } else {
          mergedMap.set(mapped.id, mapped);
        }
      });

      const finalThreads = Array.from(mergedMap.values());
      const preferredActiveId =
        (idbVault?.activeThreadId && finalThreads.some(t => t.id === idbVault.activeThreadId)
          ? idbVault.activeThreadId
          : finalThreads[0]?.id) || '';

      setThreads(finalThreads);
      setActiveThreadId(preferredActiveId);
      hydratedRef.current = true;
      persistVaultNow(finalThreads, preferredActiveId, Array.from(deletedSet));

      const tokenSum = finalThreads.reduce(
        (acc, t) => acc + t.messages.reduce((mAcc, m) => mAcc + (Number(m.tokens) || 0), 0),
        0
      );
      setTotalTokensUsed(tokenSum);
    } catch {
      hydratedRef.current = true;
    } finally {
      setIsLoadingData(false);
    }
  }, [vaultKey, persistVaultNow]);

  useEffect(() => {
    void fetchSessionsFromDb();
  }, [fetchSessionsFromDb]);

  // Persist thread selection when user switches threads
  const handleSelectThread = (id: string) => {
    setActiveThreadId(id);
    if (hydratedRef.current) {
      persistVaultNow(threadsRef.current, id);
    }
  };

  useEffect(() => {
    if (!activeThreadId) return;
    const current = threads.find(t => t.id === activeThreadId);
    if (current && current.messages.length === 0 && current.msgCount > 0) {
      void loadThreadMessagesFromDb(activeThreadId);
    }
  }, [activeThreadId, threads, loadThreadMessagesFromDb]);

  // Smooth Scroll to Latest Message
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: streamingState ? 'auto' : 'smooth' });
  }, [threads, activeThreadId, isGenerating, streamingState]);

  // Live Telemetry Ticker
  useEffect(() => {
    let active = true;
    const syncPg = async () => {
      const t0 = performance.now();
      try {
        const res = await apiClient.get('/api/v1/enterprise/telemetry');
        const ms = Math.max(1, Math.round(performance.now() - t0));
        const d = res?.data?.data || res?.data || {};
        if (!active) return;
        setCpuUsage(Math.round(Number(d.occupancyRatePct ?? 0)));
        setRamUsage(Math.round(Number(d.fleetHealthPct ?? 100)));
        setActiveUsersCount(Number(d.activeUsers ?? 0));
        setLatencyMs(ms);
      } catch {}
    };
    void syncPg();
    const timer = setInterval(() => void syncPg(), 8000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  const fetchLiveDbSnapshot = useCallback(async () => {
    const [ticketsRes, usersRes, activeSesRes] = await Promise.allSettled([
      apiClient.get('/api/v1/problem-reports?pageNumber=1&pageSize=100'),
      apiClient.get('/api/v1/users?pageNumber=1&pageSize=100'),
      apiClient.get('/api/v1/pc-usage/active?pageNumber=1&pageSize=100')
    ]);

    const extract = (r: PromiseSettledResult<any>) => {
      if (r.status !== 'fulfilled' || !r.value) return [];
      const d = r.value.data?.data ?? r.value.data;
      return Array.isArray(d) ? d : Array.isArray(d?.items) ? d.items : [];
    };

    const tickets = extract(ticketsRes);
    const usersList = extract(usersRes);
    const activeSessions = extract(activeSesRes);
    const openTickets = tickets.filter((t: any) => {
      const st = String(t.status || '').toUpperCase();
      return st !== 'RESOLVED' && st !== 'CLOSED';
    });

    return { tickets, openTickets, usersList, activeSessions };
  }, []);

  const buildLiveDbFallbackReply = async (query: string): Promise<Message> => {
    const q = (query || '').toLowerCase();
    const timeNow = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const snap = await fetchLiveDbSnapshot();

    if (q.includes('maintenance') || q.includes('repair') || q.includes('work order') || q.includes('fault')) {
      const openList =
        snap.openTickets.length > 0
          ? snap.openTickets
              .slice(0, 4)
              .map(
                (t: any, i: number) =>
                  `${i + 1}. **${t.ticketNo || t.id} (${t.laboratoryName || t.labName || 'Lab'} - ${t.workstationNumber || t.workstationId || 'PC'}):**\n` +
                  `   • **Diagnostic:** ${t.description || t.title || 'Pending inspection'}\n` +
                  `   • **Priority:** ${t.priority || t.severity || 'MEDIUM'} (${t.status || 'OPEN'})`
              )
              .join('\n\n')
          : '1. **All Work Orders Resolved:** Zero open hardware faults across active laboratories.';

      return {
        id: `ai-${Date.now()}`,
        sender: 'assistant',
        text:
          `**Live Maintenance Audit (${activeCampus}):**\n\n` +
          `${openList}\n\n` +
          `✓ *Synced with Service Desk Telemetry (${snap.openTickets.length} Open / ${snap.tickets.length} Total).*`,
        timestamp: timeNow,
        mode: 'telemetry',
        tokens: 180,
        suggestedActions: ['Verify Infrastructure Health', 'Review User Roles and RFID Access Guard status.']
      };
    }

    if (q.includes('user') || q.includes('role') || q.includes('account') || q.includes('rfid') || q.includes('access')) {
      return {
        id: `ai-${Date.now()}`,
        sender: 'assistant',
        text:
          `**User & Access Security Audit:**\n\n` +
          `1. **Registered Accounts:** **${snap.usersList.length} Accounts** verified in system.\n` +
          `2. **Live Active PC Sessions:** **${snap.activeSessions.length} Active Sessions** currently connected.\n` +
          `3. **Telemetry Load:** Occupancy ${cpuUsage}% | Fleet Health ${ramUsage}% | Latency ${latencyMs}ms.`,
        timestamp: timeNow,
        mode: 'auth',
        tokens: 155,
        suggestedActions: ['Audit pending maintenance work orders.', 'Execute full system infrastructure health check.']
      };
    }

    return {
      id: `ai-${Date.now()}`,
      sender: 'assistant',
      text:
        `**JRMSU LabTrack Executive Admin Assistant (${activeCampus}):**\n\n` +
        `Live Campus Summary for **"${query}"**:\n` +
        `• **Open Maintenance Tickets:** ${snap.openTickets.length} of ${snap.tickets.length}\n` +
        `• **Registered Accounts:** ${snap.usersList.length}\n` +
        `• **Active PC Sessions:** ${snap.activeSessions.length}\n` +
        `• **Telemetry:** Occupancy ${cpuUsage}% | Fleet Health ${ramUsage}% | Latency ${latencyMs}ms`,
      timestamp: timeNow,
      mode: 'admin',
      tokens: 140,
      suggestedActions: [
        'Audit pending maintenance work orders.',
        'Review User Roles and RFID Access Guard status.',
        'Execute full system infrastructure health check.'
      ]
    };
  };

  const activeThread: Thread =
    threads.find(t => t.id === activeThreadId) ||
    threads[0] || {
      id: '',
      title: 'New Admin Conversation',
      category: 'General AI Core',
      lastActive: '--:--',
      msgCount: 0,
      messages: []
    };

  // ============================================================================
  // CREATE NEW THREAD (SAVED IMMEDIATELY TO INDEXEDDB + BACKEND)
  // ============================================================================
  const handleCreateNewThread = async (): Promise<Thread | null> => {
    const timeNow = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const selectedCat =
      activeCategoryFilter === 'ALL' ? 'General AI Core' : (activeCategoryFilter as Thread['category']);
    const title = `Admin Session #${threadsRef.current.length + 1}`;

    try {
      const res = await apiClient
        .post('/api/v1/ai/sessions', {
          title,
          category: selectedCat,
          role: activeRole,
          campus: activeCampus,
          userId: currentAuth.id || undefined,
          userEmail: currentAuth.email
        })
        .catch(() => null);

      const created = res?.data?.data || res?.data;
      const newThread: Thread = created?.id
        ? mapApiThread({ ...created, title: created.title || title, category: created.category || selectedCat }, 0)
        : {
            id: crypto.randomUUID ? crypto.randomUUID() : `th-${Date.now()}`,
            title,
            category: selectedCat,
            lastActive: timeNow,
            msgCount: 0,
            messages: []
          };

      const nextThreads = [newThread, ...threadsRef.current];
      setThreads(nextThreads);
      setActiveThreadId(newThread.id);
      setStreamingState(null);
      persistVaultNow(nextThreads, newThread.id);
      triggerToast('New Admin Chat Thread created.');
      return newThread;
    } catch {
      triggerToast('Failed to create new thread.');
      return null;
    }
  };

  // ============================================================================
  // DELETE THREAD OR DELETE ENTIRE CONVERSATION (PERSISTED TO IDB + BACKEND)
  // ============================================================================
  const confirmDeleteAction = async () => {
    const targetId = deleteConfirmModal.threadId;
    const mode = deleteConfirmModal.mode || 'thread';
    if (!targetId) {
      setDeleteConfirmModal({ isOpen: false });
      return;
    }

    setDeleteConfirmModal({ isOpen: false });

    if (mode === 'conversation') {
      try {
        await apiClient
          .delete(`/api/v1/ai/sessions/${targetId}/messages`)
          .catch(() => apiClient.delete(`/api/v1/ai/sessions/${targetId}`))
          .catch(() => {
            if (UUID_REGEX.test(targetId)) {
              return apiClient.delete(`/api/v1/enterprise/soft-delete/AiChatSessions/${targetId}`);
            }
            return null;
          });
      } catch {}

      setStreamingState(null);
      const nextThreads = threadsRef.current.map(t =>
        t.id === targetId
          ? {
              ...t,
              messages: [],
              msgCount: 0,
              lastActive: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
            }
          : t
      );
      setThreads(nextThreads);
      persistVaultNow(nextThreads, activeThreadIdRef.current);
      triggerToast('AI conversation deleted.');
      return;
    }

    setRemovingThreadId(targetId);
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
      const updated = threadsRef.current.filter(t => t.id !== targetId);
      const nextActive =
        activeThreadIdRef.current === targetId ? updated[0]?.id || '' : activeThreadIdRef.current;
      const nextDeleted = Array.from(new Set([...deletedThreadIdsRef.current, targetId]));

      setThreads(updated);
      setActiveThreadId(nextActive);
      setRemovingThreadId(null);
      persistVaultNow(updated, nextActive, nextDeleted);
      triggerToast('Admin chat thread deleted.');
    }, 240);
  };

  // ============================================================================
  // DELETE INDIVIDUAL MESSAGE INSIDE THE CONVERSATION (PERSISTED TO IDB + API)
  // ============================================================================
  const handleDeleteSingleMessage = async (threadId: string, msgId: string) => {
    setDeletingMessageId(msgId);
    try {
      await apiClient
        .delete(`/api/v1/ai/messages/${msgId}`)
        .catch(() => apiClient.delete(`/api/v1/ai/sessions/${threadId}/messages/${msgId}`))
        .catch(() => {
          if (UUID_REGEX.test(msgId)) {
            return apiClient.delete(`/api/v1/enterprise/soft-delete/AiChatMessages/${msgId}`);
          }
          return null;
        });
    } catch {}

    setTimeout(() => {
      const nextThreads = threadsRef.current.map(t => {
        if (t.id !== threadId) return t;
        const remaining = t.messages.filter(m => m.id !== msgId);
        return {
          ...t,
          messages: remaining,
          msgCount: remaining.length
        };
      });
      setThreads(nextThreads);
      setDeletingMessageId(null);
      persistVaultNow(nextThreads, activeThreadIdRef.current);
      triggerToast('Message deleted.');
    }, 180);
  };

  // ============================================================================
  // RENAME THREAD (PERSISTED TO IDB + BACKEND)
  // ============================================================================
  const handleRenameThread = async (id: string) => {
    const trimmed = newThreadTitle.trim();
    if (!trimmed) {
      setEditingThreadId(null);
      return;
    }

    const nextThreads = threadsRef.current.map(t => (t.id === id ? { ...t, title: trimmed } : t));
    setThreads(nextThreads);
    setEditingThreadId(null);
    setNewThreadTitle('');
    persistVaultNow(nextThreads, activeThreadIdRef.current);

    try {
      await apiClient
        .patch(`/api/v1/ai/sessions/${id}`, { title: trimmed })
        .catch(() => apiClient.put(`/api/v1/ai/sessions/${id}`, { title: trimmed }))
        .catch(() => {});
      triggerToast('Thread title updated.');
    } catch {}
  };

  // ============================================================================
  // SEND MESSAGE WITH FAST & SMOOTH REPLY (PERSISTED ON EVERY STEP)
  // ============================================================================
  const handleSendMessage = async (textToSend?: string) => {
    const query = (textToSend || inputText).trim();
    if (!query || isGenerating) return;

    let targetThreadId = activeThreadIdRef.current;
    if (!targetThreadId || !threadsRef.current.some(t => t.id === targetThreadId)) {
      const created = await handleCreateNewThread();
      if (!created) return;
      targetThreadId = created.id;
    }

    const timeNow = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const tempUserId = `usr-${Date.now()}`;

    const userMsg: Message = {
      id: tempUserId,
      sender: 'user',
      text: query,
      timestamp: timeNow
    };

    const withUserMsg = threadsRef.current.map(t => {
      if (t.id === targetThreadId) {
        return {
          ...t,
          lastActive: timeNow,
          msgCount: t.messages.length + 1,
          messages: [...t.messages, userMsg]
        };
      }
      return t;
    });
    setThreads(withUserMsg);
    persistVaultNow(withUserMsg, targetThreadId);

    if (!textToSend) setInputText('');
    setIsGenerating(true);

    try {
      let aiMsg: Message;
      let resolvedSessionId = targetThreadId;
      let resolvedUserMsgId = tempUserId;

      try {
        const resp = await apiClient.post('/api/v1/ai/chat/query', {
          prompt: query,
          sessionId: targetThreadId,
          role: activeRole,
          campus_id: activeCampus,
          userId: currentAuth.id || undefined,
          user_email: currentAuth.email,
          systemContext: JSON.stringify({
            role: activeRole,
            userName: currentAuth.email,
            userEmail: currentAuth.email,
            campus: activeCampus,
            path: '/admin/ai-assistant'
          })
        });

        const payload = resp?.data?.data || resp?.data || {};
        const answer = payload.response || payload.answer || payload.text;
        if (payload.sessionId) resolvedSessionId = String(payload.sessionId);
        if (payload.userMessageId) resolvedUserMsgId = String(payload.userMessageId);

        if (answer) {
          aiMsg = {
            id: String(payload.assistantMessageId || payload.messageId || `ai-${Date.now()}`),
            sender: 'assistant',
            text: String(answer),
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            mode: 'admin',
            tokens: Number(payload.tokens) || 160
          };
        } else {
          aiMsg = await buildLiveDbFallbackReply(query);
        }
      } catch {
        aiMsg = await buildLiveDbFallbackReply(query);
      }

      const withAiReply = threadsRef.current.map(t => {
        if (t.id !== targetThreadId) return t;
        const updatedMsgs = t.messages.map(m =>
          m.id === tempUserId ? { ...m, id: resolvedUserMsgId } : m
        );
        return {
          ...t,
          id: resolvedSessionId,
          lastActive: aiMsg.timestamp,
          msgCount: updatedMsgs.length + 1,
          messages: [...updatedMsgs, aiMsg]
        };
      });

      setThreads(withAiReply);
      if (resolvedSessionId !== targetThreadId) {
        setActiveThreadId(resolvedSessionId);
      }
      persistVaultNow(withAiReply, resolvedSessionId);

      setTotalTokensUsed(prev => prev + (aiMsg.tokens || 120));
      setIsGenerating(false);
      runFastReplyStream(aiMsg.id, aiMsg.text);
    } catch {
      setIsGenerating(false);
    }
  };

  const copyToClipboard = (id: string, text: string) => {
    navigator.clipboard?.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const exportChatLog = () => {
    const chatText = activeThread.messages
      .map((m: Message) => `[${m.timestamp}] ${m.sender.toUpperCase()}: ${m.text}`)
      .join('\n\n');
    const blob = new Blob([chatText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `ADMIN_${activeThread.title.replace(/\s+/g, '_')}_Transcript.txt`;
    link.click();
    triggerToast('Admin Transcript exported.');
  };

  const filteredThreads = threads.filter(t => {
    const matchesSearch =
      (t.title || '').toLowerCase().includes((searchQuery || '').toLowerCase()) ||
      (t.category || '').toLowerCase().includes((searchQuery || '').toLowerCase());
    const matchesCategory = activeCategoryFilter === 'ALL' || t.category === activeCategoryFilter;
    return matchesSearch && matchesCategory;
  });

  const getModeBadge = (mode?: string) => {
    switch (mode) {
      case 'admin':
        return (
          <span className="px-2.5 py-0.5 rounded-lg bg-blue-100 text-blue-900 text-[10px] font-mono font-black flex items-center gap-1 border border-blue-300 shadow-[0_2px_0_#93c5fd] w-fit">
            <ShieldCheck className="w-3 h-3 text-blue-600" /> Executive Admin
          </span>
        );
      case 'auth':
        return (
          <span className="px-2.5 py-0.5 rounded-lg bg-amber-100 text-amber-900 text-[10px] font-mono font-black flex items-center gap-1 border border-amber-300 shadow-[0_2px_0_#fcd34d] w-fit">
            <Key className="w-3 h-3 text-amber-600" /> User Access &amp; RFID
          </span>
        );
      case 'financial':
        return (
          <span className="px-2.5 py-0.5 rounded-lg bg-emerald-100 text-emerald-900 text-[10px] font-mono font-black flex items-center gap-1 border border-emerald-300 shadow-[0_2px_0_#6ee7b7] w-fit">
            <DollarSign className="w-3 h-3 text-emerald-600" /> Financial Clearance
          </span>
        );
      case 'telemetry':
        return (
          <span className="px-2.5 py-0.5 rounded-lg bg-rose-100 text-rose-900 text-[10px] font-mono font-black flex items-center gap-1 border border-rose-300 shadow-[0_2px_0_#fda4af] w-fit">
            <Wrench className="w-3 h-3 text-rose-600" /> Maintenance Audit
          </span>
        );
      case 'code':
        return (
          <span className="px-2.5 py-0.5 rounded-lg bg-slate-900 text-emerald-400 text-[10px] font-mono font-black flex items-center gap-1 border border-cyan-500/40 shadow-[0_2px_0_#020617] w-fit">
            <Terminal className="w-3 h-3 text-emerald-400" /> System CLI
          </span>
        );
      default:
        return null;
    }
  };

  return (
    <div className="w-full space-y-4 font-sans text-slate-800 block select-none relative">
      {/* ADVANCED 3D EXTRUDED SHELL, PERSPECTIVE TILT & KINETIC KEYFRAMES */}
      <style>{`
        .ai-workspace-3d-shell {
          background: linear-gradient(180deg, #ffffff 0%, #f1f5f9 100%);
          border: 2px solid #cbd5e1;
          box-shadow:
            0 12px 0 #94a3b8,
            0 28px 55px -12px rgba(15, 23, 42, 0.28),
            inset 0 2px 0 #ffffff;
        }
        .ai-panel-3d {
          background: linear-gradient(180deg, #ffffff 0%, #f8fafc 100%);
          border: 2px solid #cbd5e1;
          box-shadow:
            0 8px 0 #cbd5e1,
            0 16px 28px rgba(15, 23, 42, 0.08),
            inset 0 2px 0 #ffffff;
          transition: transform 0.28s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.28s ease;
        }
        .ai-panel-3d:hover {
          transform: translate3d(0, -2px, 0);
          box-shadow:
            0 10px 0 #cbd5e1,
            0 20px 34px rgba(15, 23, 42, 0.12),
            inset 0 2px 0 #ffffff;
        }
        .ai-card-3d-lift {
          transition:
            transform 0.24s cubic-bezier(0.22, 1, 0.36, 1),
            box-shadow 0.24s ease,
            opacity 0.24s ease;
          transform: perspective(900px) translateZ(0);
        }
        .ai-card-3d-lift:hover {
          transform: perspective(900px) translate3d(0, -4px, 8px) rotateX(2deg);
        }
        .ai-thread-removing {
          opacity: 0 !important;
          transform: translate3d(-40px, 0, 0) scale(0.9) !important;
          pointer-events: none;
        }
        .ai-btn-3d {
          box-shadow: 0 5px 0 #1e3a8a, 0 10px 18px rgba(37, 99, 235, 0.28);
          transition: transform 0.15s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.15s ease;
        }
        .ai-btn-3d:hover {
          transform: translateY(-2px);
          box-shadow: 0 7px 0 #1e3a8a, 0 14px 24px rgba(37, 99, 235, 0.38);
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
          animation: aiRigFloat3D 3.2s ease-in-out infinite;
        }
        @keyframes aiCircuitDash {
          to { stroke-dashoffset: -28; }
        }
        .ai-circuit-flow {
          animation: aiCircuitDash 1.4s linear infinite;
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
          width: 40%;
          height: 100%;
          background: linear-gradient(90deg, transparent, rgba(56, 189, 248, 0.14), rgba(255, 255, 255, 0.2), transparent);
          animation: aiHoloSweep 4.8s ease-in-out infinite;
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
          0%, 100% { height: 6px; }
          50% { height: 20px; }
        }
        .ai-eq-bar {
          animation: eqBounce 0.75s ease-in-out infinite;
        }
        @keyframes barLiquidShimmer {
          0% { background-position: 0% 50%; }
          50% { background-position: 100% 50%; }
          100% { background-position: 0% 50%; }
        }
        .ai-liquid-bar {
          background-size: 200% 200%;
          animation: barLiquidShimmer 2.8s ease infinite;
        }
        .ai-terminal-grid {
          background-color: #f1f5f9;
          background-image: radial-gradient(#cbd5e1 1px, transparent 1px);
          background-size: 16px 16px;
        }
      `}</style>

      {/* MAIN ADMIN WORKSPACE CONTAINER */}
      <div className="ai-workspace-3d-shell p-4 sm:p-7 rounded-[2.5rem] space-y-6 min-h-[600px]">
        {/* HEADER CONTROL BAR */}
        <div className="ai-holo-shimmer relative overflow-hidden p-4 sm:p-5 rounded-3xl bg-gradient-to-r from-slate-950 via-blue-950 to-slate-900 text-white border-2 border-cyan-500/40 shadow-[0_8px_0_#0f172a,0_20px_35px_rgba(2,6,23,0.45)] flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
          <div className="flex items-center gap-4 relative z-10">
            <IsometricAiCoreRig isGenerating={isGenerating} />
            <div>
              <h2 className="text-xl sm:text-2xl font-black text-white tracking-tight flex flex-wrap items-center gap-2">
                <span>Admin AI Intelligence Workspace</span>
                <span className="text-[10px] font-mono font-black bg-cyan-500/20 text-cyan-300 border border-cyan-400/40 px-2.5 py-0.5 rounded-full uppercase flex items-center gap-1 shadow-[0_2px_0_#0284c7]">
                  <ShieldAlert className="w-3 h-3 text-cyan-300" /> Role: ADMIN
                </span>
                <span className="text-[10px] font-mono font-black bg-emerald-500/20 text-emerald-300 border border-emerald-400/40 px-2.5 py-0.5 rounded-full flex items-center gap-1 shadow-[0_2px_0_#065f46]">
                  <Globe className="w-3 h-3 text-emerald-400" /> EN
                </span>
              </h2>
              <p className="text-xs text-slate-300 font-medium mt-0.5">
                Executive System Telemetry &amp; Global Controls • {activeCampus}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 font-mono text-xs shrink-0 relative z-10">
            <span className="px-3.5 py-2 bg-slate-900 text-cyan-300 rounded-2xl border border-slate-700 shadow-[0_4px_0_#020617] font-black flex items-center gap-1.5">
              <Cpu className="w-3.5 h-3.5 text-cyan-400 animate-pulse" />
              <span>Tokens: {totalTokensUsed.toLocaleString()}</span>
            </span>
            <span className="px-3.5 py-2 bg-slate-900 text-amber-300 rounded-2xl border border-slate-700 shadow-[0_4px_0_#020617] font-black flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5 text-amber-400" />
              <span>{latencyMs}ms</span>
            </span>
          </div>
        </div>

        {/* 3-COLUMN WORKSPACE GRID */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch min-h-[520px]">
          {/* COLUMN 1: CHAT THREADS MANAGEMENT */}
          <div className="lg:col-span-3 ai-panel-3d p-4 sm:p-5 rounded-3xl flex flex-col justify-between space-y-4">
            <div className="space-y-3.5">
              <div className="flex justify-between items-center pb-2 border-b-2 border-slate-200/80">
                <h3 className="font-black text-slate-900 text-xs uppercase tracking-wider font-mono flex items-center gap-2">
                  <MessageSquare className="w-4 h-4 text-blue-600" />
                  <span>Admin Threads</span>
                </h3>
                <span className="text-[10px] font-mono font-black bg-blue-100 text-blue-800 px-2.5 py-0.5 rounded-full border border-blue-200 shadow-2xs">
                  {filteredThreads.length}
                </span>
              </div>

              {/* SEARCH INPUT */}
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-blue-600" />
                <input
                  type="text"
                  placeholder="Search admin chats..."
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  className="pl-8 pr-3 py-2 text-xs border-2 border-slate-300 rounded-xl outline-none focus:border-blue-600 w-full font-bold bg-slate-50 focus:bg-white text-slate-900 shadow-inner transition"
                />
              </div>

              {/* CATEGORY FILTER PILLS */}
              <div className="flex items-center gap-1 overflow-x-auto pb-1 no-scrollbar">
                {THREAD_CATEGORIES.map(cat => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setActiveCategoryFilter(cat)}
                    className={`px-2.5 py-1 rounded-xl text-[9.5px] font-mono font-black tracking-tight whitespace-nowrap transition cursor-pointer ${
                      activeCategoryFilter === cat
                        ? 'bg-slate-900 text-cyan-300 shadow-[0_3px_0_#0284c7] -translate-y-0.5'
                        : 'bg-slate-100 text-slate-600 border border-slate-300 hover:bg-slate-200'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              {/* THREAD LIST CONTAINER */}
              <div className="space-y-2.5 max-h-[320px] overflow-y-auto pr-1 pt-0.5">
                {isLoadingData ? (
                  <div className="text-center py-6 text-xs text-slate-400 font-bold">Loading threads...</div>
                ) : filteredThreads.length === 0 ? (
                  <div className="text-center py-6 text-xs text-slate-400 font-bold">
                    No admin threads yet. Start a new thread below.
                  </div>
                ) : (
                  filteredThreads.map(thread => {
                    const isActive = thread.id === activeThreadId;
                    const isEditing = editingThreadId === thread.id;
                    const isRemoving = removingThreadId === thread.id;

                    return (
                      <div
                        key={thread.id}
                        onClick={() => handleSelectThread(thread.id)}
                        className={`ai-card-3d-lift p-3.5 rounded-2xl border-2 cursor-pointer flex flex-col justify-between gap-2 ${
                          isRemoving ? 'ai-thread-removing' : ''
                        } ${
                          isActive
                            ? 'bg-gradient-to-r from-slate-900 via-blue-950 to-slate-900 text-white border-cyan-400 shadow-[0_6px_0_#0284c7]'
                            : 'bg-white border-slate-200 hover:border-blue-400 shadow-[0_4px_0_#e2e8f0]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0 w-full">
                            <div
                              className={`w-7 h-7 rounded-xl flex items-center justify-center shrink-0 font-black text-xs shadow-xs ${
                                isActive
                                  ? 'bg-cyan-400 text-slate-950 shadow-[0_2px_0_#0369a1]'
                                  : 'bg-blue-50 text-blue-700 border border-blue-200'
                              }`}
                            >
                              <Bot className="w-4 h-4" />
                            </div>

                            {isEditing ? (
                              <input
                                type="text"
                                defaultValue={thread.title}
                                autoFocus
                                onClick={e => e.stopPropagation()}
                                onChange={e => setNewThreadTitle(e.target.value)}
                                onBlur={() => void handleRenameThread(thread.id)}
                                onKeyDown={e => {
                                  if (e.key === 'Enter') void handleRenameThread(thread.id);
                                }}
                                className="text-xs font-bold px-2 py-0.5 border border-cyan-400 rounded outline-none w-full bg-slate-800 text-white"
                              />
                            ) : (
                              <h4
                                className={`font-black text-xs truncate ${
                                  isActive ? 'text-white' : 'text-slate-900'
                                }`}
                              >
                                {thread.title}
                              </h4>
                            )}
                          </div>

                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              onClick={e => {
                                e.stopPropagation();
                                setEditingThreadId(thread.id);
                                setNewThreadTitle(thread.title);
                              }}
                              className={`p-1 rounded-lg transition cursor-pointer ${
                                isActive ? 'text-slate-300 hover:text-cyan-300' : 'text-slate-400 hover:text-blue-600'
                              }`}
                              title="Rename Thread"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={e => {
                                e.stopPropagation();
                                setDeleteConfirmModal({ isOpen: true, threadId: thread.id, mode: 'thread' });
                              }}
                              className={`p-1 rounded-lg transition cursor-pointer ${
                                isActive ? 'text-rose-300 hover:text-rose-400' : 'text-slate-400 hover:text-rose-600'
                              }`}
                              title="Delete Thread"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        <div
                          className={`flex items-center justify-between text-[10px] font-mono pt-1.5 border-t ${
                            isActive ? 'border-slate-800 text-cyan-300' : 'border-slate-100 text-slate-400'
                          }`}
                        >
                          <span className="truncate max-w-[115px] font-bold">{thread.category}</span>
                          <span className="font-bold shrink-0">{thread.lastActive}</span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleCreateNewThread()}
              className="ai-btn-3d w-full py-3 bg-blue-600 hover:bg-blue-500 text-white font-black text-xs rounded-2xl cursor-pointer flex items-center justify-center gap-2"
            >
              <Plus className="w-4 h-4 stroke-[3]" />
              <span>New Admin Thread</span>
            </button>
          </div>

          {/* COLUMN 2: CONVERSATION STREAM (WITH DELETE CONVERSATION & PER-MESSAGE DELETE) */}
          <div className="lg:col-span-6 ai-panel-3d p-4 sm:p-5 rounded-3xl flex flex-col justify-between space-y-4">
            <div className="flex items-center justify-between gap-2 pb-3 border-b-2 border-slate-200/80">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-ping shrink-0" />
                <h3 className="font-black text-slate-900 text-xs sm:text-sm tracking-tight truncate">
                  {activeThread.title}
                </h3>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {activeThread.id && activeThread.messages.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setDeleteConfirmModal({
                        isOpen: true,
                        threadId: activeThread.id,
                        mode: 'conversation'
                      })
                    }
                    className="text-xs font-mono font-black text-rose-700 hover:text-white hover:bg-rose-600 flex items-center gap-1.5 bg-rose-50 border-2 border-rose-200 px-3 py-1.5 rounded-xl shadow-[0_3px_0_#fecdd3] active:translate-y-0.5 transition cursor-pointer"
                    title="Delete Entire Conversation"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete Chat</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={exportChatLog}
                  disabled={activeThread.messages.length === 0}
                  className="text-xs font-mono font-black text-blue-700 hover:text-white hover:bg-blue-600 disabled:opacity-45 flex items-center gap-1.5 bg-blue-50 border-2 border-blue-200 px-3 py-1.5 rounded-xl shadow-[0_3px_0_#bfdbfe] active:translate-y-0.5 transition cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export Log</span>
                </button>
              </div>
            </div>

            {/* MESSAGES STREAM AREA */}
            <div className="ai-terminal-grid flex-1 max-h-[360px] overflow-y-auto space-y-4 pr-2 p-4 rounded-2xl border-2 border-slate-300/90 shadow-inner">
              {activeThread.messages.length === 0 ? (
                <div className="h-full min-h-[220px] flex flex-col items-center justify-center text-center text-slate-400 space-y-2">
                  <div className="p-3 bg-white rounded-2xl border-2 border-slate-200 shadow-xs">
                    <Bot className="w-7 h-7 text-blue-600" />
                  </div>
                  <p className="text-xs font-black text-slate-700">No messages in this conversation</p>
                  <p className="text-[11px] font-medium text-slate-500 max-w-xs">
                    Send a message below or click a quick action to start a conversation.
                  </p>
                </div>
              ) : (
                activeThread.messages.map((msg: Message) => {
                  const isDeletingMsg = deletingMessageId === msg.id;
                  const isStreaming = streamingState?.msgId === msg.id;
                  const displayedText = isStreaming ? streamingState.visibleText : msg.text;

                  return (
                    <div
                      key={msg.id}
                      className={`ai-msg-pop flex gap-3 transition-opacity ${
                        isDeletingMsg ? 'opacity-25 pointer-events-none' : ''
                      } ${msg.sender === 'user' ? 'justify-end' : 'justify-start'}`}
                    >
                      {msg.sender === 'assistant' && (
                        <div className="relative w-9 h-9 rounded-2xl bg-gradient-to-br from-slate-900 via-blue-950 to-slate-900 border-2 border-cyan-400 flex items-center justify-center text-cyan-300 shrink-0 shadow-[0_4px_0_#0284c7]">
                          <Bot className={`w-4 h-4 text-cyan-300 ${isStreaming ? 'animate-pulse' : ''}`} />
                          <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 border-2 border-slate-900 shadow-[0_0_6px_#34d399]" />
                        </div>
                      )}

                      <div
                        className={`max-w-[88%] space-y-1.5 flex flex-col ${
                          msg.sender === 'user' ? 'items-end' : 'items-start'
                        }`}
                      >
                        {msg.sender === 'assistant' && getModeBadge(msg.mode)}

                        <div
                          className={`p-3.5 rounded-2xl text-xs leading-relaxed font-medium ${
                            msg.sender === 'user'
                              ? 'bg-gradient-to-r from-blue-600 to-indigo-700 text-white rounded-tr-none border-2 border-blue-400/60 shadow-[0_5px_0_#1e3a8a]'
                              : 'bg-white border-2 border-slate-300 text-slate-800 rounded-tl-none shadow-[0_5px_0_#cbd5e1]'
                          }`}
                        >
                          <div className="whitespace-pre-line">
                            <AiRichMessageRenderer text={displayedText} />
                            {isStreaming && <span className="ai-stream-cursor" />}
                          </div>

                          {msg.codeSnippet && !isStreaming && (
                            <div className="mt-2.5 p-3 bg-slate-950 text-emerald-400 font-mono text-[11px] rounded-xl border-2 border-slate-800 overflow-x-auto shadow-[0_4px_0_#020617] relative">
                              <pre>{msg.codeSnippet}</pre>
                              <button
                                type="button"
                                onClick={() => copyToClipboard(msg.id + '-code', msg.codeSnippet || '')}
                                className="absolute top-2 right-2 bg-slate-800 hover:bg-slate-700 text-cyan-300 p-1.5 rounded-lg transition cursor-pointer"
                                title="Copy Code"
                              >
                                {copiedId === msg.id + '-code' ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </div>
                          )}
                        </div>

                        {/* 3D BEVELED SUGGESTED ACTION CHIPS */}
                        {msg.suggestedActions && msg.suggestedActions.length > 0 && !isStreaming && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {msg.suggestedActions.map((action, idx) => (
                              <button
                                key={idx}
                                type="button"
                                onClick={() => void handleSendMessage(action)}
                                className="text-[10px] font-mono font-black bg-white hover:bg-blue-600 border-2 border-blue-300 text-blue-800 hover:text-white px-2.5 py-1 rounded-xl shadow-[0_3px_0_#93c5fd] hover:-translate-y-0.5 active:translate-y-0.5 transition flex items-center gap-1 cursor-pointer"
                              >
                                <ChevronRight className="w-3 h-3" />
                                <span>{action}</span>
                              </button>
                            ))}
                          </div>
                        )}

                        <div className="flex items-center justify-between gap-2 text-[9px] font-mono text-slate-500 px-1 w-full">
                          <span>{msg.timestamp}</span>
                          <div className="flex items-center gap-1.5">
                            {msg.sender === 'assistant' && (
                              <button
                                type="button"
                                onClick={() => copyToClipboard(msg.id, msg.text)}
                                className="hover:text-blue-600 p-0.5 cursor-pointer flex items-center gap-1"
                                title="Copy Message"
                              >
                                {copiedId === msg.id ? (
                                  <span className="text-emerald-600 font-black flex items-center gap-0.5">
                                    <Check className="w-3 h-3" /> Copied
                                  </span>
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleDeleteSingleMessage(activeThread.id, msg.id)}
                              className="hover:text-rose-600 p-0.5 cursor-pointer flex items-center gap-0.5 transition"
                              title="Delete Message"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      </div>

                      {msg.sender === 'user' && (
                        <div className="w-9 h-9 rounded-2xl bg-slate-900 border-2 border-cyan-400/50 flex items-center justify-center text-cyan-300 shrink-0 shadow-[0_4px_0_#020617] font-mono font-black text-[9px]">
                          ADMIN
                        </div>
                      )}
                    </div>
                  );
                })
              )}

              {/* 3D 5-BAR NEURAL EQUALIZER GENERATING INDICATOR */}
              {isGenerating && (
                <div className="ai-msg-pop flex gap-3 items-center text-xs font-mono text-white p-3.5 bg-slate-900 rounded-2xl w-fit border-2 border-cyan-400 shadow-[0_5px_0_#0284c7]">
                  <div className="flex items-end gap-1 h-5 px-1">
                    {[0, 0.15, 0.3, 0.1, 0.25].map((delay, i) => (
                      <span
                        key={i}
                        className="w-1 bg-cyan-400 rounded-full ai-eq-bar block"
                        style={{ animationDelay: `${delay}s` }}
                      />
                    ))}
                  </div>
                  <span className="font-black text-cyan-300">
                    Processing query with Executive Admin Privilege...
                  </span>
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>

            {/* QUICK SUGGESTION PILLS */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 pt-1 no-scrollbar">
              <button
                type="button"
                onClick={() => void handleSendMessage('Audit pending maintenance work orders.')}
                className="text-[10px] font-mono font-black bg-amber-50 hover:bg-amber-500 border-2 border-amber-300 px-2.5 py-1 rounded-xl text-amber-900 hover:text-slate-950 transition cursor-pointer whitespace-nowrap flex items-center gap-1 shadow-[0_2px_0_#fcd34d]"
              >
                <Wrench className="w-3 h-3" /> Maintenance Audit
              </button>
              <button
                type="button"
                onClick={() => void handleSendMessage('Review User Roles and RFID Access Guard status.')}
                className="text-[10px] font-mono font-black bg-indigo-50 hover:bg-indigo-600 border-2 border-indigo-300 px-2.5 py-1 rounded-xl text-indigo-900 hover:text-white transition cursor-pointer whitespace-nowrap flex items-center gap-1 shadow-[0_2px_0_#a5b4fc]"
              >
                <UserCheck className="w-3 h-3" /> User Roles &amp; RFID
              </button>
              <button
                type="button"
                onClick={() => void handleSendMessage('Summarize lab clearance collection and financial status.')}
                className="text-[10px] font-mono font-black bg-emerald-50 hover:bg-emerald-600 border-2 border-emerald-300 px-2.5 py-1 rounded-xl text-emerald-900 hover:text-white transition cursor-pointer whitespace-nowrap flex items-center gap-1 shadow-[0_2px_0_#6ee7b7]"
              >
                <DollarSign className="w-3 h-3" /> Financial Ledger
              </button>
              <button
                type="button"
                onClick={() => void handleSendMessage('Execute full system infrastructure health check.')}
                className="text-[10px] font-mono font-black bg-blue-50 hover:bg-blue-600 border-2 border-blue-300 px-2.5 py-1 rounded-xl text-blue-900 hover:text-white transition cursor-pointer whitespace-nowrap flex items-center gap-1 shadow-[0_2px_0_#93c5fd]"
              >
                <Terminal className="w-3 h-3" /> System Diagnostics
              </button>
            </div>

            {/* INPUT FORM */}
            <form
              onSubmit={e => {
                e.preventDefault();
                void handleSendMessage();
              }}
              className="flex items-center gap-2 bg-slate-50 p-2 rounded-2xl border-2 border-slate-300 shadow-[inset_0_2px_4px_rgba(0,0,0,0.06)] focus-within:border-blue-600 focus-within:bg-white transition"
            >
              <input
                type="text"
                placeholder="Ask Admin AI Engine (Work orders, User Roles, RFID Gate, Financial Audits)..."
                value={inputText}
                onChange={e => setInputText(e.target.value)}
                disabled={isGenerating}
                className="flex-1 pl-3 pr-2 py-1.5 text-xs outline-none bg-transparent font-bold text-slate-900 placeholder:text-slate-400"
              />
              <button
                type="submit"
                disabled={!inputText.trim() || isGenerating}
                className={`p-2.5 rounded-xl text-white transition cursor-pointer ${
                  inputText.trim() && !isGenerating
                    ? 'ai-btn-3d bg-blue-600 hover:bg-blue-500'
                    : 'bg-slate-200 text-slate-400 cursor-not-allowed'
                }`}
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </div>

          {/* COLUMN 3: ACTION MATRIX & TELEMETRY */}
          <div className="lg:col-span-3 bg-gradient-to-b from-slate-900 via-slate-950 to-slate-900 text-white p-4 sm:p-5 rounded-3xl border-2 border-cyan-500/40 shadow-[0_8px_0_#0f172a,0_20px_35px_rgba(2,6,23,0.45)] flex flex-col justify-between space-y-4">
            <div className="space-y-4">
              <div className="flex justify-between items-center pb-2 border-b border-slate-800">
                <h3 className="font-black text-cyan-300 text-xs uppercase tracking-wider font-mono flex items-center gap-2">
                  <Activity className="w-4 h-4 text-emerald-400 animate-pulse" />
                  <span>Admin Matrix</span>
                </h3>
                <span className="text-[9.5px] font-mono font-black px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-400/40">
                  ● LIVE
                </span>
              </div>

              <div className="bg-slate-900/90 rounded-2xl border border-slate-800 p-2.5 space-y-2.5 shadow-inner">
                <button
                  type="button"
                  onClick={() => void handleSendMessage('Audit pending maintenance work orders.')}
                  className="ai-card-3d-lift w-full flex items-center justify-between p-3 rounded-xl bg-slate-950 hover:bg-slate-800 border-2 border-slate-800 hover:border-amber-400/60 cursor-pointer transition text-left group shadow-[0_4px_0_#020617]"
                >
                  <span className="text-xs font-black text-white flex items-center gap-2 group-hover:text-amber-300">
                    <Wrench className="w-3.5 h-3.5 text-amber-400" /> Work Orders
                  </span>
                  <span className="text-[10px] font-mono bg-amber-500/20 text-amber-300 border border-amber-400/40 px-2 py-0.5 rounded-md font-black">
                    Audit
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleSendMessage('Check RFID gate terminal authentication status and user roles.')}
                  className="ai-card-3d-lift w-full flex items-center justify-between p-3 rounded-xl bg-slate-950 hover:bg-slate-800 border-2 border-slate-800 hover:border-indigo-400/60 cursor-pointer transition text-left group shadow-[0_4px_0_#020617]"
                >
                  <span className="text-xs font-black text-white flex items-center gap-2 group-hover:text-indigo-300">
                    <Key className="w-3.5 h-3.5 text-indigo-400" /> User Permissions
                  </span>
                  <span className="text-[10px] font-mono bg-emerald-500/20 text-emerald-300 border border-emerald-400/40 px-2 py-0.5 rounded-md font-black">
                    Active
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleSendMessage('Execute full PC hardware and subnet audit.')}
                  className="ai-card-3d-lift w-full flex items-center justify-between p-3 rounded-xl bg-slate-950 hover:bg-slate-800 border-2 border-slate-800 hover:border-cyan-400/60 cursor-pointer transition text-left group shadow-[0_4px_0_#020617]"
                >
                  <span className="text-xs font-black text-white flex items-center gap-2 group-hover:text-cyan-300">
                    <Terminal className="w-3.5 h-3.5 text-cyan-400" /> System Audit
                  </span>
                  <span className="text-[10px] font-mono bg-cyan-500/20 text-cyan-300 border border-cyan-400/40 px-2 py-0.5 rounded-md font-black">
                    Fast
                  </span>
                </button>
              </div>

              <div className="bg-slate-900/90 rounded-2xl border border-slate-800 p-3.5 space-y-3.5 font-mono text-[11px] shadow-inner">
                <div className="space-y-1.5">
                  <div className="flex justify-between items-center">
                    <span className="text-slate-300 flex items-center gap-1.5 font-sans font-bold">
                      <Cpu className="w-3.5 h-3.5 text-cyan-400" /> CPU Load
                    </span>
                    <strong className="text-cyan-300 font-black">{cpuUsage}%</strong>
                  </div>
                  <div className="w-full h-2.5 bg-slate-950 rounded-full overflow-hidden p-0.5 border border-slate-800">
                    <div
                      className="ai-liquid-bar h-full bg-gradient-to-r from-blue-600 via-cyan-400 to-blue-500 transition-all duration-500 rounded-full shadow-[0_0_10px_rgba(34,211,238,0.6)]"
                      style={{ width: `${cpuUsage}%` }}
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex justify-between items-center">
                    <span className="text-slate-300 flex items-center gap-1.5 font-sans font-bold">
                      <HardDrive className="w-3.5 h-3.5 text-indigo-400" /> RAM Alloc
                    </span>
                    <strong className="text-indigo-300 font-black">{ramUsage}%</strong>
                  </div>
                  <div className="w-full h-2.5 bg-slate-950 rounded-full overflow-hidden p-0.5 border border-slate-800">
                    <div
                      className="ai-liquid-bar h-full bg-gradient-to-r from-indigo-600 via-purple-400 to-indigo-500 transition-all duration-500 rounded-full shadow-[0_0_10px_rgba(129,140,248,0.6)]"
                      style={{ width: `${ramUsage}%` }}
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex justify-between items-center">
                    <span className="text-slate-300 flex items-center gap-1.5 font-sans font-bold">
                      <Users className="w-3.5 h-3.5 text-emerald-400" /> Active Users
                    </span>
                    <strong className="text-emerald-300 font-black">{activeUsersCount} Online</strong>
                  </div>
                  <div className="w-full h-2.5 bg-slate-950 rounded-full overflow-hidden p-0.5 border border-slate-800">
                    <div
                      className="ai-liquid-bar h-full bg-gradient-to-r from-emerald-600 via-teal-300 to-emerald-500 transition-all duration-500 rounded-full shadow-[0_0_10px_rgba(52,211,153,0.6)]"
                      style={{ width: `${Math.min(100, Math.floor(activeUsersCount * 2))}%` }}
                    />
                  </div>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                void handleSendMessage('Execute full system infrastructure health check.');
                triggerToast('Executive Security & System Telemetry status verified nominal.');
              }}
              className="w-full py-3 bg-gradient-to-r from-emerald-400 to-teal-500 hover:from-emerald-300 hover:to-teal-400 text-slate-950 font-black text-xs rounded-2xl shadow-[0_5px_0_#064e3b] hover:-translate-y-0.5 active:translate-y-0.5 transition cursor-pointer flex items-center justify-center gap-2"
            >
              <ShieldCheck className="w-4 h-4 stroke-[2.5]" />
              <span>Verify Infrastructure Health</span>
            </button>
          </div>
        </div>
      </div>

      {/* DELETE CONFIRMATION MODAL (SUPPORTS THREAD DELETE & CONVERSATION DELETE) */}
      {deleteConfirmModal.isOpen && (
        <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-6 w-full max-w-sm border-2 border-rose-400 shadow-[0_10px_0_#9f1239,0_25px_50px_rgba(0,0,0,0.5)] space-y-4 animate-in fade-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-rose-100 text-rose-600 rounded-xl">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <h3 className="text-sm font-black text-slate-900">
                  {deleteConfirmModal.mode === 'conversation'
                    ? 'Delete AI Conversation?'
                    : 'Delete Thread Confirmation'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDeleteConfirmModal({ isOpen: false })}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-lg transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600 font-medium leading-relaxed">
              {deleteConfirmModal.mode === 'conversation'
                ? 'Are you sure you want to delete all messages in this AI conversation?'
                : 'Are you sure you want to delete this administrative conversation thread? All logged messages will be removed permanently.'}
            </p>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setDeleteConfirmModal({ isOpen: false })}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-black rounded-xl transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void confirmDeleteAction()}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-black rounded-xl transition flex items-center gap-1.5 shadow-[0_4px_0_#881337] cursor-pointer active:translate-y-0.5"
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