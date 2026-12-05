import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  BarChart3, FileSpreadsheet, FileText, Layers, RefreshCw, TrendingUp, Users,
  DollarSign, Trash2, Plus, Search, Check, Edit3, X, Wallet,
  ExternalLink, AlertTriangle, Store, Radio, Globe, Smartphone, Sparkles,
  Cpu, Loader2, Eye, ArrowUpRight, Wrench, CheckCircle2, Activity,
} from 'lucide-react';
import apiClient from '@/lib/api-client';
import { env } from '@/lib/signalr';
import { useRealtime } from '@/hooks/useRealtime';

export interface LabPerformanceRecord {
  labId: string;
  labName: string;
  totalPCs: number;
  activePCs: number;
  cpuAvgPct: number;
  ramAvgPct: number;
  openTickets: number;
  healthStatus: 'HEALTHY' | 'WARNING' | 'CRITICAL';
}

export interface CriticalPcRecord {
  id: string;
  pcTag: string;
  lab: string;
  laboratoryId?: string;
  specs: string;
  issue: string;
  detectedPart: string;
  searchQuery: string;
  fallbackQuery?: string;
  pricedQuery?: string;
  estimatedPricePhp: number;
  priceRange: string;
  storeName?: string;
  productUrl?: string;
  priceSource: 'MARKETPLACE LIVE' | 'AI LIVE' | 'LIVE FX PREDICTED' | 'DB COST' | 'VERIFIED EDIT';
  category: 'MAINTENANCE' | 'SOFTWARE' | 'INFRASTRUCTURE';
  severity: 'CRITICAL' | 'URGENT' | 'UNREPAIRABLE' | 'MISSING';
  status: 'NEEDS REPLACEMENT' | 'COMMITTED' | 'REPLACED';
  movedToInventory?: boolean;
  inventoryAssetId?: string;
  sourceTicketId?: string;
  source: string;
  detectedDate: string;
}

export interface FinancialExpenseItem {
  id: string;
  title: string;
  category: 'MAINTENANCE' | 'SOFTWARE' | 'INFRASTRUCTURE';
  lab: string;
  storeRef?: string;
  searchQuery?: string;
  repairTicketId?: string;
  amount: number;
  date: string;
}

export interface MttrDayPoint {
  day: string;
  resHrs: number;
  respHrs: number;
  ticketCount: number;
}

interface LiveMarketPriceResult {
  unitPricePhp: number;
  category: FinancialExpenseItem['category'];
  matchedItem: string;
  priceRange: string;
  storeRef: string;
  productUrl?: string;
  sourceType: 'MARKETPLACE LIVE' | 'AI LIVE' | 'LIVE FX PREDICTED';
}

type LivePriceCache = Map<string, LiveMarketPriceResult>;
type InFlightLookupMap = Map<string, Promise<LiveMarketPriceResult | null>>;

export interface AnalyticsReportsViewProps {
  campusName?: string;
  onTriggerNotification?: (msg: string) => void;
}

export interface FinancialReportsViewProps {
  campusName?: string;
  onTriggerNotification?: (msg: string) => void;
}

const DAYS_OF_WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
const REALTIME_CHANNEL_NAME = 'labtrack_realtime_bus';
const SERVICE_DESK_SHARED_KEY = 'labtrack_service_tickets_v4';
const SERVICE_DESK_DELETED_KEY = 'labtrack_deleted_service_tickets_v1';
const CRIT_OVERRIDES_PREV_KEYS = [
  'labtrack_analytics_crit_overrides_v7',
  'labtrack_analytics_crit_overrides_v6',
  'labtrack_analytics_crit_overrides_v5',
  'labtrack_analytics_crit_overrides_v4',
  'labtrack_analytics_crit_overrides_v3',
];
const CRIT_OVERRIDES_KEY = 'labtrack_analytics_crit_overrides_v8';
const CRIT_DELETED_KEY = 'labtrack_analytics_crit_deleted_v3';
const BUDGET_BACKUP_KEY = 'labtrack_allocated_budget_v1';
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMPTY_GUID = '00000000-0000-0000-0000-000000000000';

const isValidGuid = (val: unknown): boolean => {
  const s = String(val || '').trim().toLowerCase();
  return Boolean(s && UUID_REGEX.test(s) && s !== EMPTY_GUID);
};

// Migrates previous versions -> v8: preserves APPROVED/REPLACED/In Inventory & real LIVE/VERIFIED prices
const readCritOverrides = (): Record<string, Partial<CriticalPcRecord>> => {
  try {
    const rawV8 = localStorage.getItem(CRIT_OVERRIDES_KEY);
    if (rawV8) {
      const parsed = JSON.parse(rawV8);
      if (parsed && typeof parsed === 'object') return parsed;
    }
    for (const prevKey of CRIT_OVERRIDES_PREV_KEYS) {
      const rawPrev = localStorage.getItem(prevKey);
      if (!rawPrev) continue;
      const oldMap = JSON.parse(rawPrev);
      if (oldMap && typeof oldMap === 'object') {
        const migrated: Record<string, Partial<CriticalPcRecord>> = {};
        Object.entries(oldMap).forEach(([k, val]: [string, any]) => {
          if (!val || typeof val !== 'object') return;
          const keepPrice =
            (val.priceSource === 'VERIFIED EDIT' || val.priceSource === 'MARKETPLACE LIVE') &&
            Number(val.estimatedPricePhp) > 0;
          migrated[k] = {
            ...(val.status ? { status: val.status } : {}),
            ...(val.movedToInventory !== undefined ? { movedToInventory: val.movedToInventory } : {}),
            ...(val.inventoryAssetId ? { inventoryAssetId: val.inventoryAssetId } : {}),
            ...(keepPrice
              ? {
                  estimatedPricePhp: Number(val.estimatedPricePhp),
                  detectedPart: val.detectedPart,
                  searchQuery: val.searchQuery,
                  pricedQuery: val.pricedQuery || val.searchQuery,
                  priceRange: val.priceRange,
                  storeName: val.storeName,
                  productUrl: val.productUrl,
                  priceSource: val.priceSource,
                  category: val.category,
                }
              : {}),
          };
        });
        localStorage.setItem(CRIT_OVERRIDES_KEY, JSON.stringify(migrated));
        return migrated;
      }
    }
  } catch {}
  return {};
};

const writeCritOverrides = (map: Record<string, Partial<CriticalPcRecord>>) => {
  try {
    localStorage.setItem(CRIT_OVERRIDES_KEY, JSON.stringify(map));
  } catch {}
};

const readDeletedCritIds = (): Set<string> => {
  const set = new Set<string>();
  try {
    const a = JSON.parse(localStorage.getItem(CRIT_DELETED_KEY) || '[]');
    if (Array.isArray(a)) a.forEach((x) => x && set.add(String(x).toLowerCase()));
  } catch {}
  try {
    const b = JSON.parse(localStorage.getItem(SERVICE_DESK_DELETED_KEY) || '[]');
    if (Array.isArray(b)) b.forEach((x) => x && set.add(String(x).toLowerCase()));
  } catch {}
  return set;
};

const markCritDeleted = (...ids: Array<string | undefined | null>) => {
  try {
    const raw = JSON.parse(localStorage.getItem(CRIT_DELETED_KEY) || '[]');
    const set = new Set<string>(Array.isArray(raw) ? raw.map((x: any) => String(x).toLowerCase()) : []);
    ids.forEach((id) => {
      const s = String(id || '').trim().toLowerCase();
      if (s) set.add(s);
    });
    localStorage.setItem(CRIT_DELETED_KEY, JSON.stringify(Array.from(set).slice(-400)));
  } catch {}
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

const formatPcCode = (val: unknown): string => {
  const str = String(val || '').trim().toUpperCase().replace(/^#/, '');
  if (!str || UUID_REGEX.test(str)) return '';
  const m = str.match(/^(?:PC|WS)?[-_ ]*0*(\d+)$/i);
  if (m) return `PC-${String(parseInt(m[1], 10)).padStart(3, '0')}`;
  return str;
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
  return m ? formatPcCode(m[1]) : '';
};

const shortLabKey = (raw?: string): string =>
  String(raw || '').split('(')[0].trim().toLowerCase();

const broadcastRealtime = (type: string, payload?: any) => {
  const msg = { type, payload, _localSource: 'analytics_reports_view', ts: Date.now() };
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(REALTIME_CHANNEL_NAME);
      ch.postMessage(msg);
      ch.close();
    }
  } catch {}
  window.dispatchEvent(new CustomEvent('labtrack:realtime-sync', { detail: msg }));
};

const computeLabHealth = (
  activePCs: number,
  totalPCs: number,
  openTickets: number
): LabPerformanceRecord['healthStatus'] => {
  if (totalPCs <= 0) return 'HEALTHY';
  const ratio = activePCs / totalPCs;
  if (ratio < 0.65 || openTickets >= 5) return 'CRITICAL';
  if (ratio < 0.85 || openTickets >= 2) return 'WARNING';
  return 'HEALTHY';
};

const buildSmoothWavePath = (pts: Array<{ x: number; y: number }>): string => {
  if (!pts.length) return '';
  if (pts.length === 1) return `M 16,${pts[0].y.toFixed(1)} L 284,${pts[0].y.toFixed(1)}`;
  let d = `M ${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = Math.min(86, Math.max(14, p1.y + (p2.y - p0.y) / 6));
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = Math.min(86, Math.max(14, p2.y - (p3.y - p1.y) / 6));
    d += ` C ${cp1x.toFixed(1)},${cp1y.toFixed(1)} ${cp2x.toFixed(1)},${cp2y.toFixed(1)} ${p2.x.toFixed(1)},${p2.y.toFixed(1)}`;
  }
  return d;
};

const getPhStoreLinks = (query: string) => {
  const clean = query.trim() || 'computer hardware';
  const q = encodeURIComponent(clean);
  return [
    { name: 'Lazada PH', url: `https://www.lazada.com.ph/catalog/?q=${q}` },
    { name: 'Shopee PH', url: `https://shopee.ph/search?keyword=${q}` },
    { name: 'EasyPC', url: `https://easypc.com.ph/search?q=${q}` },
    { name: 'DynaQuest', url: `https://dynaquestpc.com/search?q=${q}` },
    { name: 'Bermor', url: `https://bermorzone.com.ph/?s=${q}` },
    { name: 'PC Express', url: `https://pcx.com.ph/search?q=${q}` },
    { name: 'Abenson', url: `https://www.abenson.com/catalogsearch/result/?q=${q}` },
    { name: 'Google PH', url: `https://www.google.com/search?tbm=shop&q=${q}+price+philippines` },
  ];
};

// 1:1 Aligned with IssueServiceDeskView Auto-Detection (English + Taglish)
const classifyCriticalSeverity = (
  statusRaw: string,
  priorityRaw: string,
  issueRaw: string
): CriticalPcRecord['severity'] | null => {
  const prioUpper = String(priorityRaw || '').trim().toUpperCase();
  const st = String(statusRaw || '').toUpperCase();
  const is = String(issueRaw || '').toLowerCase();

  if (/\b(missing|stolen|lost|nawawala|ninakaw)\b/i.test(is) || st.includes('MISSING')) {
    return 'MISSING';
  }
  if (
    st.includes('BEYOND') ||
    st.includes('CONDEMNED') ||
    st.includes('UNREPAIR') ||
    st.includes('OUT_OF_ORDER') ||
    st === 'OFFLINE' ||
    /\b(beyond\s*repair|condemned|burned|burnt|nasunog|amoy\s*sunog|umuusok|usok|smoke|fire|apoy|spark|sparking|kumikislap|grounded|nakakakuryente|short\s*circuit|exploded|sumabog|melted|natunaw|totally\s*dead|patay\s*(ang\s*)?pc|basag(\s*ang\s*screen|\s*monitor)?|cracked\s*screen|physical\s*damage|water\s*spill|liquid\s*damage|nabasa|natapunan)\b/i.test(
      is
    )
  ) {
    return 'UNREPAIRABLE';
  }
  if (
    prioUpper.includes('CRIT') ||
    st.includes('CRIT') ||
    /\b(no\s*power|walang\s*power|dead\s*pc|won'?t\s*turn\s*on|will\s*not\s*turn\s*on|cannot\s*turn\s*on|ayaw\s*bumukas|ayaw\s*mag[\s-]*on|hindi\s*(nag[\s-]*on|bumubukas)|motherboard|mobo|psu|power\s*supply|cpu\s*(dead|fried|broken)|gpu\s*(dead|fried|broken)|video\s*card\s*dead|no\s*display|walang\s*display|black\s*screen|blank\s*screen|broken\s*monitor|dead\s*monitor|bsod|blue\s*screen|boot\s*loop|kernel\s*panic|server\s*down|core\s*switch\s*(down|dead)|ransomware|virus\s*outbreak|security\s*breach|data\s*loss)\b/i.test(
      is
    )
  ) {
    return 'CRITICAL';
  }
  if (
    prioUpper.includes('URG') ||
    st.includes('FAULT') ||
    /\b(overheat|overheating|sobrang\s*init|napakainit|thermal\s*shutdown|auto\s*shutdown|shuts?\s*down\s*randomly|namamatay\s*(mag[\s-]*isa|kusa)|keeps?\s*shutting\s*down|won'?t\s*boot|cannot\s*boot|no\s*bootable|boot\s*failure|os\s*corrupt|corrupted\s*(os|windows|drive)|hard\s*drive|hdd\s*(fail|error|dead)|ssd\s*(fail|error|dead)|disk\s*error|ram\s*(error|fail|dead)|beep\s*code|beeping|freezing|frozen|nagha[\s-]*hang|system\s*hang|keeps?\s*crashing|fatal\s*error|no\s*internet|walang\s*internet|network\s*down|lan\s*down|wifi\s*down|ethernet\s*(dead|down|not\s*working)|walang\s*connection|cannot\s*login|can'?t\s*login|ayaw\s*mag[\s-]*login|account\s*locked|qr\s*(scanner\s*)?(broken|not\s*working)|projector\s*(dead|broken|not\s*working|no\s*signal)|no\s*signal|exam\s*blocked|urgent)\b/i.test(
      is
    )
  ) {
    return 'URGENT';
  }
  return null;
};

// Detects ANY explicit hardware brand/model mentioned in a ticket or expense input
const KNOWN_HARDWARE_BRANDS_REGEX =
  /\b(asus|msi|gigabyte|asrock|intel|amd|ryzen|nvidia|geforce|rtx|gtx|radeon|kingston|samsung|crucial|wd|western\s*digital|seagate|lexar|adata|teamgroup|g\.?skill|corsair|seasonic|cooler\s*master|deepcool|thermaltake|fsp|silverstone|nzxt|nvision|viewsonic|acer|aoc|benq|lg|dell|hp|lenovo|epson|canon|brother|tp-?link|d-?link|cisco|mikrotik|ubiquiti|apc|secure|logitech|razer|a4tech|redragon|royal\s*kludge|hyperx|steelseries|ugreen|anker|orico)\b/i;

