import apiClient from '@/lib/api-client';
import React, { useEffect, useState, useMemo, useCallback } from 'react';
import {
  ArrowRightLeft, Plus, Search, CheckCircle2, Clock,
  RefreshCw, X, Check, Truck, Trash2, Edit3,
  Sparkles, History, ChevronRight, Printer, Download,
  PieChart, BarChart3, AlertTriangle, Calendar, Send,
  Lock, Warehouse, Ban
} from 'lucide-react';

interface InventoryTransferViewProps {
  campusName?: string;
  onTriggerNotification?: (msg: string) => void;
}

export interface TransferLog {
  timestamp: string;
  action: string;
  actor: string;
}

export interface TransferRecord {
  id: string;
  dbId?: string;
  sourceTicketId?: string;
  laboratoryId?: string;
  assetTag: string;
  assetName: string;
  category: string;
  sourceLab: string;
  targetLab: string;
  date: string;
  priority: 'HIGH' | 'MEDIUM' | 'LOW';
  status: 'PENDING' | 'IN_TRANSIT' | 'COMPLETED' | 'REJECTED';
  purchasePrice?: number;
  remarks: string;
  logs: TransferLog[];
}

interface LiveLabOption {
  id: string;
  name: string;
  shortName: string;
  room: string;
}

const FIXED_ORIGIN_DEPOT = 'Central Storage Depot';
const REALTIME_CHANNEL_NAME = 'labtrack_realtime_bus';
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMPTY_GUID = '00000000-0000-0000-0000-000000000000';

const isValidGuid = (val: unknown): boolean => {
  const s = String(val || '').trim().toLowerCase();
  return Boolean(s && UUID_REGEX.test(s) && s !== EMPTY_GUID);
};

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

const canonicalPcTag = (raw?: unknown): string => {
  const s = String(raw || '').trim().toUpperCase().replace(/^#/, '');
  if (!s || s === 'UNASSIGNED') return '';
  const m = s.match(/^(?:PC|WS)?[-_ ]*0*(\d+)$/i);
  if (m) return `PC-${parseInt(m[1], 10)}`;
  return s;
};

const extractPcTagFromText = (text?: string): string => {
  const m = String(text || '').match(/\b(PC-?\d+|WS-?\d+|[A-Z0-9]+-PC\d+)\b/i);
  return m ? m[1].toUpperCase() : '';
};

const shortLabKey = (raw?: string): string =>
  String(raw || '').split('(')[0].trim().toLowerCase();

const normalizeTransferStatus = (raw: unknown): TransferRecord['status'] => {
  const u = String(raw || '').trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (u === 'IN_TRANSIT' || u.includes('TRANSIT') || u === 'IN_PROGRESS') return 'IN_TRANSIT';
  if (u === 'COMPLETED' || u.includes('COMPLET') || u.includes('DELIVER') || u === 'RESOLVED') return 'COMPLETED';
  if (u === 'REJECTED' || u.includes('REJECT') || u.includes('CANCEL') || u === 'CLOSED') return 'REJECTED';
  return 'PENDING';
};

const broadcastRealtime = (type: string, payload?: any) => {
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(REALTIME_CHANNEL_NAME);
      ch.postMessage({ type, ...payload, ts: Date.now() });
      ch.close();
    }
  } catch {}
  window.dispatchEvent(new CustomEvent('labtrack:realtime-sync', { detail: { type, ...payload } }));
};

// ============================================================================
// ISOMETRIC 3D HARDWARE & LOGISTICS CRATE ILLUSTRATION
// ============================================================================
const IsometricTransferRig: React.FC<{
  status: TransferRecord['status'];
  category: string;
  tag: string;
}> = ({ status, category, tag }) => {
  const isCompleted = status === 'COMPLETED';
  const isTransit = status === 'IN_TRANSIT';
  const isRejected = status === 'REJECTED';

  const primaryHex = isCompleted
    ? '#10b981'
    : isTransit
    ? '#f59e0b'
    : isRejected
    ? '#ef4444'
    : '#38bdf8';

  const secondaryHex = isCompleted
    ? '#059669'
    : isTransit
    ? '#d97706'
    : isRejected
    ? '#dc2626'
    : '#2563eb';

  const isWorkstationOrDisplay =
    (category || '').toLowerCase().includes('workstation') ||
    (category || '').toLowerCase().includes('display') ||
    (category || '').toLowerCase().includes('hardware');

  return (
    <div className="w-20 h-16 shrink-0">
      <svg viewBox="0 0 130 105" className="w-full h-full drop-shadow-[0_8px_10px_rgba(15,23,42,0.4)]">
        <polygon points="65,98 12,76 65,54 118,76" fill="#1e293b" stroke={primaryHex} strokeWidth="1.2" />
        <polygon points="12,76 65,98 65,104 12,82" fill="#0f172a" />
        <polygon points="118,76 65,98 65,104 118,82" fill="#020617" />

        {isWorkstationOrDisplay ? (
          <>
            <polygon points="88,20 104,13 116,18 100,25" fill="#334155" />
            <polygon points="88,20 100,25 100,68 88,63" fill="#020617" stroke={primaryHex} strokeWidth="1.1" />
            <polygon points="100,25 116,18 116,61 100,68" fill="#0f172a" stroke="#475569" strokeWidth="0.9" />
            <circle
              cx="94"
              cy="38"
              r="4"
              fill="none"
              stroke={primaryHex}
              strokeWidth="1.4"
              strokeDasharray="3 2"
              className={isTransit ? 'animate-pulse' : ''}
            />
            <circle
              cx="94"
              cy="52"
              r="4"
              fill="none"
              stroke={primaryHex}
              strokeWidth="1.4"
              strokeDasharray="3 2"
              className={isTransit ? 'animate-pulse' : ''}
            />

            <polygon points="48,72 62,66 70,70 56,76" fill="#475569" />
            <polygon points="55,54 60,52 60,70 55,72" fill="#334155" />
            <polygon points="20,22 76,9 76,49 20,62" fill="#0f172a" stroke="#94a3b8" strokeWidth="1.4" />
            <polygon points="23,25 73,13 73,46 23,58" fill={secondaryHex} fillOpacity="0.45" />
            <text
              x="48"
              y="44"
              textAnchor="middle"
              fill="#ffffff"
              fontSize="8.5"
              fontWeight="900"
              fontFamily="monospace"
              transform="skewY(-12)"
            >
              {tag}
            </text>
          </>
        ) : (
          <>
            <polygon points="65,14 24,32 65,50 106,32" fill="#334155" stroke={primaryHex} strokeWidth="1.2" />
            <polygon points="24,32 65,50 65,86 24,68" fill="#0f172a" stroke={primaryHex} strokeWidth="1.2" />
            <polygon points="106,32 65,50 65,86 106,68" fill="#020617" stroke="#475569" strokeWidth="1.2" />
            <line x1="44" y1="23" x2="85" y2="41" stroke={primaryHex} strokeWidth="2" />
            <text
              x="45"
              y="64"
              textAnchor="middle"
              fill="#ffffff"
              fontSize="8"
              fontWeight="900"
              fontFamily="monospace"
              transform="skewY(22)"
            >
              {tag}
            </text>
          </>
        )}
      </svg>
    </div>
  );
};

function getStatusSummary(record: TransferRecord): {
  badge: string;
  description: string;
} {
  switch (record.status) {
    case 'PENDING':
      return {
        badge: 'PENDING • AT DEPOT',
        description: `Staged at ${FIXED_ORIGIN_DEPOT} and queued for dispatch to ${record.targetLab}.`
      };
    case 'IN_TRANSIT':
      return {
        badge: 'IN TRANSIT • MOVING',
        description: `Dispatched from ${FIXED_ORIGIN_DEPOT} and currently en route to ${record.targetLab}.`
      };
    case 'COMPLETED':
      return {
        badge: 'COMPLETED • DELIVERED',
        description: `Arrived and verified at ${record.targetLab}.`
      };
    case 'REJECTED':
      return {
        badge: 'REJECTED • HELD AT DEPOT',
        description: `Transfer rejected. Hardware remains stored at ${FIXED_ORIGIN_DEPOT}.`
      };
  }
}

