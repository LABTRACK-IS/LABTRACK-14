import apiClient from '@/lib/api-client';
import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import {
  Tv, Power, Plus, X, Laptop, AlertTriangle, ShieldAlert,
  Radio, Wrench, Zap, Trash2, Download, RefreshCw,
  Clock
} from 'lucide-react';

export interface SessionsManagementViewProps {
  campusName?: string;
  onTriggerNotification?: (msg: string) => void;
}

export interface IssueServiceDeskViewProps {
  campusName?: string;
  onTriggerNotification?: (msg: string) => void;
}

export interface ActiveSessionRecord {
  sessionId: string;
  workstationId?: string;
  laboratoryId?: string;
  userId: string;
  userName: string;
  userRole: string;
  department: string;
  pcId: string;
  labName: string;
  ipAddress: string;
  macAddress: string;
  startTime: string;
  durationMinutes: number;
  bandwidthMb: number;
  cpuUsage: number;
  ramUsage: number;
  status: 'RUNNING' | 'LOCKED' | 'FLAGGED';
}

export interface ServiceTicket {
  id: string;
  ticketNo?: string;
  workstationId?: string;
  laboratoryId?: string;
  lab: string;
  workstation: string;
  reportedBy: string;
  reporterType: 'FACULTY' | 'STUDENT';
  category: 'HARDWARE' | 'SOFTWARE' | 'NETWORK' | 'POWER' | 'PERIPHERAL';
  description: string;
  priority: 'CRITICAL' | 'URGENT' | 'HIGH' | 'MEDIUM' | 'LOW';
  detectedReason?: string;
  status: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED';
  inventoryStatus?: string;
  inInventory?: boolean;
  estimatedCost?: number;
  createdDate: string;
  slaDeadline: string;
  resolutionTime?: string;
  attachmentUrl?: string | null;
  comments?: { id: string; author: string; text: string; time: string }[];
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMPTY_GUID = '00000000-0000-0000-0000-000000000000';
const REALTIME_CHANNEL_NAME = 'labtrack_realtime_bus';
const SERVICE_DESK_SHARED_KEY = 'labtrack_service_tickets_v4';
const TICKET_PHOTOS_CACHE_KEY = 'labtrack_ticket_photos_v1';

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
  'general technical issue'
]);

const INSTRUCTOR_PORTAL_CATEGORIES = new Set([
  'hardware issue',
  'software / os',
  'network / connectivity',
  'peripheral / cable',
  'facility / power'
]);

const isValidGuid = (val: unknown): boolean => {
  const s = String(val || '').trim().toLowerCase();
  return Boolean(s && UUID_REGEX.test(s) && s !== EMPTY_GUID);
};

const isCriticalOrUrgent = (priority?: string): boolean => {
  const p = String(priority || '').trim().toUpperCase();
  return p === 'CRITICAL' || p === 'URGENT';
};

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

const getBackendOrigin = (): string => {
  const rawBase = String(apiClient.defaults.baseURL || '').trim();
  if (/^https?:\/\//i.test(rawBase)) {
    try {
      return new URL(rawBase).origin;
    } catch {
      return rawBase.replace(/\/api(\/v\d+)?\/?$/i, '').replace(/\/$/, '');
    }
  }
  return '';
};

const normalizeDescKey = (raw?: unknown): string =>
  String(raw || '')
    .replace(/^\[(?:PC|WS)-?\d+\]\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

const normalizePhotoEvidence = (raw: unknown): string | null => {
  if (!raw) return null;
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      const normalized = normalizePhotoEvidence(entry);
      if (normalized) return normalized;
    }
    return null;
  }
  if (typeof raw === 'object') {
    const obj = raw as Record<string, any>;
    return normalizePhotoEvidence(
      obj.url ||
        obj.fileUrl ||
        obj.filePath ||
        obj.path ||
        obj.attachmentUrl ||
        obj.attachmentPath ||
        obj.photoUrl ||
        obj.photoPath ||
        obj.imageUrl ||
        obj.imagePath ||
        obj.dataUrl ||
        obj.photoData ||
        obj.photoDataUrl ||
        obj.base64 ||
        obj.content ||
        obj.data ||
        null
    );
  }
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (lower === 'null' || lower === 'undefined' || lower === 'false' || lower === 'none' || lower === 'n/a') {
    return null;
  }
  if ((trimmed.startsWith('[') && trimmed.endsWith(']')) || (trimmed.startsWith('{') && trimmed.endsWith('}'))) {
    try {
      return normalizePhotoEvidence(JSON.parse(trimmed));
    } catch {}
  }
  if (trimmed.startsWith('data:image/') || trimmed.startsWith('blob:') || /^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  const embeddedDataUri = trimmed.match(/data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=\s]+/);
  if (embeddedDataUri) {
    return embeddedDataUri[0].replace(/\s+/g, '');
  }
  const compact = trimmed.replace(/\s+/g, '');
  if (compact.length > 60 && /^(\/9j\/|iVBORw0KGgo|R0lGOD|UklGR|Qk|PHN2Zw)/.test(compact)) {
    const mime = compact.startsWith('iVBOR')
      ? 'image/png'
      : compact.startsWith('R0lGOD')
      ? 'image/gif'
      : compact.startsWith('UklGR')
      ? 'image/webp'
      : compact.startsWith('PHN2Zw')
      ? 'image/svg+xml'
      : 'image/jpeg';
    return `data:${mime};base64,${compact}`;
  }
  if (
    trimmed.startsWith('/') ||
    /\.(png|jpe?g|gif|webp|bmp|svg)(\?.*)?$/i.test(trimmed) ||
    /(^|\/)(uploads|attachments|photos|images|media|files)\//i.test(trimmed)
  ) {
    const origin = getBackendOrigin();
    const cleanPath = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
    return origin ? `${origin}${cleanPath}` : cleanPath;
  }
  return null;
};

const extractPhotoFromRecord = (item: any): string | null => {
  if (!item || typeof item !== 'object') return null;
  const candidates = [
    item.attachmentUrl,
    item.AttachmentUrl,
    item.attachmentPath,
    item.AttachmentPath,
    item.attachmentData,
    item.AttachmentData,
    item.attachment,
    item.Attachment,
    item.photoData,
    item.PhotoData,
    item.photoDataUrl,
    item.PhotoDataUrl,
    item.photoUrl,
    item.PhotoUrl,
    item.photoPath,
    item.PhotoPath,
    item.photo,
    item.Photo,
    item.photoPreview,
    item.PhotoPreview,
    item.photoBase64,
    item.PhotoBase64,
    item.imageUrl,
    item.ImageUrl,
    item.imagePath,
    item.ImagePath,
    item.imageData,
    item.ImageData,
    item.imageBase64,
    item.ImageBase64,
    item.image,
    item.Image,
    item.pictureUrl,
    item.PictureUrl,
    item.picture,
    item.Picture,
    item.evidencePhoto,
    item.EvidencePhoto,
    item.evidenceUrl,
    item.EvidenceUrl,
    item.evidenceImage,
    item.EvidenceImage,
    item.screenshotUrl,
    item.ScreenshotUrl,
    item.screenshot,
    item.Screenshot,
    item.mediaUrl,
    item.MediaUrl,
    item.fileUrl,
    item.FileUrl,
    item.filePath,
    item.FilePath,
    item.attachments,
    item.Attachments,
    item.photos,
    item.Photos,
    item.images,
    item.Images,
    item.files,
    item.Files
  ];
  for (const c of candidates) {
    const normalized = normalizePhotoEvidence(c);
    if (normalized) return normalized;
  }

  // Fallback scan: catch any custom field on the record carrying a data:image/ URI or image URL
  for (const [key, val] of Object.entries(item)) {
    if (typeof val !== 'string' || !val) continue;
    if (val.includes('data:image/')) {
      const normalized = normalizePhotoEvidence(val);
      if (normalized) return normalized;
    }
    const keyLower = key.toLowerCase();
    if (
      (keyLower.includes('photo') ||
        keyLower.includes('image') ||
        keyLower.includes('attach') ||
        keyLower.includes('evidence') ||
        keyLower.includes('pic') ||
        keyLower.includes('screen')) &&
      val.length > 4
    ) {
      const normalized = normalizePhotoEvidence(val);
      if (normalized) return normalized;
    }
  }
  return null;
};

const persistTicketPhotoCache = (idKey: string, descKey: string, wsKey: string, photo: string, ticketNoKey = '') => {
  try {
    const raw = JSON.parse(localStorage.getItem(TICKET_PHOTOS_CACHE_KEY) || '{}');
    const cache = raw && typeof raw === 'object' ? raw : {};
    if (idKey) cache[idKey] = photo;
    if (ticketNoKey) cache[ticketNoKey] = photo;
    if (descKey.length >= 4) {
      cache[descKey] = photo;
      if (wsKey) cache[`${wsKey}|${descKey}`] = photo;
    }
    const entries = Object.entries(cache);
    const trimmedCache = entries.length > 60 ? Object.fromEntries(entries.slice(-60)) : cache;
    localStorage.setItem(TICKET_PHOTOS_CACHE_KEY, JSON.stringify(trimmedCache));
  } catch {}
};

// Exact 1:1 Student ID -> Ticket ID alignment with StudentPortalPage.tsx (STU-XXXXXX <-> TK-XXXXXX)
const computeAlignedStudentCodes = (wsCode?: string): { stuId: string; tkNo: string } | null => {
  const m = String(wsCode || '').toUpperCase().match(/\d+/);
  if (!m) return null;
  const pcNum = parseInt(m[0], 10);
  if (!Number.isFinite(pcNum) || pcNum <= 0) return null;
  let hash = pcNum * 2654435761;
  hash = hash >>> 0;
  const idNum = 100000 + (hash % 900000);
  return { stuId: `STU-${idNum}`, tkNo: `TK-${idNum}` };
};

// ============================================================================
// REAL-TIME AUTOMATIC SEVERITY & CATEGORY DETECTION ENGINE (STUDENT & FACULTY)
// Detects CRITICAL, URGENT, HIGH, MEDIUM, and LOW from English & Taglish reports
// ============================================================================
interface FaultClassification {
  priority: ServiceTicket['priority'];
  category: ServiceTicket['category'];
  matched: boolean;
  reason: string;
}