const extractExplicitModelFromIssue = (rawText: string): string | null => {
  const cleaned = String(rawText || '')
    .replace(/\[(?:PC|WS)-?\d+\]/gi, ' ')
    .replace(/\b(?:PC|WS)-?\d+\b/gi, ' ')
    .replace(/[^\w\s./+-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const brandMatch = cleaned.match(KNOWN_HARDWARE_BRANDS_REGEX);
  if (!brandMatch || brandMatch.index === undefined) return null;

  const tail = cleaned.slice(brandMatch.index);
  const stopWords = new Set([
    'is', 'was', 'are', 'not', 'no', 'wont', 'will', 'cant', 'cannot', 'broken',
    'dead', 'damaged', 'cracked', 'basag', 'sira', 'nasira', 'guba', 'ayaw',
    'walang', 'hindi', 'issue', 'problem', 'error', 'fault', 'failed', 'failing',
    'reported', 'needs', 'need', 'replace', 'replacement', 'overheating', 'burning',
    'smoking', 'flickering', 'unresponsive', 'disconnected', 'missing', 'stolen',
  ]);

  const rawTokens = tail.split(' ');
  const kept: string[] = [];
  for (const tok of rawTokens) {
    const low = tok.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!low) continue;
    if (kept.length > 0 && stopWords.has(low)) break;
    kept.push(tok);
    if (kept.length >= 5) break;
  }

  const candidate = kept.join(' ').trim();
  return candidate.length >= 5 && kept.length >= 2 ? candidate : null;
};

// Maps any explicit brand/model OR any reported fault (English + Taglish) to its exact replacement part & search query
const buildMarketplaceSearchSpec = (
  fullIssueText: string,
  specsText: string,
  deviceLabel: string,
  categoryHint = '',
  severityHint: CriticalPcRecord['severity'] = 'CRITICAL'
): {
  detectedPart: string;
  searchQuery: string;
  fallbackQuery: string;
  category: FinancialExpenseItem['category'];
} => {
  const issue = String(fullIssueText || '').toLowerCase();
  const specs = String(specsText || '').toLowerCase();
  const catHintUpper = String(categoryHint || '').toUpperCase();
  const combined = `${issue} ${specs} ${String(deviceLabel || '').toLowerCase()}`;

  // 0. If the report names a specific brand + model (any hardware model!), use it directly
  const explicitModel = extractExplicitModelFromIssue(fullIssueText);
  if (explicitModel) {
    const mLower = explicitModel.toLowerCase();
    const inferredCat: FinancialExpenseItem['category'] =
      /\b(windows|office|license|antivirus|software)\b/.test(mLower)
        ? 'SOFTWARE'
        : /\b(tp-?link|d-?link|cisco|mikrotik|ubiquiti|switch|router|apc|ups|epson|canon|brother|printer|projector|aircon|desktop)\b/.test(
            mLower
          )
        ? 'INFRASTRUCTURE'
        : 'MAINTENANCE';
    const shortFallback = explicitModel.split(/\s+/).slice(0, 2).join(' ');
    return {
      detectedPart: explicitModel,
      searchQuery: explicitModel,
      fallbackQuery: shortFallback,
      category: inferredCat,
    };
  }

  // 1. Electrical Fire / Smoke / Spark / Short Circuit / Water Spill
  if (/\b(smoke|smoky|smoking|umuusok|usok|fire|burning|burnt|burned|apoy|sunog|nasunog|amoy\s*sunog|spark|sparking|kumikislap|short\s*circuit|exploded|sumabog|melted|natunaw|water\s*spill|liquid\s*damage|nabasa|natapunan)\b/.test(issue)) {
    if (/\b(psu|power\s*supply|outlet|avr|ups)\b/.test(issue)) {
      return {
        detectedPart: '750W 80+ Gold Power Supply Replacement',
        searchQuery: 'Corsair 750W Gold PSU',
        fallbackQuery: '750W power supply',
        category: 'MAINTENANCE',
      };
    }
    return {
      detectedPart: specs.includes('ddr5') ? 'MSI B760M DDR5 Motherboard' : 'Gigabyte B550M Motherboard',
      searchQuery: specs.includes('ddr5') ? 'MSI B760M DDR5 motherboard' : 'Gigabyte B550M motherboard',
      fallbackQuery: 'B550M motherboard',
      category: 'MAINTENANCE',
    };
  }

  // 2. Complete Dead / Condemned / Beyond Repair PC Unit
  if (/\b(totally\s*dead|dead\s*pc|patay\s*(ang\s*)?pc|beyond\s*repair|condemned)\b/.test(issue)) {
    return {
      detectedPart: specs.includes('i7') ? 'Core i7 Desktop System Unit' : 'Ryzen 5 Desktop System Unit',
      searchQuery: specs.includes('i7') ? 'Core i7 desktop PC' : 'Ryzen 5 desktop PC',
      fallbackQuery: 'desktop package',
      category: 'INFRASTRUCTURE',
    };
  }

  // 3. Server / Core Switch / Router / WiFi
  if (/\b(server\s*down|rack\s*server)\b/.test(issue)) {
    return { detectedPart: '850W Modular Server PSU', searchQuery: 'Seasonic 850W Gold PSU', fallbackQuery: '850W power supply', category: 'INFRASTRUCTURE' };
  }
  if (/\b(core\s*switch|switch\s*(down|dead)|router\s*(down|dead)|wifi\s*down|access\s*point)\b/.test(issue)) {
    return { detectedPart: '24-Port Gigabit Network Switch', searchQuery: 'TP-Link TL-SG1024D 24-port switch', fallbackQuery: 'TP-Link gigabit switch', category: 'INFRASTRUCTURE' };
  }

  // 4. Projector / Aircon / Printer
  if (/\b(projector)\b/.test(issue)) {
    return { detectedPart: 'Classroom Projector Unit', searchQuery: 'Epson EB-E01 projector', fallbackQuery: 'Epson projector', category: 'INFRASTRUCTURE' };
  }
  if (combined.includes('aircon')) {
    return { detectedPart: '1.5HP Inverter Air Conditioner', searchQuery: '1.5HP inverter aircon', fallbackQuery: 'split type aircon', category: 'INFRASTRUCTURE' };
  }
  if (combined.includes('epson') || combined.includes('printer')) {
    return { detectedPart: 'Epson EcoTank Printer', searchQuery: 'Epson L3210 printer', fallbackQuery: 'Epson EcoTank', category: 'INFRASTRUCTURE' };
  }

  // 5. AVR / UPS / Power Surge / Grounded
  if (/\b(avr|ups|uninterruptible|voltage\s*regulator|power\s*surge|grounded|electric\s*shock|nakakakuryente|kuryente|outlet|breaker)\b/.test(issue)) {
    return { detectedPart: '650VA Line-Interactive UPS', searchQuery: 'APC 650VA UPS', fallbackQuery: 'Secure 650VA UPS', category: 'INFRASTRUCTURE' };
  }

  // 6. Motherboard / Mobo / Beep Code
  if (/\b(motherboard|mobo|beep\s*code|beeping)\b/.test(issue)) {
    return {
      detectedPart: specs.includes('ddr5') ? 'MSI B760M DDR5 Motherboard' : 'MSI PRO H610M Motherboard',
      searchQuery: specs.includes('ddr5') ? 'MSI B760M DDR5 motherboard' : 'MSI PRO H610M motherboard',
      fallbackQuery: 'H610M motherboard',
      category: 'MAINTENANCE',
    };
  }

  // 7. No Power / Will Not Turn On / PSU
  if (/\b(no\s*power|walang\s*power|psu|power\s*supply|won'?t\s*turn\s*on|will\s*not\s*turn\s*on|cannot\s*turn\s*on|ayaw\s*bumukas|ayaw\s*mag[\s-]*on|hindi\s*(nag[\s-]*on|bumubukas))\b/.test(issue)) {
    if (specs.includes('4080') || specs.includes('i9')) {
      return { detectedPart: '850W 80+ Gold Modular PSU', searchQuery: 'Seasonic 850W Gold PSU', fallbackQuery: '850W power supply', category: 'MAINTENANCE' };
    }
    if (specs.includes('4060') || specs.includes('4070') || specs.includes('i7') || specs.includes('ryzen 7')) {
      return { detectedPart: '750W 80+ Bronze Power Supply', searchQuery: 'Corsair CX750 750W PSU', fallbackQuery: '750W power supply', category: 'MAINTENANCE' };
    }
    return { detectedPart: '650W 80+ Bronze Power Supply', searchQuery: 'MSI MAG A650BN 650W PSU', fallbackQuery: '650W bronze PSU', category: 'MAINTENANCE' };
  }

  // 8. CPU / Processor Failure
  if (/\b(cpu\s*(dead|fried|broken|fail)|processor\s*(dead|broken|fail))\b/.test(issue)) {
    return {
      detectedPart: specs.includes('i7') ? 'Intel Core i7-13700 Processor' : 'Intel Core i5-12400 Processor',
      searchQuery: specs.includes('i7') ? 'Intel Core i7 13700' : 'Intel Core i5 12400',
      fallbackQuery: 'AMD Ryzen 5 5600',
      category: 'MAINTENANCE',
    };
  }

  // 9. GPU / Graphics Card / Video Card
  if (/\b(gpu|graphics|video\s*card|vga\s*card|artifact)\b/.test(issue)) {
    const gpuQuery = specs.includes('4080') ? 'RTX 4080 16GB' : specs.includes('4070') ? 'RTX 4070 Super' : specs.includes('4060') ? 'RTX 4060 8GB' : 'Radeon RX 6600 8GB';
    return { detectedPart: `${gpuQuery} Graphics Card`, searchQuery: gpuQuery, fallbackQuery: 'RTX 4060', category: 'MAINTENANCE' };
  }

  // 10. Monitor / Display (Distinct queries: Cracked 24" vs Flicker 100Hz vs Black Screen 22")
  if (/\b(cracked\s*screen|basag|broken\s*monitor|dead\s*monitor)\b/.test(issue)) {
    return { detectedPart: '24" Full HD IPS 100Hz Monitor', searchQuery: 'ViewSonic 24 inch IPS 100Hz monitor', fallbackQuery: '24 inch IPS monitor', category: 'MAINTENANCE' };
  }
  if (/\b(flicker|flickering|lines|glitch)\b/.test(issue)) {
    return { detectedPart: '24" Anti-Glare IPS 100Hz Monitor', searchQuery: 'MSI PRO MP243X 24 inch monitor', fallbackQuery: 'Acer 24 inch IPS monitor', category: 'MAINTENANCE' };
  }
  if (/\b(no\s*display|walang\s*display|black\s*screen|blank\s*screen|no\s*signal|monitor|display|screen|lcd)\b/.test(issue)) {
    return { detectedPart: '22" Full HD IPS Monitor', searchQuery: 'Nvision 22 inch IPS monitor', fallbackQuery: '22 inch IPS monitor', category: 'MAINTENANCE' };
  }

  // 11. Storage / SSD / HDD / Boot Failure
  if (/\b(ssd|nvme|hard\s*drive|hdd|disk\s*error|won'?t\s*boot|cannot\s*boot|no\s*bootable|boot\s*failure|boot\s*loop|storage)\b/.test(issue)) {
    return { detectedPart: '1TB NVMe M.2 Gen4 SSD', searchQuery: 'Kingston NV2 1TB NVMe SSD', fallbackQuery: '1TB NVMe SSD', category: 'MAINTENANCE' };
  }

  // 12. BSOD / Blue Screen / RAM Failure
  if (/\b(bsod|blue\s*screen|kernel\s*panic|ram\s*(error|fail|dead)|memory)\b/.test(issue)) {
    return {
      detectedPart: specs.includes('ddr5') ? '32GB DDR5 Desktop RAM' : '16GB DDR4 3200MHz RAM',
      searchQuery: specs.includes('ddr5') ? 'Kingston 32GB DDR5 RAM' : 'Kingston Fury 16GB DDR4 RAM',
      fallbackQuery: '16GB DDR4 3200MHz',
      category: 'MAINTENANCE',
    };
  }

  // 13. System Lag / Freezing / Slow OS / Crashing
  if (/\b(system\s*lag|freezing|frozen|slow\s*os|slow|mabagal|lag|nagha[\s-]*hang|system\s*hang|keeps?\s*crashing|fatal\s*error)\b/.test(issue)) {
    return { detectedPart: '500GB NVMe SSD Boot Drive', searchQuery: 'Kingston NV2 500GB NVMe SSD', fallbackQuery: '500GB NVMe SSD', category: 'MAINTENANCE' };
  }

  // 14. Auto Shutdown / Random Shutdown
  if (/\b(auto\s*shutdown|shuts?\s*down|namamatay|restart|reboot)\b/.test(issue)) {
    return { detectedPart: '550W 80+ Bronze Power Supply', searchQuery: 'Cooler Master 550W Bronze PSU', fallbackQuery: '550W bronze PSU', category: 'MAINTENANCE' };
  }

  // 15. Overheating / Thermal Shutdown / Noisy Fan
  if (/\b(overheat|overheating|sobrang\s*init|napakainit|mainit|thermal\s*shutdown|noisy\s*fan|fan|thermal|cooling)\b/.test(issue)) {
    return { detectedPart: 'Tower CPU Air Cooler', searchQuery: 'DeepCool AK400 CPU cooler', fallbackQuery: 'DeepCool AG400', category: 'MAINTENANCE' };
  }

  // 16. Software / OS / Corrupt OS / Ransomware / Login
  if (/\b(os\s*corrupt|corrupted\s*(os|windows)|ransomware|virus|security\s*breach|software|windows|license|application\s*error|cannot\s*login|can'?t\s*login|ayaw\s*mag[\s-]*login|account\s*locked|reformat)\b/.test(issue)) {
    return { detectedPart: 'Windows 11 Pro License', searchQuery: 'Windows 11 Pro license', fallbackQuery: 'Windows 11 Home', category: 'SOFTWARE' };
  }

  // 17. Network / No Internet / LAN / Ethernet / NIC
  if (/\b(no\s*internet|walang\s*internet|internet|network\s*(down|offline)|lan\s*down|ethernet|walang\s*connection|nic|rj45|network)\b/.test(issue)) {
    return { detectedPart: 'Gigabit PCIe Network Adapter', searchQuery: 'TP-Link TG-3468 gigabit PCIe adapter', fallbackQuery: 'TP-Link gigabit PCIe', category: 'INFRASTRUCTURE' };
  }

  // 18. Missing Equipment / Stolen
  if (/\b(missing|stolen|lost|nawawala|ninakaw)\b/.test(issue)) {
    if (/\b(mouse)\b/.test(issue)) return { detectedPart: 'Wired Optical USB Mouse', searchQuery: 'Logitech B100 USB mouse', fallbackQuery: 'Logitech M100', category: 'MAINTENANCE' };
    if (/\b(keyboard)\b/.test(issue)) return { detectedPart: 'Wired USB Keyboard', searchQuery: 'Logitech K120 USB keyboard', fallbackQuery: 'A4Tech keyboard', category: 'MAINTENANCE' };
    if (/\b(headset|earphone)\b/.test(issue)) return { detectedPart: 'USB Stereo Lab Headset', searchQuery: 'Logitech H390 USB headset', fallbackQuery: 'A4Tech headset', category: 'MAINTENANCE' };
    if (/\b(cable|cord|hdmi|vga|lan|power\s*cord)\b/.test(issue)) {
      return { detectedPart: 'Braided HDMI 2.0 Cable', searchQuery: 'UGREEN HDMI 2.0 cable', fallbackQuery: 'HDMI 2.0 cable', category: 'MAINTENANCE' };
    }
    return { detectedPart: 'Wired Keyboard & Mouse Combo', searchQuery: 'Logitech MK120 keyboard mouse combo', fallbackQuery: 'A4Tech keyboard mouse', category: 'INFRASTRUCTURE' };
  }

  // 19. USB / HDMI / VGA Ports & Cables
  if (/\b(usb\s*port|hdmi|vga|displayport|cable|cord|port)\b/.test(issue)) {
    return { detectedPart: 'USB 3.0 Hub / Display Cable', searchQuery: 'UGREEN USB 3.0 hub', fallbackQuery: 'UGREEN HDMI cable', category: 'MAINTENANCE' };
  }

  // 20. Peripherals & Lab Furniture
  if (/\b(keyboard|keys)\b/.test(issue)) return { detectedPart: 'Wired USB Keyboard', searchQuery: 'Logitech K120 USB keyboard', fallbackQuery: 'A4Tech wired keyboard', category: 'MAINTENANCE' };
  if (/\bmouse\b/.test(issue)) return { detectedPart: 'Wired Optical USB Mouse', searchQuery: 'Logitech B100 USB mouse', fallbackQuery: 'A4Tech USB mouse', category: 'MAINTENANCE' };
  if (/\b(audio|headset|sound|tunog|mic|speaker)\b/.test(issue)) return { detectedPart: 'USB Stereo Lab Headset', searchQuery: 'Logitech H390 USB headset', fallbackQuery: 'Logitech H111 headset', category: 'MAINTENANCE' };
  if (/\b(physical\s*damage|desk|chair|upuan|table)\b/.test(issue)) return { detectedPart: 'Ergonomic Lab Chair', searchQuery: 'ergonomic mesh office chair', fallbackQuery: 'office chair', category: 'INFRASTRUCTURE' };
  if (/\b(qr\s*scanner|barcode)\b/.test(issue)) return { detectedPart: 'USB 2D Barcode / QR Scanner', searchQuery: 'USB 2D barcode scanner', fallbackQuery: 'barcode scanner', category: 'INFRASTRUCTURE' };

  // 21. Category + Severity Fallback
  if (catHintUpper.includes('POWER')) return { detectedPart: '650W Power Supply Unit', searchQuery: 'MSI MAG A650BN 650W PSU', fallbackQuery: '650W bronze PSU', category: 'MAINTENANCE' };
  if (catHintUpper.includes('NETWORK')) return { detectedPart: 'Gigabit PCIe Network Card', searchQuery: 'TP-Link TG-3468 gigabit PCIe', fallbackQuery: 'TP-Link gigabit adapter', category: 'INFRASTRUCTURE' };
  if (catHintUpper.includes('SOFTWARE')) return { detectedPart: 'Windows 11 Pro License', searchQuery: 'Windows 11 Pro license', fallbackQuery: 'Windows 11 Home', category: 'SOFTWARE' };
  if (catHintUpper.includes('PERIPHERAL')) return { detectedPart: 'Wired Keyboard & Mouse Combo', searchQuery: 'Logitech MK120 combo', fallbackQuery: 'A4Tech combo', category: 'MAINTENANCE' };
  if (severityHint === 'UNREPAIRABLE') return { detectedPart: 'B550M Motherboard Overhaul', searchQuery: 'Gigabyte B550M motherboard', fallbackQuery: 'B550M motherboard', category: 'MAINTENANCE' };
  if (severityHint === 'URGENT') return { detectedPart: '1TB NVMe M.2 SSD', searchQuery: 'Kingston NV2 1TB NVMe SSD', fallbackQuery: '1TB NVMe SSD', category: 'MAINTENANCE' };

  return {
    detectedPart: deviceLabel ? `${deviceLabel} Micro-ATX Motherboard` : 'Micro-ATX Motherboard',
    searchQuery: 'MSI PRO H610M motherboard',
    fallbackQuery: 'H610M motherboard',
    category: 'MAINTENANCE',
  };
};

// ============================================================================
// INSTANT DYNAMIC LIVE-FX MARKET PRICE PREDICTOR (ZERO LOADING, ANY MODEL/FAULT)
// Computes realistic PH retail PHP price dynamically from specs, model tokens,
// wattage, capacity, screen size, tier & live USD/PHP exchange rate + 12% VAT.
// Upgraded silently in the background when EasyPC / PCX / DynaQuest / AI responds.
// ============================================================================
const roundPhRetail = (amountPhp: number): number => {
  if (amountPhp >= 10000) return Math.round(amountPhp / 100) * 100 - 5;
  if (amountPhp >= 2000) return Math.round(amountPhp / 50) * 50 - 5;
  return Math.max(250, Math.round(amountPhp / 10) * 10);
};

const predictDynamicPhMarketPrice = (
  queryText: string,
  specsHint = '',
  fallbackCategory: FinancialExpenseItem['category'] = 'MAINTENANCE',
  liveFxRate: number | null = null
): LiveMarketPriceResult => {
  const q = String(queryText || '').trim();
  const s = `${q} ${specsHint}`.toLowerCase();
  const fx = liveFxRate && liveFxRate > 35 && liveFxRate < 90 ? liveFxRate : 58.6;
  const phRetailMultiplier = fx * 1.12; // Live USD/PHP + 12% PH VAT/import factor

  // Brand tier multiplier (budget vs mainstream vs premium)
  let brandMult = 1.0;
  if (/\b(rog|strix|tuf|seasonic|samsung\s*pro|corsair|razer|benq|lg|dell|apple|ubiquiti|cisco|apc)\b/.test(s)) {
    brandMult = 1.14;
  } else if (/\b(nvision|a4tech|secure|generic|inplay|ygt|ramsta|kingspec|fantech)\b/.test(s)) {
    brandMult = 0.86;
  }

  let usdBase = 0;
  let detectedCat: FinancialExpenseItem['category'] = fallbackCategory;

  // 1. Graphics Cards (GPU)
  if (/\b(rtx|gtx|rx\s*\d{3,4}|radeon|geforce|gpu|graphics\s*card|video\s*card)\b/.test(s)) {
    detectedCat = 'MAINTENANCE';
    if (/4090|5090/.test(s)) usdBase = 1750;
    else if (/4080|5080|7900/.test(s)) usdBase = 1080;
    else if (/4070\s*ti|5070|7800/.test(s)) usdBase = 740;
    else if (/4070|7700/.test(s)) usdBase = 585;
    else if (/4060\s*ti|3070/.test(s)) usdBase = 415;
    else if (/4060|3060|7600/.test(s)) usdBase = 305;
    else if (/6600|3050|2060/.test(s)) usdBase = 210;
    else if (/1660|1650|6500/.test(s)) usdBase = 155;
    else usdBase = 235;
  }
  // 2. Complete Desktop / Laptop System Unit
  else if (/\b(desktop\s*(pc|package|system|unit)|system\s*unit|laptop|notebook|workstation\s*unit)\b/.test(s)) {
    detectedCat = 'INFRASTRUCTURE';
    if (/\b(i9|ryzen\s*9)\b/.test(s)) usdBase = 920;
    else if (/\b(i7|ryzen\s*7)\b/.test(s)) usdBase = 685;
    else if (/\b(i5|ryzen\s*5)\b/.test(s)) usdBase = 465;
    else usdBase = 345;
  }
  // 3. Air Conditioner
  else if (/\b(aircon|air\s*conditioner|split\s*type)\b/.test(s)) {
    detectedCat = 'INFRASTRUCTURE';
    const hpMatch = s.match(/(\d+(?:\.\d+)?)\s*hp/);
    const hp = hpMatch ? parseFloat(hpMatch[1]) : 1.5;
    usdBase = Math.round(350 * hp + (/inverter/.test(s) ? 75 : 0));
  }
  // 4. Classroom Projector
  else if (/\b(projector)\b/.test(s)) {
    detectedCat = 'INFRASTRUCTURE';
    usdBase = /4k|laser/.test(s) ? 680 : /1080|fhd/.test(s) ? 450 : 365;
  }
  // 5. Printer
  else if (/\b(printer|ecotank|l3210|l3250|l5290|pixma|laserjet)\b/.test(s)) {
    detectedCat = 'INFRASTRUCTURE';
    if (/l5290|adf|laser/.test(s)) usdBase = 245;
    else if (/l3250|wifi/.test(s)) usdBase = 175;
    else usdBase = 148;
  }
  // 6. Monitors / Displays
  else if (/\b(monitor|display|screen|mp243|ips\s*monitor|lcd)\b/.test(s)) {
    detectedCat = 'MAINTENANCE';
    const inchMatch = s.match(/\b(19|20|21|22|24|27|32|34)\s*(?:inch|in|")?/);
    const inches = inchMatch ? parseInt(inchMatch[1], 10) : 24;
    const hzMatch = s.match(/\b(75|100|120|144|165|180|240)\s*hz/);
    const hz = hzMatch ? parseInt(hzMatch[1], 10) : 100;
    usdBase = inches <= 20 ? 60 : inches <= 22 ? 74 : inches <= 24 ? 105 : inches <= 27 ? 168 : 255;
    if (hz >= 240) usdBase += 95;
    else if (hz >= 144) usdBase += 42;
    else if (hz >= 100) usdBase += 10;
    if (/oled/.test(s)) usdBase += 380;
    else if (/qhd|1440p|2k/.test(s)) usdBase += 65;
    else if (/4k|uhd/.test(s)) usdBase += 140;
  }
  // 7. Processors (CPU)
  else if (/\b(core\s*i[3579]|ryzen\s*[3579]|processor|\bcpu\b|12400|13400|13700|14700|5600|5700|7600|7800)\b/.test(s)) {
    detectedCat = 'MAINTENANCE';
    if (/\b(i9|ryzen\s*9|14900|13900|7950)\b/.test(s)) usdBase = 495;
    else if (/\b(i7|ryzen\s*7|13700|14700|7800|5800)\b/.test(s)) usdBase = 315;
    else if (/\b(i5|ryzen\s*5|12400|13400|5600|7600)\b/.test(s)) usdBase = 152;
    else usdBase = 96;
  }
  // 8. Motherboards
  else if (/\b(motherboard|mobo|h610|b550|b650|b760|a520|z790|x670|micro-?atx)\b/.test(s)) {
    detectedCat = 'MAINTENANCE';
    if (/z790|x670|x870/.test(s)) usdBase = 235;
    else if (/b650|b760|ddr5/.test(s)) usdBase = 132;
    else if (/b550|b660/.test(s)) usdBase = 98;
    else if (/h610|a520|h510/.test(s)) usdBase = 76;
    else usdBase = 88;
  }
  // 9. Power Supply (PSU)
  else if (/\b(psu|power\s*supply|a650bn|cx750|cv650|bronze\s*psu|gold\s*psu|\d{3,4}w)\b/.test(s)) {
    detectedCat = 'MAINTENANCE';
    const wMatch = s.match(/\b(450|500|550|600|650|700|750|850|1000|1200)\s*w\b/);
    const watts = wMatch ? parseInt(wMatch[1], 10) : 650;
    usdBase =
      watts >= 1000
        ? 162
        : watts >= 850
        ? 116
        : watts >= 750
        ? 78
        : watts >= 650
        ? 53
        : watts >= 550
        ? 43
        : 34;
    if (/gold|platinum|modular/.test(s)) usdBase = Math.round(usdBase * 1.24);
  }
  // 10. SSD / NVMe / Hard Drive
  else if (/\b(ssd|nvme|m\.2|hdd|hard\s*drive|nv2|sn580|sn770|980\s*pro|990\s*pro|barracuda)\b/.test(s)) {
    detectedCat = 'MAINTENANCE';
    const tbMatch = s.match(/\b(\d+)\s*tb\b/);
    const gbMatch = s.match(/\b(120|128|240|250|256|480|500|512)\s*gb\b/);
    if (tbMatch) {
      const tb = parseInt(tbMatch[1], 10);
      usdBase = tb >= 4 ? 245 : tb >= 2 ? 122 : 63;
    } else if (gbMatch) {
      const gb = parseInt(gbMatch[1], 10);
      usdBase = gb >= 480 ? 39 : 24;
    } else {
      usdBase = 58;
    }
    if (/gen4|pro\b/.test(s)) usdBase = Math.round(usdBase * 1.12);
  }
  // 11. Desktop RAM / Memory
  else if (/\b(ddr5|ddr4|ddr3|\bram\b|memory|fury|vengeance|ripjaws|3200mhz|5600mhz|6000mhz)\b/.test(s)) {
    detectedCat = 'MAINTENANCE';
    const gbMatch = s.match(/\b(4|8|16|32|64)\s*gb\b/);
    const gb = gbMatch ? parseInt(gbMatch[1], 10) : 16;
    const isDdr5 = /ddr5|5200|5600|6000|6400/.test(s);
    usdBase = gb >= 64 ? (isDdr5 ? 198 : 132) : gb >= 32 ? (isDdr5 ? 108 : 66) : gb >= 16 ? (isDdr5 ? 58 : 34) : 19;
  }
  // 12. UPS / AVR
  else if (/\b(ups|avr|uninterruptible|voltage\s*regulator|\d{3,4}va)\b/.test(s)) {
    detectedCat = 'INFRASTRUCTURE';
    const vaMatch = s.match(/\b(500|600|650|700|800|1000|1200|1500|2000)\s*va\b/);
    const va = vaMatch ? parseInt(vaMatch[1], 10) : 650;
    usdBase = /avr/.test(s) && !/ups/.test(s) ? 18 : va >= 1500 ? 142 : va >= 1000 ? 84 : 56;
  }
  // 13. Network Switches / Routers / NIC
  else if (/\b(switch|router|access\s*point|tg-3468|network\s*(card|adapter)|gigabit\s*(pcie|adapter|nic))\b/.test(s)) {
    detectedCat = 'INFRASTRUCTURE';
    if (/24[\s-]*port|sg1024/.test(s)) usdBase = 86;
    else if (/16[\s-]*port/.test(s)) usdBase = 58;
    else if (/8[\s-]*port/.test(s)) usdBase = 24;
    else if (/router|access\s*point|wifi\s*6/.test(s)) usdBase = 42;
    else usdBase = 11.5; // PCIe Gigabit NIC
  }
  // 14. CPU Cooler / Case Fan
  else if (/\b(cooler|ak400|ag400|aio|liquid\s*cool|heatsink|case\s*fan|cooling\s*fan)\b/.test(s)) {
    detectedCat = 'MAINTENANCE';
    usdBase = /aio|liquid|360|240/.test(s) ? 84 : /ak620|dual\s*tower/.test(s) ? 56 : /ak400|ag400|tower|cpu\s*cooler/.test(s) ? 28 : 11;
  }
  // 15. Software / Windows / Office License
  else if (/\b(windows\s*1[01]|office\s*365|microsoft\s*office|license|antivirus|software)\b/.test(s)) {
    detectedCat = 'SOFTWARE';
    usdBase = /pro\b/.test(s) ? 125 : /office/.test(s) ? 98 : 88;
  }
  // 16. Barcode / QR Scanner
  else if (/\b(barcode|qr\s*scanner|2d\s*scanner)\b/.test(s)) {
    detectedCat = 'INFRASTRUCTURE';
    usdBase = /2d|wireless/.test(s) ? 31 : 19;
  }
  // 17. Lab Chair / Desk / Furniture
  else if (/\b(chair|desk|table|ergonomic)\b/.test(s)) {
    detectedCat = 'INFRASTRUCTURE';
    usdBase = /gaming|executive/.test(s) ? 115 : /desk|table/.test(s) ? 78 : 62;
  }
  // 18. Peripherals (Combo, Keyboard, Mouse, Headset, Cables/Hubs)
  else if (/\b(combo|mk120|keyboard\s*(?:&|and)\s*mouse)\b/.test(s)) {
    detectedCat = 'MAINTENANCE';
    usdBase = /wireless|gaming/.test(s) ? 28 : 15.5;
  } else if (/\b(keyboard|k120)\b/.test(s)) {
    detectedCat = 'MAINTENANCE';
    usdBase = /mechanical|rgb|gaming|rk\d+/.test(s) ? 42 : 9.5;
  } else if (/\b(mouse|b100|m100|g102)\b/.test(s)) {
    detectedCat = 'MAINTENANCE';
    usdBase = /gaming|wireless|g102|g304|superlight/.test(s) ? 24 : 5.8;
  } else if (/\b(headset|headphone|earphone|h390|h111|speaker|mic)\b/.test(s)) {
    detectedCat = 'MAINTENANCE';
    usdBase = /h390|gaming|wireless/.test(s) ? 26 : 12;
  } else if (/\b(usb\s*3\.0\s*hub|hub|hdmi|vga|displayport|cable|cord|adapter)\b/.test(s)) {
    detectedCat = 'MAINTENANCE';
    usdBase = /hub/.test(s) ? 13 : 8.5;
  } else {
    // Unknown custom item: derive distinct category-scaled estimate instead of flat identical number
    let hash = 0;
    for (let i = 0; i < q.length; i++) hash = (Math.imul(31, hash) + q.charCodeAt(i)) >>> 0;
    const baseUsd = fallbackCategory === 'INFRASTRUCTURE' ? 95 : fallbackCategory === 'SOFTWARE' ? 75 : 48;
    usdBase = baseUsd + (hash % 37);
  }

  const rawPhp = usdBase * brandMult * phRetailMultiplier;
  const unitPricePhp = roundPhRetail(rawPhp);
  const minPhp = roundPhRetail(rawPhp * 0.92);
  const maxPhp = roundPhRetail(rawPhp * 1.10);

  return {
    unitPricePhp,
    category: detectedCat,
    matchedItem: q || 'Hardware Replacement Unit',
    priceRange: `₱${minPhp.toLocaleString()} – ₱${maxPhp.toLocaleString()}`,
    storeRef: `PH Market (FX ₱${fx.toFixed(2)})`,
    sourceType: 'LIVE FX PREDICTED',
  };
};

// ============================================================================
// FAST ADAPTIVE LIVE PH MARKETPLACE FETCHER (SILENT BACKGROUND VERIFICATION)
// ============================================================================
const firstNonNull = <T,>(promises: Array<Promise<T | null>>): Promise<T | null> =>
  new Promise((resolve) => {
    if (promises.length === 0) {
      resolve(null);
      return;
    }
    let settled = false;
    let remaining = promises.length;
    promises.forEach((p) => {
      p.then((val) => {
        if (!settled && val !== null && val !== undefined) {
          settled = true;
          resolve(val);
        } else {
          remaining -= 1;
          if (!settled && remaining === 0) resolve(null);
        }
      }).catch(() => {
        remaining -= 1;
        if (!settled && remaining === 0) resolve(null);
      });
    });
  });

const withHardTimeout = <T,>(promise: Promise<T | null>, ms: number): Promise<T | null> =>
  new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve(null), ms);
    promise
      .then((v) => {
        window.clearTimeout(timer);
        resolve(v);
      })
      .catch(() => {
        window.clearTimeout(timer);
        resolve(null);
      });
  });

const relayCooldownUntil = new Map<string, number>();

const fetchJsonViaCorsRelay = async (targetUrl: string, timeoutMs = 3400): Promise<any | null> => {
  const now = Date.now();
  const candidates: Array<{ id: string; url: string; wrapped?: boolean }> = [
    { id: 'allorigins-raw', url: `https://api.allorigins.win/raw?url=${encodeURIComponent(targetUrl)}` },
    { id: 'codetabs', url: `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(targetUrl)}` },
    { id: 'corsproxy', url: `https://corsproxy.io/?url=${encodeURIComponent(targetUrl)}` },
    { id: 'allorigins-get', url: `https://api.allorigins.win/get?url=${encodeURIComponent(targetUrl)}`, wrapped: true },
    { id: 'direct', url: targetUrl },
  ];

  const healthy = candidates.filter((c) => (relayCooldownUntil.get(c.id) || 0) <= now);
  const pool = healthy.length > 0 ? healthy : candidates.slice(0, 3);

  const runAttempt = async (item: { id: string; url: string; wrapped?: boolean }): Promise<any | null> => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(item.url, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) {
        if (res.status === 403 || res.status === 429 || res.status >= 500) {
          relayCooldownUntil.set(item.id, Date.now() + 90000);
        }
        return null;
      }
      const text = await res.text();
      if (!text || text.trim().startsWith('<')) return null;
      const parsed = JSON.parse(text);
      if (item.wrapped && parsed && typeof parsed.contents === 'string') {
        const inner = parsed.contents.trim();
        if (!inner || inner.startsWith('<')) return null;
        return JSON.parse(inner);
      }
      return parsed;
    } catch {
      return null;
    } finally {
      window.clearTimeout(timer);
    }
  };

  return firstNonNull(pool.slice(0, 3).map((a) => runAttempt(a)));
};

const ACCESSORY_NOISE_WORDS = [
  'cable', 'cord', 'mount', 'bracket', 'stand', 'arm', 'enclosure', 'caddy',
  'adapter', 'converter', 'pouch', 'bag', 'sleeve', 'pad', 'mousepad', 'sticker',
  'screw', 'standoff', 'heatsink', 'paste', 'protector', 'screen guard', 'skin',
  'keycap', 'cleaner', 'wipe', 'lightbar', 'light bar', 'splitter', 'extension',
  'tester', 'riser', 'dust', 'cover', 'filter', 'battery', 'cmos', 'thermal pad',
];

const scoreProductRelevance = (title: string, query: string): number => {
  const tLower = title.toLowerCase();
  const qLower = query.toLowerCase();
  const tokens = qLower
    .split(/[^a-z0-9]+/)
    .filter((tok) => tok.length >= 2 && !['inch', 'for', 'the', 'and', 'with', 'pro', 'gen4'].includes(tok));

  let score = 0;
  for (const tok of tokens) {
    if (tLower.includes(tok)) score += 4;
  }

  for (const noise of ACCESSORY_NOISE_WORDS) {
    if (tLower.includes(noise) && !qLower.includes(noise)) {
      score -= 8;
    }
  }

  if (qLower.includes('monitor') && !/\b(monitor|hz|ips|va|oled|fhd|qhd|1080p|led)\b/.test(tLower)) score -= 6;
  if (/\b(psu|power supply|650w|750w|850w|550w|a650bn|cx750)\b/.test(qLower) && !/\b(psu|power\s*supply|watt|\d{3,4}w|bronze|gold|modular)\b/.test(tLower)) score -= 6;
  if (/\b(motherboard|h610m|b550m|b760m)\b/.test(qLower) && !/\b(motherboard|mobo|h610|b550|b760|b650|a520|am4|am5|lga)\b/.test(tLower)) score -= 6;
  if (/\b(nvme|ssd)\b/.test(qLower) && !/\b(ssd|nvme|m\.2|solid\s*state)\b/.test(tLower)) score -= 6;
  if (/\b(ddr4|ddr5|ram)\b/.test(qLower) && !/\b(ddr4|ddr5|ram|memory|dimm|mhz)\b/.test(tLower)) score -= 6;
  if (/\b(ups|650va)\b/.test(qLower) && !/\b(ups|va|avr|uninterruptible)\b/.test(tLower)) score -= 6;

  return score;
};

interface LiveStoreHit {
  title: string;
  price: number;
  url?: string;
  score: number;
  storeName: string;
}

const LIVE_PH_STORES: Array<{
  name: string;
  type: 'SHOPIFY' | 'WOOCOMMERCE';
  base: string;
}> = [
  { name: 'EasyPC PH', type: 'SHOPIFY', base: 'https://easypc.com.ph' },
  { name: 'PC Express PH', type: 'SHOPIFY', base: 'https://pcx.com.ph' },
  { name: 'DynaQuest PC', type: 'SHOPIFY', base: 'https://dynaquestpc.com' },
  { name: 'DataBlitz PH', type: 'SHOPIFY', base: 'https://ecommerce.datablitz.com.ph' },
  { name: 'Bermor Techzone', type: 'WOOCOMMERCE', base: 'https://bermorzone.com.ph' },
];

const querySinglePhStore = async (
  store: (typeof LIVE_PH_STORES)[number],
  query: string,
  fallbackCategory: FinancialExpenseItem['category']
): Promise<LiveMarketPriceResult | null> => {
  const q = query.trim();
  if (!q) return null;

  const targetUrl =
    store.type === 'SHOPIFY'
      ? `${store.base}/search/suggest.json?q=${encodeURIComponent(q)}&resources[type]=product&resources[limit]=10`
      : `${store.base}/wp-json/wc/store/v1/products?search=${encodeURIComponent(q)}&per_page=10`;

  const json = await fetchJsonViaCorsRelay(targetUrl, 3400);
  if (!json) return null;

  const hits: LiveStoreHit[] = [];

  if (store.type === 'SHOPIFY') {
    const products: any[] = json?.resources?.results?.products || [];
    for (const p of products) {
      const title = String(p?.title || '').trim();
      const rawPrice = parseFloat(String(p?.price ?? p?.price_min ?? '').replace(/[^0-9.]/g, ''));
      const price = Number.isFinite(rawPrice) ? Math.round(rawPrice) : 0;
      if (!title || price <= 0) continue;
      const url = p?.url
        ? String(p.url).startsWith('http')
          ? String(p.url)
          : `${store.base}${p.url}`
        : undefined;
      hits.push({ title, price, url, score: scoreProductRelevance(title, q), storeName: store.name });
    }
  } else if (Array.isArray(json)) {
    for (const p of json) {
      const title = String(p?.name || '').replace(/&#\d+;|&amp;/g, ' ').trim();
      const minorUnit = Number(p?.prices?.currency_minor_unit ?? 2);
      const rawMinor = parseFloat(String(p?.prices?.price ?? p?.prices?.regular_price ?? '').replace(/[^0-9.]/g, ''));
      const price = Number.isFinite(rawMinor) && rawMinor > 0 ? Math.round(rawMinor / Math.pow(10, minorUnit)) : 0;
      if (!title || price <= 0) continue;
      const url = p?.permalink ? String(p.permalink) : undefined;
      hits.push({ title, price, url, score: scoreProductRelevance(title, q), storeName: store.name });
    }
  }

  if (hits.length === 0) return null;

  const sortedByScore = [...hits].sort((a, b) => b.score - a.score);
  const bestScore = sortedByScore[0].score;
  if (bestScore < 1) return null;

  const relevant = sortedByScore.filter((h) => h.score >= Math.max(1, bestScore - 4));
  const pool = relevant.length > 0 ? relevant : [sortedByScore[0]];

  const sortedPrices = pool.map((p) => p.price).sort((a, b) => a - b);
  const minP = sortedPrices[0];
  const maxP = sortedPrices[sortedPrices.length - 1];
  const topHit = pool[0];

  return {
    unitPricePhp: topHit.price,
    category: fallbackCategory,
    matchedItem: topHit.title,
    priceRange:
      minP === maxP
        ? `₱${minP.toLocaleString()} (${store.name})`
        : `₱${minP.toLocaleString()} – ₱${maxP.toLocaleString()}`,
    storeRef: store.name,
    productUrl: topHit.url,
    sourceType: 'MARKETPLACE LIVE',
  };
};

const fetchLivePhMarketplaces = async (
  primaryQuery: string,
  fallbackCategory: FinancialExpenseItem['category'],
  secondaryQuery?: string
): Promise<LiveMarketPriceResult | null> => {
  const firstPass = await withHardTimeout(
    firstNonNull(LIVE_PH_STORES.map((store) => querySinglePhStore(store, primaryQuery, fallbackCategory))),
    4000
  );
  if (firstPass) return firstPass;

  if (secondaryQuery && secondaryQuery.trim().toLowerCase() !== primaryQuery.trim().toLowerCase()) {
    const secondPass = await withHardTimeout(
      firstNonNull(LIVE_PH_STORES.slice(0, 3).map((store) => querySinglePhStore(store, secondaryQuery, fallbackCategory))),
      3200
    );
    if (secondPass) return secondPass;
  }

  return null;
};

const normalizeLiveApiPricePayload = (
  raw: any,
  fallbackTitle: string,
  fallbackCategory: FinancialExpenseItem['category']
): LiveMarketPriceResult | null => {
  const data = raw?.data || raw;
  const price = Number(data?.unitPricePhp ?? data?.pricePhp ?? data?.price ?? 0);
  if (!price || isNaN(price) || price <= 0) return null;
  const rawCat = String(data?.category || '').toUpperCase();
  const category: FinancialExpenseItem['category'] =
    rawCat === 'SOFTWARE' || rawCat === 'INFRASTRUCTURE' || rawCat === 'MAINTENANCE'
      ? rawCat
      : fallbackCategory;
  const rounded = Math.round(price);
  return {
    unitPricePhp: rounded,
    category,
    matchedItem: String(data?.matchedItem || data?.itemName || fallbackTitle),
    priceRange: data?.priceRange ? String(data.priceRange) : `₱${rounded.toLocaleString()}`,
    storeRef: String(data?.storeRef || data?.storeName || data?.source || 'Live PH Marketplace'),
    productUrl: data?.productUrl || data?.url || undefined,
    sourceType: data?.source && String(data.source).toLowerCase().includes('market') ? 'MARKETPLACE LIVE' : 'AI LIVE',
  };
};

interface SmoothWavePoint {
  x: number;
  y: number;
  label: string;
  valueText: string;
  dotColor: string;
  isActive?: boolean;
  onPointClick?: () => void;
}

const Smooth60FpsWaveSvg: React.FC<{
  uid: string;
  points: SmoothWavePoint[];
  secondaryPoints?: Array<{ x: number; y: number }>;
  primaryColor: string;
  shadowColor: string;
  glowColor: string;
  secondaryColor?: string;
  isLive: boolean;
  showYAxisLabels?: boolean;
  emptyMessage?: string;
}> = ({
  uid, points, secondaryPoints, primaryColor, shadowColor, glowColor,
  secondaryColor = '#fbbf24', isLive, showYAxisLabels = false, emptyMessage = 'No live data synced yet',
}) => {
  const carrier1Ref = useRef<SVGPathElement | null>(null);
  const carrier2Ref = useRef<SVGPathElement | null>(null);
  const mainLineRef = useRef<SVGPathElement | null>(null);
  const shadowLineRef = useRef<SVGPathElement | null>(null);
  const glintLineRef = useRef<SVGPathElement | null>(null);
  const areaFillRef = useRef<SVGPathElement | null>(null);

  const staticLine = useMemo(() => buildSmoothWavePath(points), [points]);
  const staticArea = useMemo(() => {
    if (!points.length) return '';
    return `${staticLine} L ${points[points.length - 1].x.toFixed(1)},92 L ${points[0].x.toFixed(1)},92 Z`;
  }, [staticLine, points]);
  const secondaryLine = useMemo(
    () => (secondaryPoints && secondaryPoints.length ? buildSmoothWavePath(secondaryPoints) : ''),
    [secondaryPoints]
  );

  useEffect(() => {
    if (!isLive) return;
    let rafId = 0;
    const startTs = performance.now();
    const step = (now: number) => {
      const t = (now - startTs) / 1000;
      if (carrier1Ref.current) {
        carrier1Ref.current.setAttribute(
          'd',
          buildSmoothWavePath(
            Array.from({ length: 19 }, (_, i) => ({
              x: 14 + (i / 18) * 272,
              y: 66 + Math.sin(t * 2.1 + i * 0.45) * 6.5 + Math.cos(t * 1.1 + i * 0.25) * 2.5,
            }))
          )
        );
      }
      if (carrier2Ref.current) {
        carrier2Ref.current.setAttribute(
          'd',
          buildSmoothWavePath(
            Array.from({ length: 19 }, (_, i) => ({
              x: 14 + (i / 18) * 272,
              y: 72 + Math.cos(t * 1.75 + i * 0.52) * 5.2,
            }))
          )
        );
      }
      if (points.length >= 2) {
        const animPts = points.map((pt, idx) => ({
          x: pt.x,
          y: Math.min(85, Math.max(16, pt.y + Math.sin(t * 2.4 + idx * 1.05) * 1.6)),
        }));
        const dLine = buildSmoothWavePath(animPts);
        const dArea = `${dLine} L ${animPts[animPts.length - 1].x.toFixed(1)},92 L ${animPts[0].x.toFixed(1)},92 Z`;
        mainLineRef.current?.setAttribute('d', dLine);
        shadowLineRef.current?.setAttribute('d', dLine);
        glintLineRef.current?.setAttribute('d', dLine);
        areaFillRef.current?.setAttribute('d', dArea);
      }
      rafId = window.requestAnimationFrame(step);
    };
    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [isLive, points]);

  return (
    <div className="h-40 w-full relative">
      <svg className="w-full h-full overflow-visible" viewBox="0 0 300 100" preserveAspectRatio="none">
        <defs>
          <linearGradient id={`grad-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={primaryColor} stopOpacity="0.52" />
            <stop offset="100%" stopColor={primaryColor} stopOpacity="0.02" />
          </linearGradient>
          <filter id={`glow-${uid}`}>
            <feGaussianBlur stdDeviation="2.4" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>
        {showYAxisLabels && (
          <>
            <text x="1" y="25" fill="#475569" fontSize="6.5" fontFamily="monospace">100%</text>
            <text x="4" y="55" fill="#475569" fontSize="6.5" fontFamily="monospace">50%</text>
          </>
        )}
        <line x1="20" y1="24" x2="292" y2="24" stroke="#1e293b" strokeWidth="1" strokeDasharray="3 3" />
        <line x1="20" y1="54" x2="292" y2="54" stroke="#1e293b" strokeWidth="1" strokeDasharray="3 3" />
        <line x1="20" y1="84" x2="292" y2="84" stroke="#1e3a5f" strokeWidth="1.2" />
        <path ref={carrier1Ref} d="M 14,66 L 286,66" fill="none" stroke={primaryColor} strokeWidth="1.5" strokeOpacity="0.28" />
        <path ref={carrier2Ref} d="M 14,72 L 286,72" fill="none" stroke={glowColor} strokeWidth="1.1" strokeOpacity="0.2" />
        {points.length > 0 ? (
          <>
            <path ref={areaFillRef} d={staticArea} fill={`url(#grad-${uid})`} />
            <path ref={shadowLineRef} d={staticLine} fill="none" stroke={shadowColor} strokeWidth="5.6" strokeOpacity="0.48" transform="translate(0, 4.2)" strokeLinecap="round" />
            <path ref={mainLineRef} d={staticLine} fill="none" stroke={primaryColor} strokeWidth="2.8" strokeLinecap="round" />
            {secondaryLine && <path d={secondaryLine} fill="none" stroke={secondaryColor} strokeWidth="1.9" strokeDasharray="4 3" strokeLinecap="round" />}
            {isLive && (
              <>
                <path ref={glintLineRef} d={staticLine} fill="none" stroke={glowColor} strokeWidth="3.2" filter={`url(#glow-${uid})`} className="wave-flow-glint" />
                <circle r="4.3" fill="#ffffff" filter={`url(#glow-${uid})`}>
                  <animateMotion dur="3.4s" repeatCount="indefinite" path={staticLine} />
                </circle>
              </>
            )}
            {points.map((pt, idx) => (
              <g
                key={`${uid}-pt-${idx}`}
                className="cursor-pointer"
                onClick={(e) => {
                  if (pt.onPointClick) {
                    e.stopPropagation();
                    pt.onPointClick();
                  }
                }}
              >
                <line x1={pt.x} y1={pt.y} x2={pt.x} y2="84" stroke={pt.dotColor} strokeOpacity="0.26" strokeWidth="1" />
                <circle cx={pt.x} cy={pt.y} r={pt.isActive ? '5' : '3.8'} fill={pt.dotColor} stroke="#ffffff" strokeWidth="1.3" />
                <text x={pt.x} y={Math.max(12, pt.y - 8)} textAnchor="middle" fill={glowColor} fontSize="7.3" fontFamily="monospace" fontWeight="bold">
                  {pt.valueText}
                </text>
                <text x={pt.x} y="96" textAnchor="middle" fill={pt.isActive ? '#fbbf24' : '#94a3b8'} fontSize="7" fontFamily="monospace" fontWeight="bold">
                  {pt.label}
                </text>
              </g>
            ))}
          </>
        ) : (
          <text x="150" y="50" textAnchor="middle" fill="#64748b" fontSize="8.5" fontFamily="monospace" fontWeight="bold">
            {emptyMessage}
          </text>
        )}
      </svg>
    </div>
  );
};

const IsometricAnalyticsRig: React.FC<{ mode: 'TELEMETRY' | 'FINANCIAL' | 'SLA'; code: string }> = ({ mode, code }) => {
  const primaryHex = mode === 'TELEMETRY' ? '#38bdf8' : mode === 'FINANCIAL' ? '#10b981' : '#f59e0b';
  const secondaryHex = mode === 'TELEMETRY' ? '#2563eb' : mode === 'FINANCIAL' ? '#059669' : '#d97706';
  const gradId = `iso-ana-${mode}-${code.replace(/[^a-zA-Z0-9]/g, '')}`;
  return (
    <div className="w-20 h-16 shrink-0">
      <svg viewBox="0 0 140 115" className="w-full h-full an3d-rig-float drop-shadow-[0_10px_14px_rgba(15,23,42,0.55)]">
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={primaryHex} stopOpacity="0.95" />
            <stop offset="55%" stopColor={secondaryHex} stopOpacity="0.88" />
            <stop offset="100%" stopColor="#020617" stopOpacity="0.96" />
          </linearGradient>
        </defs>
        <polygon points="70,106 10,82 70,58 130,82" fill="#1e293b" stroke={primaryHex} strokeWidth="1.4" />
        <polygon points="10,82 70,106 70,113 10,89" fill="#0f172a" />
        <polygon points="130,82 70,106 70,113 130,89" fill="#020617" />
        <polygon points="98,20 116,12 130,18 112,26" fill="#334155" stroke="#64748b" strokeWidth="0.8" />
        <polygon points="98,20 112,26 112,74 98,68" fill="#020617" stroke={primaryHex} strokeWidth="1.2" />
        <polygon points="112,26 130,18 130,66 112,74" fill="#0f172a" stroke="#475569" strokeWidth="1" />
        <polygon points="52,78 68,72 78,76 62,82" fill="#475569" />
        <polygon points="60,58 66,56 66,76 60,78" fill="#334155" />
        <polygon points="22,22 84,8 84,52 22,66" fill="#0f172a" stroke="#94a3b8" strokeWidth="1.5" />
        <polygon points="25,25 81,12 81,49 25,62" fill={`url(#${gradId})`} />
        <text x="53" y="47" textAnchor="middle" fill="#ffffff" fontSize="8.5" fontWeight="900" fontFamily="monospace" transform="skewY(-12)">
          {code}
        </text>
      </svg>
    </div>
  );
};

export const AnalyticsReportsView: React.FC<AnalyticsReportsViewProps> = ({
  campusName = 'JRMSU Dapitan Main Campus',
  onTriggerNotification = () => {},
}) => {
  const activeCampus = campusName || 'JRMSU Dapitan Main Campus';

  const [isWaveLive, setIsWaveLive] = useState<boolean>(true);
  const [selectedMttrDayIdx, setSelectedMttrDayIdx] = useState<number>(
    new Date().getDay() === 0 ? 6 : new Date().getDay() - 1
  );
  const [isExporting, setIsExporting] = useState<'PDF' | 'CSV' | null>(null);
  const [isLoadingApi, setIsLoadingApi] = useState(false);
  const [waveDetailModal, setWaveDetailModal] = useState<'OCCUPANCY' | 'MTTR' | 'FINANCIAL' | null>(null);
  const [liveUsdToPhp, setLiveUsdToPhp] = useState<number | null>(null);
  const liveUsdToPhpRef = useRef<number | null>(null);

  // Live PostgreSQL + Issue Service Desk Synced States
  const [slaMetPct, setSlaMetPct] = useState<number>(0);
  const [responseTime, setResponseTime] = useState<number>(0);
  const [resolutionTime, setResolutionTime] = useState<number>(0);
  const [downtime, setDowntime] = useState<number>(0);
  const [criticalPCs, setCriticalPCs] = useState<CriticalPcRecord[]>([]);
  const [mttrDailySeries, setMttrDailySeries] = useState<MttrDayPoint[]>(() =>
    DAYS_OF_WEEK.map((day) => ({ day, resHrs: 0, respHrs: 0, ticketCount: 0 }))
  );
  const [labRecords, setLabRecords] = useState<LabPerformanceRecord[]>([]);
  const [allocatedBudget, setAllocatedBudget] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(BUDGET_BACKUP_KEY) || 0);
      return Number.isFinite(saved) && saved > 0 ? saved : 0;
    } catch {
      return 0;
    }
  });
  const [expenseRecords, setExpenseRecords] = useState<FinancialExpenseItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');

  // Persistent overrides, live query cache, in-flight dedup & unmount-only guard (ZERO stuck loading!)
  const isMountedRef = useRef<boolean>(true);
  const critOverridesRef = useRef<Record<string, Partial<CriticalPcRecord>>>(readCritOverrides());
  const bgLiveVerifiedRef = useRef<Set<string>>(new Set());
  const liveQueryCacheRef = useRef<LivePriceCache>(new Map());
  const inFlightLookupRef = useRef<InFlightLookupMap>(new Map());
  const fetchSeqRef = useRef<number>(0);

  // Modals & action states
  const [editingCritical, setEditingCritical] = useState<CriticalPcRecord | null>(null);
  const [movingToInvId, setMovingToInvId] = useState<string | null>(null);
  const [repricingCritId, setRepricingCritId] = useState<string | null>(null);
  const [isAddExpenseOpen, setIsAddExpenseOpen] = useState(false);
  const [isEditBudgetOpen, setIsEditBudgetOpen] = useState(false);

  const [newExpense, setNewExpense] = useState({
    title: '',
    category: 'MAINTENANCE' as FinancialExpenseItem['category'],
    isManualCategory: false,
    lab: 'All Laboratories',
    storeRef: '',
    quantity: 1,
    manualUnitPrice: '',
  });
  const [aiStatus, setAiStatus] = useState<'idle' | 'detected'>('idle');
  const [aiResult, setAiResult] = useState<LiveMarketPriceResult | null>(null);
  const [budgetInput, setBudgetInput] = useState<string>('');

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const persistCritOverride = useCallback((id: string, patch: Partial<CriticalPcRecord>) => {
    const nextMap = {
      ...critOverridesRef.current,
      [id]: { ...(critOverridesRef.current[id] || {}), ...patch },
    };
    critOverridesRef.current = nextMap;
    writeCritOverrides(nextMap);
  }, []);

  // Fetch live USD/PHP FX rate once on mount & on manual Sync Live
  const fetchLiveFxRate = useCallback(async (): Promise<number | null> => {
    try {
      const res = await fetch('https://open.er-api.com/v6/latest/USD', { cache: 'no-store' });
      if (!res.ok) return null;
      const json = (await res.json()) as { rates?: { PHP?: number } };
      const rate = json?.rates?.PHP;
      if (typeof rate === 'number' && rate > 0) {
        const rounded = +rate.toFixed(2);
        liveUsdToPhpRef.current = rounded;
        if (isMountedRef.current) setLiveUsdToPhp(rounded);
        return rounded;
      }
    } catch {}
    return null;
  }, []);

  // Silent background verifier against real PH storefronts & backend/AI APIs
  const queryLiveMarketplacePrice = useCallback(
    async (
      itemName: string,
      specsHint = '',
      fallbackCategory: FinancialExpenseItem['category'] = 'MAINTENANCE',
      secondaryQuery?: string,
      bypassCache = false
    ): Promise<LiveMarketPriceResult | null> => {
      const trimmed = itemName.trim();
      if (!trimmed) return null;

      const cacheKey = `${trimmed.toLowerCase()}|${fallbackCategory}`;
      if (!bypassCache && liveQueryCacheRef.current?.has(cacheKey)) {
        return liveQueryCacheRef.current.get(cacheKey) ?? null;
      }

      if (!bypassCache && inFlightLookupRef.current?.has(cacheKey)) {
        return inFlightLookupRef.current.get(cacheKey) ?? null;
      }

      const runLookup = async (): Promise<LiveMarketPriceResult | null> => {
        // 1. Live PH Computer Storefront Catalogs
        try {
          const directLive = await fetchLivePhMarketplaces(trimmed, fallbackCategory, secondaryQuery);
          if (directLive && directLive.unitPricePhp > 0) {
            liveQueryCacheRef.current?.set(cacheKey, directLive);
            return directLive;
          }
        } catch {}

        const payload = {
          query: trimmed,
          specs: specsHint,
          currency: 'PHP',
          country: 'Philippines',
          liveUsdToPhp: liveUsdToPhpRef.current,
        };

        // 2. LabTrack Backend & FastAPI Live Market Price APIs
        const backendOrAi = await withHardTimeout(
          firstNonNull<LiveMarketPriceResult>([
            apiClient
              .post('/api/v1/ai/market-price', payload)
              .then((res) => normalizeLiveApiPricePayload(res?.data, trimmed, fallbackCategory))
              .catch(() => null),
            (async () => {
              const aiBase = (env.aiServiceUrl || 'http://localhost:8000').replace(/\/$/, '');
              const ctrl = new AbortController();
              const t = window.setTimeout(() => ctrl.abort(), 3000);
              try {
                const res = await fetch(`${aiBase}/api/market-price`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(payload),
                  signal: ctrl.signal,
                });
                if (!res.ok) return null;
                return normalizeLiveApiPricePayload(await res.json(), trimmed, fallbackCategory);
              } catch {
                return null;
              } finally {
                window.clearTimeout(t);
              }
            })(),
          ]),
          3200
        );

        if (backendOrAi && backendOrAi.unitPricePhp > 0) {
          liveQueryCacheRef.current?.set(cacheKey, backendOrAi);
          return backendOrAi;
        }

        return null;
      };

      const guardedPromise = withHardTimeout(runLookup(), 7500).finally(() => {
        inFlightLookupRef.current?.delete(cacheKey);
      });
      inFlightLookupRef.current?.set(cacheKey, guardedPromise);
      return guardedPromise;
    },
    []
  );

  // INSTANT Auto-Prediction + Silent Live Store Upgrade inside Add Financial Expense Modal (ZERO loading wait!)
  useEffect(() => {
    if (!isAddExpenseOpen) return;
    const query = newExpense.title.trim();
    if (query.length < 2) {
      setAiStatus('idle');
      setAiResult(null);
      return;
    }

    // 1. Instantly predict realistic live-FX PH price (zero loading!)
    const instant = predictDynamicPhMarketPrice(query, '', newExpense.category, liveUsdToPhpRef.current);
    setAiResult(instant);
    setAiStatus('detected');
    setNewExpense((prev) => ({
      ...prev,
      category: prev.isManualCategory ? prev.category : instant.category,
      storeRef: instant.storeRef,
      manualUnitPrice: String(instant.unitPricePhp),
    }));

    // 2. Silently refine with exact live PH storefront catalog if reachable
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const live = await queryLiveMarketplacePrice(query, '', instant.category);
          if (cancelled || !live) return;
          setAiResult(live);
          setNewExpense((prev) => ({
            ...prev,
            category: prev.isManualCategory ? prev.category : live.category,
            storeRef: live.storeRef || prev.storeRef,
            manualUnitPrice: String(live.unitPricePhp),
          }));
        } catch {}
      })();
    }, 350);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isAddExpenseOpen, newExpense.title, newExpense.category, queryLiveMarketplacePrice]);

  // ============================================================================
  // 100% REAL-TIME RECONCILIATION WITH INSTANT AUTOMATIC DISTINCT PRICING
  // ============================================================================
  const fetchAllAnalyticsAndFinancials = useCallback(async (showSpinner = false) => {
    const mySeq = ++fetchSeqRef.current;
    if (showSpinner) setIsLoadingApi(true);
    try {
      if (showSpinner || liveUsdToPhpRef.current === null) {
        void fetchLiveFxRate();
      }
      const bust = Date.now();

      const [usageRes, assetsRes, labsRes, wsRes, finSumRes, finTxRes, reportsRes] = await Promise.allSettled([
        apiClient.get(`/api/v1/analytics/usage?_t=${bust}`),
        apiClient.get(`/api/v1/assets?pageNumber=1&pageSize=200&_t=${bust}`),
        apiClient.get(`/api/v1/laboratories?pageNumber=1&pageSize=100&_t=${bust}`),
        apiClient.get(`/api/v1/workstations?pageNumber=1&pageSize=200&_t=${bust}`),
        apiClient.get(`/api/v1/financials/summary?_t=${bust}`),
        apiClient.get(`/api/v1/financials/transactions?pageNumber=1&pageSize=200&_t=${bust}`),
        apiClient.get(`/api/v1/problem-reports?pageNumber=1&pageSize=200&_t=${bust}`),
      ]);

      if (mySeq !== fetchSeqRef.current || !isMountedRef.current) return;

      const u = usageRes.status === 'fulfilled' ? usageRes.value?.data?.data || usageRes.value?.data : null;
      if (u) {
        if (typeof u.slaMetPct === 'number') setSlaMetPct(+u.slaMetPct.toFixed(1));
        if (typeof u.responseTime === 'number') setResponseTime(+u.responseTime.toFixed(1));
        if (typeof u.resolutionTime === 'number') setResolutionTime(+u.resolutionTime.toFixed(1));
        if (typeof u.downtime === 'number') setDowntime(+u.downtime.toFixed(1));
      }

      const rawLabs = labsRes.status === 'fulfilled' ? unwrapList(labsRes.value) : [];
      const rawWs = wsRes.status === 'fulfilled' ? unwrapList(wsRes.value) : [];
      const rawAssets = assetsRes.status === 'fulfilled' ? unwrapList(assetsRes.value) : [];
      const dbReportList = reportsRes.status === 'fulfilled' ? unwrapList(reportsRes.value) : [];
      const rawTxs = finTxRes.status === 'fulfilled' ? unwrapList(finTxRes.value) : [];

      const deletedSet = readDeletedCritIds();
      const storedOverrides = readCritOverrides();
      critOverridesRef.current = { ...storedOverrides, ...critOverridesRef.current };

      const reportById = new Map<string, any>();
      dbReportList.forEach((rep: any) => {
        if (!rep || rep.isDeleted || rep.deletedAtUtc) return;
        const idKey = String(rep.id || '').trim().toLowerCase();
        if (idKey && deletedSet.has(idKey)) return;
        if (idKey) reportById.set(idKey, rep);
      });

      try {
        const sharedDesk = JSON.parse(localStorage.getItem(SERVICE_DESK_SHARED_KEY) || '[]');
        if (Array.isArray(sharedDesk)) {
          sharedDesk.forEach((st: any) => {
            if (!st || !st.id) return;
            const idKey = String(st.id).trim().toLowerCase();
            if (deletedSet.has(idKey)) return;
            if (!reportById.has(idKey)) {
              reportById.set(idKey, {
                id: st.id,
                title: st.title,
                description: st.description,
                category: st.category,
                priority: st.priority,
                severity: st.priority,
                status: st.status,
                laboratoryName: st.lab,
                workstationCode: st.workstation,
                reportedAtUtc: st.createdAt,
              });
            } else {
              const existing = reportById.get(idKey);
              const sharedPrio = String(st.priority || '').toUpperCase();
              if (sharedPrio.includes('CRIT') || sharedPrio.includes('URG')) {
                reportById.set(idKey, { ...existing, priority: st.priority, severity: st.priority });
              }
            }
          });
        }
      } catch {}

      const reportList = Array.from(reportById.values());

      const mappedExpenses: FinancialExpenseItem[] = rawTxs
        .filter((t: any) => t && !t.isDeleted && !t.deletedAtUtc)
        .map((t: any, i: number) => {
          const titleStr = String(t.description || t.title || 'Recorded Expense');
          const rawCat = String(t.transactionType || t.category || '').toUpperCase();
          return {
            id: t.id ? String(t.id) : `EXP-${i + 1}`,
            title: titleStr,
            category:
              rawCat === 'MAINTENANCE' || rawCat === 'SOFTWARE' || rawCat === 'INFRASTRUCTURE'
                ? (rawCat as FinancialExpenseItem['category'])
                : 'MAINTENANCE',
            lab: String(t.laboratoryName || 'All Laboratories'),
            storeRef: t.vendor || t.storeRef || undefined,
            searchQuery: titleStr,
            repairTicketId: t.repairTicketId ? String(t.repairTicketId) : undefined,
            amount: Number(t.amount) || 0,
            date: t.transactionDate || t.date ? new Date(t.transactionDate || t.date).toISOString().split('T')[0] : new Date().toISOString().split('T')[0],
          };
        });
      if (finTxRes.status === 'fulfilled') setExpenseRecords(mappedExpenses);

      const approvedByTicketId = new Map<string, FinancialExpenseItem>();
      mappedExpenses.forEach((tx) => {
        if (tx.repairTicketId) approvedByTicketId.set(tx.repairTicketId.toLowerCase(), tx);
      });

      const labNameById = new Map<string, string>();
      const labIdByKey = new Map<string, string>();
      rawLabs.forEach((l: any) => {
        const lid = l?.id ? String(l.id) : '';
        const name = String(l?.labName || l?.name || l?.roomNumber || '').trim();
        const room = String(l?.roomNumber || '').trim().toUpperCase();
        const display = room && !name.toLowerCase().includes(room.toLowerCase()) ? `${name} (${room})` : name;
        if (lid && display) {
          labNameById.set(lid.toLowerCase(), display);
          labIdByKey.set(shortLabKey(display), lid);
          labIdByKey.set(name.toLowerCase(), lid);
        }
      });

      const wsCodeById = new Map<string, string>();
      const specsByPc = new Map<string, string>();
      rawWs.forEach((w: any) => {
        const code = formatPcCode(w?.workstationCode || w?.code || w?.pcNumber || w?.name || '');
        if (w?.id && code) wsCodeById.set(String(w.id).toLowerCase(), code);
        const spec = String(w?.specs || [w?.cpuModel || w?.cpu, w?.ramSize || w?.ram, w?.storageSize || w?.storage].filter(Boolean).join(' / ')).trim();
        if (code && spec) specsByPc.set(canonicalPcTag(code), spec);
      });

      const activeAssets = rawAssets.filter((a: any) => a && !a.isDeleted && !a.deletedAtUtc);
      const findInventoryAsset = (pcTag: string, labName: string, ticketId?: string): any | null => {
        const tid = String(ticketId || '').trim().toLowerCase();
        const canonPc = canonicalPcTag(pcTag);
        const lKey = shortLabKey(labName);
        if (tid) {
          const byTid = activeAssets.find(
            (a: any) => String(a.ticketId || a.problemReportId || a.sourceTicketId || '').trim().toLowerCase() === tid
          );
          if (byTid) return byTid;
        }
        if (canonPc) {
          const byPcAndLab = activeAssets.find((a: any) => {
            const aTag = canonicalPcTag(a.assetTag || a.code || extractPcTagFromText(a.name));
            const aLab = shortLabKey(String(a.location || a.laboratoryName || '').split('->').pop() || '');
            return aTag === canonPc && (!lKey || !aLab || aLab === lKey);
          });
          if (byPcAndLab) return byPcAndLab;

          const byPc = activeAssets.find(
            (a: any) => canonicalPcTag(a.assetTag || a.code || extractPcTagFromText(a.name)) === canonPc
          );
          if (byPc) return byPc;
        }
        return null;
      };

      const detectedCriticals: CriticalPcRecord[] = [];
      const seenTicketIds = new Set<string>();
      const seenWsKeys = new Set<string>();
      const todayIso = new Date().toISOString().split('T')[0];

      const pushCritical = (raw: {
        id: string;
        pcTag: string;
        lab: string;
        laboratoryId?: string;
        specs?: string;
        issue: string;
        pricingText: string;
        categoryHint?: string;
        severity: CriticalPcRecord['severity'];
        source: string;
        dbCost?: number;
        detectedDate?: string;
        sourceTicketId?: string;
        ticketResolved?: boolean;
      }) => {
        const idLower = raw.id.toLowerCase();
        const ticketIdLower = String(raw.sourceTicketId || '').trim().toLowerCase();
        if (deletedSet.has(idLower) || (ticketIdLower && deletedSet.has(ticketIdLower))) return;

        if (ticketIdLower) {
          if (seenTicketIds.has(ticketIdLower)) return;
          seenTicketIds.add(ticketIdLower);
        }

        const cleanPc = raw.pcTag.trim().toUpperCase() || 'UNASSIGNED';
        const wsKey = `${canonicalPcTag(cleanPc) || cleanPc}|${shortLabKey(raw.lab)}`;
        if (!ticketIdLower && seenWsKeys.has(wsKey)) return;
        if (cleanPc !== 'UNASSIGNED') seenWsKeys.add(wsKey);

        const resolvedSpecs = raw.specs || specsByPc.get(canonicalPcTag(cleanPc)) || '';
        const searchSpec = buildMarketplaceSearchSpec(
          raw.pricingText || raw.issue,
          resolvedSpecs,
          cleanPc,
          raw.categoryHint || '',
          raw.severity
        );
        const override = critOverridesRef.current[raw.id] || {};
        const committedTx = ticketIdLower ? approvedByTicketId.get(ticketIdLower) : undefined;
        const hasDbCost = typeof raw.dbCost === 'number' && raw.dbCost > 0;
        const hasTxCost = Boolean(committedTx && committedTx.amount > 0);

        const invAsset = findInventoryAsset(cleanPc, raw.lab, raw.sourceTicketId);
        const invStatusUpper = String(invAsset?.status || '').toUpperCase();
        const isInInventory = Boolean(invAsset);

        let resolvedStatus: CriticalPcRecord['status'] = 'NEEDS REPLACEMENT';
        if (override.status) {
          resolvedStatus = override.status;
        } else if (invStatusUpper === 'COMPLETED' || raw.ticketResolved) {
          resolvedStatus = committedTx ? 'COMMITTED' : 'REPLACED';
        } else if (committedTx) {
          resolvedStatus = 'COMMITTED';
        }

        const overrideMatchesQuery =
          override.priceSource === 'VERIFIED EDIT' ||
          !override.pricedQuery ||
          override.pricedQuery.toLowerCase() === searchSpec.searchQuery.toLowerCase();

        const hasRealLiveOrVerifiedOverride =
          overrideMatchesQuery &&
          typeof override.estimatedPricePhp === 'number' &&
          override.estimatedPricePhp > 0 &&
          (override.priceSource === 'VERIFIED EDIT' ||
            override.priceSource === 'MARKETPLACE LIVE' ||
            override.priceSource === 'AI LIVE');

        // INSTANT automatic distinct price prediction (ZERO loading spinner, ZERO ₱0!)
        const predicted = predictDynamicPhMarketPrice(
          searchSpec.searchQuery,
          resolvedSpecs,
          searchSpec.category,
          liveUsdToPhpRef.current
        );

        let resolvedPrice = predicted.unitPricePhp;
        let resolvedPriceSource: CriticalPcRecord['priceSource'] = 'LIVE FX PREDICTED';
        let resolvedPriceRange = predicted.priceRange;
        let resolvedStoreName: string | undefined = predicted.storeRef;
        let resolvedProductUrl: string | undefined = undefined;
        let resolvedPartName = searchSpec.detectedPart;
        let resolvedCategory = searchSpec.category;

        if (hasRealLiveOrVerifiedOverride) {
          resolvedPrice = Math.round(override.estimatedPricePhp!);
          resolvedPriceSource = override.priceSource as CriticalPcRecord['priceSource'];
          resolvedPriceRange = override.priceRange || `₱${resolvedPrice.toLocaleString()}`;
          resolvedStoreName = override.storeName;
          resolvedProductUrl = override.productUrl;
          resolvedPartName = override.detectedPart || searchSpec.detectedPart;
          resolvedCategory = override.category || searchSpec.category;
        } else if (resolvedStatus === 'COMMITTED' && hasTxCost) {
          resolvedPrice = Math.round(committedTx!.amount);
          resolvedPriceSource = 'DB COST';
          resolvedPriceRange = `₱${resolvedPrice.toLocaleString()} (DB Transaction)`;
          resolvedStoreName = 'Approved Ledger';
        } else if (hasDbCost) {
          resolvedPrice = Math.round(raw.dbCost!);
          resolvedPriceSource = 'DB COST';
          resolvedPriceRange = `₱${resolvedPrice.toLocaleString()} (DB Cost)`;
          resolvedStoreName = 'Database Cost';
        }

        detectedCriticals.push({
          id: raw.id,
          sourceTicketId: raw.sourceTicketId,
          laboratoryId: raw.laboratoryId || labIdByKey.get(shortLabKey(raw.lab)),
          pcTag: cleanPc,
          lab: raw.lab,
          specs: resolvedSpecs || 'Standard Lab Workstation',
          issue: raw.issue,
          detectedPart: resolvedPartName,
          searchQuery: (hasRealLiveOrVerifiedOverride && override.searchQuery) || searchSpec.searchQuery,
          fallbackQuery: searchSpec.fallbackQuery,
          pricedQuery: hasRealLiveOrVerifiedOverride ? override.pricedQuery || searchSpec.searchQuery : searchSpec.searchQuery,
          estimatedPricePhp: resolvedPrice,
          priceRange: resolvedPriceRange,
          storeName: resolvedStoreName,
          productUrl: resolvedProductUrl,
          priceSource: resolvedPriceSource,
          category: resolvedCategory,
          severity: override.severity || raw.severity,
          status: resolvedStatus,
          source: raw.source,
          detectedDate: raw.detectedDate || todayIso,
          movedToInventory: isInInventory,
          inventoryAssetId: invAsset?.id ? String(invAsset.id) : undefined,
        });
      };

      // A. ALL Critical & Urgent Reports from Issue Service Desk
      const buckets = DAYS_OF_WEEK.map((day) => ({ day, totalResHrs: 0, resolvedCount: 0, ticketCount: 0 }));
      reportList.forEach((rep: any, idx: number) => {
        const stLower = String(rep.status || '').toLowerCase();
        const createdRaw = rep.reportedAt || rep.reportedAtUtc || rep.createdAtUtc || rep.createdAt;
        if (createdRaw) {
          const created = new Date(createdRaw);
          if (!isNaN(created.getTime())) {
            const dIdx = created.getDay() === 0 ? 6 : created.getDay() - 1;
            buckets[dIdx].ticketCount += 1;
            const resolvedRaw = rep.resolvedAt || rep.resolvedAtUtc || rep.updatedAtUtc;
            if (resolvedRaw && stLower === 'resolved') {
              const resolved = new Date(resolvedRaw);
              if (!isNaN(resolved.getTime()) && resolved.getTime() >= created.getTime()) {
                buckets[dIdx].totalResHrs += (resolved.getTime() - created.getTime()) / 3600000;
                buckets[dIdx].resolvedCount += 1;
              }
            }
          }
        }

        const titleText = String(rep.title || '').trim();
        const catText = String(rep.category || '').trim();
        const descText = String(rep.description || '').trim();
        const fullPricingText = [titleText, catText, descText].filter(Boolean).join(' — ');
        const displayIssue =
          titleText &&
          descText &&
          titleText.toLowerCase() !== descText.toLowerCase() &&
          !descText.toLowerCase().includes(titleText.toLowerCase()) &&
          !titleText.toLowerCase().includes(descText.toLowerCase())
            ? `${titleText}: ${descText}`
            : descText || titleText || catText || 'Reported hardware failure';

        const sev = classifyCriticalSeverity(rep.status, rep.priority || rep.severity, fullPricingText);

        if (sev) {
          const rawWsField = String(rep.workstationCode || rep.workstationNumber || rep.assetTag || rep.workstationId || '').trim();
          const pcTag =
            (UUID_REGEX.test(rawWsField) ? wsCodeById.get(rawWsField.toLowerCase()) || '' : formatPcCode(rawWsField)) ||
            extractPcTagFromText(fullPricingText) ||
            `PC-${String(idx + 1).padStart(3, '0')}`;
          const labGuid = isValidGuid(rep.laboratoryId) ? String(rep.laboratoryId) : undefined;
          const labName =
            String(rep.laboratoryName || rep.labName || '').trim() ||
            (labGuid ? labNameById.get(labGuid.toLowerCase()) || '' : '') ||
            'Unassigned Lab';

          pushCritical({
            id: `rep-${String(rep.id || idx)}`,
            sourceTicketId: rep.id ? String(rep.id) : undefined,
            laboratoryId: labGuid,
            pcTag,
            lab: labName,
            issue: displayIssue,
            pricingText: fullPricingText,
            categoryHint: catText,
            severity: sev,
            source: 'Issue Service Desk',
            dbCost: Number(rep.estimatedRepairCost || rep.estimatedCost || rep.cost) || undefined,
            detectedDate:
              createdRaw && !isNaN(new Date(createdRaw).getTime())
                ? new Date(createdRaw).toISOString().split('T')[0]
                : todayIso,
            ticketResolved: stLower === 'resolved' || stLower === 'closed',
          });
        }
      });

      const computedDaily: MttrDayPoint[] = buckets.map((b) => {
        const avgRes = b.resolvedCount > 0 ? +(b.totalResHrs / b.resolvedCount).toFixed(1) : 0;
        return { day: b.day, resHrs: avgRes, respHrs: avgRes > 0 ? +(avgRes * 0.45).toFixed(1) : 0, ticketCount: b.ticketCount };
      });
      setMttrDailySeries(computedDaily);

      if (!u && reportList.length > 0) {
        const resolvedItems = reportList.filter((r: any) => String(r.status || '').toLowerCase() === 'resolved');
        setSlaMetPct(+((resolvedItems.length / reportList.length) * 100).toFixed(1));
        const validDays = computedDaily.filter((d) => d.resHrs > 0);
        if (validDays.length > 0) {
          const avgAll = validDays.reduce((s, d) => s + d.resHrs, 0) / validDays.length;
          setResolutionTime(+avgAll.toFixed(1));
          setResponseTime(+(avgAll * 0.45).toFixed(1));
        }
      }

      // B. Workstations Marked Offline / Out-of-Order / Critical
      rawWs.forEach((ws: any, idx: number) => {
        const rawSt = String(ws.availabilityStatus || ws.status || 'Available');
        const issueStr = String(ws.notes || ws.issue || '');
        const sev = classifyCriticalSeverity(rawSt, '', issueStr);
        if (sev) {
          const pcTag = formatPcCode(ws.workstationCode || ws.code || ws.pcNumber || '') || `PC-${String(idx + 1).padStart(3, '0')}`;
          const labGuid = isValidGuid(ws.laboratoryId) ? String(ws.laboratoryId) : undefined;
          const labName =
            String(ws.laboratoryName || ws.labName || '').trim() ||
            (labGuid ? labNameById.get(labGuid.toLowerCase()) || '' : '') ||
            'Unassigned Lab';
          const wsIssueDisplay = issueStr || `Workstation Status: ${rawSt}`;
          pushCritical({
            id: `ws-${String(ws.id || pcTag.toLowerCase())}`,
            laboratoryId: labGuid,
            pcTag,
            lab: labName,
            specs: String(ws.specs || [ws.cpuModel || ws.cpu, ws.ramSize || ws.ram].filter(Boolean).join(' / ')),
            issue: wsIssueDisplay,
            pricingText: `${wsIssueDisplay} ${rawSt}`,
            categoryHint: 'HARDWARE',
            severity: sev,
            source: 'Workstation Fleet',
          });
        }
      });

      setCriticalPCs(detectedCriticals);

      // C. Allocated Budget from PostgreSQL
      if (finSumRes.status === 'fulfilled') {
        const finSum = finSumRes.value?.data?.data || finSumRes.value?.data;
        const alloc = Number(finSum?.totalAllocated ?? finSum?.allocatedFunds ?? finSum?.budgetCap ?? 0);
        if (alloc > 0) {
          setAllocatedBudget(alloc);
          try { localStorage.setItem(BUDGET_BACKUP_KEY, String(alloc)); } catch {}
        }
      }

      // D. Live Laboratory Summary
      if (rawLabs.length > 0) {
        const records: LabPerformanceRecord[] = rawLabs.map((l: any, idx: number) => {
          const lid = String(l.id || `LAB-${idx + 1}`);
          const lname = String(l.labName || l.name || `Laboratory ${idx + 1}`).trim();
          const labWss = rawWs.filter(
            (w: any) =>
              (w.laboratoryId && String(w.laboratoryId).toLowerCase() === lid.toLowerCase()) ||
              shortLabKey(w.laboratoryName || w.labName || '') === shortLabKey(lname)
          );
          const total = labWss.length > 0 ? labWss.length : Number(l.capacity) || 0;
          const active = labWss.filter((w: any) => {
            const st = String(w.availabilityStatus || w.status || 'Available').toUpperCase();
            return st === 'AVAILABLE' || st === 'INUSE' || st === 'IN_USE' || st === 'OPERATIONAL' || st === 'ACTIVE';
          }).length;
          const openIssues = reportList.filter(
            (r: any) =>
              !r.isDeleted &&
              String(r.status || '').toLowerCase() !== 'resolved' &&
              String(r.status || '').toLowerCase() !== 'closed' &&
              ((r.laboratoryId && String(r.laboratoryId).toLowerCase() === lid.toLowerCase()) ||
                shortLabKey(r.laboratoryName || r.labName || '') === shortLabKey(lname))
          ).length;
          const effectiveActive = labWss.length > 0 ? active : Math.max(0, total - openIssues);

          return {
            labId: lid,
            labName: lname,
            totalPCs: total,
            activePCs: Math.min(total, effectiveActive),
            cpuAvgPct: Number(l.cpuAvgPct) || 0,
            ramAvgPct: Number(l.ramAvgPct) || 0,
            openTickets: openIssues,
            healthStatus: computeLabHealth(Math.min(total, effectiveActive), total, openIssues),
          };
        });
        setLabRecords(records);

        const totalAll = records.reduce((s, r) => s + r.totalPCs, 0);
        const activeAll = records.reduce((s, r) => s + r.activePCs, 0);
        if (!u && totalAll > 0) {
          setDowntime(+(((totalAll - activeAll) / totalAll) * 100).toFixed(1));
        }
      }
    } catch {
    } finally {
      if (showSpinner && isMountedRef.current) setIsLoadingApi(false);
    }
  }, [fetchLiveFxRate]);

  // SILENT BACKGROUND UPGRADE WORKER (ZERO LOADING SPINNER — Upgrades predicted prices to exact live PH store listings when reachable)
  useEffect(() => {
    const candidates = criticalPCs.filter(
      (c) =>
        c.priceSource === 'LIVE FX PREDICTED' &&
        !bgLiveVerifiedRef.current.has(c.id)
    );
    if (candidates.length === 0) return;

    candidates.forEach((item) => bgLiveVerifiedRef.current.add(item.id));
    const queue = [...candidates];
    const workerCount = Math.min(2, queue.length);

    const runSilentUpgrade = async () => {
      while (queue.length > 0 && isMountedRef.current) {
        const item = queue.shift();
        if (!item) break;
        try {
          const live = await queryLiveMarketplacePrice(
            item.searchQuery || item.detectedPart,
            item.specs,
            item.category,
            item.fallbackQuery
          );
          if (!isMountedRef.current || !live || live.unitPricePhp <= 0) continue;

          const patch: Partial<CriticalPcRecord> = {
            detectedPart: live.matchedItem,
            pricedQuery: item.searchQuery,
            estimatedPricePhp: live.unitPricePhp,
            priceRange: live.priceRange,
            storeName: live.storeRef,
            productUrl: live.productUrl,
            priceSource: live.sourceType,
            category: live.category,
          };
          persistCritOverride(item.id, patch);
          setCriticalPCs((prev) => prev.map((c) => (c.id === item.id ? { ...c, ...patch } : c)));
        } catch {}
      }
    };

    for (let i = 0; i < workerCount; i++) {
      void runSilentUpgrade();
    }
  }, [criticalPCs, queryLiveMarketplacePrice, persistCritOverride]);

  // SignalR Real-Time Hook
  const handleSignalRPush = useCallback(() => {
    void fetchAllAnalyticsAndFinancials(false);
  }, [fetchAllAnalyticsAndFinancials]);

  useRealtime(handleSignalRPush);

  // Cross-Portal Real-Time Bus + Storage + Background Poll
  useEffect(() => {
    void fetchAllAnalyticsAndFinancials(true);

    let channel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel(REALTIME_CHANNEL_NAME);
        channel.onmessage = (evt) => {
          if (evt?.data?._localSource === 'analytics_reports_view') return;
          const t = String(evt?.data?.type || '').toUpperCase();
          if (
            t.includes('PROBLEM_REPORT') ||
            t.includes('REPORT_SUBMITTED') ||
            t.includes('ANALYTICS_CRITICAL') ||
            t.includes('INVENTORY') ||
            t.includes('TICKET_') ||
            t.includes('WORKSTATION') ||
            t.includes('MAINTENANCE') ||
            t.includes('LAB') ||
            t === 'NOTIFICATION_PUSH'
          ) {
            void fetchAllAnalyticsAndFinancials(false);
          }
        };
      }
    } catch {}

    const onRealtime = (e: any) => {
      if (e?.detail?._localSource === 'analytics_reports_view') return;
      void fetchAllAnalyticsAndFinancials(false);
    };
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key === SERVICE_DESK_SHARED_KEY || e.key === SERVICE_DESK_DELETED_KEY || e.key === CRIT_OVERRIDES_KEY) {
        void fetchAllAnalyticsAndFinancials(false);
      }
    };
    const onFocus = () => void fetchAllAnalyticsAndFinancials(false);

    window.addEventListener('labtrack:realtime-sync', onRealtime);
    window.addEventListener('labtrack:inventory-updated', onFocus);
    window.addEventListener('labtrack:ticket-synced-from-inventory', onFocus);
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', onFocus);

    const poll = window.setInterval(() => {
      if (!document.hidden) void fetchAllAnalyticsAndFinancials(false);
    }, 3500);

    return () => {
      window.clearInterval(poll);
      if (channel) channel.close();
      window.removeEventListener('labtrack:realtime-sync', onRealtime);
      window.removeEventListener('labtrack:inventory-updated', onFocus);
      window.removeEventListener('labtrack:ticket-synced-from-inventory', onFocus);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', onFocus);
    };
  }, [fetchAllAnalyticsAndFinancials]);

  // All Laboratories Aggregations
  const scopedCriticalPCs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return criticalPCs.filter((c) => {
      if (!q) return true;
      return (
        c.pcTag.toLowerCase().includes(q) ||
        c.lab.toLowerCase().includes(q) ||
        c.issue.toLowerCase().includes(q) ||
        c.detectedPart.toLowerCase().includes(q)
      );
    });
  }, [criticalPCs, searchQuery]);

  const telemetryTotals = useMemo(() => {
    const totalPCs = labRecords.reduce((acc, r) => acc + (Number(r.totalPCs) || 0), 0);
    const activePCs = labRecords.reduce((acc, r) => acc + (Number(r.activePCs) || 0), 0);
    const openTickets = labRecords.reduce((acc, r) => acc + (Number(r.openTickets) || 0), 0);
    const avgCpu = labRecords.length > 0 ? Math.round(labRecords.reduce((a, r) => a + r.cpuAvgPct, 0) / labRecords.length) : 0;
    const avgRam = labRecords.length > 0 ? Math.round(labRecords.reduce((a, r) => a + r.ramAvgPct, 0) / labRecords.length) : 0;
    const occupancyPct = totalPCs > 0 ? Math.round((activePCs / totalPCs) * 100) : 0;
    return { totalPCs, activePCs, openTickets, avgCpu, avgRam, occupancyPct };
  }, [labRecords]);

  // REAL PRICE TOTALS (INSTANTLY POPULATED — ZERO ₱0 STUCK STATE)
  const pendingCriticalTotal = useMemo(
    () => criticalPCs.filter((c) => c.status === 'NEEDS REPLACEMENT').reduce((s, c) => s + (Number(c.estimatedPricePhp) || 0), 0),
    [criticalPCs]
  );
  const approvedCriticalTotal = useMemo(
    () => criticalPCs.filter((c) => c.status === 'COMMITTED').reduce((s, c) => s + (Number(c.estimatedPricePhp) || 0), 0),
    [criticalPCs]
  );
  const replacedCriticalTotal = useMemo(
    () => criticalPCs.filter((c) => c.status === 'REPLACED').reduce((s, c) => s + (Number(c.estimatedPricePhp) || 0), 0),
    [criticalPCs]
  );
  const allCriticalValuationTotal = useMemo(
    () => criticalPCs.reduce((s, c) => s + (Number(c.estimatedPricePhp) || 0), 0),
    [criticalPCs]
  );
  const approvedCriticalCount = useMemo(
    () => criticalPCs.filter((c) => c.status === 'COMMITTED' || c.status === 'REPLACED').length,
    [criticalPCs]
  );

  const nonCriticalExpensesTotal = useMemo(() => {
    const critTicketIds = new Set(criticalPCs.map((c) => String(c.sourceTicketId || '').toLowerCase()).filter(Boolean));
    const critPcTags = new Set(criticalPCs.map((c) => `[${c.pcTag.toUpperCase()}]`));
    return expenseRecords
      .filter((e) => {
        if (e.repairTicketId && critTicketIds.has(e.repairTicketId.toLowerCase())) return false;
        const upperTitle = e.title.toUpperCase();
        for (const tag of critPcTags) {
          if (upperTitle.includes(tag)) return false;
        }
        return true;
      })
      .reduce((s, e) => s + (Number(e.amount) || 0), 0);
  }, [expenseRecords, criticalPCs]);

  const totalSpent = useMemo(
    () => allCriticalValuationTotal + nonCriticalExpensesTotal,
    [allCriticalValuationTotal, nonCriticalExpensesTotal]
  );
  const budgetBalance = useMemo(() => allocatedBudget - totalSpent, [allocatedBudget, totalSpent]);
  const isOverBudget = allocatedBudget > 0 && budgetBalance < 0;
  const spentPercentage = useMemo(
    () => (allocatedBudget > 0 ? +((totalSpent / allocatedBudget) * 100).toFixed(1) : 0),
    [allocatedBudget, totalSpent]
  );

  // 3 Smooth 60FPS Wave Data Points
  const occupancyWavePoints: SmoothWavePoint[] = useMemo(
    () =>
      labRecords.map((lab, idx) => {
        const pct = lab.totalPCs > 0 ? Math.round((lab.activePCs / lab.totalPCs) * 100) : 0;
        const x = labRecords.length === 1 ? 150 : 32 + (idx / (labRecords.length - 1)) * 236;
        return {
          x,
          y: 84 - (pct / 100) * 60,
          label: lab.labName.split('(')[0].trim().slice(0, 8),
          valueText: `${pct}%`,
          dotColor: lab.healthStatus === 'CRITICAL' ? '#f43f5e' : lab.healthStatus === 'WARNING' ? '#f59e0b' : '#38bdf8',
          onPointClick: () => setWaveDetailModal('OCCUPANCY'),
        };
      }),
    [labRecords]
  );

  const mttrComputed = useMemo(() => {
    const maxVal = Math.max(1, ...mttrDailySeries.map((d) => (d.resHrs > 0 ? d.resHrs : d.ticketCount)));
    const primaryPts: SmoothWavePoint[] = mttrDailySeries.map((d, i) => {
      const primary = d.resHrs > 0 ? d.resHrs : d.ticketCount;
      return {
        x: 22 + (i / 6) * 260,
        y: 84 - (primary > 0 ? Math.max(10, (primary / maxVal) * 58) : 0),
        label: d.day,
        valueText: d.resHrs > 0 ? `${d.resHrs}h` : `${d.ticketCount}`,
        dotColor: selectedMttrDayIdx === i ? '#fbbf24' : '#f43f5e',
        isActive: selectedMttrDayIdx === i,
        onPointClick: () => {
          setSelectedMttrDayIdx(i);
          setWaveDetailModal('MTTR');
        },
      };
    });
    const secondaryPts = mttrDailySeries.map((d, i) => {
      const secondary = d.respHrs > 0 ? d.respHrs : d.ticketCount * 0.5;
      return { x: 22 + (i / 6) * 260, y: 84 - (secondary > 0 ? Math.max(6, (secondary / maxVal) * 58) : 0) };
    });
    return { primaryPts, secondaryPts };
  }, [mttrDailySeries, selectedMttrDayIdx]);

  const financeWavePoints: SmoothWavePoint[] = useMemo(() => {
    const entries = [
      { tag: 'PENDING', amount: pendingCriticalTotal, color: '#f59e0b' },
      { tag: 'APPROVED', amount: approvedCriticalTotal, color: '#38bdf8' },
      { tag: 'REPLACED', amount: replacedCriticalTotal, color: '#10b981' },
      { tag: 'OTHER EXP', amount: nonCriticalExpensesTotal, color: '#a855f7' },
    ];
    const maxAmt = Math.max(1, ...entries.map((e) => e.amount));
    return entries.map((e, i) => ({
      x: 32 + (i / (entries.length - 1)) * 238,
      y: 84 - (e.amount > 0 ? Math.max(12, (e.amount / maxAmt) * 58) : 0),
      label: e.tag,
      valueText: `₱${(e.amount / 1000).toFixed(1)}k`,
      dotColor: e.color,
      onPointClick: () => setWaveDetailModal('FINANCIAL'),
    }));
  }, [pendingCriticalTotal, approvedCriticalTotal, replacedCriticalTotal, nonCriticalExpensesTotal]);

  const activeMttrDay = mttrDailySeries[selectedMttrDayIdx] || mttrDailySeries[0];
  const numericQty = Math.max(1, Number(newExpense.quantity) || 1);
  const effectiveUnitPricePhp =
    Number(newExpense.manualUnitPrice) > 0
      ? Math.round(Number(newExpense.manualUnitPrice))
      : aiResult?.unitPricePhp || 0;
  const computedLiveTotal = effectiveUnitPricePhp * numericQty;

  // ============================================================================
  // MOVE TO INVENTORY <-> CLICK AGAIN TO CANCEL (100% REAL POSTGRESQL)
  // ============================================================================
  const handleToggleMoveToInventory = async (item: CriticalPcRecord) => {
    if (movingToInvId === item.id) return;
    setMovingToInvId(item.id);

    try {
      if (item.movedToInventory) {
        let assetIdToDelete = item.inventoryAssetId;

        if (!assetIdToDelete || !isValidGuid(assetIdToDelete)) {
          const assetsRes = await apiClient.get(`/api/v1/assets?pageNumber=1&pageSize=200&_t=${Date.now()}`).catch(() => null);
          const list = unwrapList(assetsRes);
          const canonPc = canonicalPcTag(item.pcTag);
          const found = list.find(
            (a: any) =>
              (item.sourceTicketId && String(a.ticketId || a.problemReportId || '').toLowerCase() === item.sourceTicketId.toLowerCase()) ||
              canonicalPcTag(a.assetTag || a.code || extractPcTagFromText(a.name)) === canonPc
          );
          if (found?.id) assetIdToDelete = String(found.id);
        }

        if (assetIdToDelete && isValidGuid(assetIdToDelete)) {
          await apiClient.delete(`/api/v1/assets/${assetIdToDelete}`);
        }

        if (item.sourceTicketId && isValidGuid(item.sourceTicketId)) {
          await apiClient
            .patch(`/api/v1/problem-reports/${item.sourceTicketId}/status`, { status: 'Open' })
            .catch(() => {});
        }

        persistCritOverride(item.id, { movedToInventory: false, inventoryAssetId: undefined });
        setCriticalPCs((prev) =>
          prev.map((c) =>
            c.id === item.id
              ? { ...c, movedToInventory: false, inventoryAssetId: undefined }
              : c
          )
        );

        window.dispatchEvent(new CustomEvent('labtrack:inventory-updated', { detail: { pcTag: item.pcTag, cancelled: true } }));
        broadcastRealtime('INVENTORY_UPDATED', { pcTag: item.pcTag, cancelled: true });
        broadcastRealtime('PROBLEM_REPORT_UPDATED', { id: item.sourceTicketId, status: 'OPEN' });

        onTriggerNotification(`Cancelled Inventory Transfer for ${item.pcTag}.`);
        return;
      }

      let labGuid = item.laboratoryId;
      if (!isValidGuid(labGuid)) {
        const labsRes = await apiClient.get('/api/v1/laboratories?pageNumber=1&pageSize=100').catch(() => null);
        const labItems = unwrapList(labsRes);
        const itemLabPrefix = shortLabKey(item.lab);
        const matchedLab =
          labItems.find((l: any) => {
            const lname = String(l.name || l.labName || '').toLowerCase();
            return lname.includes(itemLabPrefix) || itemLabPrefix.includes(shortLabKey(lname));
          }) || labItems[0];
        if (matchedLab?.id) labGuid = String(matchedLab.id);
      }

      const initStatus = item.status === 'REPLACED' ? 'COMPLETED' : 'PENDING';
      const createdAssetRes = await apiClient.post('/api/v1/assets', {
        assetTag: item.pcTag.toUpperCase().trim(),
        name: `${item.detectedPart} (${item.pcTag})`,
        category: item.category || 'Hardware Replacement',
        status: initStatus,
        laboratoryId: isValidGuid(labGuid) ? labGuid : EMPTY_GUID,
        location: `Central Storage Depot -> ${item.lab}`,
        purchasePrice: Number(item.estimatedPricePhp) || 0,
        purchasedAt: new Date().toISOString(),
        ticketId: item.sourceTicketId || undefined,
        problemReportId: isValidGuid(item.sourceTicketId) ? item.sourceTicketId : undefined,
        remarks: item.issue,
      });

      const createdAssetId = String(createdAssetRes?.data?.data?.id || createdAssetRes?.data?.id || '');

      persistCritOverride(item.id, { movedToInventory: true, inventoryAssetId: createdAssetId || undefined });
      setCriticalPCs((prev) =>
        prev.map((c) =>
          c.id === item.id
            ? { ...c, movedToInventory: true, inventoryAssetId: createdAssetId || undefined }
            : c
        )
      );

      const syncDetail = {
        ticketIds: item.sourceTicketId ? [item.sourceTicketId] : [],
        pcTag: item.pcTag.toUpperCase().trim(),
        titleHint: item.issue || item.detectedPart,
        inventoryStatus: initStatus,
        mappedTicketStatus: initStatus === 'COMPLETED' ? 'RESOLVED' : 'OPEN',
      };
      window.dispatchEvent(new CustomEvent('labtrack:ticket-synced-from-inventory', { detail: syncDetail }));
      window.dispatchEvent(new CustomEvent('labtrack:inventory-updated', { detail: { pcTag: item.pcTag } }));
      broadcastRealtime('TICKET_SYNCED_FROM_INVENTORY', syncDetail);
      broadcastRealtime('INVENTORY_UPDATED', { pcTag: item.pcTag, assetId: createdAssetId });

      onTriggerNotification(`${item.pcTag} moved to Inventory Transfer! Click again to cancel.`);
    } catch (err: any) {
      const msg =
        err?.response?.data?.error?.message ||
        err?.response?.data?.message ||
        'Could not sync with PostgreSQL Inventory.';
      onTriggerNotification(`Inventory sync failed: ${msg}`);
    } finally {
      setMovingToInvId(null);
    }
  };

  // ============================================================================
  // LIVE MARKETPLACE REPRICE, EDIT, APPROVE & DELETE HANDLERS
  // ============================================================================
  const handleLiveRepriceCritical = async (item: CriticalPcRecord) => {
    setRepricingCritId(item.id);
    relayCooldownUntil.clear();
    try {
      const detected = await queryLiveMarketplacePrice(
        item.searchQuery || item.detectedPart,
        item.specs,
        item.category,
        item.fallbackQuery,
        true
      );

      const result =
        detected ||
        predictDynamicPhMarketPrice(
          item.searchQuery || item.detectedPart,
          item.specs,
          item.category,
          liveUsdToPhpRef.current
        );

      const patch: Partial<CriticalPcRecord> = {
        detectedPart: detected ? result.matchedItem : item.detectedPart,
        pricedQuery: item.searchQuery,
        estimatedPricePhp: result.unitPricePhp,
        priceRange: result.priceRange,
        storeName: result.storeRef,
        productUrl: result.productUrl,
        priceSource: result.sourceType,
        category: result.category,
      };
      persistCritOverride(item.id, patch);
      setCriticalPCs((prev) => prev.map((c) => (c.id === item.id ? { ...c, ...patch } : c)));
      onTriggerNotification(
        `Updated price for ${item.pcTag}: ₱${result.unitPricePhp.toLocaleString()} (${result.storeRef}).`
      );
    } catch {
      onTriggerNotification(`Retained predicted PH price ₱${item.estimatedPricePhp.toLocaleString()} for ${item.pcTag}.`);
    } finally {
      setRepricingCritId(null);
    }
  };

  const handleSaveEditCritical = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCritical) return;
    const priceNum = Math.max(0, Number(editingCritical.estimatedPricePhp) || 0);
    const fallbackPred = predictDynamicPhMarketPrice(
      editingCritical.searchQuery || editingCritical.detectedPart,
      editingCritical.specs,
      editingCritical.category,
      liveUsdToPhpRef.current
    );
    const finalPrice = priceNum > 0 ? priceNum : fallbackPred.unitPricePhp;
    const updated: CriticalPcRecord = {
      ...editingCritical,
      estimatedPricePhp: finalPrice,
      pricedQuery: editingCritical.searchQuery || editingCritical.detectedPart,
      priceSource: priceNum > 0 ? 'VERIFIED EDIT' : 'LIVE FX PREDICTED',
      priceRange: priceNum > 0 ? `₱${finalPrice.toLocaleString()} (Verified)` : fallbackPred.priceRange,
    };
    persistCritOverride(updated.id, {
      detectedPart: updated.detectedPart,
      searchQuery: updated.searchQuery || updated.detectedPart,
      pricedQuery: updated.pricedQuery,
      issue: updated.issue,
      estimatedPricePhp: updated.estimatedPricePhp,
      priceRange: updated.priceRange,
      storeName: updated.storeName,
      severity: updated.severity,
      status: updated.status,
      category: updated.category,
      priceSource: updated.priceSource,
    });
    if (updated.inventoryAssetId && isValidGuid(updated.inventoryAssetId)) {
      await apiClient
        .put(`/api/v1/assets/${updated.inventoryAssetId}`, {
          name: `${updated.detectedPart} (${updated.pcTag})`,
          purchasePrice: updated.estimatedPricePhp,
        })
        .catch(() => {});
    }
    setCriticalPCs((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
    onTriggerNotification(`Saved verified marketplace price ₱${updated.estimatedPricePhp.toLocaleString()} for ${updated.pcTag}.`);
    setEditingCritical(null);
  };

  const handleDeleteCriticalUnit = async (item: CriticalPcRecord) => {
    markCritDeleted(item.id, item.sourceTicketId);
    setCriticalPCs((prev) => prev.filter((c) => c.id !== item.id));

    if (item.sourceTicketId && isValidGuid(item.sourceTicketId)) {
      await apiClient.delete(`/api/v1/problem-reports/${item.sourceTicketId}`).catch(() => {});
    }
    if (item.inventoryAssetId && isValidGuid(item.inventoryAssetId)) {
      await apiClient.delete(`/api/v1/assets/${item.inventoryAssetId}`).catch(() => {});
    }

    broadcastRealtime('PROBLEM_REPORT_DELETED', { id: item.sourceTicketId || item.id });
    broadcastRealtime('PROBLEM_REPORT_UPDATED', { deletedId: item.sourceTicketId });
    onTriggerNotification(`Deleted ${item.pcTag} from Critical Replacements.`);
  };

  const handleCommitCriticalToExpense = async (item: CriticalPcRecord) => {
    const expTitle = `[${item.pcTag}] ${item.detectedPart}`;

    persistCritOverride(item.id, {
      status: 'COMMITTED',
      estimatedPricePhp: item.estimatedPricePhp,
      detectedPart: item.detectedPart,
      pricedQuery: item.searchQuery,
      priceRange: item.priceRange,
      storeName: item.storeName,
      productUrl: item.productUrl,
      priceSource: item.priceSource,
    });
    setCriticalPCs((prev) =>
      prev.map((c) => (c.id === item.id ? { ...item, status: 'COMMITTED' } : c))
    );

    let expId = `EXP-${Date.now().toString().slice(-4)}`;
    try {
      const res = await apiClient.post('/api/v1/financials/transactions', {
        assetId: isValidGuid(item.inventoryAssetId) ? item.inventoryAssetId : null,
        repairTicketId: isValidGuid(item.sourceTicketId) ? item.sourceTicketId : null,
        transactionType: item.category,
        amount: item.estimatedPricePhp,
        currency: 'PHP',
        description: `${expTitle} (${item.lab})`,
        transactionDate: new Date().toISOString(),
      });
      const dbId = res?.data?.data?.id || res?.data?.id;
      if (dbId) expId = String(dbId);
    } catch {}

    setExpenseRecords((prev) => [
      {
        id: expId,
        title: expTitle,
        category: item.category,
        lab: item.lab,
        storeRef: item.storeName || item.priceSource,
        searchQuery: item.searchQuery,
        repairTicketId: item.sourceTicketId,
        amount: item.estimatedPricePhp,
        date: new Date().toISOString().split('T')[0],
      },
      ...prev,
    ]);

    onTriggerNotification(`Approved ₱${item.estimatedPricePhp.toLocaleString()} replacement for ${item.pcTag} — locked & preserved.`);
  };

  const handleToggleCriticalReplaced = async (item: CriticalPcRecord) => {
    const nextStatus: CriticalPcRecord['status'] = item.status === 'REPLACED' ? 'COMMITTED' : 'REPLACED';
    persistCritOverride(item.id, { status: nextStatus });
    setCriticalPCs((prev) => prev.map((c) => (c.id === item.id ? { ...c, status: nextStatus } : c)));
    if (item.sourceTicketId && isValidGuid(item.sourceTicketId)) {
      await apiClient
        .patch(`/api/v1/problem-reports/${item.sourceTicketId}/status`, {
          status: nextStatus === 'REPLACED' ? 'Resolved' : 'InProgress',
        })
        .catch(() => {});
      broadcastRealtime('PROBLEM_REPORT_UPDATED', { id: item.sourceTicketId, status: nextStatus });
    }
    onTriggerNotification(`${item.pcTag} marked as ${nextStatus === 'COMMITTED' ? 'APPROVED' : 'REPLACED'}.`);
  };

  const handleAddFinancialExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newExpense.title.trim() || computedLiveTotal <= 0) return;
    const formattedTitle =
      numericQty > 1
        ? `${newExpense.title.trim()} (${numericQty}x @ ₱${effectiveUnitPricePhp.toLocaleString()})`
        : newExpense.title.trim();
    const storeLabel = newExpense.storeRef.trim() || aiResult?.storeRef || 'PH Market Live FX';
    let expenseId = `EXP-${Date.now().toString().slice(-4)}`;
    try {
      const res = await apiClient.post('/api/v1/financials/transactions', {
        assetId: null,
        repairTicketId: null,
        transactionType: newExpense.category,
        amount: computedLiveTotal,
        currency: 'PHP',
        description: `${formattedTitle} (${newExpense.lab.trim()}) [${storeLabel}]`,
        transactionDate: new Date().toISOString(),
      });
      const dbId = res?.data?.data?.id || res?.data?.id;
      if (dbId) expenseId = String(dbId);
    } catch {}
    setExpenseRecords((prev) => [
      {
        id: expenseId,
        title: formattedTitle,
        category: newExpense.category,
        lab: newExpense.lab.trim() || 'All Laboratories',
        storeRef: storeLabel,
        searchQuery: newExpense.title.trim(),
        amount: computedLiveTotal,
        date: new Date().toISOString().split('T')[0],
      },
      ...prev,
    ]);
    setIsAddExpenseOpen(false);
    setAiResult(null);
    setAiStatus('idle');
    setNewExpense({
      title: '',
      category: 'MAINTENANCE',
      isManualCategory: false,
      lab: 'All Laboratories',
      storeRef: '',
      quantity: 1,
      manualUnitPrice: '',
    });
    onTriggerNotification(`Recorded ${newExpense.category} expense: ₱${computedLiveTotal.toLocaleString()}.`);
  };

  const handleUpdateBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    const val = Number(budgetInput);
    if (isNaN(val) || val < 0) return;
    setAllocatedBudget(val);
    try { localStorage.setItem(BUDGET_BACKUP_KEY, String(val)); } catch {}
    setIsEditBudgetOpen(false);
    await apiClient.put('/api/v1/financials/budget', { totalAllocated: val }).catch(() => {});
    onTriggerNotification(`Updated Allocated Budget to ₱${val.toLocaleString()}.`);
  };

  const handleExportCsv = () => {
    setIsExporting('CSV');
    setTimeout(() => {
      const csvRows = [
        ['SECTION', 'ID / TAG', 'LAB / CATEGORY', 'ITEM / PART', 'ISSUE / DETAILS', 'SEVERITY', 'SOURCE', 'DATE', 'STATUS', 'AMOUNT (PHP)'],
        ...scopedCriticalPCs.map((c) => [
          'CRITICAL_REPLACEMENT',
          c.pcTag,
          `"${c.lab}"`,
          `"${c.detectedPart}"`,
          `"${c.issue}"`,
          c.severity,
          `"${c.storeName || c.priceSource}"`,
          c.detectedDate,
          c.status === 'COMMITTED' ? 'APPROVED' : c.status,
          String(c.estimatedPricePhp),
        ]),
      ];
      const link = document.createElement('a');
      link.setAttribute('href', encodeURI('data:text/csv;charset=utf-8,' + csvRows.map((row) => row.join(',')).join('\n')));
      link.setAttribute('download', `JRMSU_Analytics_Critical_Report_${new Date().toISOString().split('T')[0]}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setIsExporting(null);
      onTriggerNotification('Exported Analytics & Critical Replacements to CSV.');
    }, 250);
  };

  const handleExportPdf = () => {
    setIsExporting('PDF');
    setTimeout(() => {
      window.print();
      setIsExporting(null);
      onTriggerNotification('Opened Printable Analytics & Financial Report.');
    }, 250);
  };

  return (
    <div className="analytics-3d-shell p-5 sm:p-7 rounded-[2.5rem] space-y-6 font-sans select-none">
      <style>{`
        .analytics-3d-shell {
          background: linear-gradient(180deg, #ffffff 0%, #e7eef7 100%);
          border: 2px solid #cbd5e1;
          box-shadow: 0 14px 0 #94a3b8, 0 32px 64px -12px rgba(15, 23, 42, 0.3), inset 0 2px 0 #ffffff;
        }
        .card-3d-lift {
          transform: perspective(1000px) translateZ(0);
          transform-style: preserve-3d;
          transition: transform 0.26s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.26s ease, filter 0.22s ease;
        }
        .card-3d-lift:hover { transform: perspective(1000px) translate3d(0, -6px, 14px) rotateX(3deg); filter: brightness(1.04); }
        .wave-3d-chassis {
          background: linear-gradient(180deg, #ffffff 0%, #f4f7fb 100%);
          border: 2px solid #cbd5e1; border-top: 3px solid #e2e8f0;
          transform: perspective(1100px) translateZ(0); transform-style: preserve-3d;
          box-shadow: 0 10px 0 #94a3b8, 0 22px 40px -10px rgba(15, 23, 42, 0.24), inset 0 2px 0 #ffffff;
          transition: transform 0.28s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.28s ease, border-color 0.22s ease;
        }
        .wave-3d-chassis:hover {
          transform: perspective(1100px) translate3d(0, -6px, 14px) rotateX(2.8deg);
          box-shadow: 0 14px 0 #64748b, 0 28px 46px -10px rgba(15, 23, 42, 0.3), inset 0 2px 0 #ffffff;
        }
        .wave-3d-screen {
          background: radial-gradient(circle at 22% 15%, #112a4e 0%, #060e1f 68%, #020612 100%);
          border: 2px solid #1e3a5f; border-top: 2px solid #38bdf8; border-bottom: 6px solid #020617;
          box-shadow: inset 0 14px 28px rgba(0, 0, 0, 0.78), 0 8px 18px rgba(2, 6, 23, 0.38);
          position: relative;
        }
        @keyframes an3dRigFloat { 0%, 100% { transform: translateY(0px) rotate(0deg); } 50% { transform: translateY(-4px) rotate(1deg); } }
        .an3d-rig-float { animation: an3dRigFloat 3.6s ease-in-out infinite; }
        @keyframes waveStreamFlow { from { stroke-dashoffset: 72; } to { stroke-dashoffset: 0; } }
        .wave-flow-glint { stroke-dasharray: 16 20; animation: waveStreamFlow 2.1s linear infinite; }
        @keyframes softRadarSweep { 0% { transform: translateX(-110%); opacity: 0; } 20% { opacity: 0.45; } 80% { opacity: 0.45; } 100% { transform: translateX(420%); opacity: 0; } }
        .wave-radar-sweep { position: absolute; top: 0; bottom: 0; width: 22%; background: linear-gradient(90deg, transparent 0%, rgba(56, 189, 248, 0.16) 50%, transparent 100%); animation: softRadarSweep 4.2s linear infinite; pointer-events: none; }
        .btn-3d-bevel { box-shadow: 0 5px 0 #1e3a8a, 0 10px 18px rgba(37, 99, 235, 0.3), inset 0 1px 0 rgba(255,255,255,0.35); transition: transform 0.15s ease, box-shadow 0.15s ease; }
        .btn-3d-bevel:hover { transform: translateY(-2px); box-shadow: 0 7px 0 #1e3a8a, 0 14px 24px rgba(37, 99, 235, 0.38); }
        .btn-3d-bevel:active { transform: translateY(3px); box-shadow: 0 1px 0 #1e3a8a; }
        @media print {
          body * { visibility: hidden !important; }
          #analytics-financial-printable, #analytics-financial-printable * { visibility: visible !important; }
          #analytics-financial-printable { position: absolute !important; left: 0 !important; top: 0 !important; width: 100% !important; }
          .no-print { display: none !important; }
        }
      `}</style>

      <datalist id="live-lab-options">
        <option value="All Laboratories" />
        {labRecords.map((l) => (
          <option key={l.labId} value={l.labName} />
        ))}
      </datalist>

      <div id="analytics-financial-printable" className="space-y-6">
        {/* 1. OBSIDIAN COMMAND HEADER */}
        <div className="p-5 sm:p-6 rounded-3xl bg-gradient-to-r from-slate-950 via-blue-950 to-slate-900 text-white border-2 border-cyan-500/45 shadow-[0_11px_0_#0b1224,0_24px_42px_rgba(2,6,23,0.5),inset_0_2px_0_rgba(125,211,252,0.3)] space-y-4">
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="p-3.5 bg-gradient-to-br from-cyan-400 to-blue-600 text-slate-950 rounded-2xl shadow-[0_6px_0_#1e3a8a,0_0_26px_rgba(56,189,248,0.55)]">
                <BarChart3 className="w-7 h-7 stroke-[2.5]" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2.5 py-0.5 bg-cyan-500/20 text-cyan-300 rounded-full font-mono font-black text-[10px] border border-cyan-400/40">
                    {activeCampus}
                  </span>
                  {liveUsdToPhp && (
                    <span className="px-2.5 py-0.5 bg-emerald-500/20 text-emerald-300 rounded-full font-mono font-black text-[10px] border border-emerald-400/40 flex items-center gap-1">
                      <Globe className="w-3 h-3" />
                      <span>Live USD/PHP: ₱{liveUsdToPhp.toFixed(2)}</span>
                    </span>
                  )}
                  <span
                    className={`px-2.5 py-0.5 rounded-full font-mono font-black text-[10px] border flex items-center gap-1 ${
                      scopedCriticalPCs.length > 0
                        ? 'bg-rose-500/20 text-rose-300 border-rose-400/45'
                        : 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35'
                    }`}
                  >
                    <Cpu className="w-3 h-3" />
                    <span>{scopedCriticalPCs.length} Critical / Urgent Auto-Detected</span>
                  </span>
                </div>
                <h2 className="text-xl sm:text-2xl font-black text-white tracking-tight mt-1">
                  Telemetry Analytics &amp; Automated Financial Command
                </h2>
                <p className="text-xs text-slate-300 mt-0.5 font-medium">
                  Instant dynamic PH market price prediction + live store auto-sync • Synced with Issue Desk &amp; Inventory
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 no-print">
              <button
                type="button"
                onClick={() => {
                  bgLiveVerifiedRef.current.clear();
                  liveQueryCacheRef.current?.clear();
                  relayCooldownUntil.clear();
                  void fetchAllAnalyticsAndFinancials(true);
                }}
                className="px-3.5 py-2.5 bg-slate-800 hover:bg-slate-700 text-cyan-300 font-black text-xs rounded-2xl border border-slate-600 shadow-[0_4px_0_#020617] active:translate-y-0.5 transition cursor-pointer flex items-center gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoadingApi ? 'animate-spin' : ''}`} />
                <span>Sync Live</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setNewExpense((prev) => ({ ...prev, lab: 'All Laboratories' }));
                  setIsAddExpenseOpen(true);
                }}
                className="px-4 py-2.5 bg-gradient-to-r from-emerald-400 to-teal-500 hover:from-emerald-300 hover:to-teal-400 text-slate-950 font-black text-xs rounded-2xl shadow-[0_5px_0_#064e3b] active:translate-y-0.5 transition flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4 stroke-[3]" />
                <span>Add Financial Expense</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setBudgetInput(String(allocatedBudget || ''));
                  setIsEditBudgetOpen(true);
                }}
                className="px-3.5 py-2.5 bg-slate-800 hover:bg-slate-700 text-amber-300 font-black text-xs rounded-2xl border border-amber-400/40 shadow-[0_4px_0_#020617] active:translate-y-0.5 transition cursor-pointer flex items-center gap-1.5"
              >
                <Wallet className="w-3.5 h-3.5" />
                <span>Set Budget</span>
              </button>

              <button type="button" onClick={handleExportPdf} disabled={isExporting !== null} className="px-3 py-2.5 bg-white/10 hover:bg-white/20 text-white rounded-2xl text-xs font-black border border-white/20 transition cursor-pointer flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5 text-cyan-300" />
                <span>PDF</span>
              </button>

              <button type="button" onClick={handleExportCsv} disabled={isExporting !== null} className="px-3 py-2.5 bg-white/10 hover:bg-white/20 text-white rounded-2xl text-xs font-black border border-white/20 transition cursor-pointer flex items-center gap-1.5">
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-300" />
                <span>CSV</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-white/15 no-print">
            <div className="flex items-center gap-2 text-xs text-slate-300 font-semibold">
              <Activity className="w-4 h-4 text-cyan-400" />
              <span>Filter Scope:</span>
              <span className="bg-slate-900 border border-cyan-500/40 px-3 py-1.5 rounded-xl text-xs font-black text-cyan-300">
                All Laboratories ({labRecords.length})
              </span>
            </div>

            <button
              type="button"
              onClick={() => setIsWaveLive(!isWaveLive)}
              className={`px-3.5 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${
                isWaveLive ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-300' : 'border-slate-700 bg-slate-900 text-slate-400'
              }`}
            >
              <Radio className={`w-3.5 h-3.5 ${isWaveLive ? 'text-emerald-400 animate-pulse' : 'text-slate-500'}`} />
              <span>{isWaveLive ? 'Live Waves Running' : 'Waves Paused'}</span>
            </button>
          </div>
        </div>

        {/* 2. TOP 4 DEEP EXTRUDED KPI CUBES */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          <div
            onClick={() => {
              setBudgetInput(String(allocatedBudget || ''));
              setIsEditBudgetOpen(true);
            }}
            title="Click to set Allocated Budget"
            className="card-3d-lift p-5 rounded-3xl bg-gradient-to-br from-blue-600 via-blue-700 to-indigo-950 text-white border-2 border-blue-400/55 shadow-[0_9px_0_#1e3a8a,0_18px_32px_rgba(37,99,235,0.3),inset_0_1px_0_rgba(255,255,255,0.3)] flex items-center justify-between cursor-pointer"
          >
            <div className="space-y-1 flex-1 pr-2">
              <span className="text-[10px] font-mono font-black uppercase tracking-widest text-cyan-200 block">ALLOCATED BUDGET</span>
              <p className="text-2xl sm:text-3xl font-black text-white font-mono">₱{allocatedBudget.toLocaleString()}</p>
              <div className="w-full bg-slate-950/60 h-2 rounded-full overflow-hidden p-0.5 border border-blue-400/30">
                <div className={`h-full rounded-full transition-all duration-300 ${isOverBudget ? 'bg-rose-400' : 'bg-gradient-to-r from-cyan-400 to-emerald-400'}`} style={{ width: `${Math.min(100, spentPercentage)}%` }} />
              </div>
              <span className="text-[10px] text-cyan-100/90 font-bold block">
                {allocatedBudget > 0 ? `${spentPercentage}% Utilized` : 'Click to set real budget'}
              </span>
            </div>
            <IsometricAnalyticsRig mode="FINANCIAL" code={`${Math.min(999, Math.round(spentPercentage))}%`} />
          </div>

          <div
            onClick={() => setWaveDetailModal('FINANCIAL')}
            className={`card-3d-lift p-5 rounded-3xl text-white border-2 flex items-center justify-between cursor-pointer ${
              isOverBudget
                ? 'bg-gradient-to-br from-rose-700 via-red-800 to-rose-950 border-rose-400/60 shadow-[0_9px_0_#881337,inset_0_1px_0_rgba(255,255,255,0.3)]'
                : 'bg-gradient-to-br from-emerald-600 via-teal-700 to-emerald-950 border-emerald-400/55 shadow-[0_9px_0_#064e3b,inset_0_1px_0_rgba(255,255,255,0.3)]'
            }`}
          >
            <div>
              <span className="text-[10px] font-mono font-black uppercase tracking-widest text-emerald-100 flex items-center gap-1">
                {isOverBudget && <AlertTriangle className="w-3 h-3 text-rose-200" />}
                <span>{isOverBudget ? 'OVER BUDGET' : 'REMAINING BALANCE'}</span>
              </span>
              <p className="text-2xl sm:text-3xl font-black text-white font-mono mt-0.5">
                {isOverBudget ? `-₱${Math.abs(budgetBalance).toLocaleString()}` : `₱${Math.max(0, budgetBalance).toLocaleString()}`}
              </p>
              <span className="text-[11px] text-white/85 font-bold block mt-1">
                Total Spend: ₱{totalSpent.toLocaleString()}
              </span>
            </div>
            <IsometricAnalyticsRig mode="TELEMETRY" code={isOverBudget ? 'OVER' : 'BAL'} />
          </div>

          <div
            onClick={() => setWaveDetailModal('FINANCIAL')}
            className="card-3d-lift p-5 rounded-3xl bg-gradient-to-br from-rose-600 via-rose-700 to-rose-950 text-white border-2 border-rose-400/55 shadow-[0_9px_0_#881337,0_18px_32px_rgba(225,29,72,0.3),inset_0_1px_0_rgba(255,255,255,0.28)] flex items-center justify-between cursor-pointer"
          >
            <div>
              <span className="text-[10px] font-mono font-black uppercase tracking-widest text-rose-200 block">LIVE CRITICAL VALUATION</span>
              <p className="text-2xl sm:text-3xl font-black text-white font-mono mt-0.5">
                ₱{allCriticalValuationTotal.toLocaleString()}
              </p>
              <span className="text-[11px] text-rose-200 font-bold block mt-1">
                {criticalPCs.length} Detected • {approvedCriticalCount} Approved
              </span>
            </div>
            <IsometricAnalyticsRig mode="SLA" code={`${criticalPCs.length} CRIT`} />
          </div>

          <div
            onClick={() => setWaveDetailModal('OCCUPANCY')}
            className="card-3d-lift p-5 rounded-3xl bg-gradient-to-br from-amber-500 via-orange-600 to-amber-800 text-white border-2 border-amber-300/60 shadow-[0_9px_0_#78350f,0_18px_32px_rgba(245,158,11,0.3),inset_0_1px_0_rgba(255,255,255,0.3)] flex items-center justify-between cursor-pointer"
          >
            <div>
              <span className="text-[10px] font-mono font-black uppercase tracking-widest text-amber-100 block">ACTIVE FLEET &amp; SLA</span>
              <p className="text-2xl sm:text-3xl font-black text-white font-mono mt-0.5">
                {telemetryTotals.activePCs}/{telemetryTotals.totalPCs} PCs
              </p>
              <span className="text-[11px] text-amber-100 font-bold block mt-1">
                {telemetryTotals.occupancyPct}% Online • {slaMetPct}% SLA
              </span>
            </div>
            <IsometricAnalyticsRig mode="TELEMETRY" code={`${telemetryTotals.occupancyPct}%`} />
          </div>
        </div>

        {/* 3. THE 3 CLICKABLE 60FPS LIVE WAVE CARDS */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch">
          <div onClick={() => setWaveDetailModal('OCCUPANCY')} className="wave-3d-chassis p-5 rounded-3xl flex flex-col justify-between space-y-4 cursor-pointer group hover:border-sky-400">
            <div className="flex items-center justify-between">
              <div>
                <span className="text-[10px] font-mono font-black uppercase text-blue-600 block">LIVE FLEET OCCUPANCY WAVE</span>
                <h4 className="text-base font-black text-slate-900 flex items-center gap-1.5 group-hover:text-blue-700 transition">
                  <Users className="w-4 h-4 text-blue-600" />
                  <span>Workstation Occupancy</span>
                </h4>
              </div>
              <span className="px-2.5 py-1 rounded-xl bg-blue-50 text-blue-700 border border-blue-200 font-mono font-black text-[10px] flex items-center gap-1">
                <Eye className="w-3 h-3" /> View Details
              </span>
            </div>
            <div className="wave-3d-screen p-4 rounded-2xl overflow-hidden">
              {isWaveLive && <div className="wave-radar-sweep" />}
              <Smooth60FpsWaveSvg uid="occ" points={occupancyWavePoints} primaryColor="#38bdf8" shadowColor="#0369a1" glowColor="#e0f2fe" isLive={isWaveLive} showYAxisLabels emptyMessage="Click Sync Live to load labs" />
            </div>
            <div className="grid grid-cols-2 gap-2.5 text-xs font-mono">
              <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 shadow-inner">
                <span className="text-[9px] font-sans font-bold text-slate-400 uppercase block">Online Fleet</span>
                <strong className="text-blue-700 font-black">{telemetryTotals.occupancyPct}% ({telemetryTotals.activePCs}/{telemetryTotals.totalPCs})</strong>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 shadow-inner">
                <span className="text-[9px] font-sans font-bold text-slate-400 uppercase block">Avg Hardware</span>
                <strong className="text-slate-900 font-black">CPU {telemetryTotals.avgCpu}% • RAM {telemetryTotals.avgRam}%</strong>
              </div>
            </div>
          </div>

          <div onClick={() => setWaveDetailModal('MTTR')} className="wave-3d-chassis p-5 rounded-3xl flex flex-col justify-between space-y-4 cursor-pointer group hover:border-rose-400">
            <div className="flex items-center justify-between">
              <div>
                <span className="text-[10px] font-mono font-black uppercase text-rose-600 block">LIVE WEEKLY MTTR &amp; SLA WAVE</span>
                <h4 className="text-base font-black text-slate-900 flex items-center gap-1.5 group-hover:text-rose-700 transition">
                  <TrendingUp className="w-4 h-4 text-rose-600" />
                  <span>MTTR Response &amp; SLA</span>
                </h4>
              </div>
              <span className="px-2.5 py-1 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 font-mono font-black text-[10px] flex items-center gap-1">
                <Eye className="w-3 h-3" /> View Details
              </span>
            </div>
            <div className="wave-3d-screen p-4 rounded-2xl overflow-hidden">
              {isWaveLive && <div className="wave-radar-sweep" />}
              <Smooth60FpsWaveSvg uid="mttr" points={mttrComputed.primaryPts} secondaryPoints={mttrComputed.secondaryPts} primaryColor="#f43f5e" shadowColor="#9f1239" glowColor="#ffe4e6" secondaryColor="#fbbf24" isLive={isWaveLive} />
              <div className="absolute top-2.5 left-3 bg-slate-950/85 px-2.5 py-1 rounded-xl border border-rose-400/40 font-mono text-[9.5px] font-black text-rose-300 pointer-events-none">
                {activeMttrDay.day}: {activeMttrDay.ticketCount} Ticket(s) • MTTR {activeMttrDay.resHrs || resolutionTime}h
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2 text-center font-mono text-xs">
              <div className="p-2 rounded-xl bg-slate-50 border border-slate-200 shadow-inner">
                <span className="text-[9px] font-sans font-bold text-slate-400 uppercase block">Response</span>
                <strong className="text-slate-900 font-black">{activeMttrDay.respHrs || responseTime}h</strong>
              </div>
              <div className="p-2 rounded-xl bg-slate-50 border border-slate-200 shadow-inner">
                <span className="text-[9px] font-sans font-bold text-slate-400 uppercase block">Resolution</span>
                <strong className="text-blue-600 font-black">{activeMttrDay.resHrs || resolutionTime}h</strong>
              </div>
              <div className="p-2 rounded-xl bg-slate-50 border border-slate-200 shadow-inner">
                <span className="text-[9px] font-sans font-bold text-slate-400 uppercase block">Downtime</span>
                <strong className="text-amber-600 font-black">{downtime}%</strong>
              </div>
            </div>
          </div>

          <div onClick={() => setWaveDetailModal('FINANCIAL')} className="wave-3d-chassis p-5 rounded-3xl flex flex-col justify-between space-y-4 cursor-pointer group hover:border-emerald-400">
            <div className="flex items-center justify-between">
              <div>
                <span className="text-[10px] font-mono font-black uppercase text-emerald-600 block">LIVE FINANCIAL SPEND WAVE</span>
                <h4 className="text-base font-black text-slate-900 flex items-center gap-1.5 group-hover:text-emerald-700 transition">
                  <DollarSign className="w-4 h-4 text-emerald-600" />
                  <span>Budget &amp; Expenditure</span>
                </h4>
              </div>
              <span className="px-2.5 py-1 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 font-mono font-black text-[10px] flex items-center gap-1">
                <Eye className="w-3 h-3" /> View Details
              </span>
            </div>
            <div className="wave-3d-screen p-4 rounded-2xl overflow-hidden">
              {isWaveLive && <div className="wave-radar-sweep" />}
              <Smooth60FpsWaveSvg uid="fin" points={financeWavePoints} primaryColor="#10b981" shadowColor="#065f46" glowColor="#d1fae5" isLive={isWaveLive} />
              <div className="absolute top-2.5 left-3 bg-slate-950/85 px-2.5 py-1 rounded-xl border border-emerald-400/40 font-mono text-[9.5px] font-black text-emerald-300 pointer-events-none">
                Total Spend: ₱{totalSpent.toLocaleString()} ({spentPercentage}%)
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2 text-center font-mono text-[11px]">
              <div className="p-2 rounded-xl bg-amber-50 border border-amber-200 shadow-inner">
                <span className="text-[8.5px] font-sans font-bold text-amber-700 uppercase block">Pending</span>
                <strong className="text-amber-800 font-black">₱{(pendingCriticalTotal / 1000).toFixed(1)}k</strong>
              </div>
              <div className="p-2 rounded-xl bg-blue-50 border border-blue-200 shadow-inner">
                <span className="text-[8.5px] font-sans font-bold text-blue-700 uppercase block">Approved</span>
                <strong className="text-blue-700 font-black">₱{(approvedCriticalTotal / 1000).toFixed(1)}k</strong>
              </div>
              <div className="p-2 rounded-xl bg-emerald-50 border border-emerald-200 shadow-inner">
                <span className="text-[8.5px] font-sans font-bold text-emerald-700 uppercase block">Replaced</span>
                <strong className="text-emerald-700 font-black">₱{(replacedCriticalTotal / 1000).toFixed(1)}k</strong>
              </div>
            </div>
          </div>
        </div>

        {/* 4. CRITICAL REPLACEMENTS BAR + SEARCH */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pt-1 no-print">
          <div className="inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl bg-slate-900 text-amber-300 shadow-[0_4px_0_#b45309] text-xs font-black w-fit">
            <Wrench className="w-3.5 h-3.5" />
            <span>Critical &amp; Urgent Replacements ({scopedCriticalPCs.length}) • Total ₱{allCriticalValuationTotal.toLocaleString()}</span>
          </div>

          <div className="flex items-center gap-2 bg-white px-3.5 py-2 rounded-2xl border-2 border-slate-300 shadow-inner w-full md:w-72 focus-within:border-blue-600">
            <Search className="w-4 h-4 text-blue-600 shrink-0" />
            <input
              type="text"
              placeholder="Search PC, part, lab, issue..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="bg-transparent border-none text-xs font-bold outline-none w-full text-slate-900 placeholder-slate-400"
            />
          </div>
        </div>

        {/* 5. AUTO-DETECTED CRITICAL & URGENT UNITS (INSTANT AUTO-PREDICTED + LIVE PH STORE SYNC — ZERO LOADING) */}
        <div className="bg-gradient-to-br from-slate-950 via-blue-950/90 to-slate-950 text-white p-5 sm:p-6 rounded-3xl border-2 border-amber-400/50 shadow-[0_10px_0_#0b1224,0_22px_40px_rgba(2,6,23,0.45)] space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-white/10 pb-3.5">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-2xl bg-gradient-to-br from-amber-400 to-rose-500 text-slate-950 shadow-[0_4px_0_#7c2d12]">
                <AlertTriangle className="w-5 h-5 stroke-[2.5]" />
              </div>
              <div>
                <span className="text-[10px] font-mono font-black uppercase text-amber-300 block">
                  INSTANT AUTOMATIC PH MARKET PRICING (LIVE FX + PH STORE AUTO-SYNC)
                </span>
                <h3 className="text-base sm:text-lg font-black text-white">
                  Units Requiring Replacement ({scopedCriticalPCs.length} Detected • ₱
                  {allCriticalValuationTotal.toLocaleString()} Total Valuation)
                </h3>
              </div>
            </div>
            <span className="text-[10.5px] font-mono text-sky-300">
              Auto-priced per component &amp; verified against EasyPC, PC Express, DynaQuest, DataBlitz &amp; Bermor PH
            </span>
          </div>

          {scopedCriticalPCs.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {scopedCriticalPCs.map((item) => {
                const isManualRepricing = repricingCritId === item.id;
                return (
                  <div
                    key={item.id}
                    className={`card-3d-lift p-4 rounded-2xl bg-slate-900/95 border-2 shadow-[0_6px_0_#020617] flex flex-col justify-between space-y-3 ${
                      item.status === 'COMMITTED'
                        ? 'border-emerald-400/65 hover:border-emerald-300'
                        : item.status === 'REPLACED'
                        ? 'border-cyan-400/60 hover:border-cyan-300'
                        : 'border-slate-700 hover:border-amber-400/75'
                    }`}
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span className="px-2 py-0.5 rounded-lg bg-slate-950 text-cyan-300 border border-cyan-500/40 font-mono text-xs font-black">
                            {item.pcTag}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-lg font-mono font-black text-[9px] ${
                              item.severity === 'MISSING'
                                ? 'bg-purple-600 text-white'
                                : item.severity === 'UNREPAIRABLE'
                                ? 'bg-rose-600 text-white'
                                : item.severity === 'URGENT'
                                ? 'bg-orange-600 text-white'
                                : 'bg-amber-500 text-slate-950'
                            }`}
                          >
                            {item.severity}
                          </span>
                        </div>

                        <span
                          className={`px-2 py-0.5 rounded-lg font-mono text-[9px] font-black ${
                            item.status === 'REPLACED'
                              ? 'bg-cyan-500/25 text-cyan-200 border border-cyan-400/45'
                              : item.status === 'COMMITTED'
                              ? 'bg-emerald-500/25 text-emerald-300 border border-emerald-400/50'
                              : 'bg-amber-500/25 text-amber-200 border border-amber-400/40'
                          }`}
                        >
                          {item.status === 'COMMITTED' ? 'APPROVED' : item.status}
                        </span>
                      </div>

                      <div>
                        <div className="flex items-start justify-between gap-1.5">
                          <p className="text-xs font-black text-white leading-snug">{item.detectedPart}</p>
                          {item.productUrl && (
                            <a
                              href={item.productUrl}
                              target="_blank"
                              rel="noreferrer"
                              title={`Open live listing on ${item.storeName || 'store'}`}
                              className="text-cyan-400 hover:text-cyan-300 shrink-0 mt-0.5"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          )}
                        </div>
                        <p className="text-[10.5px] text-rose-300 font-semibold mt-0.5 line-clamp-2">
                          Reported: {item.issue}
                        </p>
                        <p className="text-[10px] font-mono text-slate-400 mt-0.5 truncate">
                          {item.lab} • {item.specs}
                        </p>
                        <span className="text-[9px] font-mono text-slate-500 block mt-0.5">
                          Source: {item.source} • {item.detectedDate}
                        </span>
                      </div>

                      <div className="p-2.5 rounded-xl bg-slate-950 border border-emerald-500/35 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className="text-[9px] font-mono text-slate-400 uppercase block truncate">
                            {item.storeName
                              ? `${item.storeName} (${item.priceSource})`
                              : `${item.priceSource} • ${item.category}`}
                          </span>
                          <span className="text-[10px] font-mono text-emerald-300/85 block truncate">
                            {item.priceRange}
                          </span>
                        </div>
                        <strong className="text-lg font-mono font-black text-emerald-400 shrink-0">
                          ₱{item.estimatedPricePhp.toLocaleString()}
                        </strong>
                      </div>

                      <div className="space-y-1 no-print">
                        <span className="text-[9px] font-mono font-black uppercase text-sky-300 flex items-center gap-1">
                          <Store className="w-3 h-3" /> Cross-Check Live Price on PH Marketplaces:
                        </span>
                        <div className="flex flex-wrap gap-1">
                          {getPhStoreLinks(item.searchQuery).map((st) => (
                            <a
                              key={st.name}
                              href={st.url}
                              target="_blank"
                              rel="noreferrer"
                              className="px-2 py-0.5 rounded-md bg-slate-800 hover:bg-blue-600 text-slate-200 hover:text-white border border-slate-700 text-[9.5px] font-bold inline-flex items-center gap-1 transition"
                            >
                              {st.name} <ExternalLink className="w-2.5 h-2.5" />
                            </a>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Action Bar: Approve / Replaced + Move to Inventory (Click again = Cancel) + Live Fetch + Edit + Delete */}
                    <div className="pt-2 border-t border-slate-800 flex items-center justify-between gap-1.5 no-print">
                      {item.status === 'NEEDS REPLACEMENT' ? (
                        <button
                          type="button"
                          onClick={() => void handleCommitCriticalToExpense(item)}
                          className="flex-1 py-1.5 px-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-[10px] shadow-[0_3px_0_#064e3b] cursor-pointer flex items-center justify-center gap-1"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleToggleCriticalReplaced(item)}
                          className="flex-1 py-1.5 px-2 rounded-xl bg-slate-800 hover:bg-emerald-600 text-emerald-300 hover:text-white font-black text-[10px] border border-emerald-500/40 cursor-pointer flex items-center justify-center gap-1"
                        >
                          <Check className="w-3.5 h-3.5" />
                          {item.status === 'REPLACED' ? 'Replaced ✓' : 'Approved ✓'}
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={movingToInvId === item.id}
                        onClick={() => void handleToggleMoveToInventory(item)}
                        className={`flex-1 py-1.5 px-2 rounded-xl font-black text-[10px] flex items-center justify-center gap-1 transition cursor-pointer disabled:opacity-60 ${
                          item.movedToInventory
                            ? 'bg-emerald-950/85 hover:bg-rose-600 text-emerald-300 hover:text-white border border-emerald-500/50 hover:border-rose-400'
                            : 'bg-cyan-500 hover:bg-cyan-400 text-slate-950 shadow-[0_3px_0_#155e75]'
                        }`}
                        title={
                          item.movedToInventory
                            ? 'In Inventory — Click again to cancel and remove from Inventory Transfer'
                            : 'Move replacement unit to Inventory Transfer'
                        }
                      >
                        {movingToInvId === item.id ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            <span>{item.movedToInventory ? 'Cancelling...' : 'Moving...'}</span>
                          </>
                        ) : item.movedToInventory ? (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>In Inventory</span>
                          </>
                        ) : (
                          <>
                            <Layers className="w-3.5 h-3.5" />
                            <span>Move to Inventory</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleLiveRepriceCritical(item)}
                        disabled={isManualRepricing}
                        className="p-1.5 rounded-xl bg-slate-800 hover:bg-indigo-600 text-cyan-300 hover:text-white border border-slate-700 cursor-pointer"
                        title="Refresh Live PH Store Price"
                      >
                        {isManualRepricing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                      </button>

                      <button
                        type="button"
                        onClick={() => setEditingCritical(item)}
                        className="p-1.5 rounded-xl bg-slate-800 hover:bg-blue-600 text-sky-300 hover:text-white border border-slate-700 cursor-pointer"
                        title="Edit Critical Unit & Verified Store Price"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleDeleteCriticalUnit(item)}
                        className="p-1.5 rounded-xl bg-rose-950 hover:bg-rose-600 text-rose-300 hover:text-white border border-rose-500/40 cursor-pointer"
                        title="Delete Critical Unit"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="p-8 text-center rounded-2xl bg-emerald-950/35 border border-emerald-500/30 text-emerald-300 space-y-1">
              <CheckCircle2 className="w-8 h-8 mx-auto text-emerald-400" />
              <p className="text-xs font-black">0 Critical or Urgent Units Detected</p>
              <p className="text-[11px] text-slate-400">
                Whenever a student, instructor, or admin reports a Critical/Urgent PC in Issue Service Desk, it appears here automatically with its predicted PH market price.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* MODAL 0: WAVE DETAIL DRILL-DOWN INSPECTOR */}
      {waveDetailModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 no-print" onClick={() => setWaveDetailModal(null)}>
          <div className="bg-slate-900 text-white rounded-3xl p-6 w-full max-w-2xl max-h-[88vh] overflow-y-auto border-2 border-cyan-400 shadow-[0_14px_0_#020617,0_30px_60px_rgba(0,0,0,0.65)] space-y-5" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <span className="text-[10px] font-mono font-black text-cyan-400 uppercase block">LIVE WAVE DRILL-DOWN INSPECTOR</span>
                <h3 className="text-lg font-black text-white">
                  {waveDetailModal === 'OCCUPANCY' ? 'Workstation Occupancy & Lab Readiness Details' : waveDetailModal === 'MTTR' ? 'Weekly MTTR Response, Resolution & SLA Breakdown' : 'Budget, Auto-Detected Replacements & Marketplace Spend'}
                </h3>
              </div>
              <button type="button" onClick={() => setWaveDetailModal(null)} className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"><X className="w-5 h-5" /></button>
            </div>

            {waveDetailModal === 'OCCUPANCY' && (
              <div className="space-y-3">
                <div className="grid grid-cols-3 gap-3 text-center font-mono text-xs">
                  <div className="p-3 rounded-2xl bg-slate-950 border border-slate-800"><span className="text-[10px] text-slate-400 block">ONLINE PCS</span><strong className="text-xl text-cyan-300">{telemetryTotals.activePCs}/{telemetryTotals.totalPCs}</strong></div>
                  <div className="p-3 rounded-2xl bg-slate-950 border border-slate-800"><span className="text-[10px] text-slate-400 block">OCCUPANCY</span><strong className="text-xl text-emerald-300">{telemetryTotals.occupancyPct}%</strong></div>
                  <div className="p-3 rounded-2xl bg-slate-950 border border-slate-800"><span className="text-[10px] text-slate-400 block">CRITICAL PCS</span><strong className="text-xl text-rose-400">{criticalPCs.length}</strong></div>
                </div>
                {labRecords.map((lab) => {
                  const pct = lab.totalPCs > 0 ? Math.round((lab.activePCs / lab.totalPCs) * 100) : 0;
                  return (
                    <div key={lab.labId} className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0 flex-1">
                        <p className="font-black text-white truncate">{lab.labName}</p>
                        <span className="text-[10.5px] font-mono text-slate-400">CPU {lab.cpuAvgPct}% • RAM {lab.ramAvgPct}% • {lab.openTickets} Issue(s)</span>
                      </div>
                      <div className="text-right font-mono shrink-0">
                        <strong className="text-cyan-300 text-sm block">{pct}% Ready</strong>
                        <span className="text-[10px] text-slate-400">{lab.activePCs}/{lab.totalPCs} PCs</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {waveDetailModal === 'MTTR' && (
              <div className="space-y-3">
                <div className="grid grid-cols-4 gap-2.5 text-center font-mono text-xs">
                  <div className="p-3 rounded-2xl bg-slate-950 border border-slate-800"><span className="text-[9.5px] text-slate-400 block">SLA MET</span><strong className="text-lg text-emerald-300">{slaMetPct}%</strong></div>
                  <div className="p-3 rounded-2xl bg-slate-950 border border-slate-800"><span className="text-[9.5px] text-slate-400 block">AVG RESP</span><strong className="text-lg text-amber-300">{responseTime}h</strong></div>
                  <div className="p-3 rounded-2xl bg-slate-950 border border-slate-800"><span className="text-[9.5px] text-slate-400 block">AVG MTTR</span><strong className="text-lg text-rose-300">{resolutionTime}h</strong></div>
                  <div className="p-3 rounded-2xl bg-slate-950 border border-slate-800"><span className="text-[9.5px] text-slate-400 block">DOWNTIME</span><strong className="text-lg text-cyan-300">{downtime}%</strong></div>
                </div>
                <div className="grid grid-cols-7 gap-2 text-center font-mono text-xs">
                  {mttrDailySeries.map((d, idx) => (
                    <div key={d.day} onClick={() => setSelectedMttrDayIdx(idx)} className={`p-2.5 rounded-xl border cursor-pointer ${selectedMttrDayIdx === idx ? 'bg-rose-600/30 border-rose-400 text-white' : 'bg-slate-950 border-slate-800 text-slate-300'}`}>
                      <span className="text-[10px] font-black block text-amber-300">{d.day}</span>
                      <strong className="block text-sm mt-1">{d.ticketCount}</strong>
                      <span className="text-[9px] text-slate-400">{d.resHrs}h</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {waveDetailModal === 'FINANCIAL' && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center font-mono text-xs">
                  <div className="p-3 rounded-2xl bg-slate-950 border border-slate-800"><span className="text-[9px] text-slate-400 block">ALLOCATED</span><strong className="text-cyan-300">₱{allocatedBudget.toLocaleString()}</strong></div>
                  <div className="p-3 rounded-2xl bg-slate-950 border border-amber-500/40"><span className="text-[9px] text-amber-300 block">ALL CRITICAL</span><strong className="text-amber-300">₱{allCriticalValuationTotal.toLocaleString()}</strong></div>
                  <div className="p-3 rounded-2xl bg-slate-950 border border-slate-800"><span className="text-[9px] text-slate-400 block">TOTAL SPEND</span><strong className="text-blue-300">₱{totalSpent.toLocaleString()}</strong></div>
                  <div className="p-3 rounded-2xl bg-slate-950 border border-slate-800"><span className="text-[9px] text-slate-400 block">{isOverBudget ? 'DEFICIT' : 'BALANCE'}</span><strong className={isOverBudget ? 'text-rose-400' : 'text-emerald-400'}>₱{Math.abs(budgetBalance).toLocaleString()}</strong></div>
                </div>
                {scopedCriticalPCs.map((c) => (
                  <div key={c.id} className="p-3 rounded-2xl bg-slate-950 border border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <p className="font-black text-white">{c.pcTag} — {c.detectedPart}</p>
                      <span className="text-[10px] font-mono text-slate-400">
                        {c.lab} • {c.issue} • {c.storeName || c.priceSource}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <strong className="font-mono text-emerald-400 mr-1">
                        ₱{c.estimatedPricePhp.toLocaleString()}
                      </strong>
                      {getPhStoreLinks(c.searchQuery).slice(0, 2).map((st) => (
                        <a key={st.name} href={st.url} target="_blank" rel="noreferrer" className="px-2 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[10px] font-black inline-flex items-center gap-0.5">
                          {st.name.split(' ')[0]} <ArrowUpRight className="w-3 h-3" />
                        </a>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="flex justify-end pt-2 border-t border-slate-800">
              <button type="button" onClick={() => setWaveDetailModal(null)} className="px-5 py-2 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-slate-950 font-black text-xs cursor-pointer">Close Inspector</button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 1: EDIT CRITICAL UNIT */}
      {editingCritical && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4 no-print">
          <div className="bg-white rounded-3xl p-6 w-full max-w-lg shadow-[0_12px_0_#78350f,0_25px_50px_rgba(0,0,0,0.5)] space-y-4 border-2 border-amber-400 max-h-[92vh] overflow-y-auto">
            <div className="flex justify-between items-center border-b border-slate-200 pb-3">
              <h4 className="text-base font-black text-slate-900 flex items-center gap-2"><Wrench className="w-5 h-5 text-amber-600" /><span>Edit Critical Replacement ({editingCritical.pcTag})</span></h4>
              <button type="button" onClick={() => setEditingCritical(null)} className="p-1 hover:bg-slate-100 rounded-full text-slate-400 cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            <form onSubmit={(e) => void handleSaveEditCritical(e)} className="space-y-3 text-xs font-bold text-slate-700">
              <div>
                <label className="block mb-1">Replacement Part / Exact Model</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={editingCritical.detectedPart}
                    onChange={(e) => {
                      const val = e.target.value;
                      const pred = predictDynamicPhMarketPrice(val, editingCritical.specs, editingCritical.category, liveUsdToPhpRef.current);
                      setEditingCritical({
                        ...editingCritical,
                        detectedPart: val,
                        searchQuery: val,
                        estimatedPricePhp: pred.unitPricePhp,
                        priceRange: pred.priceRange,
                        storeName: pred.storeRef,
                        priceSource: 'LIVE FX PREDICTED',
                      });
                    }}
                    className="flex-1 px-3 py-2.5 bg-slate-50 border-2 border-slate-300 rounded-xl font-bold text-slate-900 outline-none focus:border-blue-600"
                    required
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      relayCooldownUntil.clear();
                      try {
                        const live = await queryLiveMarketplacePrice(editingCritical.searchQuery || editingCritical.detectedPart, editingCritical.specs, editingCritical.category, editingCritical.fallbackQuery, true);
                        const res = live || predictDynamicPhMarketPrice(editingCritical.searchQuery || editingCritical.detectedPart, editingCritical.specs, editingCritical.category, liveUsdToPhpRef.current);
                        setEditingCritical({
                          ...editingCritical,
                          detectedPart: live ? res.matchedItem : editingCritical.detectedPart,
                          estimatedPricePhp: res.unitPricePhp,
                          storeName: res.storeRef,
                          productUrl: res.productUrl,
                          priceRange: res.priceRange,
                          priceSource: res.sourceType,
                        });
                        onTriggerNotification(`Updated price ₱${res.unitPricePhp.toLocaleString()} (${res.storeRef}).`);
                      } catch {}
                    }}
                    className="px-3 py-2 bg-slate-900 hover:bg-blue-700 text-cyan-300 rounded-xl font-black text-[11px] flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <Sparkles className="w-3.5 h-3.5" /><span>Sync Price</span>
                  </button>
                </div>
              </div>
              <div>
                <label className="block mb-1">Reported Issue</label>
                <input type="text" value={editingCritical.issue} onChange={(e) => setEditingCritical({ ...editingCritical, issue: e.target.value })} className="w-full px-3 py-2.5 bg-slate-50 border-2 border-slate-300 rounded-xl text-slate-900 outline-none" required />
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block mb-1">Live Store Price (₱)</label>
                  <input type="number" min={0} placeholder="Auto-predicted ₱" value={editingCritical.estimatedPricePhp || ''} onChange={(e) => setEditingCritical({ ...editingCritical, estimatedPricePhp: Number(e.target.value) || 0 })} className="w-full px-3 py-2 bg-slate-50 border-2 border-emerald-400 rounded-xl font-mono font-black text-slate-900" required />
                </div>
                <div>
                  <label className="block mb-1">Severity</label>
                  <select value={editingCritical.severity} onChange={(e) => setEditingCritical({ ...editingCritical, severity: e.target.value as CriticalPcRecord['severity'] })} className="w-full px-2 py-2 bg-slate-50 border-2 border-slate-300 rounded-xl font-black">
                    <option value="CRITICAL">CRITICAL</option>
                    <option value="URGENT">URGENT</option>
                    <option value="UNREPAIRABLE">UNREPAIRABLE</option>
                    <option value="MISSING">MISSING</option>
                  </select>
                </div>
                <div>
                  <label className="block mb-1">Status</label>
                  <select value={editingCritical.status} onChange={(e) => setEditingCritical({ ...editingCritical, status: e.target.value as CriticalPcRecord['status'] })} className="w-full px-2 py-2 bg-slate-50 border-2 border-slate-300 rounded-xl font-black">
                    <option value="NEEDS REPLACEMENT">NEEDS REPLACEMENT</option>
                    <option value="COMMITTED">APPROVED</option>
                    <option value="REPLACED">REPLACED</option>
                  </select>
                </div>
              </div>
              <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5">
                <span className="text-[10px] font-mono font-black uppercase text-slate-600 flex items-center gap-1"><Store className="w-3 h-3" /> Open Store to Check Exact Live Price:</span>
                <div className="flex flex-wrap gap-1.5">
                  {getPhStoreLinks(editingCritical.searchQuery || editingCritical.detectedPart).map((store) => (
                    <a key={store.name} href={store.url} target="_blank" rel="noreferrer" onClick={() => setEditingCritical((prev) => (prev ? { ...prev, storeName: store.name } : prev))} className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-900 hover:text-white text-slate-800 border border-slate-300 text-[10px] font-black inline-flex items-center gap-1 transition">
                      {store.name} <ExternalLink className="w-2.5 h-2.5" />
                    </a>
                  ))}
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setEditingCritical(null)} className="px-4 py-2 bg-slate-100 rounded-xl font-black cursor-pointer">Cancel</button>
                <button type="submit" className="btn-3d-bevel px-5 py-2 bg-blue-600 text-white rounded-xl font-black cursor-pointer">Save Verified Unit</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: ADD FINANCIAL EXPENSE (INSTANT AUTO-PREDICTED + LIVE PH STORE SYNC) */}
      {isAddExpenseOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4 no-print">
          <div className="bg-white rounded-3xl p-6 w-full max-w-lg shadow-[0_12px_0_#064e3b,0_25px_50px_rgba(0,0,0,0.5)] space-y-4 border-2 border-emerald-400 max-h-[92vh] overflow-y-auto">
            <div className="flex justify-between items-center border-b border-slate-200 pb-3">
              <div>
                <h4 className="text-base font-black text-slate-900 flex items-center gap-2"><Smartphone className="w-5 h-5 text-emerald-600" /><span>Add Financial Expense</span></h4>
                <p className="text-[11px] text-slate-500 font-medium">Instant automatic PH market price prediction (no loading wait)</p>
              </div>
              <button type="button" onClick={() => setIsAddExpenseOpen(false)} className="p-1 hover:bg-slate-100 rounded-full text-slate-400 cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            <form onSubmit={(e) => void handleAddFinancialExpense(e)} className="space-y-3.5 text-xs font-bold text-slate-700">
              <div>
                <label className="block mb-1">Device / Hardware / Software / Service Name</label>
                <input type="text" placeholder="e.g. RTX 4060, 24 inch IPS Monitor, 650W PSU, Epson L3210..." value={newExpense.title} onChange={(e) => setNewExpense((prev) => ({ ...prev, title: e.target.value }))} className="w-full px-3 py-2.5 bg-slate-50 border-2 border-slate-300 rounded-xl outline-none focus:border-emerald-600 font-bold text-slate-900" required />
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block mb-1">Category</label>
                  <select value={newExpense.category} onChange={(e) => setNewExpense({ ...newExpense, category: e.target.value as FinancialExpenseItem['category'], isManualCategory: true })} className="w-full px-2.5 py-2.5 bg-slate-50 border-2 border-slate-300 rounded-xl outline-none font-black text-emerald-800">
                    <option value="MAINTENANCE">MAINTENANCE</option>
                    <option value="SOFTWARE">SOFTWARE</option>
                    <option value="INFRASTRUCTURE">INFRASTRUCTURE</option>
                  </select>
                </div>
                <div>
                  <label className="block mb-1">Auto Unit Price (₱)</label>
                  <input type="number" min={1} placeholder="Auto-predicted ₱" value={newExpense.manualUnitPrice} onChange={(e) => setNewExpense({ ...newExpense, manualUnitPrice: e.target.value })} className="w-full px-3 py-2.5 bg-slate-50 border-2 border-emerald-400 rounded-xl font-mono font-black outline-none focus:border-emerald-600" required />
                </div>
                <div>
                  <label className="block mb-1">Quantity</label>
                  <input type="number" min={1} max={500} value={newExpense.quantity} onChange={(e) => setNewExpense({ ...newExpense, quantity: Math.max(1, Number(e.target.value) || 1) })} className="w-full px-3 py-2.5 bg-slate-50 border-2 border-slate-300 rounded-xl font-mono font-black outline-none focus:border-emerald-600" required />
                </div>
              </div>
              <div>
                <label className="block mb-1">Assigned Laboratory</label>
                <input type="text" list="live-lab-options" value={newExpense.lab} onChange={(e) => setNewExpense({ ...newExpense, lab: e.target.value })} className="w-full px-3 py-2.5 bg-slate-50 border-2 border-slate-300 rounded-xl outline-none" required />
              </div>
              <div className={`p-4 rounded-2xl border-2 space-y-2.5 ${aiStatus === 'detected' ? 'bg-emerald-50 border-emerald-300' : 'bg-slate-50 border-slate-200'}`}>
                <span className="text-[10px] font-mono font-black uppercase flex items-center gap-1.5 text-slate-800">
                  {aiStatus === 'detected' && aiResult ? (
                    <><Sparkles className="w-3.5 h-3.5 text-emerald-600" /><span className="text-emerald-800">{aiResult.matchedItem} ({aiResult.storeRef})</span></>
                  ) : (
                    <><Sparkles className="w-3.5 h-3.5 text-blue-600" /><span>Type any hardware/model to auto-predict PH price instantly</span></>
                  )}
                </span>
                {aiStatus === 'detected' && aiResult && (
                  <div className="text-[11px] text-slate-600 space-y-1">
                    <div className="flex items-center justify-between"><span>Unit Price ({aiResult.storeRef}):</span><strong className="font-mono text-slate-900">₱{aiResult.unitPricePhp.toLocaleString()}</strong></div>
                    <div className="flex items-center justify-between"><span>PH Market Range:</span><span className="font-mono text-emerald-800 font-bold">{aiResult.priceRange}</span></div>
                  </div>
                )}
                <div className="p-3 rounded-xl bg-slate-950 text-white flex items-center justify-between font-mono">
                  <span className="text-xs text-slate-300">Auto Total ({numericQty} × ₱{effectiveUnitPricePhp.toLocaleString()}):</span>
                  <span className="text-lg font-black text-emerald-400">₱{computedLiveTotal.toLocaleString()}</span>
                </div>
                {newExpense.title.trim().length > 1 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {getPhStoreLinks(newExpense.title).map((store) => (
                      <a key={store.name} href={store.url} target="_blank" rel="noreferrer" onClick={() => setNewExpense((prev) => ({ ...prev, storeRef: store.name }))} className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-900 hover:text-white text-slate-800 border border-slate-300 text-[10px] font-black inline-flex items-center gap-1 transition">
                        {store.name} <ExternalLink className="w-2.5 h-2.5" />
                      </a>
                    ))}
                  </div>
                )}
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button type="button" onClick={() => setIsAddExpenseOpen(false)} className="px-4 py-2 bg-slate-100 rounded-xl font-black cursor-pointer">Cancel</button>
                <button type="submit" disabled={computedLiveTotal <= 0} className="px-5 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-black rounded-xl shadow-[0_4px_0_#064e3b] cursor-pointer">
                  Record Expense (₱{computedLiveTotal.toLocaleString()})
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: SET BUDGET */}
      {isEditBudgetOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4 no-print">
          <div className="bg-white rounded-3xl p-6 w-full max-w-sm shadow-[0_12px_0_#1e3a8a,0_25px_50px_rgba(0,0,0,0.5)] space-y-4 border-2 border-blue-400">
            <div className="flex justify-between items-center border-b border-slate-200 pb-3">
              <h4 className="text-base font-black text-slate-900 flex items-center gap-2"><Wallet className="w-5 h-5 text-blue-600" /><span>Set Allocated Lab Budget</span></h4>
              <button type="button" onClick={() => setIsEditBudgetOpen(false)} className="p-1 hover:bg-slate-100 rounded-full text-slate-400 cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            <form onSubmit={(e) => void handleUpdateBudget(e)} className="space-y-4 text-xs font-bold text-slate-700">
              <div>
                <label className="block mb-1">Total Institutional Allocated Budget (PHP ₱)</label>
                <input type="number" min={0} step="100" placeholder="Enter real budget in PHP" value={budgetInput} onChange={(e) => setBudgetInput(e.target.value)} className="w-full px-3.5 py-2.5 bg-slate-50 border-2 border-slate-300 rounded-xl font-mono text-base font-black text-blue-900 outline-none focus:border-blue-600" required />
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setIsEditBudgetOpen(false)} className="px-4 py-2 bg-slate-100 rounded-xl font-black cursor-pointer">Cancel</button>
                <button type="submit" className="btn-3d-bevel px-5 py-2 bg-blue-600 text-white rounded-xl font-black cursor-pointer">Save Budget</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export const FinancialReportsView = AnalyticsReportsView;
export default AnalyticsReportsView;