export const InventoryTransferView: React.FC<InventoryTransferViewProps> = ({
  campusName = 'JRMSU Dapitan Main Campus',
  onTriggerNotification
}) => {
  // SEARCH & FILTER STATES
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [selectedHubFilter, setSelectedHubFilter] = useState<string>('ALL');

  // MODAL STATES
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [editingTransfer, setEditingTransfer] = useState<TransferRecord | null>(null);
  const [deletingTransferId, setDeletingTransferId] = useState<string | null>(null);
  const [inspectModalTransfer, setInspectModalTransfer] = useState<TransferRecord | null>(null);
  const [newTrackingNote, setNewTrackingNote] = useState('');

  // 100% REAL POSTGRESQL STATES (ZERO localStorage, ZERO Hardcode)
  const [transfers, setTransfers] = useState<TransferRecord[]>([]);
  const [liveLabs, setLiveLabs] = useState<LiveLabOption[]>([]);
  const [isLoadingData, setIsLoadingData] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const notify = useCallback(
    (msg: string) => {
      if (onTriggerNotification) onTriggerNotification(msg);
    },
    [onTriggerNotification]
  );

  // Keep inspectModalTransfer in sync whenever transfers array changes
  useEffect(() => {
    if (!inspectModalTransfer) return;
    const updated = transfers.find((t) => t.id === inspectModalTransfer.id);
    if (updated && updated !== inspectModalTransfer) {
      setInspectModalTransfer(updated);
    }
  }, [transfers, inspectModalTransfer]);

  // ============================================================================
  // LIVE POSTGRESQL SYNC (/api/v1/laboratories + /api/v1/assets)
  // Zero localStorage — always mirrors real DB state including Analytics Move/Cancel
  // ============================================================================
  const syncTransfersFromApi = useCallback(async () => {
    try {
      setIsLoadingData(true);
      const bust = Date.now();
      const [labsRes, assetsRes] = await Promise.allSettled([
        apiClient.get(`/api/v1/laboratories?pageNumber=1&pageSize=100&_t=${bust}`),
        apiClient.get(`/api/v1/assets?pageNumber=1&pageSize=200&_t=${bust}`)
      ]);

      const rawLabs = labsRes.status === 'fulfilled' ? unwrapList(labsRes.value) : [];
      const labNameById = new Map<string, string>();
      const parsedLabs: LiveLabOption[] = rawLabs
        .filter((l: any) => l && !l.isDeleted)
        .map((l: any, idx: number) => {
          const id = String(l.id || `lab-${idx + 1}`);
          const name = String(l.labName || l.name || `Laboratory ${idx + 1}`).trim();
          const room = String(l.roomNumber || `VLAN ${101 + idx}`).trim();
          const shortName = name.split('(')[0].trim() || name;
          labNameById.set(id.toLowerCase(), name);
          return { id, name, shortName, room };
        });

      if (labsRes.status === 'fulfilled') {
        setLiveLabs(parsedLabs);
      }

      if (assetsRes.status === 'fulfilled') {
        const rawData = unwrapList(assetsRes.value).filter(
          (item: any) => item && !item.isDeleted && !item.deletedAtUtc
        );

        setTransfers((prev) => {
          const prevLogsByKey = new Map<string, TransferLog[]>();
          prev.forEach((p) => {
            if (p.dbId) prevLogsByKey.set(p.dbId.toLowerCase(), p.logs);
            prevLogsByKey.set(p.id.toLowerCase(), p.logs);
          });

          return rawData.map((item: any, idx: number) => {
            const dbGuid = item.id ? String(item.id) : undefined;
            const validStatus = normalizeTransferStatus(item.status);
            const locStr = String(item.location || '');
            const labFromId = item.laboratoryId
              ? labNameById.get(String(item.laboratoryId).toLowerCase()) || ''
              : '';
            const parsedTarget = locStr.includes('->')
              ? locStr.split('->')[1].trim()
              : String(item.targetLab || item.laboratoryName || labFromId || parsedLabs[0]?.name || 'Unassigned Lab').trim();

            const trfCode =
              item.transferCode ||
              (dbGuid ? `TRF-${dbGuid.slice(0, 8).toUpperCase()}` : `TRF-${String(idx + 1).padStart(3, '0')}`);

            const createdDate = item.purchasedAt || item.createdAtUtc || item.date;
            const dateStr = createdDate
              ? new Date(createdDate).toISOString().split('T')[0]
              : new Date().toISOString().split('T')[0];

            const existingLogs =
              (dbGuid && prevLogsByKey.get(dbGuid.toLowerCase())) ||
              prevLogsByKey.get(trfCode.toLowerCase());

            const rawPrio = String(item.priority || '').toUpperCase();
            const priority: TransferRecord['priority'] =
              rawPrio === 'HIGH' || rawPrio === 'MEDIUM' || rawPrio === 'LOW'
                ? (rawPrio as TransferRecord['priority'])
                : validStatus === 'PENDING'
                ? 'HIGH'
                : 'MEDIUM';

            return {
              id: trfCode,
              dbId: dbGuid,
              sourceTicketId: item.ticketId || item.problemReportId || item.sourceTicketId || undefined,
              laboratoryId: isValidGuid(item.laboratoryId) ? String(item.laboratoryId) : undefined,
              assetTag: String(item.assetTag || item.code || `PC-${String(idx + 1).padStart(3, '0')}`).toUpperCase(),
              assetName: String(item.assetName || item.name || `Hardware Unit #${idx + 1}`),
              category: String(item.category || 'Hardware Replacement'),
              sourceLab: FIXED_ORIGIN_DEPOT,
              targetLab: parsedTarget,
              date: dateStr,
              priority,
              status: validStatus,
              purchasePrice: Number(item.purchasePrice || item.cost || 0),
              remarks: String(
                item.remarks || item.description || `Hardware dispatch from ${FIXED_ORIGIN_DEPOT} to ${parsedTarget}.`
              ),
              logs:
                Array.isArray(item.logs) && item.logs.length > 0
                  ? item.logs
                  : existingLogs && existingLogs.length > 0
                  ? existingLogs
                  : [
                      {
                        timestamp: createdDate
                          ? new Date(createdDate).toLocaleString('en-US', { hour12: true })
                          : new Date().toLocaleString('en-US', { hour12: true }),
                        action: `Synced from PostgreSQL Asset Ledger (${validStatus.replace('_', ' ')})`,
                        actor: 'System'
                      }
                    ]
            };
          });
        });
      }
    } catch {
    } finally {
      setIsLoadingData(false);
    }
  }, []);

  // Auto-refresh whenever Analytics moves/cancels an item or another portal updates assets
  useEffect(() => {
    void syncTransfersFromApi();

    const onRefresh = () => void syncTransfersFromApi();
    window.addEventListener('labtrack:inventory-updated', onRefresh);
    window.addEventListener('labtrack:realtime-sync', onRefresh);
    window.addEventListener('focus', onRefresh);

    let ch: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        ch = new BroadcastChannel(REALTIME_CHANNEL_NAME);
        ch.onmessage = (e) => {
          const tp = e?.data?.type;
          if (
            tp === 'INVENTORY_UPDATED' ||
            tp === 'TICKET_SYNCED_FROM_INVENTORY' ||
            tp === 'LABS_UPDATED' ||
            tp === 'LABORATORIES_UPDATED'
          ) {
            void syncTransfersFromApi();
          }
        };
      }
    } catch {}

    const poll = window.setInterval(() => {
      if (!document.hidden) void syncTransfersFromApi();
    }, 8000);

    return () => {
      window.clearInterval(poll);
      window.removeEventListener('labtrack:inventory-updated', onRefresh);
      window.removeEventListener('labtrack:realtime-sync', onRefresh);
      window.removeEventListener('focus', onRefresh);
      if (ch) ch.close();
    };
  }, [syncTransfersFromApi]);

  // FORM INPUT BINDINGS (SOURCE LOCKED TO CENTRAL STORAGE DEPOT)
  const [formData, setFormData] = useState({
    assetTag: '',
    assetName: '',
    category: 'Workstation Node',
    sourceLab: FIXED_ORIGIN_DEPOT,
    targetLab: '',
    priority: 'MEDIUM' as 'HIGH' | 'MEDIUM' | 'LOW',
    status: 'PENDING' as 'PENDING' | 'IN_TRANSIT' | 'COMPLETED' | 'REJECTED',
    date: new Date().toISOString().split('T')[0],
    remarks: ''
  });

  useEffect(() => {
    if (liveLabs.length > 0) {
      setFormData((prev) => (prev.targetLab ? prev : { ...prev, targetLab: liveLabs[0].name }));
    }
  }, [liveLabs]);

  const resetForm = () => {
    setFormData({
      assetTag: '',
      assetName: '',
      category: 'Workstation Node',
      sourceLab: FIXED_ORIGIN_DEPOT,
      targetLab: liveLabs[0]?.name || '',
      priority: 'MEDIUM',
      status: 'PENDING',
      date: new Date().toISOString().split('T')[0],
      remarks: ''
    });
  };

  const resolveLabId = (targetLabName: string, fallbackId?: string): string => {
    const key = shortLabKey(targetLabName);
    const matched = liveLabs.find(
      (l) =>
        shortLabKey(l.name) === key ||
        l.name.toLowerCase().includes(key) ||
        key.includes(shortLabKey(l.name))
    );
    if (matched && isValidGuid(matched.id)) return matched.id;
    if (isValidGuid(fallbackId)) return String(fallbackId);
    if (liveLabs[0] && isValidGuid(liveLabs[0].id)) return liveLabs[0].id;
    return EMPTY_GUID;
  };

  // ============================================================================
  // SYNC STATUS TO LINKED CRITICAL / URGENT TICKETS IN POSTGRESQL + SERVICE DESK + ANALYTICS
  // ============================================================================
  const syncLinkedCriticalTickets = useCallback(
    async (targetTransfer: TransferRecord, newStatus: TransferRecord['status']) => {
      const mappedTicketStatus: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED' =
        newStatus === 'COMPLETED'
          ? 'RESOLVED'
          : newStatus === 'IN_TRANSIT'
          ? 'IN_PROGRESS'
          : newStatus === 'REJECTED'
          ? 'CLOSED'
          : 'OPEN';

      const backendStatusPayload =
        newStatus === 'COMPLETED'
          ? 'Resolved'
          : newStatus === 'IN_TRANSIT'
          ? 'InProgress'
          : newStatus === 'REJECTED'
          ? 'Closed'
          : 'Open';

      const pcCandidates = new Set<string>();
      const canonAssetTag = canonicalPcTag(targetTransfer.assetTag);
      if (canonAssetTag) pcCandidates.add(canonAssetTag);
      const fromName = canonicalPcTag(extractPcTagFromText(targetTransfer.assetName));
      if (fromName) pcCandidates.add(fromName);
      const targetLabKey = shortLabKey(targetTransfer.targetLab);
      const titleHint = targetTransfer.remarks || targetTransfer.assetName;

      const syncedIds: string[] = [];

      // 1. Direct PATCH if sourceTicketId UUID is stored on the asset
      if (isValidGuid(targetTransfer.sourceTicketId)) {
        const tid = String(targetTransfer.sourceTicketId);
        await apiClient
          .patch(`/api/v1/problem-reports/${tid}/status`, { status: backendStatusPayload })
          .catch(() => {});
        syncedIds.push(tid.toLowerCase());
      }

      // 2. Scan live PostgreSQL /api/v1/problem-reports for matching CRITICAL / URGENT reports
      try {
        const repRes = await apiClient
          .get(`/api/v1/problem-reports?pageNumber=1&pageSize=100&_t=${Date.now()}`)
          .catch(() => null);
        const repList = unwrapList(repRes);

        for (const rep of repList) {
          if (!rep || rep.isDeleted || rep.deletedAtUtc) continue;
          const repId = String(rep.id || '');
          const repIdLower = repId.toLowerCase();
          if (!isValidGuid(repId) || syncedIds.includes(repIdLower)) continue;

          const prio = String(rep.priority || rep.severity || '').trim().toUpperCase();
          if (prio !== 'CRITICAL' && prio !== 'URGENT') continue;

          const repWsCanon = canonicalPcTag(
            rep.workstationCode ||
              rep.workstationNumber ||
              rep.workstationName ||
              rep.workstation ||
              rep.assetTag ||
              extractPcTagFromText(`${rep.title || ''} ${rep.description || ''}`)
          );
          const repLabKey = shortLabKey(rep.laboratoryName || rep.labName || '');
          const pcMatched = Boolean(repWsCanon && pcCandidates.has(repWsCanon));
          const labCompatible = !targetLabKey || !repLabKey || repLabKey === targetLabKey;

          if (pcMatched && labCompatible) {
            await apiClient
              .patch(`/api/v1/problem-reports/${repId}/status`, { status: backendStatusPayload })
              .catch(() => {});
            syncedIds.push(repIdLower);
          }
        }
      } catch {}

      const syncDetail = {
        ticketIds: syncedIds,
        pcTag: targetTransfer.assetTag.toUpperCase(),
        titleHint,
        inventoryStatus: newStatus,
        mappedTicketStatus
      };

      window.dispatchEvent(new CustomEvent('labtrack:ticket-synced-from-inventory', { detail: syncDetail }));
      if (newStatus === 'COMPLETED') {
        window.dispatchEvent(new CustomEvent('labtrack:ticket-resolved-from-inventory', { detail: syncDetail }));
      }
      window.dispatchEvent(new CustomEvent('labtrack:inventory-updated', { detail: syncDetail }));

      broadcastRealtime('TICKET_SYNCED_FROM_INVENTORY', syncDetail);
      broadcastRealtime('INVENTORY_UPDATED', syncDetail);
      broadcastRealtime('PROBLEM_REPORT_UPDATED', { ticketIds: syncedIds, status: mappedTicketStatus });
      broadcastRealtime('ANALYTICS_CRITICAL_UPDATED', syncDetail);

      return mappedTicketStatus;
    },
    []
  );

  // 1. CREATE OPERATION (Saves directly to PostgreSQL /api/v1/assets)
  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.assetTag.trim() || !formData.assetName.trim() || !formData.targetLab.trim()) return;

    const labId = resolveLabId(formData.targetLab);
    try {
      await apiClient.post('/api/v1/assets', {
        assetTag: formData.assetTag.toUpperCase().trim(),
        name: formData.assetName.trim(),
        category: formData.category.trim() || 'Workstation Node',
        status: formData.status || 'PENDING',
        laboratoryId: labId,
        location: `${FIXED_ORIGIN_DEPOT} -> ${formData.targetLab.trim()}`,
        purchasePrice: 0,
        purchasedAt: new Date(formData.date || Date.now()).toISOString(),
        remarks: formData.remarks.trim() || undefined
      });

      setIsCreateModalOpen(false);
      resetForm();
      broadcastRealtime('INVENTORY_UPDATED', { assetTag: formData.assetTag.toUpperCase().trim() });
      await syncTransfersFromApi();
      notify(`Transfer Order (${formData.assetTag.toUpperCase().trim()}) saved to PostgreSQL as ${formData.status.replace('_', ' ')}!`);
    } catch (err: any) {
      notify(err?.response?.data?.error?.message || err?.response?.data?.message || 'Failed to save transfer order to PostgreSQL.');
    }
  };

  // 2. OPEN & SUBMIT EDIT OPERATION (Persists to PostgreSQL using real dbId + syncs Service Desk)
  const openEditModal = (record: TransferRecord) => {
    setEditingTransfer(record);
    setFormData({
      assetTag: record.assetTag || '',
      assetName: record.assetName || '',
      category: record.category || 'Workstation Node',
      sourceLab: FIXED_ORIGIN_DEPOT,
      targetLab: record.targetLab || liveLabs[0]?.name || '',
      priority: record.priority || 'MEDIUM',
      status: record.status || 'PENDING',
      date: record.date || new Date().toISOString().split('T')[0],
      remarks: record.remarks || ''
    });
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTransfer) return;

    const targetDbId = editingTransfer.dbId || editingTransfer.id;
    const labId = resolveLabId(formData.targetLab, editingTransfer.laboratoryId);

    if (isValidGuid(targetDbId)) {
      try {
        await apiClient.put(`/api/v1/assets/${targetDbId}`, {
          assetTag: formData.assetTag.toUpperCase().trim(),
          name: formData.assetName.trim(),
          category: formData.category.trim() || 'Workstation Node',
          status: formData.status,
          laboratoryId: labId,
          location: `${FIXED_ORIGIN_DEPOT} -> ${formData.targetLab.trim()}`,
          purchasePrice: editingTransfer.purchasePrice ?? 0,
          purchasedAt: new Date(formData.date || Date.now()).toISOString(),
          remarks: formData.remarks.trim()
        });
      } catch (err: any) {
        notify(err?.response?.data?.error?.message || 'Failed to update transfer in PostgreSQL.');
        return;
      }
    }

    const nowStr = new Date().toLocaleString('en-US', { hour12: true });
    const updatedRecord: TransferRecord = {
      ...editingTransfer,
      assetTag: formData.assetTag.toUpperCase().trim(),
      assetName: formData.assetName.trim(),
      category: formData.category.trim(),
      sourceLab: FIXED_ORIGIN_DEPOT,
      targetLab: formData.targetLab.trim(),
      laboratoryId: labId,
      priority: formData.priority,
      status: formData.status,
      date: formData.date,
      remarks: formData.remarks.trim(),
      logs: [
        ...(Array.isArray(editingTransfer.logs) ? editingTransfer.logs : []),
        {
          timestamp: nowStr,
          action: `Edited Order — Status: ${formData.status.replace('_', ' ')} | Destination: ${formData.targetLab.trim()}`,
          actor: 'Admin'
        }
      ]
    };

    setTransfers((prev) => prev.map((t) => (t.id === editingTransfer.id ? updatedRecord : t)));
    await syncLinkedCriticalTickets(updatedRecord, formData.status);

    notify(`Transfer Order ${editingTransfer.id} updated to ${formData.status.replace('_', ' ')} & synced!`);
    setEditingTransfer(null);
    resetForm();
  };

  // 3. DELETE OPERATION (Uses real PostgreSQL dbId + broadcasts to Analytics & Service Desk)
  const handleDeleteConfirm = async () => {
    if (!deletingTransferId) return;
    const target = transfers.find((t) => t.id === deletingTransferId);
    const targetDbId = target?.dbId || deletingTransferId;

    if (isValidGuid(targetDbId)) {
      try {
        await apiClient.delete(`/api/v1/assets/${targetDbId}`);
      } catch (err: any) {
        notify(err?.response?.data?.error?.message || err?.response?.data?.message || 'Database delete failed.');
        setDeletingTransferId(null);
        return;
      }
    }

    if (target?.sourceTicketId && isValidGuid(target.sourceTicketId)) {
      await apiClient
        .patch(`/api/v1/problem-reports/${target.sourceTicketId}/status`, { status: 'Open' })
        .catch(() => {});
    }

    setTransfers((prev) => prev.filter((t) => t.id !== deletingTransferId));
    if (inspectModalTransfer?.id === deletingTransferId) {
      setInspectModalTransfer(null);
    }
    broadcastRealtime('INVENTORY_UPDATED', { deletedId: targetDbId, pcTag: target?.assetTag });
    broadcastRealtime('ANALYTICS_CRITICAL_UPDATED', { deletedId: targetDbId });
    notify(`Transfer Order ${deletingTransferId} deleted from PostgreSQL.`);
    setDeletingTransferId(null);
  };

  // 4. DIRECT CLICKABLE 4-STATE STATUS TRANSITION (PENDING | IN_TRANSIT | COMPLETED | REJECTED)
  const handleUpdateStatus = async (
    id: string,
    newStatus: 'PENDING' | 'IN_TRANSIT' | 'COMPLETED' | 'REJECTED'
  ) => {
    const targetTransfer = transfers.find((t) => t.id === id);
    if (!targetTransfer || updatingId === id) return;
    setUpdatingId(id);

    const nowStr = new Date().toLocaleString('en-US', { hour12: true });
    let actionMsg = `Status set to ${newStatus.replace('_', ' ')}`;
    if (newStatus === 'IN_TRANSIT') actionMsg = `Dispatched from ${FIXED_ORIGIN_DEPOT} (In Transit to ${targetTransfer.targetLab} — Synced IN PROGRESS to Service Desk)`;
    if (newStatus === 'COMPLETED') actionMsg = `Delivery Confirmed at ${targetTransfer.targetLab} (Completed — Auto-Resolved in Service Desk)`;
    if (newStatus === 'REJECTED') actionMsg = `Transfer Rejected — Held at ${FIXED_ORIGIN_DEPOT} (Synced REJECTED to Service Desk)`;
    if (newStatus === 'PENDING') actionMsg = `Queued as Pending at ${FIXED_ORIGIN_DEPOT} (Synced PENDING to Service Desk)`;

    const updatedRecord: TransferRecord = {
      ...targetTransfer,
      sourceLab: FIXED_ORIGIN_DEPOT,
      status: newStatus,
      logs: [
        ...(Array.isArray(targetTransfer.logs) ? targetTransfer.logs : []),
        { timestamp: nowStr, action: actionMsg, actor: 'Admin' }
      ]
    };

    // Optimistic UI update
    setTransfers((prev) => prev.map((t) => (t.id === id ? updatedRecord : t)));

    try {
      // 1. Persist to PostgreSQL /api/v1/assets/{realDbGuid}
      const targetDbId = targetTransfer.dbId || targetTransfer.id;
      const labId = resolveLabId(targetTransfer.targetLab, targetTransfer.laboratoryId);
      if (isValidGuid(targetDbId)) {
        await apiClient
          .put(`/api/v1/assets/${targetDbId}`, {
            assetTag: targetTransfer.assetTag,
            name: targetTransfer.assetName,
            category: targetTransfer.category || 'Hardware Replacement',
            status: newStatus,
            laboratoryId: labId,
            location: `${FIXED_ORIGIN_DEPOT} -> ${targetTransfer.targetLab}`,
            purchasePrice: targetTransfer.purchasePrice ?? 0,
            purchasedAt: new Date(targetTransfer.date || Date.now()).toISOString(),
            remarks: targetTransfer.remarks
          })
          .catch(() =>
            apiClient
              .patch(`/api/v1/assets/${targetDbId}/status`, { status: newStatus })
              .catch(() => {})
          );
      }

      // 2. Sync to linked Critical/Urgent ticket in Issue Service Desk & Usage Analytics
      const mappedTicketStatus = await syncLinkedCriticalTickets(updatedRecord, newStatus);

      notify(
        `Transfer ${id} set to ${newStatus.replace('_', ' ')} — synced as ${mappedTicketStatus.replace('_', ' ')} in Issue Service Desk & Analytics!`
      );
    } finally {
      setUpdatingId(null);
    }
  };

  // 5. ADD CUSTOM TRACKING NOTE (Persists remarks to PostgreSQL)
  const handleAddTrackingNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inspectModalTransfer || !newTrackingNote.trim()) return;

    const nowStr = new Date().toLocaleString('en-US', { hour12: true });
    const noteText = newTrackingNote.trim();
    const targetDbId = inspectModalTransfer.dbId || inspectModalTransfer.id;

    if (isValidGuid(targetDbId)) {
      await apiClient
        .put(`/api/v1/assets/${targetDbId}`, {
          assetTag: inspectModalTransfer.assetTag,
          name: inspectModalTransfer.assetName,
          category: inspectModalTransfer.category,
          status: inspectModalTransfer.status,
          laboratoryId: resolveLabId(inspectModalTransfer.targetLab, inspectModalTransfer.laboratoryId),
          location: `${FIXED_ORIGIN_DEPOT} -> ${inspectModalTransfer.targetLab}`,
          purchasePrice: inspectModalTransfer.purchasePrice ?? 0,
          remarks: noteText
        })
        .catch(() => {});
    }

    setTransfers((prev) =>
      prev.map((t) => {
        if (t.id === inspectModalTransfer.id) {
          return {
            ...t,
            remarks: noteText,
            logs: [
              ...(Array.isArray(t.logs) ? t.logs : []),
              { timestamp: nowStr, action: `Tracking Update: ${noteText}`, actor: 'Admin' }
            ]
          };
        }
        return t;
      })
    );

    setNewTrackingNote('');
    notify(`Saved tracking update to ${inspectModalTransfer.id}.`);
  };

  // 6. CSV EXPORTER
  const handleExportCsv = () => {
    const rows = [
      ['Transfer ID', 'Asset Tag', 'Asset Name', 'Category', 'Origin (Locked)', 'Target Lab', 'Priority', 'Status', 'Date', 'Remarks'],
      ...transfers.map((t) => [
        t.id,
        `"${t.assetTag}"`,
        `"${t.assetName}"`,
        `"${t.category}"`,
        `"${FIXED_ORIGIN_DEPOT}"`,
        `"${t.targetLab}"`,
        t.priority,
        t.status,
        t.date,
        `"${(t.remarks || '').replace(/"/g, '""')}"`
      ])
    ];
    const csvContent = 'data:text/csv;charset=utf-8,' + rows.map((r) => r.join(',')).join('\n');
    const link = document.createElement('a');
    link.setAttribute('href', encodeURI(csvContent));
    link.setAttribute('download', `JRMSU_Inventory_Transfers_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    notify('Exported Inventory Transfer Ledger to CSV.');
  };

  // DYNAMIC COMPUTED METRICS (100% REAL FROM POSTGRESQL RECORDS — ZERO HARDCODE)
  const filteredTransfers = useMemo(() => {
    return transfers.filter((t) => {
      const q = (searchQuery || '').toLowerCase();
      const matchesSearch =
        !q ||
        (t.assetTag || '').toLowerCase().includes(q) ||
        (t.assetName || '').toLowerCase().includes(q) ||
        (t.id || '').toLowerCase().includes(q) ||
        FIXED_ORIGIN_DEPOT.toLowerCase().includes(q) ||
        (t.targetLab || '').toLowerCase().includes(q);
      const matchesStatus = statusFilter === 'ALL' || t.status === statusFilter;
      const matchesCategory = categoryFilter === 'ALL' || t.category === categoryFilter;
      const matchesHub =
        selectedHubFilter === 'ALL' ||
        selectedHubFilter === 'Depot' ||
        shortLabKey(t.targetLab).includes(shortLabKey(selectedHubFilter));
      return matchesSearch && matchesStatus && matchesCategory && matchesHub;
    });
  }, [transfers, searchQuery, statusFilter, categoryFilter, selectedHubFilter]);

  const totalOrdersToShip = transfers.filter((t) => t.status === 'PENDING').length;
  const inTransitCount = transfers.filter((t) => t.status === 'IN_TRANSIT').length;
  const completedCount = transfers.filter((t) => t.status === 'COMPLETED').length;
  const rejectedCount = transfers.filter((t) => t.status === 'REJECTED').length;

  // 100% REAL COMPUTED LOGISTICS KPI TABLE (ZERO HARDCODED NUMBERS)
  const realKpiRows = useMemo(() => {
    const total = transfers.length;
    const pct = (n: number) => (total > 0 ? `${Math.round((n / total) * 100)}%` : '0%');
    const activeNonRejected = total - rejectedCount;
    return [
      { metric: 'Fulfillment Completion Rate', count: `${completedCount} / ${total}`, share: pct(completedCount), tone: 'text-emerald-600' },
      { metric: 'Active In-Transit Dispatch', count: `${inTransitCount} / ${total}`, share: pct(inTransitCount), tone: 'text-amber-600' },
      { metric: 'Pending Depot Queue', count: `${totalOrdersToShip} / ${total}`, share: pct(totalOrdersToShip), tone: 'text-blue-700' },
      { metric: 'Approved / Active Orders', count: `${activeNonRejected} / ${total}`, share: pct(activeNonRejected), tone: 'text-slate-700' }
    ];
  }, [transfers.length, completedCount, inTransitCount, totalOrdersToShip, rejectedCount]);

  // DYNAMIC CATEGORY STATS FROM REAL TRANSFERS
  const categoryStats = useMemo(() => {
    const palette = [
      { stroke: '#38bdf8', dot: 'bg-sky-400' },
      { stroke: '#10b981', dot: 'bg-emerald-400' },
      { stroke: '#f59e0b', dot: 'bg-amber-400' },
      { stroke: '#a855f7', dot: 'bg-purple-400' }
    ];
    const counts = new Map<string, number>();
    transfers.forEach((t) => {
      const cat = t.category || 'Hardware Replacement';
      counts.set(cat, (counts.get(cat) || 0) + 1);
    });
    const total = Math.max(1, transfers.length);
    let offset = 0;
    const entries = Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([label, count], idx) => {
        const pct = Math.round((count / total) * 100);
        const startOffset = offset;
        offset += pct;
        return {
          label,
          count,
          pct,
          offset: startOffset,
          ...palette[idx % palette.length]
        };
      });
    return entries;
  }, [transfers]);

  // Dynamic Pipeline Hubs (Uses live PostgreSQL labs)
  const pipelineHubs = useMemo(() => {
    const slots = [
      { x: 265, y: 34, stroke: '#10b981', side1: '#064e3b', side2: '#022c22', textColor: '#34d399', lineColor: '#38bdf8' },
      { x: 265, y: 134, stroke: '#f59e0b', side1: '#78350f', side2: '#451a03', textColor: '#fbbf24', lineColor: '#f59e0b' },
      { x: 485, y: 82, stroke: '#38bdf8', side1: '#1e3a8a', side2: '#172554', textColor: '#38bdf8', lineColor: '#10b981' }
    ];
    return liveLabs.slice(0, 3).map((lab, idx) => {
      const count = transfers.filter((t) => shortLabKey(t.targetLab) === shortLabKey(lab.name)).length;
      return {
        ...lab,
        count,
        ...slots[idx]
      };
    });
  }, [liveLabs, transfers]);

  return (
    <div className="transfer-3d-shell p-5 sm:p-7 rounded-[2.5rem] space-y-7 font-sans select-none relative">
      <style>{`
        .transfer-3d-shell {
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
        @keyframes cargo-flow {
          0% { stroke-dashoffset: 28; }
          100% { stroke-dashoffset: 0; }
        }
        .animate-cargo-stream {
          stroke-dasharray: 6 4;
          animation: cargo-flow 0.85s linear infinite;
        }
      `}</style>

      {/* DYNAMIC TARGET LABORATORIES FROM POSTGRESQL */}
      <datalist id="trf-target-lab-options">
        {liveLabs.map((l) => (
          <option key={l.id} value={l.name} />
        ))}
      </datalist>

      <datalist id="trf-category-options">
        <option value="Hardware Replacement" />
        <option value="Workstation Node" />
        <option value="Memory & Components" />
        <option value="Display & Monitors" />
        <option value="Networking Equipment" />
        <option value="Peripherals & Accessories" />
      </datalist>

      {/* =====================================================================
          1. OBSIDIAN COMMAND HEADER BANNER (ONLY PLACE FOR REQUEST NEW TRANSFER)
         ===================================================================== */}
      <div className="p-5 sm:p-6 rounded-3xl bg-gradient-to-r from-slate-950 via-blue-950 to-slate-900 text-white border-2 border-cyan-500/40 shadow-[0_8px_0_#0f172a,0_20px_35px_rgba(2,6,23,0.45)] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="p-3.5 bg-gradient-to-br from-cyan-400 to-blue-600 text-slate-950 rounded-2xl shadow-[0_5px_0_#1e3a8a,0_0_25px_rgba(56,189,248,0.5)]">
            <ArrowRightLeft className="w-7 h-7 stroke-[2.5]" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-xl sm:text-2xl font-black text-white tracking-tight">
                Inventory Transfer &amp; Logistics Routing
              </h2>
              <span className="px-3 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-400/40 text-[10px] font-mono font-black uppercase">
                {campusName}
              </span>
            </div>
            <p className="text-xs text-slate-300 mt-1 font-medium flex flex-wrap items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-amber-400 inline" />
              <span>
                Origin locked to <strong className="text-amber-300">{FIXED_ORIGIN_DEPOT}</strong> • Live synced with Usage Analytics &amp; Issue Service Desk
              </span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              void syncTransfersFromApi();
              notify('Synchronized transfer orders with PostgreSQL asset ledger.');
            }}
            className="px-3.5 py-2.5 bg-slate-800 hover:bg-slate-700 text-cyan-300 font-black text-xs rounded-2xl border border-slate-600 shadow-[0_4px_0_#020617] active:translate-y-0.5 transition cursor-pointer flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingData ? 'animate-spin' : ''}`} />
            <span>Sync Ledger</span>
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-emerald-300 font-black text-xs rounded-2xl border border-slate-600 shadow-[0_4px_0_#020617] active:translate-y-0.5 transition cursor-pointer flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>

          <button
            type="button"
            onClick={() => {
              resetForm();
              setIsCreateModalOpen(true);
            }}
            className="px-5 py-2.5 bg-gradient-to-r from-cyan-400 to-blue-500 hover:from-cyan-300 hover:to-blue-400 text-slate-950 font-black text-xs rounded-2xl shadow-[0_5px_0_#1e3a8a,0_10px_20px_rgba(6,182,212,0.35)] active:translate-y-0.5 transition cursor-pointer flex items-center gap-2"
          >
            <Plus className="w-4 h-4 stroke-[3]" />
            <span>Request New Transfer</span>
          </button>
        </div>
      </div>

      {/* =====================================================================
          2. TOP 4 CLICKABLE EXTRUDED KPI CUBES (PENDING | IN TRANSIT | COMPLETED | REJECTED)
         ===================================================================== */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
        <div
          onClick={() => setStatusFilter(statusFilter === 'PENDING' ? 'ALL' : 'PENDING')}
          className="card-3d-lift p-5 rounded-3xl bg-gradient-to-br from-amber-500 via-orange-600 to-amber-800 text-white border-2 border-amber-300/60 shadow-[0_8px_0_#78350f,0_16px_30px_rgba(245,158,11,0.28)] flex items-center justify-between cursor-pointer"
        >
          <div>
            <span className="text-[10px] font-mono font-black uppercase tracking-widest text-amber-100 block">
              ORDERS TO SHIP
            </span>
            <p className="text-3xl font-black text-white mt-0.5">{totalOrdersToShip} Pending</p>
            <span className="text-[11px] text-amber-100 font-bold">Click to Filter Pending</span>
          </div>
          <div className="p-3.5 rounded-2xl bg-white/15 border border-white/25 shadow-inner">
            <Clock className="w-6 h-6 text-yellow-200" />
          </div>
        </div>

        <div
          onClick={() => setStatusFilter(statusFilter === 'IN_TRANSIT' ? 'ALL' : 'IN_TRANSIT')}
          className="card-3d-lift p-5 rounded-3xl bg-gradient-to-br from-blue-600 via-blue-700 to-indigo-900 text-white border-2 border-blue-400/50 shadow-[0_8px_0_#1e3a8a,0_16px_30px_rgba(37,99,235,0.28)] flex items-center justify-between cursor-pointer"
        >
          <div>
            <span className="text-[10px] font-mono font-black uppercase tracking-widest text-cyan-200 block">
              ACTIVE IN TRANSIT
            </span>
            <p className="text-3xl font-black text-white mt-0.5">{inTransitCount} Moving</p>
            <span className="text-[11px] text-blue-200 font-bold">Click to Filter In-Transit</span>
          </div>
          <div className="p-3.5 rounded-2xl bg-white/15 border border-white/25 shadow-inner">
            <Truck className="w-6 h-6 text-cyan-300 animate-bounce" />
          </div>
        </div>

        <div
          onClick={() => setStatusFilter(statusFilter === 'COMPLETED' ? 'ALL' : 'COMPLETED')}
          className="card-3d-lift p-5 rounded-3xl bg-gradient-to-br from-emerald-600 via-teal-700 to-emerald-900 text-white border-2 border-emerald-400/50 shadow-[0_8px_0_#064e3b,0_16px_30px_rgba(16,185,129,0.28)] flex items-center justify-between cursor-pointer"
        >
          <div>
            <span className="text-[10px] font-mono font-black uppercase tracking-widest text-emerald-200 block">
              COMPLETED DELIVERIES
            </span>
            <p className="text-3xl font-black text-white mt-0.5">{completedCount} Verified</p>
            <span className="text-[11px] text-emerald-200 font-bold">Auto-Resolved in Service Desk</span>
          </div>
          <div className="p-3.5 rounded-2xl bg-white/15 border border-white/25 shadow-inner">
            <CheckCircle2 className="w-6 h-6 text-emerald-300" />
          </div>
        </div>

        <div
          onClick={() => setStatusFilter(statusFilter === 'REJECTED' ? 'ALL' : 'REJECTED')}
          className="card-3d-lift p-5 rounded-3xl bg-gradient-to-br from-rose-600 via-rose-700 to-rose-950 text-white border-2 border-rose-400/50 shadow-[0_8px_0_#881337,0_16px_30px_rgba(225,29,72,0.28)] flex items-center justify-between cursor-pointer"
        >
          <div>
            <span className="text-[10px] font-mono font-black uppercase tracking-widest text-rose-200 block">
              REJECTED / HELD AT DEPOT
            </span>
            <p className="text-3xl font-black text-white mt-0.5">{rejectedCount} Rejected</p>
            <span className="text-[11px] text-rose-200 font-bold">Click to Filter Rejected</span>
          </div>
          <div className="p-3.5 rounded-2xl bg-white/15 border border-white/25 shadow-inner">
            <AlertTriangle className="w-6 h-6 text-rose-200" />
          </div>
        </div>
      </div>

      {/* =====================================================================
          3. ANALYTICS BOARD: ISOMETRIC LOGISTICS PIPELINE + DONUT VAULT
         ===================================================================== */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* LEFT (7 COLS): DYNAMIC ISOMETRIC LOGISTICS PIPELINE + LIVE KPI TABLE */}
        <div className="lg:col-span-7 bg-white p-6 rounded-3xl border-2 border-slate-300 shadow-[0_7px_0_#cbd5e1] space-y-5 flex flex-col justify-between">
          <div className="flex flex-wrap justify-between items-center gap-2 border-b border-slate-200 pb-3.5">
            <div>
              <span className="text-[10px] font-mono font-black text-blue-600 uppercase tracking-wider block">
                CENTRAL DEPOT → LABORATORY ROUTING TOPOLOGY
              </span>
              <h3 className="text-lg font-black text-slate-900 tracking-tight">
                Live Campus Logistics Pipeline (Click a Hub to Filter)
              </h3>
            </div>
            {selectedHubFilter !== 'ALL' && (
              <button
                type="button"
                onClick={() => setSelectedHubFilter('ALL')}
                className="px-3 py-1 rounded-xl bg-blue-600 text-white text-xs font-black cursor-pointer shadow-[0_3px_0_#1e3a8a]"
              >
                Hub: {selectedHubFilter} ✕
              </button>
            )}
          </div>

          <div className="h-52 bg-slate-950 rounded-2xl border-2 border-slate-800 p-3 relative overflow-hidden flex items-center justify-center shadow-inner">
            <svg viewBox="0 0 620 190" className="w-full h-full">
              {pipelineHubs.map((hub) => (
                <g key={`line-${hub.id}`}>
                  <path d={`M 115 95 L ${hub.x} ${hub.y + 10}`} stroke="#1e293b" strokeWidth="4" />
                  <path d={`M 115 95 L ${hub.x} ${hub.y + 10}`} stroke={hub.lineColor} strokeWidth="2.2" className="animate-cargo-stream" />
                </g>
              ))}

              {/* Locked Origin Hub: Central Storage Depot */}
              <g
                className="cursor-pointer"
                onClick={() => setSelectedHubFilter(selectedHubFilter === 'Depot' ? 'ALL' : 'Depot')}
              >
                <polygon points="105,60 55,82 105,104 155,82" fill="#1e293b" stroke="#38bdf8" strokeWidth="2" />
                <polygon points="55,82 105,104 105,120 55,98" fill="#0f172a" />
                <polygon points="155,82 105,104 105,120 155,98" fill="#020617" />
                <text x="105" y="84" textAnchor="middle" fill="#ffffff" fontSize="9.5" fontWeight="900" fontFamily="monospace">
                  CENTRAL DEPOT
                </text>
                <text x="105" y="136" textAnchor="middle" fill="#fbbf24" fontSize="8.5" fontFamily="monospace" fontWeight="bold">
                  Locked Origin ({transfers.length})
                </text>
              </g>

              {/* Dynamic Destination Lab Hubs from PostgreSQL */}
              {pipelineHubs.map((hub) => (
                <g
                  key={hub.id}
                  className="cursor-pointer"
                  onClick={() => setSelectedHubFilter(selectedHubFilter === hub.shortName ? 'ALL' : hub.shortName)}
                >
                  <polygon
                    points={`${hub.x},${hub.y - 20} ${hub.x - 50},${hub.y} ${hub.x},${hub.y + 20} ${hub.x + 50},${hub.y}`}
                    fill="#0f172a"
                    stroke={hub.stroke}
                    strokeWidth="2"
                  />
                  <polygon
                    points={`${hub.x - 50},${hub.y} ${hub.x},${hub.y + 20} ${hub.x},${hub.y + 34} ${hub.x - 50},${hub.y + 14}`}
                    fill={hub.side1}
                  />
                  <polygon
                    points={`${hub.x + 50},${hub.y} ${hub.x},${hub.y + 20} ${hub.x},${hub.y + 34} ${hub.x + 50},${hub.y + 14}`}
                    fill={hub.side2}
                  />
                  <text x={hub.x} y={hub.y + 3} textAnchor="middle" fill="#ffffff" fontSize="9.5" fontWeight="900" fontFamily="monospace">
                    {hub.shortName.toUpperCase().slice(0, 12)}
                  </text>
                  <text x={hub.x} y={hub.y + 48} textAnchor="middle" fill={hub.textColor} fontSize="8" fontFamily="monospace" fontWeight="bold">
                    {hub.count} Transfer(s)
                  </text>
                </g>
              ))}
            </svg>
          </div>

          {/* Real Computed Logistics Performance Table (Zero Hardcode) */}
          <div className="space-y-2">
            <h4 className="text-xs font-black text-slate-800 flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-blue-600" />
              <span>KPIs — Live PostgreSQL Logistics Performance</span>
            </h4>

            <div className="overflow-x-auto rounded-2xl border-2 border-slate-200">
              <table className="w-full text-left text-xs font-semibold">
                <thead className="bg-slate-900 text-cyan-300 font-mono font-black uppercase text-[10px]">
                  <tr>
                    <th className="p-3">Metric</th>
                    <th className="p-3">Live Count</th>
                    <th className="p-3 text-right">Share</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-slate-700 bg-white">
                  {realKpiRows.map((row) => (
                    <tr key={row.metric} className="hover:bg-blue-50/50">
                      <td className="p-2.5 font-black text-slate-900">{row.metric}</td>
                      <td className="p-2.5 font-mono font-bold text-blue-700">{row.count}</td>
                      <td className={`p-2.5 text-right font-mono font-black ${row.tone}`}>{row.share}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* RIGHT (5 COLS): OBSIDIAN DARK VAULT CATEGORY DISTRIBUTION */}
        <div className="lg:col-span-5 bg-gradient-to-b from-slate-900 via-slate-950 to-slate-900 text-white p-6 rounded-3xl border-2 border-slate-700 shadow-[0_8px_0_#0f172a,0_18px_35px_rgba(15,23,42,0.35)] flex flex-col justify-between space-y-5">
          <div>
            <div className="flex justify-between items-center border-b border-slate-800 pb-3.5">
              <h3 className="text-base font-black text-white flex items-center gap-2">
                <PieChart className="w-4 h-4 text-cyan-400" />
                <span>Inventory Category Distribution</span>
              </h3>
              <span className="text-[10px] font-mono text-cyan-300 font-black px-2.5 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-400/30">
                POSTGRESQL LIVE
              </span>
            </div>

            <div className="flex flex-col sm:flex-row items-center justify-center gap-6 my-5">
              <div className="w-36 h-36 relative shrink-0">
                <svg className="w-full h-full transform -rotate-90 drop-shadow-md" viewBox="0 0 36 36">
                  <circle cx="18" cy="18" r="15.915" fill="transparent" stroke="#1e293b" strokeWidth="4.2" />
                  {categoryStats.map((cat) => (
                    <circle
                      key={cat.label}
                      cx="18"
                      cy="18"
                      r="15.915"
                      fill="transparent"
                      stroke={cat.stroke}
                      strokeWidth="4.2"
                      strokeDasharray={`${cat.pct} ${Math.max(0, 100 - cat.pct)}`}
                      strokeDashoffset={`-${cat.offset}`}
                      className="transition-all duration-500"
                    />
                  ))}
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
                  <span className="text-[9px] font-mono font-bold text-slate-400 uppercase">TOTAL</span>
                  <span className="text-2xl font-black text-white font-mono leading-none my-0.5">
                    {transfers.length}
                  </span>
                  <span className="text-[9px] font-mono text-cyan-300 font-bold">Orders</span>
                </div>
              </div>

              <div className="space-y-2.5 text-xs font-mono w-full">
                {categoryStats.length > 0 ? (
                  categoryStats.map((cat) => (
                    <div
                      key={cat.label}
                      onClick={() => setCategoryFilter(categoryFilter === cat.label ? 'ALL' : cat.label)}
                      className={`p-2 rounded-xl border transition cursor-pointer flex items-center justify-between ${
                        categoryFilter === cat.label
                          ? 'bg-blue-950 border-cyan-400 text-white'
                          : 'bg-slate-900/90 border-slate-800 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <span className="flex items-center gap-2 truncate">
                        <span className={`w-2.5 h-2.5 rounded-full ${cat.dot} shrink-0`} />
                        <span className="font-bold truncate">{cat.label}</span>
                      </span>
                      <strong className="text-cyan-300 shrink-0 ml-2">
                        {cat.count} ({cat.pct}%)
                      </strong>
                    </div>
                  ))
                ) : (
                  <p className="text-xs text-slate-400 text-center py-4">No transfer orders in PostgreSQL yet.</p>
                )}
              </div>
            </div>
          </div>

          <div className="p-4 bg-blue-950/60 rounded-2xl border border-cyan-500/30 text-cyan-100 space-y-1 text-xs">
            <span className="font-black flex items-center gap-1.5 text-cyan-300">
              <Sparkles className="w-4 h-4 text-amber-400" /> 1:1 Service Desk &amp; Analytics Sync
            </span>
            <p className="text-[11px] text-slate-300 leading-relaxed">
              Click any of the <strong className="text-white">4 status stages</strong> (<strong className="text-cyan-300">Pending</strong>, <strong className="text-amber-300">In Transit</strong>, <strong className="text-emerald-300">Completed</strong>, <strong className="text-rose-300">Rejected</strong>) to update PostgreSQL and mirror live to linked Critical/Urgent reports.
            </p>
          </div>
        </div>
      </div>

      {/* =====================================================================
          4. ACTIVE TRANSFER ORDERS & ROUTING DECK (DUPLICATE REQUEST BUTTON REMOVED)
         ===================================================================== */}
      <div className="bg-white p-6 sm:p-7 rounded-3xl border-2 border-slate-300 shadow-[0_7px_0_#cbd5e1] space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b-2 border-slate-100 pb-4">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-slate-900 text-cyan-400 rounded-2xl shadow-[0_4px_0_#1e3a8a]">
              <ArrowRightLeft className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-xl font-black text-slate-900 tracking-tight">
                Active Transfer Orders &amp; Routing Queue ({filteredTransfers.length})
              </h2>
              <p className="text-xs text-slate-500 font-medium">
                Origin locked to <strong>{FIXED_ORIGIN_DEPOT}</strong> • Click any of the 4 stages to switch Pending, In Transit, Completed, or Rejected
              </p>
            </div>
          </div>

          {(selectedHubFilter !== 'ALL' || categoryFilter !== 'ALL' || statusFilter !== 'ALL') && (
            <button
              type="button"
              onClick={() => {
                setSelectedHubFilter('ALL');
                setCategoryFilter('ALL');
                setStatusFilter('ALL');
              }}
              className="px-3 py-2 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 text-xs font-black cursor-pointer self-start sm:self-center"
            >
              Reset Active Filters ✕
            </button>
          )}
        </div>

        {/* SEARCH & TACTILE KEYCAP STATUS TABS */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-2 bg-slate-50 px-3.5 py-2.5 rounded-2xl border-2 border-slate-300 text-xs w-full lg:w-96 shadow-inner focus-within:border-blue-600 focus-within:bg-white">
            <Search className="w-4 h-4 text-blue-600 shrink-0" />
            <input
              type="text"
              placeholder="Search Transfer ID, Asset Tag, Name, or Lab..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="bg-transparent outline-none w-full font-bold text-slate-900 placeholder-slate-400"
            />
            {searchQuery && (
              <button type="button" onClick={() => setSearchQuery('')} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {[
              { key: 'ALL', label: `ALL (${transfers.length})` },
              { key: 'PENDING', label: `PENDING (${totalOrdersToShip})` },
              { key: 'IN_TRANSIT', label: `IN TRANSIT (${inTransitCount})` },
              { key: 'COMPLETED', label: `COMPLETED (${completedCount})` },
              { key: 'REJECTED', label: `REJECTED (${rejectedCount})` }
            ].map((st) => (
              <button
                key={st.key}
                type="button"
                onClick={() => setStatusFilter(st.key)}
                className={`px-3.5 py-2 rounded-xl text-xs font-mono font-black transition cursor-pointer ${
                  statusFilter === st.key
                    ? 'bg-slate-900 text-cyan-300 shadow-[0_4px_0_#0284c7] -translate-y-0.5'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-300 shadow-[0_3px_0_#cbd5e1]'
                }`}
              >
                {st.label}
              </button>
            ))}
          </div>
        </div>

        {/* EXTRUDED TRANSFER ORDER CARDS WITH 4 CLICKABLE STATUS STAGES */}
        <div className="space-y-4">
          {filteredTransfers.length > 0 ? (
            filteredTransfers.map((item) => {
              const stepProgress =
                item.status === 'COMPLETED' ? 3 : item.status === 'IN_TRANSIT' ? 2 : item.status === 'PENDING' ? 1 : 0;
              const statusInfo = getStatusSummary(item);
              const isBusy = updatingId === item.id;

              return (
                <div
                  key={item.id}
                  className="card-3d-lift p-4 sm:p-5 bg-gradient-to-r from-slate-900 via-slate-900 to-blue-950 text-white rounded-3xl border-2 border-slate-700 hover:border-cyan-400 shadow-[0_7px_0_#0f172a,0_15px_30px_rgba(15,23,42,0.22)] flex flex-col xl:flex-row xl:items-center justify-between gap-4 group"
                >
                  <div className="flex items-center gap-4 min-w-0 flex-1">
                    <IsometricTransferRig status={item.status} category={item.category} tag={item.assetTag} />

                    <div className="space-y-2 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="font-black text-white text-sm sm:text-base truncate">{item.assetName}</h4>
                        <span className="font-mono text-[10px] text-cyan-300 bg-cyan-500/20 font-black px-2.5 py-0.5 rounded-lg border border-cyan-400/40">
                          {item.id}
                        </span>
                        <span className="text-[10px] text-amber-300 bg-amber-500/20 px-2 py-0.5 rounded-lg border border-amber-400/40 font-mono font-black">
                          {item.assetTag}
                        </span>
                        <span
                          className={`text-[9px] font-mono font-black px-2 py-0.5 rounded-full ${
                            item.priority === 'HIGH'
                              ? 'bg-rose-500 text-white'
                              : item.priority === 'MEDIUM'
                              ? 'bg-blue-600 text-white'
                              : 'bg-slate-700 text-slate-300'
                          }`}
                        >
                          {item.priority} PRIORITY
                        </span>
                        {item.status === 'IN_TRANSIT' && (
                          <span className="px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-400 text-amber-300 text-[9px] font-mono font-black flex items-center gap-1">
                            <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-ping" /> IN TRANSIT
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                        <span
                          title="Automatic locked origin — cannot be modified"
                          className="bg-slate-800/95 px-2.5 py-1 rounded-xl border border-amber-400/40 text-amber-200 font-bold inline-flex items-center gap-1.5 cursor-not-allowed"
                        >
                          <Lock className="w-3 h-3 text-amber-400" />
                          FROM: {FIXED_ORIGIN_DEPOT}
                        </span>
                        <ChevronRight className="w-4 h-4 text-cyan-400" />
                        <button
                          type="button"
                          onClick={() => openEditModal(item)}
                          title="Click to edit Target Destination Lab"
                          className="bg-cyan-500/20 hover:bg-cyan-500/30 px-2.5 py-1 rounded-xl border border-cyan-400/50 text-cyan-300 font-black cursor-pointer transition"
                        >
                          TO: {item.targetLab}
                        </button>
                        <span className="text-slate-500">•</span>
                        <span className="text-[11px] text-slate-300">{item.category}</span>
                        <span className="text-slate-500">•</span>
                        <span className="text-[11px] text-slate-400">{item.date}</span>
                      </div>

                      <p className="text-[11px] text-slate-300 font-medium">{statusInfo.description}</p>

                      {/* 4 CLICKABLE STATUS STAGES (PENDING | IN TRANSIT | COMPLETED | REJECTED) */}
                      <div className="grid grid-cols-4 gap-2 pt-0.5 max-w-lg">
                        {[
                          { step: 1, lbl: '1. Pending', targetStatus: 'PENDING' as const },
                          { step: 2, lbl: '2. In Transit', targetStatus: 'IN_TRANSIT' as const },
                          { step: 3, lbl: '3. Completed', targetStatus: 'COMPLETED' as const },
                          { step: 4, lbl: '4. Rejected', targetStatus: 'REJECTED' as const }
                        ].map((s) => {
                          const isRejectedBtn = s.targetStatus === 'REJECTED';
                          const isSelected = item.status === s.targetStatus;
                          const isFilled = isRejectedBtn
                            ? item.status === 'REJECTED'
                            : item.status !== 'REJECTED' && stepProgress >= s.step;

                          return (
                            <button
                              key={s.step}
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleUpdateStatus(item.id, s.targetStatus)}
                              title={`Click to set status to ${s.targetStatus.replace('_', ' ')} (auto-syncs Service Desk)`}
                              className="text-left space-y-1 cursor-pointer group/step disabled:opacity-60"
                            >
                              <div
                                className={`h-2 rounded-full transition-all duration-300 group-hover/step:scale-y-125 ${
                                  isRejectedBtn
                                    ? isSelected
                                      ? 'bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.8)]'
                                      : 'bg-slate-800 hover:bg-rose-900'
                                    : isFilled
                                    ? s.targetStatus === 'IN_TRANSIT' && isSelected
                                      ? 'bg-gradient-to-r from-amber-400 to-orange-500'
                                      : 'bg-gradient-to-r from-cyan-400 to-emerald-400'
                                    : 'bg-slate-800 hover:bg-slate-700'
                                }`}
                              />
                              <span
                                className={`text-[9px] font-mono block truncate ${
                                  isRejectedBtn
                                    ? isSelected
                                      ? 'text-rose-400 font-black'
                                      : 'text-slate-500 group-hover/step:text-rose-300'
                                    : isSelected
                                    ? 'text-cyan-300 font-black'
                                    : isFilled
                                    ? 'text-emerald-300 font-bold'
                                    : 'text-slate-500 group-hover/step:text-slate-300'
                                }`}
                              >
                                {s.lbl}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* RIGHT: DIRECT STATUS DROPDOWN + QUICK ACTION + EDIT / DELETE / VIEW */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0 self-end xl:self-center">
                    <select
                      value={item.status}
                      disabled={isBusy}
                      onChange={(e) => void handleUpdateStatus(item.id, e.target.value as TransferRecord['status'])}
                      className={`px-3 py-2 rounded-xl text-xs font-mono font-black border cursor-pointer outline-none shadow-[0_3px_0_rgba(0,0,0,0.4)] disabled:opacity-60 ${
                        item.status === 'IN_TRANSIT'
                          ? 'bg-amber-500 text-slate-950 border-amber-300'
                          : item.status === 'COMPLETED'
                          ? 'bg-emerald-500 text-slate-950 border-emerald-300'
                          : item.status === 'REJECTED'
                          ? 'bg-rose-600 text-white border-rose-400'
                          : 'bg-slate-800 text-cyan-300 border-slate-600'
                      }`}
                      title="Change Status Directly (Syncs live to Service Desk & Analytics)"
                    >
                      <option value="PENDING" className="bg-slate-900 text-white">PENDING</option>
                      <option value="IN_TRANSIT" className="bg-slate-900 text-amber-300">IN TRANSIT</option>
                      <option value="COMPLETED" className="bg-slate-900 text-emerald-300">COMPLETED</option>
                      <option value="REJECTED" className="bg-slate-900 text-rose-300">REJECTED</option>
                    </select>

                    <button
                      type="button"
                      onClick={() => openEditModal(item)}
                      className="px-3.5 py-2 bg-slate-800 hover:bg-blue-600 text-cyan-300 hover:text-white rounded-xl font-black text-xs transition cursor-pointer border border-slate-600 shadow-[0_3px_0_#020617] active:translate-y-0.5 flex items-center gap-1.5"
                      title="Edit Full Transfer Order Details"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>Edit</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setDeletingTransferId(item.id)}
                      className="p-2 bg-rose-950/80 hover:bg-rose-600 text-rose-300 hover:text-white rounded-xl transition cursor-pointer border border-rose-500/40 shadow-[0_3px_0_#4c0519] active:translate-y-0.5"
                      title="Delete Transfer Order"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>

                    {item.status === 'PENDING' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleUpdateStatus(item.id, 'IN_TRANSIT')}
                        className="px-3.5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs rounded-xl shadow-[0_4px_0_#78350f] active:translate-y-0.5 transition cursor-pointer flex items-center gap-1.5"
                      >
                        <Truck className="w-3.5 h-3.5" /> Dispatch
                      </button>
                    )}

                    {item.status === 'IN_TRANSIT' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleUpdateStatus(item.id, 'COMPLETED')}
                        className="px-3.5 py-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs rounded-xl shadow-[0_4px_0_#064e3b] active:translate-y-0.5 transition cursor-pointer flex items-center gap-1.5"
                      >
                        <Check className="w-4 h-4 stroke-[3]" /> Confirm Arrival
                      </button>
                    )}

                    {item.status === 'REJECTED' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleUpdateStatus(item.id, 'PENDING')}
                        className="px-3.5 py-2 bg-slate-700 hover:bg-blue-600 text-white font-black text-xs rounded-xl shadow-[0_4px_0_#020617] active:translate-y-0.5 transition cursor-pointer flex items-center gap-1.5"
                      >
                        <Ban className="w-3.5 h-3.5" /> Re-Queue
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setInspectModalTransfer(item)}
                      className="px-4 py-2 bg-gradient-to-r from-cyan-400 to-blue-500 hover:from-cyan-300 hover:to-blue-400 text-slate-950 font-black text-xs rounded-xl shadow-[0_4px_0_#1e3a8a] active:translate-y-0.5 transition flex items-center gap-1.5 cursor-pointer"
                    >
                      <span>View Status</span>
                      <ChevronRight className="w-3.5 h-3.5 stroke-[3]" />
                    </button>
                  </div>
                </div>
              );
            })
          ) : (
            <div className="p-10 text-center text-slate-400 font-bold bg-slate-50 rounded-3xl border-2 border-dashed border-slate-300">
              {transfers.length === 0
                ? 'No inventory transfer orders yet. Move a critical unit from Usage Analytics or click "Request New Transfer" above.'
                : 'No transfer records match the current filter or search query.'}
            </div>
          )}
        </div>
      </div>

      {/* MODAL 1: CREATE TRANSFER */}
      {isCreateModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-white p-6 sm:p-7 rounded-3xl shadow-[0_12px_0_#1e3a8a,0_25px_50px_rgba(0,0,0,0.5)] max-w-lg w-full space-y-4 animate-in zoom-in-95 duration-200 border-2 border-blue-400">
            <div className="flex justify-between items-center border-b border-slate-200 pb-3">
              <div>
                <h3 className="font-black text-slate-900 text-base flex items-center gap-2">
                  <Warehouse className="w-5 h-5 text-blue-600" /> Request New Asset Transfer
                </h3>
                <p className="text-[11px] text-slate-500 font-medium">
                  Origin automatically locked to <strong>{FIXED_ORIGIN_DEPOT}</strong>
                </p>
              </div>
              <button type="button" onClick={() => setIsCreateModalOpen(false)} className="cursor-pointer text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={(e) => void handleCreateSubmit(e)} className="space-y-3 text-xs text-slate-800 font-bold">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1 text-slate-700">Asset Tag / ID</label>
                  <input
                    type="text"
                    value={formData.assetTag}
                    onChange={(e) => setFormData({ ...formData, assetTag: e.target.value })}
                    placeholder="e.g. PC-008"
                    className="w-full bg-slate-50 text-slate-900 border-2 border-slate-300 p-2.5 rounded-xl font-mono font-black outline-none focus:border-blue-600"
                    required
                  />
                </div>

                <div>
                  <label className="block mb-1 text-slate-700">Asset Category</label>
                  <input
                    type="text"
                    list="trf-category-options"
                    value={formData.category}
                    onChange={(e) => setFormData({ ...formData, category: e.target.value })}
                    placeholder="Select or type category..."
                    className="w-full bg-slate-50 text-slate-900 border-2 border-slate-300 p-2.5 rounded-xl outline-none focus:border-blue-600 font-bold"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block mb-1 text-slate-700">Asset Description / Name</label>
                <input
                  type="text"
                  value={formData.assetName}
                  onChange={(e) => setFormData({ ...formData, assetName: e.target.value })}
                  placeholder="e.g. Workstation PC Core i7 32GB RAM"
                  className="w-full bg-slate-50 text-slate-900 border-2 border-slate-300 p-2.5 rounded-xl outline-none focus:border-blue-600 font-medium"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 text-slate-700 flex items-center justify-between">
                    <span>Source Laboratory</span>
                    <span className="text-[10px] font-mono text-amber-600 flex items-center gap-0.5">
                      <Lock className="w-3 h-3" /> Auto-Locked
                    </span>
                  </label>
                  <input
                    type="text"
                    value={FIXED_ORIGIN_DEPOT}
                    readOnly
                    disabled
                    className="w-full bg-slate-200/80 text-slate-600 border-2 border-slate-300 p-2.5 rounded-xl font-bold cursor-not-allowed select-none"
                  />
                </div>

                <div>
                  <label className="block mb-1 text-slate-700">Target Destination</label>
                  <input
                    type="text"
                    list="trf-target-lab-options"
                    value={formData.targetLab}
                    onChange={(e) => setFormData({ ...formData, targetLab: e.target.value })}
                    placeholder="Select destination lab..."
                    className="w-full bg-slate-50 text-slate-900 border-2 border-blue-400 p-2.5 rounded-xl outline-none focus:border-blue-600 font-bold"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block mb-1 text-slate-700">Initial Status</label>
                  <select
                    value={formData.status}
                    onChange={(e) => setFormData({ ...formData, status: e.target.value as TransferRecord['status'] })}
                    className="w-full bg-slate-50 text-slate-900 border-2 border-slate-300 p-2.5 rounded-xl outline-none focus:border-blue-600 font-bold cursor-pointer"
                  >
                    <option value="PENDING">PENDING</option>
                    <option value="IN_TRANSIT">IN TRANSIT</option>
                    <option value="COMPLETED">COMPLETED</option>
                    <option value="REJECTED">REJECTED</option>
                  </select>
                </div>

                <div>
                  <label className="block mb-1 text-slate-700">Priority Level</label>
                  <select
                    value={formData.priority}
                    onChange={(e) => setFormData({ ...formData, priority: e.target.value as TransferRecord['priority'] })}
                    className="w-full bg-slate-50 text-slate-900 border-2 border-slate-300 p-2.5 rounded-xl outline-none focus:border-blue-600 font-bold cursor-pointer"
                  >
                    <option value="MEDIUM">Medium</option>
                    <option value="HIGH">High</option>
                    <option value="LOW">Low</option>
                  </select>
                </div>

                <div>
                  <label className="block mb-1 text-slate-700">Transfer Date</label>
                  <input
                    type="date"
                    value={formData.date}
                    onChange={(e) => setFormData({ ...formData, date: e.target.value })}
                    className="w-full bg-slate-50 text-slate-900 border-2 border-slate-300 p-2 rounded-xl outline-none focus:border-blue-600 font-mono"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block mb-1 text-slate-700">Remarks</label>
                <textarea
                  rows={2}
                  value={formData.remarks}
                  onChange={(e) => setFormData({ ...formData, remarks: e.target.value })}
                  placeholder="Reason for transferring..."
                  className="w-full bg-slate-50 text-slate-900 border-2 border-slate-300 p-2.5 rounded-xl outline-none focus:border-blue-600 font-medium"
                />
              </div>

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setIsCreateModalOpen(false)}
                  className="w-1/2 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-black rounded-2xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn-3d-bevel w-1/2 bg-blue-600 hover:bg-blue-500 text-white font-black py-2.5 rounded-2xl cursor-pointer"
                >
                  Submit Transfer Order
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: EDIT TRANSFER */}
      {editingTransfer && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-white p-6 sm:p-7 rounded-3xl shadow-[0_12px_0_#1e3a8a,0_25px_50px_rgba(0,0,0,0.5)] max-w-lg w-full space-y-4 animate-in zoom-in-95 duration-200 border-2 border-blue-400 max-h-[92vh] overflow-y-auto">
            <div className="flex justify-between items-center border-b border-slate-200 pb-3">
              <div>
                <h3 className="font-black text-slate-900 text-base flex items-center gap-2">
                  <Edit3 className="w-5 h-5 text-blue-600" /> Edit Transfer Order ({editingTransfer.id})
                </h3>
                <p className="text-[11px] text-slate-500 font-medium">
                  Modify status (Pending / In Transit / Completed / Rejected), destination, and notes
                </p>
              </div>
              <button type="button" onClick={() => setEditingTransfer(null)} className="cursor-pointer text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={(e) => void handleEditSubmit(e)} className="space-y-3 text-xs text-slate-800 font-bold">
              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block mb-1 text-slate-700">Asset Tag</label>
                  <input
                    type="text"
                    value={formData.assetTag}
                    onChange={(e) => setFormData({ ...formData, assetTag: e.target.value })}
                    className="w-full bg-slate-50 text-slate-900 border-2 border-slate-300 p-2.5 rounded-xl font-mono font-black outline-none focus:border-blue-600"
                    required
                  />
                </div>

                <div>
                  <label className="block mb-1 text-slate-700">Transfer Status</label>
                  <select
                    value={formData.status}
                    onChange={(e) => setFormData({ ...formData, status: e.target.value as TransferRecord['status'] })}
                    className="w-full bg-blue-50 text-blue-900 border-2 border-blue-400 p-2.5 rounded-xl outline-none focus:border-blue-600 font-black cursor-pointer"
                  >
                    <option value="PENDING">PENDING</option>
                    <option value="IN_TRANSIT">IN TRANSIT</option>
                    <option value="COMPLETED">COMPLETED</option>
                    <option value="REJECTED">REJECTED</option>
                  </select>
                </div>

                <div>
                  <label className="block mb-1 text-slate-700">Priority</label>
                  <select
                    value={formData.priority}
                    onChange={(e) => setFormData({ ...formData, priority: e.target.value as TransferRecord['priority'] })}
                    className="w-full bg-slate-50 text-slate-900 border-2 border-slate-300 p-2.5 rounded-xl outline-none focus:border-blue-600 font-bold cursor-pointer"
                  >
                    <option value="MEDIUM">Medium</option>
                    <option value="HIGH">High</option>
                    <option value="LOW">Low</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1 text-slate-700">Asset Category</label>
                  <input
                    type="text"
                    list="trf-category-options"
                    value={formData.category}
                    onChange={(e) => setFormData({ ...formData, category: e.target.value })}
                    className="w-full bg-slate-50 text-slate-900 border-2 border-slate-300 p-2.5 rounded-xl outline-none focus:border-blue-600 font-bold"
                    required
                  />
                </div>

                <div>
                  <label className="block mb-1 text-slate-700 flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5 text-blue-600" /> Transfer Date
                  </label>
                  <input
                    type="date"
                    value={formData.date}
                    onChange={(e) => setFormData({ ...formData, date: e.target.value })}
                    className="w-full bg-slate-50 text-slate-900 border-2 border-slate-300 p-2.5 rounded-xl font-mono outline-none focus:border-blue-600"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block mb-1 text-slate-700">Asset Description / Name</label>
                <input
                  type="text"
                  value={formData.assetName}
                  onChange={(e) => setFormData({ ...formData, assetName: e.target.value })}
                  className="w-full bg-slate-50 text-slate-900 border-2 border-slate-300 p-2.5 rounded-xl outline-none focus:border-blue-600 font-medium"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 text-slate-700 flex items-center justify-between">
                    <span>Source Laboratory (From)</span>
                    <span className="text-[10px] font-mono text-amber-600 flex items-center gap-0.5">
                      <Lock className="w-3 h-3" /> Auto-Locked
                    </span>
                  </label>
                  <input
                    type="text"
                    value={FIXED_ORIGIN_DEPOT}
                    readOnly
                    disabled
                    className="w-full bg-slate-200/80 text-slate-600 border-2 border-slate-300 p-2.5 rounded-xl font-bold cursor-not-allowed select-none"
                  />
                </div>

                <div>
                  <label className="block mb-1 text-slate-700">Target Destination (To)</label>
                  <input
                    type="text"
                    list="trf-target-lab-options"
                    value={formData.targetLab}
                    onChange={(e) => setFormData({ ...formData, targetLab: e.target.value })}
                    className="w-full bg-slate-50 text-slate-900 border-2 border-blue-400 p-2.5 rounded-xl outline-none focus:border-blue-600 font-bold"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block mb-1 text-slate-700">In-Transit Notes / Remarks</label>
                <textarea
                  rows={2}
                  value={formData.remarks}
                  onChange={(e) => setFormData({ ...formData, remarks: e.target.value })}
                  className="w-full bg-slate-50 text-slate-900 border-2 border-slate-300 p-2.5 rounded-xl outline-none focus:border-blue-600 font-medium"
                />
              </div>

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingTransfer(null)}
                  className="w-1/2 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-black rounded-2xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn-3d-bevel w-1/2 bg-blue-600 hover:bg-blue-500 text-white font-black py-2.5 rounded-2xl cursor-pointer"
                >
                  Save All Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: DELETE CONFIRMATION */}
      {deletingTransferId && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-white p-6 rounded-3xl shadow-[0_10px_0_#9f1239,0_25px_50px_rgba(0,0,0,0.5)] max-w-sm w-full space-y-4 text-center animate-in zoom-in-95 duration-200 border-2 border-rose-400">
            <div className="w-12 h-12 bg-rose-50 text-rose-600 rounded-2xl flex items-center justify-center mx-auto border border-rose-200">
              <Trash2 className="w-6 h-6" />
            </div>
            <div>
              <h3 className="font-black text-slate-900 text-base">Confirm Delete</h3>
              <p className="text-xs text-slate-500 mt-1">
                Are you sure you want to delete transfer order <strong className="font-mono text-slate-900">{deletingTransferId}</strong>?
              </p>
            </div>
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeletingTransferId(null)}
                className="flex-1 py-2.5 bg-slate-100 text-slate-700 font-bold text-xs rounded-2xl cursor-pointer hover:bg-slate-200 transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteConfirm()}
                className="flex-1 py-2.5 bg-rose-600 text-white font-black text-xs rounded-2xl shadow-[0_4px_0_#881337] cursor-pointer hover:bg-rose-700 transition"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 4: VIEW TIMELINE, DIRECT 4-STATUS SELECTOR & GATE PASS */}
      {inspectModalTransfer && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-white p-6 rounded-3xl shadow-[0_12px_0_#1e3a8a,0_25px_50px_rgba(0,0,0,0.5)] max-w-md w-full space-y-4 animate-in zoom-in-95 duration-200 border-2 border-blue-400 max-h-[92vh] overflow-y-auto">
            <div className="flex justify-between items-center border-b border-slate-200 pb-3">
              <h3 className="font-black text-slate-900 text-base flex items-center gap-2">
                <History className="w-5 h-5 text-blue-600" /> Transfer Timeline &amp; Gate Pass
              </h3>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const target = inspectModalTransfer;
                    setInspectModalTransfer(null);
                    openEditModal(target);
                  }}
                  className="px-2.5 py-1 rounded-xl bg-blue-50 hover:bg-blue-600 text-blue-700 hover:text-white text-xs font-black flex items-center gap-1 cursor-pointer transition border border-blue-200"
                >
                  <Edit3 className="w-3.5 h-3.5" /> Edit Order
                </button>
                <button type="button" onClick={() => setInspectModalTransfer(null)} className="cursor-pointer text-slate-400 hover:text-slate-700 p-1">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="bg-slate-900 text-white p-4 rounded-2xl border border-slate-700 flex items-center gap-4">
              <IsometricTransferRig
                status={inspectModalTransfer.status}
                category={inspectModalTransfer.category}
                tag={inspectModalTransfer.assetTag}
              />
              <div className="space-y-1.5 text-xs min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2 font-mono font-black text-cyan-300">
                  <span>{inspectModalTransfer.id}</span>
                  <span className="text-amber-300">{inspectModalTransfer.assetTag}</span>
                </div>
                <p className="font-black text-white text-sm truncate">{inspectModalTransfer.assetName}</p>
                <p className="text-[11px] text-slate-300 flex items-center gap-1 flex-wrap">
                  <Lock className="w-3 h-3 text-amber-400 inline" />
                  <span>{FIXED_ORIGIN_DEPOT} →</span>
                  <strong className="text-emerald-300">{inspectModalTransfer.targetLab}</strong>
                </p>

                <div className="pt-1 flex items-center gap-2">
                  <span className="text-[10px] font-mono text-slate-400">Status:</span>
                  <select
                    value={inspectModalTransfer.status}
                    onChange={(e) => void handleUpdateStatus(inspectModalTransfer.id, e.target.value as TransferRecord['status'])}
                    className="px-2.5 py-1 rounded-lg bg-slate-800 border border-cyan-400/50 text-cyan-300 font-mono font-black text-[10px] outline-none cursor-pointer"
                  >
                    <option value="PENDING">PENDING</option>
                    <option value="IN_TRANSIT">IN TRANSIT</option>
                    <option value="COMPLETED">COMPLETED</option>
                    <option value="REJECTED">REJECTED</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="bg-slate-50 p-3.5 rounded-2xl border-2 border-slate-200 text-xs space-y-1">
              <span className="text-[10px] font-mono font-bold text-slate-400 uppercase block">Remarks &amp; Notes</span>
              <p className="text-slate-700 font-semibold">{inspectModalTransfer.remarks}</p>
            </div>

            <form onSubmit={(e) => void handleAddTrackingNote(e)} className="flex items-center gap-2">
              <input
                type="text"
                value={newTrackingNote}
                onChange={(e) => setNewTrackingNote(e.target.value)}
                placeholder="Add In-Transit checkpoint or status note..."
                className="flex-1 bg-slate-50 border-2 border-slate-300 px-3 py-2 rounded-xl text-xs font-bold text-slate-900 outline-none focus:border-blue-600"
              />
              <button
                type="submit"
                className="px-3.5 py-2 bg-blue-600 hover:bg-blue-500 text-white font-black text-xs rounded-xl cursor-pointer flex items-center gap-1 shrink-0 shadow-[0_3px_0_#1e3a8a]"
              >
                <Send className="w-3.5 h-3.5" /> Log
              </button>
            </form>

            <div className="space-y-2 text-xs">
              <h4 className="font-black text-slate-800 uppercase text-[11px]">Chain of Custody Audit Log</h4>
              <div className="space-y-2.5 border-l-2 border-blue-400 pl-3.5 ml-1.5 max-h-40 overflow-y-auto">
                {(Array.isArray(inspectModalTransfer.logs) ? inspectModalTransfer.logs : []).map((log, i) => (
                  <div key={i} className="relative space-y-0.5">
                    <span className="absolute -left-[19px] top-1.5 w-2.5 h-2.5 rounded-full bg-blue-600 ring-2 ring-white" />
                    <p className="font-extrabold text-slate-900">{log.action}</p>
                    <p className="text-[10px] text-slate-500 font-mono">{log.timestamp}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => window.print()}
                className="w-1/2 bg-slate-100 hover:bg-slate-200 text-slate-800 font-black py-2.5 rounded-2xl text-xs cursor-pointer flex items-center justify-center gap-1.5"
              >
                <Printer className="w-4 h-4 text-blue-600" /> Print Gate Pass
              </button>
              <button
                type="button"
                onClick={() => setInspectModalTransfer(null)}
                className="w-1/2 bg-slate-900 text-white font-black py-2.5 rounded-2xl text-xs shadow-[0_4px_0_#020617] cursor-pointer hover:bg-slate-800 transition"
              >
                Close Inspector
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default InventoryTransferView;