const SEVERITY_RULES: Array<{
  priority: ServiceTicket['priority'];
  defaultCategory: ServiceTicket['category'];
  label: string;
  patterns: RegExp[];
}> = [
  {
    priority: 'CRITICAL',
    defaultCategory: 'POWER',
    label: 'Electrical / Safety Hazard',
    patterns: [
      /\b(smoke|smoky|smoking|umuusok|usok)\b/i,
      /\b(fire|burning|burnt|apoy|sunog|nasunog|amoy\s*sunog)\b/i,
      /\b(spark|sparking|kumikislap|short\s*circuit|exploded|sumabog|melted|natunaw)\b/i,
      /\b(electric\s*shock|grounded|nakakakuryente|kuryente|power\s*surge)\b/i,
      /\b(water\s*spill|liquid\s*damage|nabasa|natapunan)\b/i
    ]
  },
  {
    priority: 'CRITICAL',
    defaultCategory: 'HARDWARE',
    label: 'Dead PC / Core Hardware Failure',
    patterns: [
      /\b(no\s*power|walang\s*power|dead\s*pc|patay\s*(ang\s*)?pc|totally\s*dead)\b/i,
      /\b(won'?t\s*turn\s*on|will\s*not\s*turn\s*on|cannot\s*turn\s*on|ayaw\s*bumukas|ayaw\s*mag[\s-]*on|hindi\s*(nag[\s-]*on|bumubukas))\b/i,
      /\b(motherboard|mobo|psu|power\s*supply|cpu\s*(dead|fried|broken)|gpu\s*(dead|fried|broken)|video\s*card\s*dead)\b/i,
      /\b(no\s*display|walang\s*display|black\s*screen|blank\s*screen|cracked\s*screen|basag(\s*ang\s*screen|\s*monitor)?|broken\s*monitor|dead\s*monitor)\b/i,
      /\b(bsod|blue\s*screen|boot\s*loop|kernel\s*panic)\b/i,
      /\b(server\s*down|core\s*switch\s*(down|dead)|ransomware|virus\s*outbreak|security\s*breach|data\s*loss)\b/i
    ]
  },
  {
    priority: 'URGENT',
    defaultCategory: 'HARDWARE',
    label: 'Overheating / Storage / Boot Failure',
    patterns: [
      /\b(overheat|overheating|sobrang\s*init|napakainit|thermal\s*shutdown)\b/i,
      /\b(auto\s*shutdown|shuts?\s*down\s*randomly|namamatay\s*(mag[\s-]*isa|kusa)|keeps?\s*shutting\s*down)\b/i,
      /\b(won'?t\s*boot|cannot\s*boot|no\s*bootable|boot\s*failure|os\s*corrupt|corrupted\s*(os|windows|drive))\b/i,
      /\b(hard\s*drive|hdd\s*(fail|error|dead)|ssd\s*(fail|error|dead)|disk\s*error|ram\s*(error|fail|dead)|beep\s*code|beeping)\b/i,
      /\b(freezing|frozen|nagha[\s-]*hang|system\s*hang|keeps?\s*crashing|fatal\s*error)\b/i
    ]
  },
  {
    priority: 'URGENT',
    defaultCategory: 'NETWORK',
    label: 'Network Outage / Class Disruption',
    patterns: [
      /\b(no\s*internet|walang\s*internet|network\s*down|lan\s*down|wifi\s*down|ethernet\s*(dead|down|not\s*working)|walang\s*connection)\b/i,
      /\b(cannot\s*login|can'?t\s*login|ayaw\s*mag[\s-]*login|account\s*locked|qr\s*(scanner\s*)?(broken|not\s*working))\b/i,
      /\b(projector\s*(dead|broken|not\s*working|no\s*signal)|no\s*signal|exam\s*blocked|urgent)\b/i
    ]
  },
  {
    priority: 'HIGH',
    defaultCategory: 'SOFTWARE',
    label: 'Major Functional / Port / App Failure',
    patterns: [
      /\b(usb\s*port|port\s*(broken|dead|not\s*working)|hdmi|vga\s*(port|cable))\b/i,
      /\b(flicker|flickering|screen\s*glitch|display\s*artifact|restarting|random\s*restart)\b/i,
      /\b(missing\s*driver|driver\s*error|compiler\s*error|ide\s*(error|crash|won'?t\s*open)|visual\s*studio|database\s*error)\b/i,
      /\b(no\s*sound|walang\s*tunog|audio\s*dead|speaker\s*broken|loud\s*fan|maingay\s*(ang\s*)?fan)\b/i
    ]
  },
  {
    priority: 'MEDIUM',
    defaultCategory: 'PERIPHERAL',
    label: 'Peripheral / Standard Software Issue',
    patterns: [
      /\b(mouse|keyboard|keycap|stuck\s*key|double\s*click|scroll\s*wheel|headset|earphone|webcam|camera|mic|microphone)\b/i,
      /\b(slow|mabagal|lag|lagging|sluggish|browser|chrome|edge|firefox|update|software\s*bug|minor\s*glitch)\b/i,
      /\b(printer|paper\s*jam|ink|toner|resolution|settings|wallpaper|mousepad|install\s*app)\b/i
    ]
  },
  {
    priority: 'LOW',
    defaultCategory: 'PERIPHERAL',
    label: 'Housekeeping / Minor Request',
    patterns: [
      /\b(dust|dusty|maalikabok|dirty|madumi|clean|linis|chair|upuan|table|desk)\b/i,
      /\b(label|sticker|cosmetic|scratch|cable\s*management|loose\s*cable|minor\s*request)\b/i
    ]
  }
];

const detectCategoryFromText = (
  text: string,
  fallback: ServiceTicket['category']
): ServiceTicket['category'] => {
  const lower = text.toLowerCase();
  if (/\b(power|psu|outlet|avr|ups|spark|smoke|umuusok|sunog|grounded|kuryente|no\s*power|walang\s*power|won'?t\s*turn\s*on|ayaw\s*bumukas|ayaw\s*mag[\s-]*on)\b/i.test(lower)) {
    return 'POWER';
  }
  if (/\b(internet|wifi|lan|ethernet|network|switch|router|ip\s*address|walang\s*connection|disconnected)\b/i.test(lower)) {
    return 'NETWORK';
  }
  if (/\b(mouse|keyboard|headset|earphone|webcam|printer|speaker|microphone|monitor\s*stand|mousepad)\b/i.test(lower)) {
    return 'PERIPHERAL';
  }
  if (/\b(software|app|browser|chrome|ide|visual\s*studio|compiler|windows|os|driver|login|virus|ransomware|malware|update|install)\b/i.test(lower)) {
    return 'SOFTWARE';
  }
  if (/\b(motherboard|ram|ssd|hdd|hard\s*drive|cpu|gpu|fan|overheat|screen|monitor|display|bsod|blue\s*screen|usb\s*port|hdmi|vga)\b/i.test(lower)) {
    return 'HARDWARE';
  }
  return fallback;
};

const classifyFaultReport = (
  description: string,
  categoryHint?: string,
  rawPriorityHint?: string
): FaultClassification => {
  const cleanText = String(description || '').trim();
  const validCats: ServiceTicket['category'][] = ['HARDWARE', 'SOFTWARE', 'NETWORK', 'POWER', 'PERIPHERAL'];
  const normalizedHintCat = String(categoryHint || '').trim().toUpperCase() as ServiceTicket['category'];
  const baseCategory: ServiceTicket['category'] = validCats.includes(normalizedHintCat) ? normalizedHintCat : 'HARDWARE';

  const validPrios: ServiceTicket['priority'][] = ['CRITICAL', 'URGENT', 'HIGH', 'MEDIUM', 'LOW'];
  const normalizedRawPrio = String(rawPriorityHint || '').trim().toUpperCase() as ServiceTicket['priority'];
  const fallbackPriority: ServiceTicket['priority'] = validPrios.includes(normalizedRawPrio)
    ? normalizedRawPrio
    : 'MEDIUM';

  if (cleanText) {
    for (const rule of SEVERITY_RULES) {
      for (const regex of rule.patterns) {
        const match = cleanText.match(regex);
        if (match) {
          const detectedCat = detectCategoryFromText(cleanText, rule.defaultCategory);
          return {
            priority: rule.priority,
            category: detectedCat,
            matched: true,
            reason: `Auto-Detected ${rule.priority} (${rule.label} — "${match[0]}")`
          };
        }
      }
    }
  }

  const detectedCat = detectCategoryFromText(cleanText, baseCategory);
  if (detectedCat === 'POWER' && fallbackPriority === 'MEDIUM' && cleanText.length > 0) {
    return {
      priority: 'CRITICAL',
      category: 'POWER',
      matched: true,
      reason: 'Auto-Detected CRITICAL (Power Category Fault)'
    };
  }

  return {
    priority: fallbackPriority,
    category: detectedCat,
    matched: false,
    reason: `Standard Classification (${fallbackPriority})`
  };
};

// Faculty / Instructor priority rule + real-time auto-detection:
// - Faculty HIGH, URGENT, CRITICAL -> automatically CRITICAL / URGENT (routed to Usage Analytics & Inventory)
// - Faculty LOW & MEDIUM -> stay LOW / MEDIUM (NOT critical), UNLESS auto-detect finds an actual CRITICAL or URGENT fault
// - Student reports -> full auto-detection (preserving CRITICAL/URGENT if already set)
const resolveRoleAwarePriority = (
  role: 'FACULTY' | 'STUDENT',
  validRawPrio: ServiceTicket['priority'],
  classified: FaultClassification
): { priority: ServiceTicket['priority']; reason: string } => {
  if (role === 'FACULTY') {
    if (validRawPrio === 'CRITICAL' || validRawPrio === 'URGENT' || validRawPrio === 'HIGH') {
      if (classified.matched && classified.priority === 'CRITICAL') {
        return { priority: 'CRITICAL', reason: classified.reason };
      }
      if (validRawPrio === 'CRITICAL') {
        return {
          priority: 'CRITICAL',
          reason: classified.matched && isCriticalOrUrgent(classified.priority)
            ? classified.reason
            : 'Faculty Critical / Urgent Report'
        };
      }
      if (validRawPrio === 'HIGH') {
        return {
          priority: 'URGENT',
          reason:
            classified.matched && isCriticalOrUrgent(classified.priority)
              ? classified.reason
              : 'Auto-Escalated URGENT (Faculty High Priority Report)'
        };
      }
      return {
        priority: 'URGENT',
        reason: classified.matched && isCriticalOrUrgent(classified.priority)
          ? classified.reason
          : 'Faculty Urgent Report'
      };
    }

    // Faculty LOW or MEDIUM -> NOT critical unless auto-detect detects an actual CRITICAL / URGENT fault
    if (classified.matched && isCriticalOrUrgent(classified.priority)) {
      return { priority: classified.priority, reason: classified.reason };
    }
    return {
      priority: validRawPrio,
      reason: `Faculty ${validRawPrio} Priority (Non-Critical)`
    };
  }

  // Student reports: full auto-detection, never downgrading already CRITICAL/URGENT
  if (classified.matched) {
    if (isCriticalOrUrgent(validRawPrio) && !isCriticalOrUrgent(classified.priority)) {
      return { priority: validRawPrio, reason: `Preserved ${validRawPrio} Priority` };
    }
    return { priority: classified.priority, reason: classified.reason };
  }
  return { priority: validRawPrio, reason: classified.reason };
};

// Unified PC tag normalizer identical to AnalyticsReportsView & InventoryTransferView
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

const mapInventoryStatusToTicketStatus = (invSt?: string): ServiceTicket['status'] => {
  const u = String(invSt || '').trim().toUpperCase();
  if (u === 'COMPLETED' || u === 'RESOLVED') return 'RESOLVED';
  if (u === 'IN_TRANSIT' || u === 'IN_PROGRESS') return 'IN_PROGRESS';
  if (u === 'REJECTED' || u === 'CLOSED') return 'CLOSED';
  return 'OPEN';
};

const mapTicketStatusToBackendPayload = (status: ServiceTicket['status']): string => {
  if (status === 'IN_PROGRESS') return 'InProgress';
  if (status === 'RESOLVED') return 'Resolved';
  if (status === 'CLOSED') return 'Closed';
  return 'Open';
};

const mapBackendTicketStatus = (s: string): ServiceTicket['status'] => {
  const u = String(s || '').trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (u === 'IN_PROGRESS' || u === 'INPROGRESS' || u === 'IN_TRANSIT' || u === 'UNDER_REVIEW' || u === 'UNDERREVIEW') {
    return 'IN_PROGRESS';
  }
  if (u === 'CLOSED' || u === 'REJECTED' || u === 'CANCELLED') return 'CLOSED';
  if (u === 'RESOLVED' || u === 'COMPLETED') return 'RESOLVED';
  return 'OPEN';
};

const formatStatusLabel = (raw?: string): string =>
  String(raw || '')
    .trim()
    .replace(/_/g, ' ')
    .toUpperCase();

const broadcastRealtime = (type: string, payload?: any) => {
  const message = { type, ...(payload || {}), payload, ts: Date.now() };
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(REALTIME_CHANNEL_NAME);
      ch.postMessage(message);
      ch.close();
    }
  } catch {}
  window.dispatchEvent(new CustomEvent('labtrack:realtime-sync', { detail: message }));
};

interface DbUserInfo {
  name: string;
  role: string;
}

interface ReporterHint {
  role: 'FACULTY' | 'STUDENT';
  name?: string;
  ticketNo?: string;
  attachmentUrl?: string | null;
}

const cleanReporterNameText = (raw: string): string =>
  String(raw || '')
    .replace(/\(\s*(faculty|instructor|student)\s*\)/gi, '')
    .replace(/\[\s*(faculty|instructor|student)\s*\]/gi, '')
    .replace(/faculty\s*instructor\s*\/\s*/gi, '')
    .replace(/\/?\s*student\s*$/gi, '')
    .trim();

const readKnownReporterHints = (): {
  facultyIds: Set<string>;
  infoById: Map<string, ReporterHint>;
  infoByDesc: Map<string, ReporterHint>;
  photoById: Map<string, string>;
  photoByDesc: Map<string, string>;
} => {
  const facultyIds = new Set<string>();
  const infoById = new Map<string, ReporterHint>();
  const infoByDesc = new Map<string, ReporterHint>();
  const photoById = new Map<string, string>();
  const photoByDesc = new Map<string, string>();

  const registerPhoto = (idKey: string, descKey: string, wsKey: string, photo: string | null, ticketNoKey = '') => {
    if (!photo) return;
    if (idKey) photoById.set(idKey, photo);
    if (ticketNoKey) photoById.set(ticketNoKey, photo);
    if (descKey.length >= 4) {
      photoByDesc.set(descKey, photo);
      if (wsKey) photoByDesc.set(`${wsKey}|${descKey}`, photo);
      if (descKey.length >= 16) {
        const prefix = descKey.slice(0, 24);
        if (!photoByDesc.has(prefix)) photoByDesc.set(prefix, photo);
        if (wsKey && !photoByDesc.has(`${wsKey}|${prefix}`)) photoByDesc.set(`${wsKey}|${prefix}`, photo);
      }
    }
  };

  try {
    const myIds = JSON.parse(localStorage.getItem('labtrack_instructor_my_ticket_ids_v1') || '[]');
    if (Array.isArray(myIds)) {
      myIds.forEach((id: any) => {
        const k = String(id || '').trim().toLowerCase();
        if (k) {
          facultyIds.add(k);
          infoById.set(k, { role: 'FACULTY' });
        }
      });
    }
  } catch {}

  try {
    const reqs = JSON.parse(localStorage.getItem('labtrack_real_instructor_requests_v1') || '[]');
    if (Array.isArray(reqs)) {
      reqs.forEach((r: any) => {
        const k = String(r?.id || '').trim().toLowerCase();
        const tk = String(r?.ticketNo || r?.ticketNumber || '').trim().toLowerCase();
        const descKey = normalizeDescKey(r?.description);
        const wsKey = canonicalPcTag(r?.workstation || r?.workstationCode || '');
        const photo = extractPhotoFromRecord(r);
        registerPhoto(k, descKey, wsKey, photo, tk);

        const hint: ReporterHint = {
          role: 'FACULTY',
          name: cleanReporterNameText(String(r?.reportedBy || '')) || undefined,
          ticketNo: r?.ticketNo ? String(r.ticketNo).trim().toUpperCase() : undefined,
          attachmentUrl: photo
        };
        if (k) {
          facultyIds.add(k);
          infoById.set(k, hint);
        }
        if (descKey.length >= 6) infoByDesc.set(descKey, hint);
      });
    }
  } catch {}

  try {
    const desk = JSON.parse(localStorage.getItem(SERVICE_DESK_SHARED_KEY) || '[]');
    if (Array.isArray(desk)) {
      desk.forEach((d: any) => {
        const k = String(d?.id || '').trim().toLowerCase();
        const tk = String(d?.ticketNo || d?.ticketNumber || '').trim().toLowerCase();
        const descKey = normalizeDescKey(d?.description);
        const wsKey = canonicalPcTag(d?.workstation || d?.workstationCode || '');
        const photo = extractPhotoFromRecord(d);
        registerPhoto(k, descKey, wsKey, photo, tk);

        const rt = String(d?.reporterType || d?.reporterRole || d?.role || '').toUpperCase();
        let role: 'FACULTY' | 'STUDENT' | null = null;
        if (rt.includes('STUDENT')) role = 'STUDENT';
        else if (rt.includes('FACULT') || rt.includes('INSTRUCT')) role = 'FACULTY';
        if (!role) return;

        const hint: ReporterHint = {
          role,
          name: cleanReporterNameText(String(d?.reportedBy || d?.reportedByName || '')) || undefined,
          ticketNo: d?.ticketNo ? String(d.ticketNo).trim().toUpperCase() : undefined,
          attachmentUrl: photo
        };
        if (k) {
          if (role === 'FACULTY') facultyIds.add(k);
          else facultyIds.delete(k);
          infoById.set(k, hint);
        }
        if (descKey.length >= 6) infoByDesc.set(descKey, hint);
      });
    }
  } catch {}

  // Dynamically scan all localStorage caches that may hold uploaded Student / Instructor report photos
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const lsKey = localStorage.key(i);
      if (!lsKey) continue;
      const lsLower = lsKey.toLowerCase();
      if (
        lsLower === SERVICE_DESK_SHARED_KEY ||
        lsLower === 'labtrack_real_instructor_requests_v1' ||
        lsLower.includes('token') ||
        lsLower.includes('auth') ||
        lsLower.includes('budget') ||
        lsLower.includes('crit_override')
      ) {
        continue;
      }
      const rawVal = localStorage.getItem(lsKey);
      if (!rawVal || rawVal.length < 10) continue;
      if (
        !rawVal.includes('data:image/') &&
        !rawVal.includes('attachment') &&
        !rawVal.includes('photo') &&
        !rawVal.includes('image') &&
        !rawVal.includes('uploads/')
      ) {
        continue;
      }
      try {
        const parsed = JSON.parse(rawVal);
        if (Array.isArray(parsed)) {
          parsed.forEach((r: any) => {
            if (!r || typeof r !== 'object') return;
            const photo = extractPhotoFromRecord(r);
            if (!photo) return;
            const k = String(r.id || r.ticketId || r.reportId || '').trim().toLowerCase();
            const tk = String(r.ticketNo || r.ticketNumber || r.code || '').trim().toLowerCase();
            const descKey = normalizeDescKey(r.description || r.issue || r.details || r.title);
            const wsKey = canonicalPcTag(
              r.workstation || r.workstationCode || r.workstationNumber || r.pcNumber || r.pcId || r.station || ''
            );
            registerPhoto(k, descKey, wsKey, photo, tk);
          });
        } else if (parsed && typeof parsed === 'object') {
          Object.entries(parsed).forEach(([k, val]) => {
            const photo = normalizePhotoEvidence(val) || extractPhotoFromRecord(val);
            if (!photo) return;
            const lowerKey = String(k || '').trim().toLowerCase();
            if (!lowerKey) return;
            if (UUID_REGEX.test(lowerKey) || lowerKey.startsWith('tick-') || lowerKey.startsWith('tk-')) {
              photoById.set(lowerKey, photo);
            } else {
              photoByDesc.set(normalizeDescKey(lowerKey), photo);
            }
          });
        }
      } catch {}
    }
  } catch {}

  return { facultyIds, infoById, infoByDesc, photoById, photoByDesc };
};

// ============================================================================
// STRICT & ACCURATE STUDENT vs. FACULTY REPORTER RESOLVER
// ============================================================================
const resolveReporterFromRecord = (
  item: any,
  userById: Map<string, DbUserInfo>,
  userByEmail: Map<string, DbUserInfo>,
  userByName: Map<string, DbUserInfo>,
  liveReporterMap: Map<string, ReporterHint>,
  hints: {
    facultyIds: Set<string>;
    infoById: Map<string, ReporterHint>;
    infoByDesc: Map<string, ReporterHint>;
  }
): { cleanName: string; role: 'FACULTY' | 'STUDENT'; hintTicketNo?: string } => {
  const tid = String(item?.id || '').trim().toLowerCase();
  const descKey = normalizeDescKey(item?.description);
  const titleLower = String(item?.title || '').trim().toLowerCase();
  const catLower = String(item?.category || '').trim().toLowerCase();

  const nestedUser = item?.reportedByUser || item?.reporter || item?.user || item?.createdByUser || null;
  const uid = String(
    item?.reportedByUserId ||
      item?.reporterId ||
      item?.userId ||
      item?.createdByUserId ||
      nestedUser?.id ||
      ''
  )
    .trim()
    .toLowerCase();
  const email = String(
    item?.reportedByEmail ||
      item?.reporterEmail ||
      item?.email ||
      nestedUser?.email ||
      ''
  )
    .trim()
    .toLowerCase();

  const dbUserByIdOrEmail =
    (isValidGuid(uid) ? userById.get(uid) : undefined) ||
    (email ? userByEmail.get(email) : undefined);

  const liveHint = tid ? liveReporterMap.get(tid) : undefined;
  const cachedById = tid ? hints.infoById.get(tid) : undefined;
  const cachedByDesc = !cachedById && descKey.length >= 6 ? hints.infoByDesc.get(descKey) : undefined;
  const bestHint = liveHint || cachedById || cachedByDesc;

  const facultyNameStr = String(item?.facultyName || item?.instructorName || '').trim();
  const studentNameStr = String(item?.studentName || '').trim();
  const studentIdStr = String(item?.studentId || item?.studentNumber || item?.reportedById || '').trim();
  const hasRealStudentId = Boolean(
    studentIdStr &&
      studentIdStr !== EMPTY_GUID &&
      !UUID_REGEX.test(studentIdStr) &&
      /^STU[-_ ]?/i.test(studentIdStr)
  );

  const rawName = String(
    item?.reportedByName ||
      item?.reporterName ||
      item?.reportedBy ||
      item?.submittedBy ||
      facultyNameStr ||
      studentNameStr ||
      nestedUser?.fullName ||
      (nestedUser ? `${nestedUser.firstName || ''} ${nestedUser.lastName || ''}`.trim() : '') ||
      bestHint?.name ||
      ''
  ).trim();

  const strippedName = cleanReporterNameText(rawName);
  const dbUserByName =
    !dbUserByIdOrEmail && strippedName ? userByName.get(strippedName.toLowerCase()) : undefined;
  const matchedDbUser = dbUserByIdOrEmail || dbUserByName;

  const explicitRoleStr = [
    item?.reporterType,
    item?.reporterRole,
    item?.reportedByRole,
    item?.submittedByRole,
    item?.actorRole,
    item?.userRole,
    item?.accountType,
    item?.role,
    item?.source,
    nestedUser?.role,
    Array.isArray(nestedUser?.roles) ? nestedUser.roles.join(' ') : ''
  ]
    .filter(Boolean)
    .join(' ')
    .toUpperCase();

  const isExplicitStudent =
    /\b(STUDENT|STUDENT_PORTAL)\b/.test(explicitRoleStr) ||
    Boolean(studentNameStr) ||
    hasRealStudentId;

  const isExplicitFaculty =
    item?.isFaculty === true ||
    Boolean(facultyNameStr) ||
    /\b(FACULTY|INSTRUCTOR|TEACHER|PROFESSOR|FACULTY_PORTAL)\b/.test(explicitRoleStr);

  // Strictly match real Faculty/Instructor accounts — NEVER treat ADMIN as FACULTY
  const dbRoleUpper = String(matchedDbUser?.role || '').toUpperCase();
  const isDbFaculty =
    /\b(FACULTY|INSTRUCTOR|TEACHER|PROFESSOR)\b/.test(dbRoleUpper) &&
    !/\bADMIN\b/.test(dbRoleUpper);
  const isDbStudent = /\bSTUDENT\b/.test(dbRoleUpper);

  const lowerRaw = rawName.toLowerCase();
  const hasStudentMarker =
    /\(\s*student\s*\)/i.test(rawName) ||
    /\[\s*student\s*\]/i.test(titleLower) ||
    (/\bstudent\b/i.test(lowerRaw) && !/\b(faculty|instructor)\b/i.test(lowerRaw)) ||
    /^stu[-_ ]?\w+/i.test(strippedName);

  const hasFacultyMarker =
    /\(\s*(faculty|instructor)\s*\)/i.test(rawName) ||
    /\[\s*(faculty|instructor)\s*\]/i.test(titleLower) ||
    (/\b(faculty|instructor|prof\.?|professor|teacher)\b/i.test(lowerRaw) &&
      !/\bstudent\b/i.test(lowerRaw));

  const isStudentPortalCategory =
    STUDENT_PORTAL_CATEGORIES.has(titleLower) || STUDENT_PORTAL_CATEGORIES.has(catLower);

  const isInstructorPortalCategory = INSTRUCTOR_PORTAL_CATEGORIES.has(catLower);

  let finalRole: 'FACULTY' | 'STUDENT' = 'STUDENT';

  if (bestHint) {
    finalRole = bestHint.role;
  } else if (isExplicitStudent && !isExplicitFaculty) {
    finalRole = 'STUDENT';
  } else if (isExplicitFaculty && !isExplicitStudent) {
    finalRole = 'FACULTY';
  } else if (hasStudentMarker) {
    finalRole = 'STUDENT';
  } else if (hasFacultyMarker) {
    finalRole = 'FACULTY';
  } else if (tid && hints.facultyIds.has(tid)) {
    finalRole = 'FACULTY';
  } else if (isStudentPortalCategory) {
    finalRole = 'STUDENT';
  } else if (isDbFaculty || isInstructorPortalCategory) {
    finalRole = 'FACULTY';
  } else if (isDbStudent) {
    finalRole = 'STUDENT';
  } else {
    finalRole = 'STUDENT';
  }

  const fallbackName = finalRole === 'FACULTY' ? 'Faculty Instructor' : 'Student Reporter';
  const dbDisplayName =
    finalRole === 'FACULTY' && isDbFaculty
      ? matchedDbUser?.name
      : finalRole === 'STUDENT' && isDbStudent
      ? matchedDbUser?.name
      : undefined;

  const cleanName =
    strippedName ||
    bestHint?.name ||
    dbDisplayName ||
    fallbackName;

  return {
    cleanName,
    role: finalRole,
    hintTicketNo: bestHint?.ticketNo
  };
};

export const SessionsManagementView: React.FC<SessionsManagementViewProps> = ({
  campusName = '',
  onTriggerNotification = () => {}
}) => {
  const activeCampus = campusName.trim();
  const notify = useCallback(
    (msg: string) => {
      if (onTriggerNotification) onTriggerNotification(msg);
    },
    [onTriggerNotification]
  );

  const [activeTab, setActiveTab] = useState<'SERVICE_DESK' | 'SESSIONS'>('SERVICE_DESK');
  const [liveClock, setLiveClock] = useState(new Date().toLocaleTimeString());

  // Service Desk Filters
  const [reporterRoleFilter, setReporterRoleFilter] = useState<'ALL' | 'FACULTY' | 'STUDENT'>('ALL');
  const [priorityFilter, setPriorityFilter] = useState<string>('ALL');
  const [ticketStatusFilter, setTicketStatusFilter] = useState<string>('ALL');

  // Sessions Filters
  const [sessionStatusFilter, setSessionStatusFilter] = useState<string>('ALL');

  // Modals
  const [isAddTicketModalOpen, setIsAddTicketModalOpen] = useState(false);
  const [selectedTicketDetails, setSelectedTicketDetails] = useState<ServiceTicket | null>(null);
  const [deletingTicketId, setDeletingTicketId] = useState<string | null>(null);
  const [newCommentText, setNewCommentText] = useState('');

  const [isNewSessionModalOpen, setIsNewSessionModalOpen] = useState(false);
  const [selectedSessionForTerminate, setSelectedSessionForTerminate] = useState<ActiveSessionRecord | null>(null);

  // 100% Real PostgreSQL Dynamic States
  const [isLoadingData, setIsLoadingData] = useState(false);
  const [laboratoryMap, setLaboratoryMap] = useState<Record<string, string>>({});
  const [workstationIdMap, setWorkstationIdMap] = useState<Record<string, string>>({});
  const [labOptions, setLabOptions] = useState<string[]>([]);
  const [workstationOptions, setWorkstationOptions] = useState<string[]>([]);
  const [sessions, setSessions] = useState<ActiveSessionRecord[]>([]);
  const [tickets, setTickets] = useState<ServiceTicket[]>([]);

  const syncedDbStatusRef = useRef<Record<string, string>>({});
  const syncedDbPriorityRef = useRef<Record<string, string>>({});
  const liveReporterMapRef = useRef(new Map<string, ReporterHint>());
  const livePhotoMapRef = useRef(new Map<string, string>());
  const detailPhotoFetchedRef = useRef(new Set<string>());

  const [manualPriorityOverride, setManualPriorityOverride] = useState(false);
  const [manualCategoryOverride, setManualCategoryOverride] = useState(false);

  // ============================================================================
  // 100% REAL POSTGRESQL 3-WAY RECONCILIATION
  // Service Desk (Auto-Detect) -> Usage Analytics (Cost + Move/Cancel) -> Inventory Transfer (4 Statuses)
  // ============================================================================
  const reconcileTicketsWithPostgresInventory = useCallback(
    (list: ServiceTicket[], dbAssets: any[]): ServiceTicket[] => {
      const indexedAssets = dbAssets
        .filter((rec) => rec && !rec.isDeleted && !rec.deletedAtUtc)
        .map((rec) => {
          const st = normalizeDynamicInventoryStatus(rec?.status);
          const id = String(rec?.id || '').trim().toLowerCase();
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
            id,
            ticketIdRef,
            tag,
            canonTag: canonTag || embeddedPc,
            text: fullText,
            labKey,
            status: st,
            sortTs
          };
        })
        .filter((a) => Boolean(a.status))
        .sort((a, b) => b.sortTs - a.sortTs);

      return list.map((t) => {
        if (!isCriticalOrUrgent(t.priority)) return t;

        const tid = String(t.id || '').trim().toLowerCase();
        const ws = String(t.workstation || '').trim().toUpperCase();
        const canonWs = canonicalPcTag(ws);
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

        if (!matchedAsset) {
          if (t.status === 'RESOLVED' || t.status === 'CLOSED') {
            const derivedInv = t.status === 'RESOLVED' ? 'COMPLETED' : 'REJECTED';
            return {
              ...t,
              inInventory: false,
              inventoryStatus: derivedInv,
              slaDeadline: `Inventory: ${derivedInv}`
            };
          }
          return {
            ...t,
            inInventory: false,
            inventoryStatus: undefined,
            slaDeadline: 'Usage Analytics • Ready to Price & Move'
          };
        }

        const invSt = matchedAsset.status!;
        const mappedStatus = mapInventoryStatusToTicketStatus(invSt);
        const readableInv = formatStatusLabel(invSt);

        if (isValidGuid(t.id) && syncedDbStatusRef.current[tid] !== mappedStatus && t.status !== mappedStatus) {
          syncedDbStatusRef.current[tid] = mappedStatus;
          apiClient
            .patch(`/api/v1/problem-reports/${t.id}/status`, {
              status: mapTicketStatusToBackendPayload(mappedStatus)
            })
            .catch(() => {});
        }

        return {
          ...t,
          inInventory: true,
          status: mappedStatus,
          inventoryStatus: invSt,
          slaDeadline: `Inventory: ${readableInv}`,
          resolutionTime: mappedStatus === 'RESOLVED' ? 'Confirmed in Inventory' : t.resolutionTime
        };
      });
    },
    []
  );

  // Unified Live PostgreSQL Sync: Labs, Workstations, Active Sessions, Problem Reports, Assets & Users
  const syncOperationsFromBackend = useCallback(async () => {
    try {
      setIsLoadingData(true);
      const bust = Date.now();
      const [labsRes, wsRes, sesRes, tickRes, assetsRes, usersRes] = await Promise.allSettled([
        apiClient.get(`/api/v1/laboratories?pageNumber=1&pageSize=100&_t=${bust}`),
        apiClient.get(`/api/v1/workstations?pageNumber=1&pageSize=200&_t=${bust}`),
        apiClient.get(`/api/v1/pc-usage/active?pageNumber=1&pageSize=200&_t=${bust}`),
        apiClient.get(`/api/v1/problem-reports?pageNumber=1&pageSize=200&_t=${bust}`),
        apiClient.get(`/api/v1/assets?pageNumber=1&pageSize=200&_t=${bust}`),
        apiClient.get(`/api/v1/users?pageNumber=1&pageSize=500&_t=${bust}`)
      ]);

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

      const userById = new Map<string, DbUserInfo>();
      const userByEmail = new Map<string, DbUserInfo>();
      const userByName = new Map<string, DbUserInfo>();
      if (usersRes.status === 'fulfilled') {
        unwrap(usersRes).forEach((u: any) => {
          if (!u) return;
          const uid = String(u.id || u.userId || '').trim().toLowerCase();
          const email = String(u.email || '').trim().toLowerCase();
          const fullName = String(
            u.fullName || `${u.firstName || ''} ${u.lastName || ''}`.trim() || u.name || u.username || ''
          ).trim();
          const roleStr = Array.isArray(u.roles)
            ? u.roles.join(' ')
            : String(u.role || u.userRole || u.roleName || '');
          const info: DbUserInfo = { name: fullName, role: roleStr.toUpperCase() };
          if (uid) userById.set(uid, info);
          if (email) userByEmail.set(email, info);
          if (fullName) userByName.set(fullName.toLowerCase(), info);
        });
      }

      const lItems = unwrap(labsRes);
      const labNameById = new Map<string, string>();
      if (labsRes.status === 'fulfilled') {
        const map: Record<string, string> = {};
        const names: string[] = [];
        lItems.forEach((lab: any) => {
          const name = String(lab.labName || lab.name || lab.roomNumber || '').trim();
          const room = String(lab.roomNumber || '').trim().toUpperCase();
          if (lab.id && name) {
            const display = room && !name.toLowerCase().includes(room.toLowerCase()) ? `${name} (${room})` : name;
            map[display.toLowerCase()] = String(lab.id);
            map[name.toLowerCase()] = String(lab.id);
            map[shortLabKey(name)] = String(lab.id);
            labNameById.set(String(lab.id).toLowerCase(), display);
            if (!names.includes(display)) names.push(display);
          }
        });
        setLaboratoryMap(map);
        setLabOptions(names);
      }

      const wsItems = unwrap(wsRes);
      const wsCodeById = new Map<string, string>();
      if (wsRes.status === 'fulfilled') {
        const codes: string[] = [];
        const idByCode: Record<string, string> = {};
        wsItems.forEach((w: any) => {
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
        setWorkstationOptions(codes);
        setWorkstationIdMap(idByCode);
      }

      const sData = unwrap(sesRes);
      if (sesRes.status === 'fulfilled') {
        const mappedSessions: ActiveSessionRecord[] = sData
          .filter((s: any) => s && s.isActive !== false)
          .map((s: any, idx: number) => {
            const wsGuid = isValidGuid(s.workstationId) ? String(s.workstationId) : undefined;
            const labGuid = isValidGuid(s.laboratoryId) ? String(s.laboratoryId) : undefined;
            const resolvedPc =
              formatPcCode(s.pcId || s.workstationCode || s.workstationNumber || '') ||
              (wsGuid ? wsCodeById.get(wsGuid.toLowerCase()) || '' : '') ||
              'UNASSIGNED';
            const resolvedLab =
              String(s.labName || s.laboratoryName || '').trim() ||
              (labGuid ? labNameById.get(labGuid.toLowerCase()) || '' : '');
            const startIso = s.sessionStartUtc || s.timeInUtc || s.startTimeUtc || s.startTime;
            const startMs = parseSmartTimestampMs(startIso);
            const computedDuration =
              Number(s.durationMinutes) > 0
                ? Number(s.durationMinutes)
                : startMs > 0
                ? Math.max(1, Math.floor((Date.now() - startMs) / 60000))
                : 0;

            return {
              sessionId: String(s.sessionId || s.id || `SES-${idx + 1}`),
              workstationId: wsGuid,
              laboratoryId: labGuid,
              userId: String(s.userId || s.studentId || ''),
              userName: String(s.userName || s.studentName || s.fullName || 'Active Student'),
              userRole: String(s.userRole || s.department || 'Student'),
              department: String(s.department || ''),
              pcId: resolvedPc,
              labName: resolvedLab,
              ipAddress: String(s.ipAddress || ''),
              macAddress: String(s.macAddress || ''),
              startTime: startMs > 0
                ? new Date(startMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                : String(s.startTime || ''),
              durationMinutes: computedDuration,
              bandwidthMb: Number(s.bandwidthMb) || 0,
              cpuUsage: Number(s.cpuUsage) || 0,
              ramUsage: Number(s.ramUsage) || 0,
              status: ['RUNNING', 'LOCKED', 'FLAGGED'].includes(String(s.status || '').toUpperCase())
                ? (String(s.status).toUpperCase() as ActiveSessionRecord['status'])
                : 'RUNNING'
            };
          });
        setSessions(mappedSessions);
      }

      const dbAssets = unwrap(assetsRes);
      const tData = unwrap(tickRes);
      const reporterHints = readKnownReporterHints();

      if (tickRes.status === 'fulfilled') {
        const severityLabelMap: Record<ServiceTicket['priority'], string> = {
          CRITICAL: 'Critical',
          URGENT: 'Urgent',
          HIGH: 'High',
          MEDIUM: 'Medium',
          LOW: 'Low'
        };

        const needsDetailPhotoIds: string[] = [];

        const mappedTickets: ServiceTicket[] = tData
          .filter((item: any) => item && !item.isDeleted && !item.deletedAtUtc)
          .map((item: any, idx: number) => {
            const titleText = String(item.title || '').trim();
            const bodyText = String(item.description || '').trim();
            const desc = bodyText || titleText || 'No description provided.';
            const combinedAnalysisText = `${titleText} ${bodyText}`.trim();

            const { cleanName, role, hintTicketNo } = resolveReporterFromRecord(
              item,
              userById,
              userByEmail,
              userByName,
              liveReporterMapRef.current,
              reporterHints
            );

            const rawPrio = String(item.priority || item.severity || 'MEDIUM').trim().toUpperCase();
            const validRawPrio: ServiceTicket['priority'] = ['CRITICAL', 'URGENT', 'HIGH', 'MEDIUM', 'LOW'].includes(rawPrio)
              ? (rawPrio as ServiceTicket['priority'])
              : 'MEDIUM';

            const classified = classifyFaultReport(combinedAnalysisText, item.category, validRawPrio);
            const { priority: resolvedPriority, reason: resolvedReason } = resolveRoleAwarePriority(
              role,
              validRawPrio,
              classified
            );
            const resolvedCategory: ServiceTicket['category'] = classified.category;

            const wsGuid = isValidGuid(item.workstationId) ? String(item.workstationId) : undefined;
            const labGuid = isValidGuid(item.laboratoryId) ? String(item.laboratoryId) : undefined;

            const rawWsField = String(
              item.workstationCode || item.workstationNumber || item.assetTag || item.workstationId || ''
            ).trim();
            const resolvedWsFromUuid = UUID_REGEX.test(rawWsField)
              ? wsCodeById.get(rawWsField.toLowerCase()) || ''
              : formatPcCode(rawWsField);
            const extractedWs = resolvedWsFromUuid || extractPcTagFromText(combinedAnalysisText);

            const resolvedLab =
              String(item.labName || item.laboratoryName || '').trim() ||
              (labGuid ? labNameById.get(labGuid.toLowerCase()) || '' : '') ||
              'Unassigned Lab';

            const dbStatus = mapBackendTicketStatus(item.status);
            const ticketId = item.id ? String(item.id) : `TICK-${idx + 1}`;
            const tidLower = ticketId.toLowerCase();
            const descKey = normalizeDescKey(desc);
            const titleKey = normalizeDescKey(titleText);
            const descPrefix = descKey.length >= 16 ? descKey.slice(0, 24) : '';
            const wsCanon = canonicalPcTag(extractedWs);
            syncedDbStatusRef.current[tidLower] = dbStatus;

            // Align Student Ticket ID (TK-XXXXXX) 1:1 with Student's STU-XXXXXX code!
            const explicitStuId = String(item.studentId || item.studentNumber || '').trim().toUpperCase();
            const studentTkFromId = /^STU-\d+/i.test(explicitStuId)
              ? explicitStuId.replace(/^STU-/i, 'TK-')
              : undefined;
            const computedStudentCodes = role === 'STUDENT' ? computeAlignedStudentCodes(extractedWs) : null;

            const alignedTicketNo = String(
              (role === 'STUDENT'
                ? hintTicketNo || studentTkFromId || computedStudentCodes?.tkNo || item.ticketNo || item.ticketNumber || item.code
                : item.ticketNo || item.ticketNumber || item.code || hintTicketNo) ||
                `TK-${String(item.id || idx + 1).slice(0, 8).toUpperCase()}`
            )
              .trim()
              .toUpperCase();
            const tkLower = alignedTicketNo.toLowerCase();

            // Resolve uploaded photo from API response, live bus cache, or Student/Instructor shared storage
            const resolvedPhoto =
              extractPhotoFromRecord(item) ||
              livePhotoMapRef.current.get(tidLower) ||
              livePhotoMapRef.current.get(tkLower) ||
              liveReporterMapRef.current.get(tidLower)?.attachmentUrl ||
              reporterHints.photoById.get(tidLower) ||
              reporterHints.photoById.get(tkLower) ||
              (wsCanon && descKey ? reporterHints.photoByDesc.get(`${wsCanon}|${descKey}`) : undefined) ||
              (wsCanon && descPrefix ? reporterHints.photoByDesc.get(`${wsCanon}|${descPrefix}`) : undefined) ||
              (descKey ? reporterHints.photoByDesc.get(descKey) : undefined) ||
              (descPrefix ? reporterHints.photoByDesc.get(descPrefix) : undefined) ||
              (wsCanon && titleKey ? reporterHints.photoByDesc.get(`${wsCanon}|${titleKey}`) : undefined) ||
              null;

            if (resolvedPhoto) {
              livePhotoMapRef.current.set(tidLower, resolvedPhoto);
              livePhotoMapRef.current.set(tkLower, resolvedPhoto);
            } else if (
              isValidGuid(ticketId) &&
              !detailPhotoFetchedRef.current.has(tidLower) &&
              (item.hasPhoto === true ||
                item.hasAttachment === true ||
                Number(item.attachmentCount || item.photoCount || 0) > 0 ||
                idx < 15)
            ) {
              needsDetailPhotoIds.push(ticketId);
            }

            if (
              isValidGuid(ticketId) &&
              resolvedPriority !== validRawPrio &&
              syncedDbPriorityRef.current[tidLower] !== resolvedPriority
            ) {
              syncedDbPriorityRef.current[tidLower] = resolvedPriority;
              apiClient
                .put(`/api/v1/problem-reports/${ticketId}`, {
                  priority: resolvedPriority,
                  severity: severityLabelMap[resolvedPriority],
                  category: resolvedCategory
                })
                .catch(() =>
                  apiClient
                    .patch(`/api/v1/problem-reports/${ticketId}`, {
                      priority: resolvedPriority,
                      severity: severityLabelMap[resolvedPriority],
                      category: resolvedCategory
                    })
                    .catch(() => {})
                );
              if (isCriticalOrUrgent(resolvedPriority)) {
                broadcastRealtime('ANALYTICS_CRITICAL_UPDATED', { id: ticketId, priority: resolvedPriority });
              }
            }

            const reportedMs = parseSmartTimestampMs(item.reportedAt || item.reportedAtUtc || item.createdAtUtc);

            return {
              id: ticketId,
              ticketNo: alignedTicketNo,
              workstationId: wsGuid,
              laboratoryId: labGuid,
              workstation: extractedWs || 'UNASSIGNED',
              lab: resolvedLab,
              description: desc,
              reportedBy: cleanName,
              reporterType: role,
              createdDate: reportedMs > 0 ? new Date(reportedMs).toLocaleString() : 'Just now',
              category: resolvedCategory,
              priority: resolvedPriority,
              detectedReason: resolvedReason,
              estimatedCost: Number(item.estimatedRepairCost || item.estimatedCost || item.cost || 0) || undefined,
              status: dbStatus,
              slaDeadline: isCriticalOrUrgent(resolvedPriority)
                ? 'Usage Analytics • Ready to Price & Move'
                : '4 hrs target',
              attachmentUrl: resolvedPhoto,
              comments: Array.isArray(item.comments) ? item.comments : []
            };
          });

        // Sync resolved Critical/Urgent priorities AND preserve attachmentUrl in shared bridge so photos are NEVER wiped on poll!
        try {
          const sharedEntries = mappedTickets.map((t) => ({
            id: t.id,
            ticketNo: t.ticketNo,
            lab: t.lab,
            workstation: t.workstation,
            reportedBy: t.reportedBy,
            reporterType: t.reporterType,
            reporterRole: t.reporterType,
            category: t.category,
            priority: t.priority,
            status: t.status,
            description: t.description,
            attachmentUrl: t.attachmentUrl || null,
            createdAt: t.createdDate
          }));
          localStorage.setItem(SERVICE_DESK_SHARED_KEY, JSON.stringify(sharedEntries));
        } catch {}

        setTickets((prev) => {
          const prevById = new Map<string, ServiceTicket>();
          prev.forEach((p) => prevById.set(p.id, p));

          const merged = mappedTickets.map((mt) => {
            const old = prevById.get(mt.id);
            const finalPhoto = mt.attachmentUrl || old?.attachmentUrl || null;
            if (finalPhoto) {
              livePhotoMapRef.current.set(mt.id.toLowerCase(), finalPhoto);
              if (mt.ticketNo) livePhotoMapRef.current.set(mt.ticketNo.toLowerCase(), finalPhoto);
            }
            return {
              ...mt,
              attachmentUrl: finalPhoto,
              comments: mt.comments && mt.comments.length > 0 ? mt.comments : old?.comments || []
            };
          });

          return reconcileTicketsWithPostgresInventory(merged, dbAssets);
        });

        // Pull detail DTO once when list DTO omitted the uploaded photo string
        if (needsDetailPhotoIds.length > 0) {
          needsDetailPhotoIds.slice(0, 15).forEach((tid) => {
            const tidLower = tid.toLowerCase();
            detailPhotoFetchedRef.current.add(tidLower);
            apiClient
              .get(`/api/v1/problem-reports/${tid}`)
              .then((res) => {
                const detail = res?.data?.data || res?.data;
                const photo = extractPhotoFromRecord(detail);
                if (!photo) return;
                livePhotoMapRef.current.set(tidLower, photo);
                persistTicketPhotoCache(tidLower, normalizeDescKey(detail?.description), canonicalPcTag(detail?.workstationCode), photo);
                setTickets((prev) =>
                  prev.map((t) => (t.id === tid ? { ...t, attachmentUrl: photo } : t))
                );
              })
              .catch(() => {});
          });
        }
      }
    } catch {
    } finally {
      setIsLoadingData(false);
    }
  }, [reconcileTicketsWithPostgresInventory]);

  // Real-time Cross-Portal Event Bus (Captures Student vs. Faculty reporter, aligned TK-XXXXXX & uploaded photo live)
  useEffect(() => {
    void syncOperationsFromBackend();

    const recordLiveReporterFromMsg = (raw: any) => {
      const p = raw?.payload && typeof raw.payload === 'object' ? { ...raw, ...raw.payload } : raw;
      const id = String(p?.id || '').trim().toLowerCase();
      const tk = String(p?.ticketNo || p?.ticketNumber || '').trim().toLowerCase();
      const descKey = normalizeDescKey(p?.description || p?.issue || p?.title);
      const wsKey = canonicalPcTag(p?.workstation || p?.workstationCode || p?.station || '');
      const photo = extractPhotoFromRecord(p);
      if (photo) {
        if (id) livePhotoMapRef.current.set(id, photo);
        if (tk) livePhotoMapRef.current.set(tk, photo);
        persistTicketPhotoCache(id, descKey, wsKey, photo, tk);
      }
      if (!id) return;
      const rt = String(p?.reporterType || p?.reporterRole || '').toUpperCase();
      const ticketNo = p?.ticketNo
        ? String(p.ticketNo).trim().toUpperCase()
        : p?.studentId && /^STU-/i.test(String(p.studentId))
        ? String(p.studentId).trim().toUpperCase().replace(/^STU-/i, 'TK-')
        : undefined;

      if (rt.includes('STUDENT') || p?.type === 'STUDENT_REPORT_SUBMITTED') {
        liveReporterMapRef.current.set(id, {
          role: 'STUDENT',
          name: cleanReporterNameText(String(p?.reportedBy || p?.reportedByName || '')) || undefined,
          ticketNo,
          attachmentUrl: photo || liveReporterMapRef.current.get(id)?.attachmentUrl || null
        });
      } else if (rt.includes('FACULT') || rt.includes('INSTRUCT') || p?.type === 'INSTRUCTOR_REPORT_SUBMITTED') {
        liveReporterMapRef.current.set(id, {
          role: 'FACULTY',
          name: cleanReporterNameText(String(p?.reportedBy || p?.reportedByName || '')) || undefined,
          ticketNo,
          attachmentUrl: photo || liveReporterMapRef.current.get(id)?.attachmentUrl || null
        });
      }
    };

    const applyInventoryPayload = (rawPayload: any) => {
      const payload = rawPayload?.payload && typeof rawPayload.payload === 'object'
        ? { ...rawPayload, ...rawPayload.payload }
        : rawPayload;
      if (!payload) return;

      if (payload.cancelled === true) {
        void syncOperationsFromBackend();
        return;
      }

      const targetIds: string[] = Array.isArray(payload?.ticketIds)
        ? payload.ticketIds.map((x: any) => String(x).toLowerCase())
        : [];
      const pcTag = String(payload?.pcTag || '').trim().toUpperCase();
      const canonPayloadPc = canonicalPcTag(pcTag);
      const titleHint = String(payload?.titleHint || '').trim().toLowerCase();
      const invStatus = normalizeDynamicInventoryStatus(
        payload?.inventoryStatus || (payload?.type === 'TICKET_RESOLVED_FROM_INVENTORY' ? 'COMPLETED' : '')
      );
      if (!invStatus) return;

      const nextStatus: ServiceTicket['status'] =
        payload?.mappedTicketStatus || mapInventoryStatusToTicketStatus(invStatus);

      const updateOne = (t: ServiceTicket): ServiceTicket => {
        if (!isCriticalOrUrgent(t.priority)) return t;
        const tid = String(t.id || '').toLowerCase();
        const ws = String(t.workstation || '').trim().toUpperCase();
        const canonWs = canonicalPcTag(ws);
        const desc = String(t.description || '').toLowerCase();

        const matchId = targetIds.includes(tid);
        const matchPc = Boolean(
          (pcTag && ws === pcTag) || (canonPayloadPc && canonWs && canonPayloadPc === canonWs)
        );
        const matchTitle = Boolean(titleHint && desc.includes(titleHint.slice(0, 18)));

        if (matchId || matchPc || matchTitle) {
          return {
            ...t,
            inInventory: true,
            status: nextStatus,
            inventoryStatus: invStatus,
            slaDeadline: `Inventory: ${formatStatusLabel(invStatus)}`,
            resolutionTime: nextStatus === 'RESOLVED' ? 'Confirmed in Inventory' : t.resolutionTime
          };
        }
        return t;
      };

      setTickets((prev) => prev.map(updateOne));
      setSelectedTicketDetails((prev) => (prev ? updateOne(prev) : null));
    };

    const onSyncEvt = (e: any) => {
      applyInventoryPayload(e?.detail);
      void syncOperationsFromBackend();
    };
    const onRefresh = (e?: any) => {
      if (e?.detail) recordLiveReporterFromMsg(e.detail);
      void syncOperationsFromBackend();
    };
    const onStorage = (e: StorageEvent) => {
      if (
        !e.key ||
        e.key === SERVICE_DESK_SHARED_KEY ||
        e.key === TICKET_PHOTOS_CACHE_KEY ||
        e.key === 'labtrack_real_instructor_requests_v1' ||
        e.key.toLowerCase().includes('report') ||
        e.key.toLowerCase().includes('ticket') ||
        e.key.toLowerCase().includes('photo')
      ) {
        void syncOperationsFromBackend();
      }
    };

    window.addEventListener('labtrack:ticket-synced-from-inventory', onSyncEvt);
    window.addEventListener('labtrack:ticket-resolved-from-inventory', onSyncEvt);
    window.addEventListener('labtrack:inventory-updated', onRefresh);
    window.addEventListener('labtrack:realtime-sync', onRefresh);
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', onRefresh);

    let ch: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        ch = new BroadcastChannel(REALTIME_CHANNEL_NAME);
        ch.onmessage = (evt) => {
          const tp = evt?.data?.type;
          recordLiveReporterFromMsg(evt?.data);
          if (tp === 'TICKET_SYNCED_FROM_INVENTORY' || tp === 'TICKET_RESOLVED_FROM_INVENTORY') {
            applyInventoryPayload(evt.data);
            void syncOperationsFromBackend();
          } else if (
            tp === 'INVENTORY_UPDATED' ||
            tp === 'INVENTORY_MOVE_TOGGLED' ||
            tp === 'PROBLEM_REPORT_CREATED' ||
            tp === 'PROBLEM_REPORT_UPDATED' ||
            tp === 'ANALYTICS_CRITICAL_UPDATED' ||
            tp === 'STUDENT_REPORT_SUBMITTED' ||
            tp === 'INSTRUCTOR_REPORT_SUBMITTED' ||
            tp === 'STUDENT_SESSION_STARTED' ||
            tp === 'STUDENT_SESSION_ENDED' ||
            tp === 'WORKSTATIONS_UPDATED' ||
            tp === 'LABS_UPDATED' ||
            tp === 'LABORATORIES_UPDATED'
          ) {
            void syncOperationsFromBackend();
          }
        };
      }
    } catch {}

    const poll = setInterval(() => {
      if (!document.hidden) void syncOperationsFromBackend();
    }, 4000);
    const clockTimer = setInterval(() => setLiveClock(new Date().toLocaleTimeString()), 1000);

    return () => {
      clearInterval(poll);
      clearInterval(clockTimer);
      window.removeEventListener('labtrack:ticket-synced-from-inventory', onSyncEvt);
      window.removeEventListener('labtrack:ticket-resolved-from-inventory', onSyncEvt);
      window.removeEventListener('labtrack:inventory-updated', onRefresh);
      window.removeEventListener('labtrack:realtime-sync', onRefresh);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', onRefresh);
      if (ch) ch.close();
    };
  }, [syncOperationsFromBackend]);

  // Keep selected ticket synced & fetch detail endpoint once if list DTO omitted attachmentUrl
  useEffect(() => {
    if (!selectedTicketDetails) return;
    const latest = tickets.find((t) => t.id === selectedTicketDetails.id);
    if (latest && latest !== selectedTicketDetails) {
      setSelectedTicketDetails(latest);
    }

    const activeTicket = latest || selectedTicketDetails;
    const tidLower = activeTicket.id.toLowerCase();
    if (!activeTicket.attachmentUrl && isValidGuid(activeTicket.id) && !detailPhotoFetchedRef.current.has(tidLower)) {
      detailPhotoFetchedRef.current.add(tidLower);
      apiClient
        .get(`/api/v1/problem-reports/${activeTicket.id}`)
        .then((res) => {
          const detail = res?.data?.data || res?.data;
          const photo = extractPhotoFromRecord(detail);
          if (!photo) return;
          livePhotoMapRef.current.set(tidLower, photo);
          persistTicketPhotoCache(
            tidLower,
            normalizeDescKey(activeTicket.description),
            canonicalPcTag(activeTicket.workstation),
            photo,
            String(activeTicket.ticketNo || '').toLowerCase()
          );
          setTickets((prev) =>
            prev.map((t) => (t.id === activeTicket.id ? { ...t, attachmentUrl: photo } : t))
          );
        })
        .catch(() => {});
    }
  }, [tickets, selectedTicketDetails]);

  const getCurrentUser = (): any => {
    try {
      const raw = sessionStorage.getItem('labtrack_user');
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  };

  // Dynamic Forms
  const [sessionForm, setSessionForm] = useState({
    userName: '',
    pcId: '',
    labName: '',
    department: ''
  });

  const [newTicket, setNewTicket] = useState({
    lab: '',
    workstation: '',
    reportedBy: '',
    reporterType: 'STUDENT' as 'FACULTY' | 'STUDENT',
    category: 'HARDWARE' as ServiceTicket['category'],
    priority: 'MEDIUM' as ServiceTicket['priority'],
    description: ''
  });

  const liveFormDetection = useMemo(
    () => classifyFaultReport(newTicket.description, newTicket.category, newTicket.priority),
    [newTicket.description, newTicket.category, newTicket.priority]
  );

  const handleTicketDescriptionChange = (descText: string) => {
    const detected = classifyFaultReport(descText, newTicket.category, newTicket.priority);
    const resolved = resolveRoleAwarePriority(newTicket.reporterType, newTicket.priority, detected);
    setNewTicket((prev) => ({
      ...prev,
      description: descText,
      priority: !manualPriorityOverride ? resolved.priority : prev.priority,
      category: !manualCategoryOverride && detected.matched ? detected.category : prev.category
    }));
  };

  useEffect(() => {
    if (labOptions.length > 0) {
      setNewTicket((prev) => (prev.lab ? prev : { ...prev, lab: labOptions[0] }));
      setSessionForm((prev) => (prev.labName ? prev : { ...prev, labName: labOptions[0] }));
    }
  }, [labOptions]);

  const formatDuration = (mins: number) => {
    const hrs = Math.floor((Number(mins) || 0) / 60);
    const m = (Number(mins) || 0) % 60;
    return `${hrs}h ${m}m`;
  };

  const formatBandwidth = (mb: number) => {
    const val = Number(mb) || 0;
    return val >= 1024 ? `${(val / 1024).toFixed(2)} GB` : `${val} MB`;
  };

  // --- REAL POSTGRESQL SESSION HANDLERS ---
  const handleCreateSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sessionForm.userName.trim() || !sessionForm.pcId.trim()) return;

    const wsCode = formatPcCode(sessionForm.pcId) || sessionForm.pcId.trim().toUpperCase();
    const wsId = workstationIdMap[wsCode] || workstationIdMap[canonicalPcTag(wsCode)];
    const labName = sessionForm.labName.trim() || labOptions[0] || '';
    const labKey = labName.toLowerCase();
    const labId =
      laboratoryMap[labKey] ||
      laboratoryMap[shortLabKey(labName)] ||
      undefined;

    const payload = {
      studentName: sessionForm.userName.trim(),
      userName: sessionForm.userName.trim(),
      workstationId: isValidGuid(wsId) ? wsId : null,
      workstationCode: wsCode,
      laboratoryId: isValidGuid(labId) ? labId : null,
      laboratoryName: labName,
      department: sessionForm.department.trim() || 'Student',
      sessionStartUtc: new Date().toISOString()
    };

    try {
      await apiClient
        .post('/api/v1/pc-usage/start-session', payload)
        .catch(() => apiClient.post('/api/v1/pc-usage/start', payload));

      if (isValidGuid(wsId)) {
        await apiClient
          .patch(`/api/v1/workstations/${wsId}/status`, {
            status: 'InUse',
            availabilityStatus: 'InUse'
          })
          .catch(() => {});
      }
    } catch {}

    setIsNewSessionModalOpen(false);
    setSessionForm({ userName: '', pcId: '', labName: labOptions[0] || '', department: '' });
    broadcastRealtime('STUDENT_SESSION_STARTED', { workstationCode: wsCode, laboratoryName: labName });
    broadcastRealtime('WORKSTATIONS_UPDATED', { workstationCode: wsCode, status: 'InUse' });
    await syncOperationsFromBackend();
    notify(`Session launched on ${wsCode} and synced to PostgreSQL.`);
  };

  const handleToggleLockSession = async (session: ActiveSessionRecord) => {
    const nextStatus: ActiveSessionRecord['status'] = session.status === 'LOCKED' ? 'RUNNING' : 'LOCKED';
    const backendWsStatus = nextStatus === 'LOCKED' ? 'Maintenance' : 'InUse';

    setSessions((prev) =>
      prev.map((s) => (s.sessionId === session.sessionId ? { ...s, status: nextStatus } : s))
    );

    const wsId =
      session.workstationId ||
      workstationIdMap[session.pcId.toUpperCase()] ||
      workstationIdMap[canonicalPcTag(session.pcId)];
    if (isValidGuid(wsId)) {
      await apiClient
        .patch(`/api/v1/workstations/${wsId}/status`, {
          status: backendWsStatus,
          availabilityStatus: backendWsStatus
        })
        .catch(() => {});
    }

    broadcastRealtime('WORKSTATIONS_UPDATED', { workstationCode: session.pcId, status: backendWsStatus });
    notify(`Session ${session.sessionId} (${session.pcId}) set to ${nextStatus}.`);
  };

  const handleFlagSessionToTicket = (session: ActiveSessionRecord) => {
    setSessions((prev) =>
      prev.map((s) => (s.sessionId === session.sessionId ? { ...s, status: 'FLAGGED' } : s))
    );
    const desc = `Telemetry alert on ${session.pcId}: CPU ${session.cpuUsage}%, RAM ${session.ramUsage}%.`;
    const autoClassified = classifyFaultReport(
      desc,
      session.cpuUsage > 80 ? 'HARDWARE' : 'SOFTWARE',
      session.cpuUsage > 80 ? 'CRITICAL' : 'MEDIUM'
    );
    setManualPriorityOverride(false);
    setManualCategoryOverride(false);
    setNewTicket({
      lab: session.labName || labOptions[0] || '',
      workstation: session.pcId,
      reportedBy: session.userName,
      reporterType: 'STUDENT',
      category: autoClassified.category,
      priority: session.cpuUsage > 80 ? 'CRITICAL' : autoClassified.priority,
      description: desc
    });
    setIsAddTicketModalOpen(true);
  };

  const handleTerminateConfirm = async () => {
    if (!selectedSessionForTerminate) return;
    const target = selectedSessionForTerminate;
    const wsId =
      target.workstationId ||
      workstationIdMap[target.pcId.toUpperCase()] ||
      workstationIdMap[canonicalPcTag(target.pcId)];

    const releasePayload = {
      sessionId: target.sessionId,
      workstationId: isValidGuid(wsId) ? wsId : null,
      workstationCode: target.pcId,
      laboratoryId: isValidGuid(target.laboratoryId) ? target.laboratoryId : null,
      laboratoryName: target.labName,
      status: 'FORCED_LOGOUT',
      timeOutUtc: new Date().toISOString()
    };

    try {
      await apiClient
        .post(`/api/v1/pc-usage/end-session-release/${target.sessionId}`, releasePayload)
        .catch(() => apiClient.post(`/api/v1/pc-usage/end-session/${target.sessionId}`, releasePayload))
        .catch(() => apiClient.post(`/api/v1/pc-usage/${target.sessionId}/end`, releasePayload));

      if (isValidGuid(wsId)) {
        await apiClient
          .patch(`/api/v1/workstations/${wsId}/status`, {
            status: 'Available',
            availabilityStatus: 'Available'
          })
          .catch(() => {});
      }
    } catch {}

    setSessions((prev) => prev.filter((s) => s.sessionId !== target.sessionId));
    setSelectedSessionForTerminate(null);
    broadcastRealtime('STUDENT_SESSION_ENDED', { sessionId: target.sessionId, workstationCode: target.pcId });
    broadcastRealtime('WORKSTATIONS_UPDATED', { workstationCode: target.pcId, status: 'Available' });
    await syncOperationsFromBackend();
    notify(`Session ${target.sessionId} terminated and workstation released in PostgreSQL.`);
  };

  // --- SERVICE DESK HANDLERS (REAL AUTO-DETECTION + POSTGRESQL PERSISTENCE) ---
  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTicket.lab.trim() || !newTicket.workstation.trim() || !newTicket.reportedBy.trim() || !newTicket.description.trim()) {
      notify('Please complete all required ticket fields.');
      return;
    }

    const currentUser = getCurrentUser();
    const userId = isValidGuid(currentUser?.id) ? String(currentUser.id) : EMPTY_GUID;
    const labKey = newTicket.lab.trim().toLowerCase();
    const laboratoryId =
      laboratoryMap[labKey] ||
      laboratoryMap[shortLabKey(newTicket.lab)] ||
      Object.values(laboratoryMap)[0] ||
      EMPTY_GUID;

    const severityMap: Record<string, string> = {
      CRITICAL: 'Critical',
      URGENT: 'Urgent',
      HIGH: 'High',
      MEDIUM: 'Medium',
      LOW: 'Low'
    };

    const detected = classifyFaultReport(newTicket.description, newTicket.category, newTicket.priority);
    const resolvedPrioObj = resolveRoleAwarePriority(newTicket.reporterType, newTicket.priority, detected);
    const finalPriority: ServiceTicket['priority'] =
      newTicket.reporterType === 'FACULTY' && newTicket.priority === 'HIGH'
        ? resolvedPrioObj.priority
        : !manualPriorityOverride
        ? resolvedPrioObj.priority
        : newTicket.priority;
    const finalCategory: ServiceTicket['category'] =
      !manualCategoryOverride && detected.matched ? detected.category : newTicket.category;

    const wsCode = formatPcCode(newTicket.workstation) || newTicket.workstation.trim().toUpperCase();
    const resolvedWsGuid = workstationIdMap[wsCode] || workstationIdMap[canonicalPcTag(wsCode)] || null;
    const cleanName =
      cleanReporterNameText(newTicket.reportedBy.trim()) ||
      (newTicket.reporterType === 'FACULTY' ? 'Faculty Instructor' : 'Student Reporter');
    const taggedReporterName =
      newTicket.reporterType === 'FACULTY' ? `${cleanName} (Faculty)` : `${cleanName} (Student)`;
    const alignedStudentCodes = newTicket.reporterType === 'STUDENT' ? computeAlignedStudentCodes(wsCode) : null;
    const critOrUrg = isCriticalOrUrgent(finalPriority);
    const cleanDesc = newTicket.description.trim();
    const safeTitle =
      resolvedWsGuid || cleanDesc.toUpperCase().includes(wsCode)
        ? cleanDesc.slice(0, 100)
        : `[${wsCode}] ${cleanDesc}`.slice(0, 100);

    try {
      const resp = await apiClient.post('/api/v1/problem-reports', {
        ticketNo: alignedStudentCodes?.tkNo || undefined,
        ticketNumber: alignedStudentCodes?.tkNo || undefined,
        reportedByUserId: newTicket.reporterType === 'STUDENT' ? EMPTY_GUID : userId,
        reporterId: newTicket.reporterType === 'STUDENT' ? EMPTY_GUID : userId,
        reportedByName: taggedReporterName,
        reportedBy: taggedReporterName,
        reporterName: taggedReporterName,
        facultyName: newTicket.reporterType === 'FACULTY' ? cleanName : null,
        studentName: newTicket.reporterType === 'STUDENT' ? cleanName : null,
        studentId: alignedStudentCodes?.stuId || undefined,
        reporterType: newTicket.reporterType,
        reporterRole: newTicket.reporterType,
        reportedByRole: newTicket.reporterType,
        role: newTicket.reporterType,
        isFaculty: newTicket.reporterType === 'FACULTY',
        laboratoryId,
        workstationId: isValidGuid(resolvedWsGuid) ? resolvedWsGuid : null,
        workstationCode: wsCode,
        workstationNumber: wsCode,
        laboratoryName: newTicket.lab.trim(),
        priority: finalPriority,
        assetId: null,
        title: safeTitle || 'Issue Report',
        category: finalCategory,
        severity: severityMap[finalPriority] || 'Medium',
        description: cleanDesc,
        stepsToReproduce: null,
        attachmentUrl: null,
        reportedAtUtc: new Date().toISOString()
      });

      const backendRec = resp.data?.data || resp.data;
      const savedId = backendRec?.id ? String(backendRec.id) : '';
      const savedTicketNo =
        alignedStudentCodes?.tkNo ||
        (backendRec?.ticketNo ? String(backendRec.ticketNo).trim().toUpperCase() : undefined) ||
        (savedId ? `TK-${savedId.slice(0, 8).toUpperCase()}` : undefined);

      if (savedId) {
        liveReporterMapRef.current.set(savedId.toLowerCase(), {
          role: newTicket.reporterType,
          name: cleanName,
          ticketNo: savedTicketNo
        });
        try {
          const raw = JSON.parse(localStorage.getItem(SERVICE_DESK_SHARED_KEY) || '[]');
          const list = Array.isArray(raw) ? raw : [];
          const filtered = list.filter((x: any) => String(x?.id || '').toLowerCase() !== savedId.toLowerCase());
          localStorage.setItem(
            SERVICE_DESK_SHARED_KEY,
            JSON.stringify([
              {
                id: savedId,
                ticketNo: savedTicketNo,
                lab: newTicket.lab.trim(),
                workstation: wsCode,
                reportedBy: cleanName,
                reporterType: newTicket.reporterType,
                reporterRole: newTicket.reporterType,
                priority: finalPriority,
                description: cleanDesc,
                attachmentUrl: null,
                status: 'OPEN'
              },
              ...filtered
            ])
          );
        } catch {}
      }

      setIsAddTicketModalOpen(false);
      setManualPriorityOverride(false);
      setManualCategoryOverride(false);
      setNewTicket({
        lab: labOptions[0] || '',
        workstation: '',
        reportedBy: '',
        reporterType: 'STUDENT',
        category: 'HARDWARE',
        priority: 'MEDIUM',
        description: ''
      });

      broadcastRealtime('PROBLEM_REPORT_CREATED', {
        id: savedId,
        ticketNo: savedTicketNo,
        priority: finalPriority,
        workstation: wsCode,
        lab: newTicket.lab.trim(),
        reporterType: newTicket.reporterType,
        reportedBy: cleanName
      });
      if (critOrUrg) {
        broadcastRealtime('ANALYTICS_CRITICAL_UPDATED', {
          id: savedId,
          priority: finalPriority,
          workstation: wsCode,
          lab: newTicket.lab.trim()
        });
      }

      await syncOperationsFromBackend();

      notify(
        critOrUrg
          ? `${newTicket.reporterType === 'FACULTY' ? 'Faculty' : 'Student'} report auto-classified ${finalPriority} — queued in Usage Analytics for costing & Inventory transfer.`
          : `${newTicket.reporterType === 'FACULTY' ? 'Faculty' : 'Student'} report recorded as ${finalPriority} for ${wsCode}.`
      );
    } catch (err: any) {
      notify(
        err?.response?.data?.error?.message ||
          err?.response?.data?.message ||
          'Failed to save fault ticket to PostgreSQL.'
      );
    }
  };

  const handleUpdateTicketStatus = async (id: string, nextStatus: ServiceTicket['status']) => {
    const targetTicket = tickets.find((t) => t.id === id);
    if (targetTicket && isCriticalOrUrgent(targetTicket.priority)) {
      notify('Critical & Urgent reports automatically mirror their live Usage Analytics / Inventory status.');
      return;
    }

    if (isValidGuid(id)) {
      try {
        await apiClient.patch(`/api/v1/problem-reports/${id}/status`, {
          status: mapTicketStatusToBackendPayload(nextStatus)
        });
      } catch (err: any) {
        notify(
          err?.response?.data?.error?.message ||
            'Failed to update ticket status in PostgreSQL.'
        );
        return;
      }
    }

    setTickets((prev) =>
      prev.map((t) =>
        t.id === id
          ? {
              ...t,
              status: nextStatus,
              slaDeadline:
                nextStatus === 'RESOLVED'
                  ? 'Resolved'
                  : nextStatus === 'CLOSED'
                    ? 'Cancelled'
                    : t.slaDeadline,
              resolutionTime: nextStatus === 'RESOLVED' ? 'Resolved just now' : t.resolutionTime
            }
          : t
      )
    );

    if (nextStatus === 'RESOLVED' && targetTicket?.workstation) {
      setSessions((prev) =>
        prev.map((s) =>
          canonicalPcTag(s.pcId) === canonicalPcTag(targetTicket.workstation) && s.status === 'FLAGGED'
            ? { ...s, status: 'RUNNING' }
            : s
        )
      );
    }

    const displayLabel =
      nextStatus === 'OPEN'
        ? 'PENDING'
        : nextStatus === 'CLOSED'
          ? 'CANCELLED'
          : nextStatus.replace('_', ' ');

    broadcastRealtime('PROBLEM_REPORT_UPDATED', {
      id,
      status: nextStatus === 'CLOSED' ? 'CANCELLED' : nextStatus
    });
    notify(`Ticket updated to ${displayLabel} in PostgreSQL.`);
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCommentText.trim() || !selectedTicketDetails) return;
    const text = newCommentText.trim();
    const newComment = {
      id: `C-${Date.now()}`,
      author: getCurrentUser()?.fullName || getCurrentUser()?.name || 'Admin Operator',
      text,
      time: 'Just now'
    };

    if (isValidGuid(selectedTicketDetails.id)) {
      await apiClient
        .post(`/api/v1/problem-reports/${selectedTicketDetails.id}/comments`, {
          author: newComment.author,
          comment: text,
          text
        })
        .catch(() => {});
    }

    setTickets((prev) =>
      prev.map((t) =>
        t.id === selectedTicketDetails.id ? { ...t, comments: [...(t.comments || []), newComment] } : t
      )
    );
    setNewCommentText('');
    notify(`Added inspection log to Ticket ${selectedTicketDetails.ticketNo || selectedTicketDetails.id}.`);
  };

  const handleConfirmDeleteTicket = async () => {
    if (!deletingTicketId) return;
    const targetTicket = tickets.find((t) => t.id === deletingTicketId);
    if (isValidGuid(deletingTicketId)) {
      try {
        await apiClient.delete(`/api/v1/problem-reports/${deletingTicketId}`);
      } catch (err: any) {
        notify(
          err?.response?.data?.error?.message ||
            'Failed to delete service ticket from PostgreSQL.'
        );
        setDeletingTicketId(null);
        return;
      }
    }
    livePhotoMapRef.current.delete(deletingTicketId.toLowerCase());
    if (targetTicket?.ticketNo) {
      livePhotoMapRef.current.delete(targetTicket.ticketNo.toLowerCase());
    }
    try {
      const raw = JSON.parse(localStorage.getItem(TICKET_PHOTOS_CACHE_KEY) || '{}');
      if (raw && typeof raw === 'object') {
        delete raw[deletingTicketId.toLowerCase()];
        if (targetTicket?.ticketNo) delete raw[targetTicket.ticketNo.toLowerCase()];
        localStorage.setItem(TICKET_PHOTOS_CACHE_KEY, JSON.stringify(raw));
      }
    } catch {}
    setTickets((prev) => prev.filter((t) => t.id !== deletingTicketId));
    if (selectedTicketDetails?.id === deletingTicketId) setSelectedTicketDetails(null);
    broadcastRealtime('PROBLEM_REPORT_UPDATED', { deletedId: deletingTicketId });
    broadcastRealtime('ANALYTICS_CRITICAL_UPDATED', { deletedId: deletingTicketId });
    notify(`Deleted Service Ticket ${targetTicket?.ticketNo || deletingTicketId} from PostgreSQL.`);
    setDeletingTicketId(null);
  };

  const handleExportCsv = () => {
    const csvRows = [
      ['Ticket ID', 'Report Type', 'Lab', 'Workstation', 'Reporter', 'Priority', 'Detection', 'Status', 'Inventory Status', 'Details'],
      ...tickets.map((t) => [
        t.ticketNo || t.id,
        t.reporterType === 'FACULTY' ? 'Faculty' : 'Student',
        `"${t.lab}"`,
        t.workstation,
        `"${t.reportedBy}"`,
        t.priority,
        `"${(t.detectedReason || '').replace(/"/g, '""')}"`,
        t.status === 'OPEN' ? 'PENDING' : t.status === 'CLOSED' ? 'CANCELLED' : t.status,
        t.inInventory
          ? t.inventoryStatus || 'PENDING'
          : isCriticalOrUrgent(t.priority)
          ? 'USAGE_ANALYTICS'
          : 'DIRECT_DESK',
        `"${(t.description || '').replace(/"/g, '""')}"`
      ])
    ];
    const csvContent = 'data:text/csv;charset=utf-8,' + csvRows.map((e) => e.join(',')).join('\n');
    const link = document.createElement('a');
    link.setAttribute('href', encodeURI(csvContent));
    link.setAttribute('download', `ServiceDesk_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    notify('Exported Service Desk ledger to CSV.');
  };

  // Filtered Lists
  const filteredSessions = useMemo(() => {
    return (sessions || []).filter(Boolean).filter((s) => sessionStatusFilter === 'ALL' || s.status === sessionStatusFilter);
  }, [sessions, sessionStatusFilter]);

  const filteredTickets = useMemo(() => {
    return (tickets || []).filter(Boolean).filter((t) => {
      const matchesRole = reporterRoleFilter === 'ALL' || t.reporterType === reporterRoleFilter;
      const matchesPriority =
        priorityFilter === 'ALL' ||
        (priorityFilter === 'CRITICAL_URGENT' ? isCriticalOrUrgent(t.priority) : t.priority === priorityFilter);
      const matchesStatus = ticketStatusFilter === 'ALL' || t.status === ticketStatusFilter;
      return matchesRole && matchesPriority && matchesStatus;
    });
  }, [tickets, reporterRoleFilter, priorityFilter, ticketStatusFilter]);

  // Dynamic KPIs
  const criticalUrgentCount = tickets.filter(
    (t) => isCriticalOrUrgent(t.priority) && t.status !== 'RESOLVED' && t.status !== 'CLOSED'
  ).length;
  const inProgressCount = tickets.filter((t) => t.status === 'IN_PROGRESS').length;
  const openCount = tickets.filter((t) => t.status === 'OPEN').length;
  const resolvedCount = tickets.filter((t) => t.status === 'RESOLVED').length;
  const facultyTicketsCount = tickets.filter((t) => t.reporterType === 'FACULTY').length;
  const studentTicketsCount = tickets.filter((t) => t.reporterType === 'STUDENT').length;

  const deletingTicketObj = useMemo(
    () => (deletingTicketId ? tickets.find((t) => t.id === deletingTicketId) || null : null),
    [deletingTicketId, tickets]
  );

  const getPriorityBadgeClass = (priority: ServiceTicket['priority']) => {
    switch (priority) {
      case 'CRITICAL':
        return 'bg-rose-600 text-white font-black shadow-[0_2px_0_#881337]';
      case 'URGENT':
        return 'bg-orange-600 text-white font-black shadow-[0_2px_0_#7c2d12]';
      case 'HIGH':
        return 'bg-amber-500 text-slate-950 font-black shadow-[0_2px_0_#78350f]';
      case 'MEDIUM':
        return 'bg-blue-600 text-white font-bold';
      case 'LOW':
        return 'bg-teal-600 text-white font-bold';
      default:
        return 'bg-slate-200 text-slate-700';
    }
  };

  const renderCriticalInventoryBadge = (ticket: ServiceTicket) => {
    if (!ticket.inInventory && !ticket.inventoryStatus) {
      return (
        <span
          title="Auto-queued in Usage Analytics for cost review before Move to Inventory."
          className="inline-flex flex-col items-center px-2.5 py-1 rounded-xl text-[10px] font-mono font-black border bg-indigo-600 text-white border-indigo-700"
        >
          <span>IN ANALYTICS</span>
          <span className="text-[8px] opacity-95">AWAITING INVENTORY</span>
        </span>
      );
    }

    const inv =
      normalizeDynamicInventoryStatus(ticket.inventoryStatus) ||
      (ticket.status === 'RESOLVED'
        ? 'COMPLETED'
        : ticket.status === 'IN_PROGRESS'
          ? 'IN_PROGRESS'
          : ticket.status === 'CLOSED'
            ? 'REJECTED'
            : 'PENDING');

    if (inv === 'COMPLETED') {
      return (
        <span
          title="Live status mirrored from PostgreSQL Inventory."
          className="inline-flex flex-col items-center px-2.5 py-1 rounded-xl text-[10px] font-mono font-black border bg-emerald-500 text-white border-emerald-600"
        >
          <span>RESOLVED</span>
          <span className="text-[8px] opacity-95">INVENTORY: COMPLETED</span>
        </span>
      );
    }

    if (inv === 'IN_TRANSIT' || inv === 'IN_PROGRESS') {
      return (
        <span
          title="Live status mirrored from PostgreSQL Inventory."
          className="inline-flex flex-col items-center px-2.5 py-1 rounded-xl text-[10px] font-mono font-black border bg-amber-500 text-slate-950 border-amber-600"
        >
          <span>IN PROGRESS</span>
          <span className="text-[8px] opacity-90">INVENTORY: {formatStatusLabel(inv)}</span>
        </span>
      );
    }

    if (inv === 'REJECTED') {
      return (
        <span
          title="Live status mirrored from PostgreSQL Inventory."
          className="inline-flex flex-col items-center px-2.5 py-1 rounded-xl text-[10px] font-mono font-black border bg-slate-700 text-rose-200 border-slate-800"
        >
          <span>REJECTED</span>
          <span className="text-[8px] opacity-95">INVENTORY: REJECTED</span>
        </span>
      );
    }

    return (
      <span
        title="Live status mirrored from PostgreSQL Inventory."
        className="inline-flex flex-col items-center px-2.5 py-1 rounded-xl text-[10px] font-mono font-black border bg-blue-600 text-white border-blue-700"
      >
        <span>{formatStatusLabel(inv)}</span>
        <span className="text-[8px] opacity-95">INVENTORY: {formatStatusLabel(inv)}</span>
      </span>
    );
  };

  return (
    <div className="ops-shell p-5 sm:p-7 rounded-[2.5rem] space-y-6 font-sans select-none">
      <style>{`
        .ops-shell {
          background: linear-gradient(180deg, #ffffff 0%, #f1f5f9 100%);
          border: 2px solid #cbd5e1;
          box-shadow: 0 10px 0 #94a3b8, 0 22px 45px -10px rgba(15, 23, 42, 0.25), inset 0 2px 0 #ffffff;
        }
      `}</style>

      <datalist id="lab-room-list">
        {labOptions.map((l) => (
          <option key={l} value={l} />
        ))}
      </datalist>

      <datalist id="ws-node-list">
        {workstationOptions.map((ws) => (
          <option key={ws} value={ws} />
        ))}
      </datalist>

      {/* 1. COMMAND HEADER */}
      <div className="p-5 sm:p-6 rounded-3xl bg-gradient-to-r from-slate-950 via-blue-950 to-slate-900 text-white border-2 border-cyan-500/40 shadow-[0_8px_0_#0f172a] space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="p-3.5 bg-gradient-to-br from-emerald-400 to-cyan-500 text-slate-950 rounded-2xl shadow-[0_5px_0_#064e3b]">
              <Wrench className="w-7 h-7 stroke-[2.5]" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-0.5 bg-emerald-500/20 text-emerald-300 rounded-full font-mono font-black text-[10px] border border-emerald-400/40 flex items-center gap-1.5">
                  <Radio className="w-3 h-3 text-emerald-400 animate-pulse" />
                  <span>LIVE POSTGRESQL AUTO-DETECT &amp; INVENTORY SYNC • {liveClock}</span>
                </span>
                {criticalUrgentCount > 0 && (
                  <span className="px-2.5 py-0.5 bg-rose-500/25 text-rose-300 border border-rose-400/50 rounded-full text-[10px] font-mono font-black flex items-center gap-1">
                    <ShieldAlert className="w-3 h-3 text-rose-400" /> {criticalUrgentCount} CRITICAL / URGENT
                  </span>
                )}
              </div>
              <h2 className="text-xl sm:text-2xl font-black text-white tracking-tight mt-1">
                Issues, Fault Dispatch &amp; Active Sessions
              </h2>
              <p className="text-xs text-slate-300 mt-0.5 font-medium">
                Auto-detects Critical, Urgent &amp; Medium from Faculty &amp; Student reports • Critical/Urgent sync to Usage Analytics &amp; Inventory
                {activeCampus ? ` • ${activeCampus}` : ''}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void syncOperationsFromBackend()}
              className="px-3.5 py-2.5 bg-slate-800 hover:bg-slate-700 text-cyan-300 font-black text-xs rounded-2xl border border-slate-600 shadow-[0_4px_0_#020617] cursor-pointer flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingData ? 'animate-spin' : ''}`} />
              <span>Sync Live</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setManualPriorityOverride(false);
                setManualCategoryOverride(false);
                setIsAddTicketModalOpen(true);
              }}
              className="px-4 py-2.5 bg-gradient-to-r from-cyan-400 to-blue-500 hover:from-cyan-300 hover:to-blue-400 text-slate-950 font-black text-xs rounded-2xl shadow-[0_4px_0_#1e3a8a] flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4 stroke-[3]" /> File Fault Ticket
            </button>

            {activeTab === 'SESSIONS' && (
              <button
                type="button"
                onClick={() => setIsNewSessionModalOpen(true)}
                className="px-4 py-2.5 bg-gradient-to-r from-emerald-400 to-teal-500 text-slate-950 font-black text-xs rounded-2xl shadow-[0_4px_0_#064e3b] flex items-center gap-1.5 cursor-pointer"
              >
                <Tv className="w-4 h-4" /> Launch Session
              </button>
            )}
          </div>
        </div>

        {/* Clean 2-Tab Navigation Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-white/15">
          <div className="flex items-center gap-2 text-xs font-black">
            <button
              type="button"
              onClick={() => setActiveTab('SERVICE_DESK')}
              className={`px-4 py-2 rounded-xl transition cursor-pointer flex items-center gap-1.5 ${
                activeTab === 'SERVICE_DESK'
                  ? 'bg-amber-400 text-slate-950 shadow-[0_3px_0_#78350f]'
                  : 'bg-slate-900 text-slate-300 hover:text-white border border-slate-700'
              }`}
            >
              <Zap className="w-3.5 h-3.5" />
              <span>Inspection &amp; Fault Dispatch ({tickets.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('SESSIONS')}
              className={`px-4 py-2 rounded-xl transition cursor-pointer flex items-center gap-1.5 ${
                activeTab === 'SESSIONS'
                  ? 'bg-emerald-400 text-slate-950 shadow-[0_3px_0_#065f46]'
                  : 'bg-slate-900 text-slate-300 hover:text-white border border-slate-700'
              }`}
            >
              <Tv className="w-3.5 h-3.5" />
              <span>Active Sessions ({sessions.length})</span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleExportCsv}
            className="px-3.5 py-1.5 bg-white/10 hover:bg-white/20 text-white rounded-xl text-xs font-bold border border-white/20 transition cursor-pointer flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5 text-emerald-300" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {/* 2. 4 CLICKABLE SUMMARY KPI CARDS */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => {
            setActiveTab('SERVICE_DESK');
            setPriorityFilter('CRITICAL_URGENT');
            setTicketStatusFilter('ALL');
          }}
          className="text-left p-5 rounded-3xl bg-gradient-to-br from-rose-600 via-rose-700 to-rose-950 text-white border-2 border-rose-400/50 shadow-[0_7px_0_#881337] cursor-pointer flex items-center justify-between"
        >
          <div>
            <span className="text-[10px] font-mono font-black uppercase text-rose-200 block">
              CRITICAL / URGENT
            </span>
            <p className="text-3xl font-black font-mono mt-0.5">{criticalUrgentCount}</p>
            <span className="text-[10px] text-rose-200 font-bold">Auto-Detected • Analytics &amp; Inventory</span>
          </div>
          <div className="p-3 rounded-2xl bg-white/15 border border-white/25">
            <AlertTriangle className="w-6 h-6 text-rose-200" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('SERVICE_DESK');
            setPriorityFilter('ALL');
            setTicketStatusFilter('OPEN');
          }}
          className="text-left p-5 rounded-3xl bg-gradient-to-br from-blue-600 via-blue-700 to-indigo-900 text-white border-2 border-blue-400/50 shadow-[0_7px_0_#1e3a8a] cursor-pointer flex items-center justify-between"
        >
          <div>
            <span className="text-[10px] font-mono font-black uppercase text-cyan-200 block">PENDING</span>
            <p className="text-3xl font-black font-mono mt-0.5">{openCount}</p>
            <span className="text-[10px] text-blue-200 font-bold">
              {facultyTicketsCount} Faculty Report • {studentTicketsCount} Student Report
            </span>
          </div>
          <div className="p-3 rounded-2xl bg-white/15 border border-white/25">
            <Clock className="w-6 h-6 text-cyan-200" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('SERVICE_DESK');
            setPriorityFilter('ALL');
            setTicketStatusFilter('IN_PROGRESS');
          }}
          className="text-left p-5 rounded-3xl bg-gradient-to-br from-amber-500 via-orange-600 to-amber-800 text-white border-2 border-amber-300/60 shadow-[0_7px_0_#78350f] cursor-pointer flex items-center justify-between"
        >
          <div>
            <span className="text-[10px] font-mono font-black uppercase text-amber-100 block">
              IN PROGRESS / TRANSIT
            </span>
            <p className="text-3xl font-black font-mono mt-0.5">{inProgressCount}</p>
            <span className="text-[10px] text-amber-100 font-bold">Active Repair &amp; Inventory</span>
          </div>
          <div className="p-3 rounded-2xl bg-white/15 border border-white/25">
            <Wrench className="w-6 h-6 text-yellow-200" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('SERVICE_DESK');
            setPriorityFilter('ALL');
            setTicketStatusFilter('RESOLVED');
          }}
          className="text-left p-5 rounded-3xl bg-gradient-to-br from-emerald-600 via-teal-700 to-emerald-900 text-white border-2 border-emerald-400/50 shadow-[0_7px_0_#064e3b] cursor-pointer flex items-center justify-between"
        >
          <div>
            <span className="text-[10px] font-mono font-black uppercase text-emerald-200 block">
              RESOLVED / COMPLETED
            </span>
            <p className="text-3xl font-black font-mono mt-0.5">{resolvedCount}</p>
            <span className="text-[10px] text-emerald-200 font-bold">Verified &amp; Completed</span>
          </div>
          <div className="p-3 rounded-2xl bg-white/15 border border-white/25">
            <Zap className="w-6 h-6 text-emerald-200" />
          </div>
        </button>
      </div>

      {/* 3A. INSPECTION & FAULT DISPATCH MATRIX */}
      {activeTab === 'SERVICE_DESK' && (
        <div className="bg-white p-5 sm:p-6 rounded-3xl border-2 border-slate-300 shadow-[0_7px_0_#cbd5e1] space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b-2 border-slate-100 pb-4">
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-slate-900 text-amber-400 rounded-2xl shadow-[0_3px_0_#78350f]">
                <Zap className="w-5 h-5" />
              </div>
              <div>
                <span className="text-[10px] font-mono font-black text-blue-600 uppercase">
                  LIVE SERVICE DESK &amp; AUTO-SEVERITY TRIAGE QUEUE
                </span>
                <h4 className="text-lg font-black text-slate-900">
                  Inspection &amp; Fault Dispatch Matrix ({filteredTickets.length})
                </h4>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-300 text-xs font-black">
                <button
                  type="button"
                  onClick={() => setReporterRoleFilter('ALL')}
                  className={`px-3 py-1 rounded-lg transition cursor-pointer ${
                    reporterRoleFilter === 'ALL' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  All ({tickets.length})
                </button>
                <button
                  type="button"
                  onClick={() => setReporterRoleFilter('FACULTY')}
                  className={`px-3 py-1 rounded-lg transition cursor-pointer ${
                    reporterRoleFilter === 'FACULTY' ? 'bg-indigo-600 text-white' : 'text-indigo-700 hover:bg-indigo-50'
                  }`}
                >
                  Faculty Report ({facultyTicketsCount})
                </button>
                <button
                  type="button"
                  onClick={() => setReporterRoleFilter('STUDENT')}
                  className={`px-3 py-1 rounded-lg transition cursor-pointer ${
                    reporterRoleFilter === 'STUDENT' ? 'bg-blue-600 text-white' : 'text-blue-700 hover:bg-blue-50'
                  }`}
                >
                  Student Report ({studentTicketsCount})
                </button>
              </div>

              <select
                value={priorityFilter}
                onChange={(e) => setPriorityFilter(e.target.value)}
                className="px-3 py-1.5 bg-slate-100 border-2 border-slate-300 rounded-xl text-xs font-black text-slate-800 outline-none cursor-pointer"
              >
                <option value="ALL">All Priorities</option>
                <option value="CRITICAL_URGENT">Critical &amp; Urgent</option>
                <option value="CRITICAL">Critical</option>
                <option value="URGENT">Urgent</option>
                <option value="HIGH">High</option>
                <option value="MEDIUM">Medium</option>
                <option value="LOW">Low</option>
              </select>

              <select
                value={ticketStatusFilter}
                onChange={(e) => setTicketStatusFilter(e.target.value)}
                className="px-3 py-1.5 bg-slate-100 border-2 border-slate-300 rounded-xl text-xs font-black text-slate-800 outline-none cursor-pointer"
              >
                <option value="ALL">All Status</option>
                <option value="OPEN">Pending</option>
                <option value="IN_PROGRESS">In Progress / In Transit</option>
                <option value="RESOLVED">Resolved / Completed</option>
                <option value="CLOSED">Cancelled / Rejected</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto rounded-2xl border-2 border-slate-200">
            <table className="w-full text-left text-xs font-semibold">
              <thead className="bg-slate-900 font-mono font-black uppercase text-[10px] text-cyan-300 border-b-2 border-slate-800">
                <tr>
                  <th className="p-3.5 whitespace-nowrap">Ticket ID</th>
                  <th className="p-3.5 whitespace-nowrap">Location &amp; Workstation</th>
                  <th className="p-3.5">Faculty &amp; Student Report</th>
                  <th className="p-3.5 whitespace-nowrap">Priority</th>
                  <th className="p-3.5 whitespace-nowrap">Workflow / SLA</th>
                  <th className="p-3.5 text-center whitespace-nowrap">Status</th>
                  <th className="p-3.5 text-center whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {filteredTickets.length > 0 ? (
                  filteredTickets.map((ticket) => {
                    const locked = isCriticalOrUrgent(ticket.priority);
                    return (
                      <tr key={ticket.id} className="hover:bg-blue-50/50 transition">
                        <td className="p-3.5 align-middle whitespace-nowrap font-mono font-black text-blue-700">
                          {ticket.ticketNo || ticket.id}
                        </td>
                        <td className="p-3.5 align-middle whitespace-nowrap">
                          <span className="font-mono font-black text-slate-900 block">{ticket.workstation}</span>
                          <span className="text-[10px] text-blue-700 font-bold block">{ticket.lab}</span>
                        </td>
                        <td className="p-3.5 align-middle max-w-xs">
                          <div className="flex items-center gap-2.5">
                            {ticket.attachmentUrl && (
                              <img
                                src={ticket.attachmentUrl}
                                alt="Evidence"
                                onClick={() => setSelectedTicketDetails(ticket)}
                                onError={(e) => {
                                  const img = e.currentTarget as HTMLImageElement;
                                  if (!img.dataset.retried && ticket.attachmentUrl && /^https?:\/\//i.test(ticket.attachmentUrl)) {
                                    img.dataset.retried = '1';
                                    try {
                                      const parsed = new URL(ticket.attachmentUrl);
                                      img.src = parsed.pathname + parsed.search;
                                      return;
                                    } catch {}
                                  }
                                  img.style.display = 'none';
                                }}
                                className="w-10 h-10 rounded-lg object-cover border border-blue-300 shrink-0 cursor-pointer hover:scale-110 transition"
                              />
                            )}
                            <div className="min-w-0">
                              <p className="text-slate-900 font-bold line-clamp-1">{ticket.description}</p>
                              <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                                <span className="text-[10px] text-slate-600 font-bold">By: {ticket.reportedBy}</span>
                                <span
                                  className={`px-1.5 py-0.5 rounded border font-mono font-black text-[9px] uppercase whitespace-nowrap ${
                                    ticket.reporterType === 'FACULTY'
                                      ? 'bg-indigo-100 text-indigo-800 border-indigo-200'
                                      : 'bg-blue-100 text-blue-800 border-blue-200'
                                  }`}
                                >
                                  {ticket.reporterType === 'FACULTY' ? 'Faculty' : 'Student'}
                                </span>
                                <span className="text-[10px] text-slate-400">• {ticket.createdDate}</span>
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="p-3.5 align-middle whitespace-nowrap">
                          <span
                            title={ticket.detectedReason || ticket.priority}
                            className={`px-2.5 py-1 rounded-xl text-[10px] font-mono uppercase inline-block ${getPriorityBadgeClass(
                              ticket.priority
                            )}`}
                          >
                            {ticket.priority}
                          </span>
                        </td>
                        <td className="p-3.5 align-middle whitespace-nowrap font-mono text-[11px] text-slate-700 font-bold">
                          <span className="flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                            <span>{ticket.slaDeadline}</span>
                          </span>
                        </td>
                        <td className="p-3.5 align-middle text-center whitespace-nowrap">
                          {locked ? (
                            renderCriticalInventoryBadge(ticket)
                          ) : (
                            <select
                              value={ticket.status}
                              onChange={(e) => void handleUpdateTicketStatus(ticket.id, e.target.value as ServiceTicket['status'])}
                              className={`px-2.5 py-1 rounded-xl text-[10px] font-mono font-black border cursor-pointer outline-none ${
                                ticket.status === 'RESOLVED'
                                  ? 'bg-emerald-500 text-white border-emerald-600'
                                  : ticket.status === 'CLOSED'
                                    ? 'bg-slate-600 text-white border-slate-700'
                                    : ticket.status === 'IN_PROGRESS'
                                      ? 'bg-amber-500 text-slate-950 border-amber-600'
                                      : 'bg-rose-600 text-white border-rose-700'
                              }`}
                            >
                              <option value="OPEN" className="bg-slate-900 text-white">PENDING</option>
                              <option value="IN_PROGRESS" className="bg-slate-900 text-amber-300">IN PROGRESS</option>
                              <option value="RESOLVED" className="bg-slate-900 text-emerald-300">RESOLVED</option>
                              <option value="CLOSED" className="bg-slate-900 text-slate-300">CANCELLED</option>
                            </select>
                          )}
                        </td>
                        <td className="p-3.5 align-middle text-center whitespace-nowrap">
                          <div className="flex items-center justify-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setSelectedTicketDetails(ticket)}
                              className="px-2.5 py-1 bg-blue-600 hover:bg-blue-500 text-white font-black rounded-lg text-[11px] transition cursor-pointer"
                            >
                              View
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeletingTicketId(ticket.id)}
                              className="p-1.5 bg-rose-50 hover:bg-rose-600 text-rose-600 hover:text-white rounded-lg border border-rose-200 transition cursor-pointer"
                              title="Delete Ticket"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-slate-400 font-bold">
                      No service desk tickets match your current filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 3B. ACTIVE WORKSTATION SESSIONS STREAM */}
      {activeTab === 'SESSIONS' && (
        <div className="bg-white p-5 sm:p-6 rounded-3xl border-2 border-slate-300 shadow-[0_7px_0_#cbd5e1] space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b-2 border-slate-100 pb-4">
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-slate-900 text-emerald-400 rounded-2xl shadow-[0_3px_0_#064e3b]">
                <Tv className="w-5 h-5" />
              </div>
              <div>
                <span className="text-[10px] font-mono font-black text-emerald-600 uppercase">LIVE TELEMETRY STREAM</span>
                <h3 className="text-lg font-black text-slate-900 tracking-tight">
                  Active Workstation Sessions ({filteredSessions.length})
                </h3>
              </div>
            </div>

            <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-2xl border border-slate-300 text-[11px] font-black">
              {['ALL', 'RUNNING', 'LOCKED', 'FLAGGED'].map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setSessionStatusFilter(st)}
                  className={`px-3 py-1.5 rounded-xl transition cursor-pointer ${
                    sessionStatusFilter === st ? 'bg-slate-900 text-cyan-300' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto rounded-2xl border-2 border-slate-200">
            <table className="w-full text-left text-xs text-slate-700 font-semibold">
              <thead className="bg-slate-900 text-cyan-300 font-mono font-black uppercase text-[10px]">
                <tr>
                  <th className="p-3.5">Student &amp; Session</th>
                  <th className="p-3.5">Workstation</th>
                  <th className="p-3.5">Duration &amp; Bandwidth</th>
                  <th className="p-3.5">Status</th>
                  <th className="p-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {filteredSessions.length > 0 ? (
                  filteredSessions.map((ses) => (
                    <tr key={ses.sessionId} className="hover:bg-blue-50/50 transition">
                      <td className="p-3.5 align-middle">
                        <span className="font-black text-slate-900 block">{ses.userName}</span>
                        <span className="text-[10px] font-mono text-blue-700">
                          {ses.sessionId}{ses.ipAddress ? ` • ${ses.ipAddress}` : ''}
                        </span>
                      </td>
                      <td className="p-3.5 align-middle font-mono font-black text-slate-900">
                        {ses.pcId} <span className="text-[10px] font-sans font-bold text-blue-700 block">{ses.labName}</span>
                      </td>
                      <td className="p-3.5 align-middle font-mono">
                        <span className="font-black text-slate-800">{formatDuration(ses.durationMinutes)}</span>
                        <span className="text-emerald-600 font-bold block">{formatBandwidth(ses.bandwidthMb)}</span>
                      </td>
                      <td className="p-3.5 align-middle">
                        <span
                          className={`px-2.5 py-1 rounded-xl font-mono font-black text-[10px] ${
                            ses.status === 'RUNNING'
                              ? 'bg-emerald-500 text-white'
                              : ses.status === 'LOCKED'
                                ? 'bg-amber-500 text-slate-950'
                                : 'bg-rose-600 text-white'
                          }`}
                        >
                          {ses.status}
                        </span>
                      </td>
                      <td className="p-3.5 align-middle text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleToggleLockSession(ses)}
                            className="px-2.5 py-1 rounded-xl bg-amber-50 hover:bg-amber-500 text-amber-800 hover:text-slate-950 border border-amber-300 font-black text-[11px] cursor-pointer"
                          >
                            {ses.status === 'LOCKED' ? 'Unlock' : 'Lock'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleFlagSessionToTicket(ses)}
                            className="px-2.5 py-1 rounded-xl bg-blue-50 hover:bg-blue-600 text-blue-700 hover:text-white border border-blue-200 font-black text-[11px] cursor-pointer"
                          >
                            File Ticket
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedSessionForTerminate(ses)}
                            className="px-2.5 py-1 rounded-xl bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 font-black text-[11px] cursor-pointer"
                          >
                            Terminate
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={5} className="p-8 text-center text-slate-400 font-bold">
                      No active workstation sessions right now.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* MODAL: LAUNCH SESSION */}
      {isNewSessionModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-white p-6 rounded-3xl shadow-[0_12px_0_#064e3b] max-w-md w-full space-y-4 border-2 border-emerald-400">
            <div className="flex justify-between items-center border-b border-slate-200 pb-3">
              <h3 className="font-black text-slate-900 text-base flex items-center gap-2">
                <Tv className="w-5 h-5 text-emerald-600" /> Launch Workstation Session
              </h3>
              <button type="button" onClick={() => setIsNewSessionModalOpen(false)} className="cursor-pointer text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={(e) => void handleCreateSession(e)} className="space-y-3 text-xs font-bold text-slate-700">
              <div>
                <label className="block mb-1">Student Name</label>
                <input
                  type="text"
                  value={sessionForm.userName}
                  onChange={(e) => setSessionForm({ ...sessionForm, userName: e.target.value })}
                  className="w-full bg-slate-50 border-2 border-slate-300 p-2.5 rounded-xl outline-none"
                  required
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1">Workstation</label>
                  <input
                    type="text"
                    list="ws-node-list"
                    placeholder="Select or type workstation"
                    value={sessionForm.pcId}
                    onChange={(e) => setSessionForm({ ...sessionForm, pcId: e.target.value })}
                    className="w-full bg-slate-50 border-2 border-slate-300 p-2.5 rounded-xl font-mono font-black"
                    required
                  />
                </div>
                <div>
                  <label className="block mb-1">Laboratory</label>
                  <input
                    type="text"
                    list="lab-room-list"
                    placeholder="Select laboratory"
                    value={sessionForm.labName}
                    onChange={(e) => setSessionForm({ ...sessionForm, labName: e.target.value })}
                    className="w-full bg-slate-50 border-2 border-slate-300 p-2.5 rounded-xl"
                    required
                  />
                </div>
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button type="button" onClick={() => setIsNewSessionModalOpen(false)} className="px-4 py-2 bg-slate-100 rounded-xl font-black cursor-pointer">
                  Cancel
                </button>
                <button type="submit" className="px-5 py-2 bg-emerald-600 text-white rounded-xl font-black cursor-pointer">
                  Launch
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: TERMINATE SESSION */}
      {selectedSessionForTerminate && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-white p-6 rounded-3xl shadow-[0_10px_0_#9f1239] max-w-sm w-full space-y-4 text-center border-2 border-rose-400">
            <div className="w-12 h-12 bg-rose-50 text-rose-600 rounded-2xl flex items-center justify-center mx-auto border border-rose-200">
              <Power className="w-6 h-6" />
            </div>
            <div>
              <h3 className="font-black text-slate-900 text-base">Terminate Session?</h3>
              <p className="text-xs text-slate-500 mt-1">
                Disconnect <strong>{selectedSessionForTerminate.userName}</strong> on <strong>{selectedSessionForTerminate.pcId}</strong>?
              </p>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => setSelectedSessionForTerminate(null)} className="flex-1 py-2.5 bg-slate-100 rounded-2xl text-xs font-bold cursor-pointer">
                Cancel
              </button>
              <button type="button" onClick={() => void handleTerminateConfirm()} className="flex-1 py-2.5 bg-rose-600 text-white rounded-2xl text-xs font-black cursor-pointer">
                Terminate
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: FILE NEW TICKET (LIVE AUTO-SEVERITY PRE-DETECTION FOR STUDENT & FACULTY) */}
      {isAddTicketModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-6 w-full max-w-md shadow-[0_12px_0_#1e3a8a] space-y-4 border-2 border-blue-400">
            <div className="flex justify-between items-center border-b border-slate-200 pb-3">
              <h4 className="text-base font-black text-slate-900 flex items-center gap-2">
                <Plus className="w-4 h-4 text-blue-600" /> File Service / Fault Ticket
              </h4>
              <button type="button" onClick={() => setIsAddTicketModalOpen(false)} className="text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleCreateTicket(e)} className="space-y-3 text-xs font-bold text-slate-700">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setNewTicket({ ...newTicket, reporterType: 'FACULTY' })}
                  className={`py-2 rounded-xl font-black border cursor-pointer ${
                    newTicket.reporterType === 'FACULTY' ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-slate-50 text-slate-600 border-slate-300'
                  }`}
                >
                  Faculty Report
                </button>
                <button
                  type="button"
                  onClick={() => setNewTicket({ ...newTicket, reporterType: 'STUDENT' })}
                  className={`py-2 rounded-xl font-black border cursor-pointer ${
                    newTicket.reporterType === 'STUDENT' ? 'bg-blue-600 text-white border-blue-600' : 'bg-slate-50 text-slate-600 border-slate-300'
                  }`}
                >
                  Student Report
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1">Laboratory</label>
                  <input
                    type="text"
                    list="lab-room-list"
                    placeholder="Select laboratory"
                    value={newTicket.lab}
                    onChange={(e) => setNewTicket({ ...newTicket, lab: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border-2 border-slate-300 rounded-xl font-bold"
                    required
                  />
                </div>
                <div>
                  <label className="block mb-1">Workstation Tag</label>
                  <input
                    type="text"
                    list="ws-node-list"
                    placeholder="Select or type workstation"
                    value={newTicket.workstation}
                    onChange={(e) => setNewTicket({ ...newTicket, workstation: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border-2 border-slate-300 rounded-xl font-mono font-black"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1">Category</label>
                  <select
                    value={newTicket.category}
                    onChange={(e) => {
                      setManualCategoryOverride(true);
                      setNewTicket({ ...newTicket, category: e.target.value as ServiceTicket['category'] });
                    }}
                    className="w-full px-3 py-2 bg-slate-50 border-2 border-slate-300 rounded-xl font-bold"
                  >
                    <option value="HARDWARE">HARDWARE</option>
                    <option value="SOFTWARE">SOFTWARE</option>
                    <option value="NETWORK">NETWORK</option>
                    <option value="POWER">POWER</option>
                    <option value="PERIPHERAL">PERIPHERAL</option>
                  </select>
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label>Priority</label>
                    {manualPriorityOverride && (
                      <button
                        type="button"
                        onClick={() => {
                          setManualPriorityOverride(false);
                          const resolved = resolveRoleAwarePriority(
                            newTicket.reporterType,
                            newTicket.priority,
                            liveFormDetection
                          );
                          setNewTicket((prev) => ({ ...prev, priority: resolved.priority }));
                        }}
                        className="text-[10px] text-blue-600 hover:underline font-mono font-black cursor-pointer"
                      >
                        Auto
                      </button>
                    )}
                  </div>
                  <select
                    value={newTicket.priority}
                    onChange={(e) => {
                      setManualPriorityOverride(true);
                      setNewTicket({ ...newTicket, priority: e.target.value as ServiceTicket['priority'] });
                    }}
                    className="w-full px-3 py-2 bg-slate-50 border-2 border-slate-300 rounded-xl text-rose-600 font-black"
                  >
                    <option value="CRITICAL">CRITICAL (Analytics → Inventory)</option>
                    <option value="URGENT">URGENT (Analytics → Inventory)</option>
                    <option value="HIGH">HIGH</option>
                    <option value="MEDIUM">MEDIUM</option>
                    <option value="LOW">LOW</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block mb-1">{newTicket.reporterType === 'FACULTY' ? 'Faculty Name' : 'Student Name'}</label>
                <input
                  type="text"
                  value={newTicket.reportedBy}
                  onChange={(e) => setNewTicket({ ...newTicket, reportedBy: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 border-2 border-slate-300 rounded-xl font-bold"
                  required
                />
              </div>

              <div>
                <label className="block mb-1">Issue Details</label>
                <textarea
                  rows={3}
                  placeholder="Describe the issue (e.g. PC won't turn on, no internet, mouse not clicking)..."
                  value={newTicket.description}
                  onChange={(e) => handleTicketDescriptionChange(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border-2 border-slate-300 rounded-xl font-medium"
                  required
                />
                {newTicket.description.trim().length >= 3 && (
                  <div className="mt-1.5 flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-slate-900 text-white text-[10px] font-mono">
                    <span className="truncate text-cyan-300">{liveFormDetection.reason}</span>
                    <span className={`px-2 py-0.5 rounded-md shrink-0 ${getPriorityBadgeClass(newTicket.priority)}`}>
                      {newTicket.priority}
                    </span>
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button type="button" onClick={() => setIsAddTicketModalOpen(false)} className="px-4 py-2 bg-slate-100 rounded-xl font-black cursor-pointer">
                  Cancel
                </button>
                <button type="submit" className="px-5 py-2 bg-blue-600 text-white rounded-xl font-black cursor-pointer">
                  Dispatch Ticket
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: VIEW TICKET DETAILS & LOGS */}
      {selectedTicketDetails && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-6 w-full max-w-lg shadow-[0_12px_0_#1e3a8a] space-y-4 border-2 border-blue-400 max-h-[92vh] overflow-y-auto">
            <div className="flex justify-between items-center border-b border-slate-200 pb-3">
              <div>
                <span className="text-[10px] font-mono font-black text-blue-600">
                  {selectedTicketDetails.ticketNo || selectedTicketDetails.id}
                </span>
                <h4 className="text-base font-black text-slate-900 flex items-center gap-2">
                  <Laptop className="w-4 h-4 text-blue-600" />
                  <span>Fault Detail ({selectedTicketDetails.workstation})</span>
                </h4>
              </div>
              <button type="button" onClick={() => setSelectedTicketDetails(null)} className="text-slate-400 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs font-medium">
              <div className="bg-slate-900 text-white p-4 rounded-2xl border border-slate-700 flex items-center justify-between gap-3">
                <div>
                  <span className="text-[10px] font-mono text-cyan-300 uppercase block">{selectedTicketDetails.lab}</span>
                  <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                    <strong className="text-white font-black text-sm">{selectedTicketDetails.reportedBy}</strong>
                    <span
                      className={`px-2 py-0.5 rounded text-[9px] font-mono font-black uppercase ${
                        selectedTicketDetails.reporterType === 'FACULTY' ? 'bg-indigo-500 text-white' : 'bg-blue-500 text-white'
                      }`}
                    >
                      {selectedTicketDetails.reporterType === 'FACULTY' ? 'Faculty' : 'Student'}
                    </span>
                  </div>
                </div>
                <span className={`px-3 py-1 rounded-xl text-[10px] font-mono uppercase ${getPriorityBadgeClass(selectedTicketDetails.priority)}`}>
                  {selectedTicketDetails.priority}
                </span>
              </div>

              {selectedTicketDetails.detectedReason && (
                <div className="px-3 py-2 rounded-xl bg-blue-50 border border-blue-200 text-[11px] font-mono font-bold text-blue-900">
                  {selectedTicketDetails.detectedReason}
                </div>
              )}

              <div>
                <span className="text-[10px] text-slate-400 font-black uppercase block">ISSUE DESCRIPTION</span>
                <p className="p-3 bg-slate-50 border-2 border-slate-200 rounded-xl text-slate-800 font-bold mt-1">
                  {selectedTicketDetails.description}
                </p>
              </div>

              {selectedTicketDetails.attachmentUrl && (
                <div className="space-y-1.5">
                  <span className="text-[10px] text-blue-600 font-black uppercase block">Uploaded Photo Evidence</span>
                  <a
                    href={selectedTicketDetails.attachmentUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-2xl overflow-hidden border-2 border-blue-200 bg-slate-950 max-h-60 flex items-center justify-center"
                  >
                    <img
                      src={selectedTicketDetails.attachmentUrl}
                      alt="Reported Issue Photo Evidence"
                      onError={(e) => {
                        const img = e.currentTarget as HTMLImageElement;
                        if (!img.dataset.retried && selectedTicketDetails.attachmentUrl && /^https?:\/\//i.test(selectedTicketDetails.attachmentUrl)) {
                          img.dataset.retried = '1';
                          try {
                            const parsed = new URL(selectedTicketDetails.attachmentUrl);
                            img.src = parsed.pathname + parsed.search;
                            return;
                          } catch {}
                        }
                        img.style.display = 'none';
                      }}
                      className="max-h-56 w-auto object-contain"
                    />
                  </a>
                </div>
              )}

              <div className="space-y-2 pt-2 border-t border-slate-200">
                <span className="text-[10px] font-black text-slate-500 uppercase block">Inspection Notes</span>
                <div className="space-y-1.5 max-h-32 overflow-y-auto pr-1">
                  {selectedTicketDetails.comments && selectedTicketDetails.comments.length > 0 ? (
                    selectedTicketDetails.comments.map((c) => (
                      <div key={c.id} className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl">
                        <div className="flex justify-between text-[10px]">
                          <strong className="text-blue-700">{c.author}</strong>
                          <span className="text-slate-400 font-mono">{c.time}</span>
                        </div>
                        <p className="text-slate-800 text-[11px] font-semibold">{c.text}</p>
                      </div>
                    ))
                  ) : (
                    <p className="text-slate-400 text-[11px]">No log entries filed yet.</p>
                  )}
                </div>

                <form onSubmit={(e) => void handleAddComment(e)} className="flex gap-2 pt-1">
                  <input
                    type="text"
                    placeholder="Add admin inspection note..."
                    value={newCommentText}
                    onChange={(e) => setNewCommentText(e.target.value)}
                    className="flex-1 px-3 py-2 bg-slate-50 border-2 border-slate-300 rounded-xl text-xs font-bold outline-none"
                  />
                  <button type="submit" className="px-4 py-2 bg-blue-600 text-white font-black text-xs rounded-xl cursor-pointer">
                    Post
                  </button>
                </form>
              </div>

              <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2">
                {isCriticalOrUrgent(selectedTicketDetails.priority) ? (
                  renderCriticalInventoryBadge(selectedTicketDetails)
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => void handleUpdateTicketStatus(selectedTicketDetails.id, 'IN_PROGRESS')}
                      className="px-3.5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs rounded-xl cursor-pointer"
                    >
                      Mark In Progress
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleUpdateTicketStatus(selectedTicketDetails.id, 'RESOLVED')}
                      className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs rounded-xl cursor-pointer"
                    >
                      Resolve Ticket
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: DELETE CONFIRMATION */}
      {deletingTicketId && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-white p-6 rounded-3xl shadow-[0_10px_0_#9f1239] max-w-sm w-full space-y-4 text-center border-2 border-rose-400">
            <div className="w-12 h-12 bg-rose-50 text-rose-600 rounded-2xl flex items-center justify-center mx-auto border border-rose-200">
              <Trash2 className="w-6 h-6" />
            </div>
            <div>
              <h3 className="font-black text-slate-900 text-base">Delete Service Ticket?</h3>
              <p className="text-xs text-slate-500 mt-1">
                Confirm permanent removal of ticket{' '}
                <strong className="font-mono text-slate-900">
                  {deletingTicketObj?.ticketNo || deletingTicketId}
                </strong>
                ?
              </p>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => setDeletingTicketId(null)} className="flex-1 py-2.5 bg-slate-100 rounded-2xl text-xs font-bold cursor-pointer">
                Cancel
              </button>
              <button type="button" onClick={() => void handleConfirmDeleteTicket()} className="flex-1 py-2.5 bg-rose-600 text-white rounded-2xl text-xs font-black cursor-pointer">
                Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export const IssueServiceDeskView = SessionsManagementView;
export default SessionsManagementView;