import React, { useState, useEffect, useRef } from 'react';
import {
  Monitor,
  Wifi,
  Cpu,
  Wrench,
  Server,
  CheckCircle2,
  Activity,
  ShieldCheck,
  Sparkles,
  ChevronRight,
  Layers,
  Zap,
  Radio,
  Thermometer,
  Database,
  ArrowRight,
  QrCode,
  Building2,
} from 'lucide-react';
import { useLandingTheme } from '@/layouts/LandingLayout';

// ============================================================================
// 1. PURE-GPU 3D INTERACTIVE TILT CARD (Exact Match to AboutPage)
// ============================================================================
interface TiltCard3DProps {
  children: React.ReactNode;
  className?: string;
  maxTilt?: number;
  onClick?: () => void;
}

const TiltCard3D: React.FC<TiltCard3DProps> = ({
  children,
  className = '',
  maxTilt = 6,
  onClick,
}) => {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const glareRef = useRef<HTMLDivElement | null>(null);

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = cardRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const px = (e.clientX - rect.left) / rect.width;
    const py = (e.clientY - rect.top) / rect.height;
    const rx = (0.5 - py) * maxTilt * 2;
    const ry = (px - 0.5) * maxTilt * 2;

    el.style.transform = `perspective(1200px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg) translate3d(0, -4px, 10px)`;
    if (glareRef.current) {
      glareRef.current.style.opacity = '1';
      glareRef.current.style.background = `radial-gradient(circle at ${(px * 100).toFixed(1)}% ${(py * 100).toFixed(1)}%, rgba(56, 189, 248, 0.2), transparent 62%)`;
    }
  };

  const handleMouseLeave = () => {
    const el = cardRef.current;
    if (el) {
      el.style.transform = 'perspective(1200px) rotateX(0deg) rotateY(0deg) translate3d(0, 0, 0)';
    }
    if (glareRef.current) {
      glareRef.current.style.opacity = '0';
    }
  };

  return (
    <div
      ref={cardRef}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      onClick={onClick}
      className={`relative lt-tilt-card ${className}`}
      style={{ transformStyle: 'preserve-3d' }}
    >
      <div
        ref={glareRef}
        className="pointer-events-none absolute inset-0 rounded-[inherit] opacity-0 transition-opacity duration-300 z-10"
      />
      {children}
    </div>
  );
};

// ============================================================================
// 2. SCROLL-TRIGGERED STAGGERED 3D BOX REVEAL (Exact Match to AboutPage)
// ============================================================================
interface Reveal3DProps {
  children: React.ReactNode;
  delayMs?: number;
  className?: string;
}

const Reveal3D: React.FC<Reveal3DProps> = ({ children, delayMs = 0, className = '' }) => {
  const ref = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            setVisible(true);
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12, rootMargin: '0px 0px -30px 0px' }
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      className={`lt-reveal-3d ${visible ? 'lt-reveal-visible' : ''} ${className}`}
      style={{ transitionDelay: `${delayMs}ms` }}
    >
      {children}
    </div>
  );
};

export const LaboratoriesPage: React.FC = () => {
  const { isDarkMode } = useLandingTheme();
  const [selectedFacility, setSelectedFacility] = useState<string>('comlab-1');
  const [livePulseTick, setLivePulseTick] = useState<number>(0);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setLivePulseTick((t) => (t + 1) % 100);
    }, 1800);
    return () => window.clearInterval(timer);
  }, []);

  // Accurate JRMSU Dapitan Main Campus Facilities (ComLab 1–3 = 130 PCs + Tech Bench + Edge Core)
  const facilities = [
    {
      id: 'comlab-1',
      code: 'COMLAB-01',
      room: 'Room 101',
      vlan: '10.101.0.0/24',
      name: 'Computer Laboratory 1',
      subtitle: 'Full-Stack Software Engineering & Database Systems',
      desc: 'Primary software development hub equipped with modern workstations optimized for C# .NET 8, React TypeScript, Python FastAPI services, and PostgreSQL database systems.',
      stats: '45 Workstations',
      spec: 'Intel Core i7-13700 • 32GB RAM • 1TB NVMe SSD • 1Gbps VLAN 101',
      status: 'Operational',
      occupiedSeats: 39,
      totalSeats: 45,
      tempC: '21.2°C',
      pingMs: '1ms',
      badge: 'bg-cyan-500/15 text-cyan-300 border-cyan-400/40',
      barGradient: 'from-blue-500 via-cyan-400 to-amber-300',
      icon: <Monitor className="w-5 h-5 text-cyan-400" />,
    },
    {
      id: 'comlab-2',
      code: 'COMLAB-02',
      room: 'Room 102',
      vlan: '10.102.0.0/24',
      name: 'Computer Laboratory 2',
      subtitle: 'Enterprise Networking, Systems Admin & Cyber Defense',
      desc: 'Advanced networking laboratory configured with Cisco Catalyst switches, enterprise routers, and QR-verified workstations for network topology and security labs.',
      stats: '45 Workstations',
      spec: 'Intel Core i7-13700 • 32GB RAM • Cisco Catalyst Racks • VLAN 102',
      status: 'Class In Session',
      occupiedSeats: 42,
      totalSeats: 45,
      tempC: '21.8°C',
      pingMs: '2ms',
      badge: 'bg-sky-500/15 text-sky-300 border-sky-400/40',
      barGradient: 'from-blue-500 via-cyan-400 to-amber-300',
      icon: <Wifi className="w-5 h-5 text-sky-400" />,
    },
    {
      id: 'comlab-3',
      code: 'COMLAB-03',
      room: 'Room 201',
      vlan: '10.103.0.0/24',
      name: 'Computer Laboratory 3',
      subtitle: 'AI, Machine Learning & High-Performance Compute Cluster',
      desc: 'Computational research facility featuring NVIDIA RTX acceleration for machine learning workloads, vector analytics, computer vision models, and 3D media rendering.',
      stats: '40 GPU Nodes',
      spec: 'NVIDIA RTX 4080 • 64GB RAM • 2TB NVMe • CUDA & VLAN 103',
      status: 'AI Cluster Active',
      occupiedSeats: 34,
      totalSeats: 40,
      tempC: '20.6°C',
      pingMs: '1ms',
      badge: 'bg-amber-500/15 text-amber-300 border-amber-400/40',
      barGradient: 'from-amber-400 via-cyan-400 to-emerald-400',
      icon: <Cpu className="w-5 h-5 text-amber-400" />,
    },
    {
      id: 'hardware-hub',
      code: 'TECH-BENCH',
      room: 'CCS Maint Bay',
      vlan: '10.100.0.50',
      name: 'Hardware Diagnostics & Repair Station',
      subtitle: 'Component Maintenance & Predictive Servicing Bench',
      desc: 'Dedicated technician bay linked directly to LabTrack incident tickets and FastAPI AI fault diagnostics, equipped with digital oscilloscopes and thermal servicing kits.',
      stats: '15 Tech Benches',
      spec: 'Digital Oscilloscopes • Thermal Servicing Kits • Automated Work Orders',
      status: 'Operational',
      occupiedSeats: 8,
      totalSeats: 15,
      tempC: '22.4°C',
      pingMs: '1ms',
      badge: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/40',
      barGradient: 'from-emerald-400 to-cyan-400',
      icon: <Wrench className="w-5 h-5 text-emerald-400" />,
    },
    {
      id: 'server-core',
      code: 'EDGE-CORE',
      room: 'Admin Core Switch',
      vlan: '10.100.0.1',
      name: 'Campus Telemetry & Edge Server Core',
      subtitle: 'C# .NET 8 API • FastAPI AI Engine • Split-Schema PostgreSQL',
      desc: 'Central infrastructure node driving LabTrack SignalR heartbeat hubs, 59s anti-proxy QR validation, dual-schema PostgreSQL + pgvector storage, and 10Gbps campus fiber trunking.',
      stats: 'Central Datacenter',
      spec: '10Gbps Fiber Backbone • PostgreSQL (public + labtrack_schema) • Dual UPS',
      status: '100% Telemetry Sync',
      occupiedSeats: 0,
      totalSeats: 0,
      tempC: '18.9°C',
      pingMs: '0.8ms',
      badge: 'bg-purple-500/15 text-purple-300 border-purple-400/40',
      barGradient: 'from-purple-500 via-cyan-400 to-amber-300',
      icon: <Server className="w-5 h-5 text-purple-400" />,
    },
  ];

  const activeIdx = Math.max(
    0,
    facilities.findIndex((f) => f.id === selectedFacility)
  );
  const activeFacilityData = facilities[activeIdx];
  const occupancyPct =
    activeFacilityData.totalSeats > 0
      ? Math.round((activeFacilityData.occupiedSeats / activeFacilityData.totalSeats) * 100)
      : 100;

  // EXACT same balanced glass surface used in AboutPage's Gantt Chart section
  const glassSurface = isDarkMode
    ? 'bg-slate-950/88 border-slate-800/95'
    : 'bg-slate-900/86 border-white/15';

  const handleNextFacility = () => {
    const next = facilities[(activeIdx + 1) % facilities.length];
    setSelectedFacility(next.id);
  };

  return (
    <div className="relative z-10 py-14 md:py-22 px-4 sm:px-6 lg:px-12 min-h-screen text-slate-100 font-sans select-none">
      {/* 60FPS PURE-GPU 3D TRANSITION ENGINE (EXACT MATCH TO AboutPage) */}
      <style>{`
        .lt-tilt-card {
          transition:
            transform 0.42s cubic-bezier(0.22, 1, 0.36, 1),
            box-shadow 0.42s cubic-bezier(0.22, 1, 0.36, 1),
            border-color 0.32s ease;
          will-change: transform;
          backface-visibility: hidden;
        }

        .lt-reveal-3d {
          opacity: 0;
          transform: perspective(1200px) translate3d(0, 32px, -36px) rotateX(5deg) scale(0.975);
          transition:
            opacity 0.78s cubic-bezier(0.22, 1, 0.36, 1),
            transform 0.86s cubic-bezier(0.22, 1, 0.36, 1);
          will-change: opacity, transform;
        }
        .lt-reveal-visible {
          opacity: 1;
          transform: perspective(1200px) translate3d(0, 0, 0) rotateX(0deg) scale(1);
        }

        @keyframes ltSwapIn3D {
          0% {
            opacity: 0;
            transform: translate3d(0, 12px, 0) scale(0.985);
          }
          100% {
            opacity: 1;
            transform: translate3d(0, 0, 0) scale(1);
          }
        }
        .lt-swap-3d {
          animation: ltSwapIn3D 0.42s cubic-bezier(0.22, 1, 0.36, 1) both;
          will-change: opacity, transform;
        }

        @keyframes ltBadgeFloatGlow {
          0%, 100% {
            box-shadow: 0 0 18px rgba(56, 189, 248, 0.35), 0 8px 24px rgba(0, 0, 0, 0.35);
            transform: translate3d(0, 0, 0);
          }
          50% {
            box-shadow: 0 0 30px rgba(56, 189, 248, 0.6), 0 12px 28px rgba(0, 0, 0, 0.45);
            transform: translate3d(0, -2px, 0);
          }
        }
        .lt-badge-glow {
          animation: ltBadgeFloatGlow 3.6s ease-in-out infinite;
        }

        @keyframes ltSheenLine {
          0% { transform: translate3d(-120%, 0, 0); }
          100% { transform: translate3d(260%, 0, 0); }
        }
        .lt-sheen-bar {
          animation: ltSheenLine 3.4s cubic-bezier(0.4, 0, 0.2, 1) infinite;
          will-change: transform;
        }

        .lt-3d-shell {
          box-shadow:
            0 24px 60px -15px rgba(0, 0, 0, 0.72),
            inset 0 1px 0 rgba(255, 255, 255, 0.14);
        }
      `}</style>

      <div className="max-w-7xl mx-auto space-y-12 sm:space-y-14">
        {/* ===================================================================
            1. HEADER SECTION (EXACT MATCH TO AboutPage)
           =================================================================== */}
        <Reveal3D delayMs={40}>
          <div className="text-center space-y-5 max-w-4xl mx-auto">
            <div className="inline-flex items-center gap-2 px-5 py-2 rounded-full border border-cyan-300/60 bg-slate-950/85 backdrop-blur-md text-cyan-200 text-xs font-mono font-black tracking-[0.2em] uppercase lt-badge-glow">
              <Sparkles className="w-4 h-4 text-amber-300" />
              <span>Facility Explorer</span>
            </div>

            <h2 className="text-4xl sm:text-5xl md:text-6xl font-black tracking-tight leading-[1.06] flex flex-col items-center justify-center gap-1.5 drop-shadow-[0_6px_20px_rgba(0,0,0,0.85)]">
              <span className="text-white">Our State-of-the-Art</span>
              <span className="text-transparent bg-clip-text bg-gradient-to-r from-cyan-300 via-blue-400 to-amber-300">
                Laboratories
              </span>
            </h2>

            <p className="text-sm sm:text-base md:text-lg max-w-3xl mx-auto text-slate-100 font-semibold leading-relaxed drop-shadow-[0_2px_12px_rgba(0,0,0,0.95)]">
              Explore the high-tech facilities managed by the{' '}
              <span className="text-cyan-300 font-extrabold">LabTrack</span> system, designed to empower JRMSU students and faculty with industry-standard equipment.
            </p>
          </div>
        </Reveal3D>

        {/* ===================================================================
            2. TOP EXECUTIVE METRICS STRIP (EXACT AboutPage GLASS TILES)
           =================================================================== */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 font-mono">
          {[
            {
              label: 'Fleet Capacity',
              value: '130',
              unit: 'ComLab 1–3',
              color: 'text-cyan-300',
              border: 'hover:border-cyan-400/60',
              iconWrap: 'bg-cyan-500/15 text-cyan-300 border-cyan-400/30',
              icon: <Layers className="w-5 h-5" />,
            },
            {
              label: 'Network Trunk',
              value: '10 Gbps',
              unit: 'CCS Fiber',
              color: 'text-emerald-300',
              border: 'hover:border-emerald-400/60',
              iconWrap: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30',
              icon: <Activity className="w-5 h-5" />,
            },
            {
              label: 'Telemetry Sync',
              value: '99.9%',
              unit: 'SignalR Hub',
              color: 'text-blue-300',
              border: 'hover:border-blue-400/60',
              iconWrap: 'bg-blue-500/15 text-blue-300 border-blue-400/30',
              icon: <Zap className="w-5 h-5" />,
            },
            {
              label: 'System Status',
              value: 'Nominal',
              unit: 'VLAN 101–103',
              color: 'text-amber-300',
              border: 'hover:border-amber-400/60',
              iconWrap: 'bg-amber-500/15 text-amber-300 border-amber-400/30',
              icon: <CheckCircle2 className="w-5 h-5" />,
            },
          ].map((stat, idx) => (
            <Reveal3D key={stat.label} delayMs={idx * 75}>
              <TiltCard3D
                maxTilt={7}
                className={`p-4 sm:p-5 rounded-2xl ${glassSurface} border ${stat.border} backdrop-blur-2xl lt-3d-shell flex items-center justify-between gap-2`}
              >
                <div className="min-w-0">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                    {stat.label}
                  </span>
                  <p className={`text-lg sm:text-xl font-black ${stat.color} truncate`}>
                    {stat.value}
                  </p>
                  <span className="text-[10px] text-slate-400 font-sans block truncate">
                    {stat.unit}
                  </span>
                </div>
                <div className={`p-2.5 rounded-xl border shrink-0 ${stat.iconWrap}`}>
                  {stat.icon}
                </div>
              </TiltCard3D>
            </Reveal3D>
          ))}
        </div>

        {/* ===================================================================
            3. FACILITY DIRECTORY & INSPECTOR (EXACT AboutPage GANTT SECTION STYLE)
           =================================================================== */}
        <Reveal3D delayMs={80}>
          <section className={`p-6 sm:p-8 md:p-10 rounded-3xl ${glassSurface} border backdrop-blur-2xl space-y-8 lt-3d-shell`}>
            {/* Section Header matching AboutPage Gantt Chart Section */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-slate-800/90 pb-5">
              <div className="space-y-1">
                <span className="text-xs font-mono font-bold text-cyan-400 uppercase tracking-widest flex items-center gap-1.5">
                  <Building2 className="w-4 h-4 text-blue-400" />
                  CAMPUS LABORATORY MATRIX &amp; TELEMETRY
                </span>
                <h3 className="text-2xl font-black text-white">
                  Live Facility Directory &amp; Workstation Inspector
                </h3>
                <p className="text-xs sm:text-sm text-slate-300 max-w-3xl">
                  Select any JRMSU Dapitan Main laboratory node below to inspect live workstation occupancy, hardware specifications, and SignalR telemetry health.
                </p>
              </div>
              <span className="text-xs font-mono px-3.5 py-1.5 rounded-xl bg-emerald-950/90 border border-emerald-500/40 text-emerald-300 font-bold flex items-center gap-1.5 shrink-0">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" /> 5 Active Nodes
              </span>
            </div>

            {/* 12-COLUMN SPLIT: DIRECTORY LIST (5 COLS) + INSPECTOR PANEL (7 COLS) */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
              {/* LEFT COLUMN (5 COLS): PHASE-STYLE FACILITY CARDS */}
              <div className="lg:col-span-5 space-y-3">
                {facilities.map((fac) => {
                  const isSelected = fac.id === selectedFacility;
                  return (
                    <button
                      key={fac.id}
                      type="button"
                      onClick={() => setSelectedFacility(fac.id)}
                      className={`w-full text-left p-4 rounded-2xl border cursor-pointer transition-all duration-300 ease-out flex items-center justify-between gap-3 ${
                        isSelected
                          ? 'bg-slate-950 border-cyan-400/75 shadow-[0_12px_32px_rgba(6,182,212,0.22)] translate-x-1.5 scale-[1.01]'
                          : 'bg-slate-950/70 hover:bg-slate-950/95 border-slate-800/90 hover:border-slate-700 hover:translate-x-1'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800 shrink-0">
                          {fac.icon}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 mb-0.5">
                            <span
                              className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded border transition-colors duration-300 ${
                                isSelected
                                  ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200'
                                  : 'bg-slate-900 border-slate-800 text-cyan-400'
                              }`}
                            >
                              {fac.code}
                            </span>
                            <span className="text-[10px] font-mono text-slate-400 truncate">
                              {fac.room}
                            </span>
                          </div>
                          <h4 className="text-sm font-black text-white truncate">{fac.name}</h4>
                          <span className="text-[11px] text-slate-400 font-sans block truncate">
                            {fac.stats} • {fac.vlan}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className={`hidden sm:inline-block text-[10px] font-mono font-bold px-2.5 py-0.5 rounded-full border ${fac.badge}`}>
                          {fac.status}
                        </span>
                        <ChevronRight
                          className={`w-4 h-4 transition-transform duration-300 ${
                            isSelected ? 'rotate-90 text-cyan-300' : 'text-slate-500'
                          }`}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* RIGHT COLUMN (7 COLS): CLEAN SLATE-950 INSPECTOR PANEL */}
              <div className="lg:col-span-7">
                <TiltCard3D
                  maxTilt={3.5}
                  className="w-full rounded-2xl bg-slate-950/90 border border-cyan-500/35 shadow-xl p-6 sm:p-7"
                >
                  <div key={activeFacilityData.id} className="lt-swap-3d space-y-5">
                    {/* Top Header */}
                    <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800/90 pb-4">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-cyan-500/20 border border-cyan-400/50 text-cyan-200">
                            {activeFacilityData.code}
                          </span>
                          <span className="text-slate-500">•</span>
                          <span className="text-slate-300 font-bold">{activeFacilityData.room}</span>
                          <span className="text-slate-500">•</span>
                          <span className="text-emerald-400 font-bold flex items-center gap-1">
                            <CheckCircle2 className="w-3.5 h-3.5" /> {activeFacilityData.status}
                          </span>
                        </div>
                        <h3 className="text-2xl font-black text-white mt-2">
                          {activeFacilityData.name}
                        </h3>
                        <p className="text-xs sm:text-sm font-semibold text-cyan-300 mt-0.5">
                          {activeFacilityData.subtitle}
                        </p>
                      </div>

                      <span className="px-3 py-1 rounded-xl bg-slate-900 border border-slate-800 text-xs font-mono font-bold text-amber-300 shrink-0">
                        {activeFacilityData.stats}
                      </span>
                    </div>

                    {/* Description */}
                    <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                      {activeFacilityData.desc}
                    </p>

                    {/* 3-Column Live Environmental & VLAN Strip */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 font-mono text-xs">
                      <div className="p-3 rounded-xl bg-slate-900/90 border border-slate-800 flex items-center gap-2.5">
                        <Radio className="w-4 h-4 text-cyan-400 shrink-0 animate-pulse" />
                        <div className="min-w-0">
                          <span className="text-[10px] text-slate-400 block uppercase">VLAN / Host</span>
                          <strong className="text-white truncate block">{activeFacilityData.vlan}</strong>
                        </div>
                      </div>

                      <div className="p-3 rounded-xl bg-slate-900/90 border border-slate-800 flex items-center gap-2.5">
                        <Thermometer className="w-4 h-4 text-amber-400 shrink-0" />
                        <div className="min-w-0">
                          <span className="text-[10px] text-slate-400 block uppercase">Ambient Temp</span>
                          <strong className="text-amber-300">{activeFacilityData.tempC}</strong>
                        </div>
                      </div>

                      <div className="p-3 rounded-xl bg-slate-900/90 border border-slate-800 flex items-center gap-2.5">
                        <Zap className="w-4 h-4 text-emerald-400 shrink-0" />
                        <div className="min-w-0">
                          <span className="text-[10px] text-slate-400 block uppercase">Latency</span>
                          <strong className="text-emerald-400">{activeFacilityData.pingMs}</strong>
                        </div>
                      </div>
                    </div>

                    {/* Hardware Specification Profile */}
                    <div className="p-4 rounded-xl bg-slate-900/90 border border-slate-800 space-y-1.5">
                      <span className="text-[10px] font-mono font-bold text-slate-400 uppercase tracking-widest block">
                        Hardware Specification Profile
                      </span>
                      <p className="text-xs font-mono text-cyan-300 font-bold leading-relaxed">
                        {activeFacilityData.spec}
                      </p>
                    </div>

                    {/* Live Occupancy Gauge & Clean 10-Column Node Matrix (Or Edge Server Core Stack) */}
                    {activeFacilityData.totalSeats > 0 ? (
                      <div className="space-y-3.5 p-4 rounded-xl bg-slate-900/80 border border-slate-800">
                        <div className="flex flex-wrap justify-between items-center gap-2 text-xs font-mono font-bold">
                          <span className="text-slate-300">Active Workstation Load</span>
                          <span className="text-cyan-300">
                            {activeFacilityData.occupiedSeats} / {activeFacilityData.totalSeats} Occupied ({occupancyPct}%)
                          </span>
                        </div>

                        <div className="relative w-full bg-slate-950 h-2.5 rounded-full overflow-hidden border border-slate-800">
                          <div
                            className={`relative h-full rounded-full bg-gradient-to-r ${activeFacilityData.barGradient} transition-all duration-700 ease-out overflow-hidden`}
                            style={{ width: `${occupancyPct}%` }}
                          >
                            <div className="w-1/3 h-full bg-gradient-to-r from-transparent via-white/70 to-transparent lt-sheen-bar" />
                          </div>
                        </div>

                        <div className="pt-1 space-y-2">
                          <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
                            <span>LIVE WORKSTATION MATRIX</span>
                            <span className="text-emerald-400 font-bold">
                              Available: {activeFacilityData.totalSeats - activeFacilityData.occupiedSeats} Seats
                            </span>
                          </div>
                          <div className="grid grid-cols-10 gap-1.5">
                            {Array.from({ length: 20 }).map((_, idx) => {
                              const filledCount = Math.round(
                                (activeFacilityData.occupiedSeats / activeFacilityData.totalSeats) * 20
                              );
                              const isOccupied = idx < filledCount;
                              const isPulse = (idx + livePulseTick) % 9 === 0 && isOccupied;
                              return (
                                <span
                                  key={idx}
                                  className={`h-2.5 rounded-sm transition-all duration-500 ${
                                    isPulse
                                      ? 'bg-amber-300 shadow-[0_0_8px_rgba(252,211,77,0.9)]'
                                      : isOccupied
                                      ? 'bg-cyan-400/90'
                                      : 'bg-slate-800'
                                  }`}
                                />
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="p-4 rounded-xl bg-slate-900/80 border border-slate-800 space-y-3 font-mono text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-cyan-300 font-bold flex items-center gap-1.5">
                            <Database className="w-4 h-4 text-amber-300" />
                            SPLIT-SCHEMA TELEMETRY BACKBONE
                          </span>
                          <span className="text-emerald-400 font-bold">10Gbps Edge Sync</span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[11px]">
                          <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 flex justify-between">
                            <span className="text-slate-300">C# .NET 8 (public)</span>
                            <span className="text-cyan-300 font-bold">ONLINE</span>
                          </div>
                          <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 flex justify-between">
                            <span className="text-slate-300">FastAPI + pgvector</span>
                            <span className="text-amber-300 font-bold">READY</span>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Telemetry Protocol Footer + Next Button (Matches AboutPage Stage Bar) */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 text-xs font-mono">
                      <div className="p-3 rounded-xl bg-slate-900/90 border border-slate-800 flex items-center justify-between">
                        <div>
                          <span className="text-[10px] text-slate-400 block uppercase font-bold">
                            Telemetry Core
                          </span>
                          <span className="text-white font-bold">LabTrack v2.5.0</span>
                        </div>
                        <QrCode className="w-4 h-4 text-cyan-400" />
                      </div>
                      <div className="p-3 rounded-xl bg-slate-900/90 border border-slate-800 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className="text-[10px] text-slate-400 block uppercase font-bold">
                            Diagnostics Protocol
                          </span>
                          <span className="text-emerald-400 font-bold truncate block">
                            59s Heartbeat + AI
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={handleNextFacility}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-400/40 font-bold cursor-pointer transition text-[10px] shrink-0"
                        >
                          <span>Next</span>
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                </TiltCard3D>
              </div>
            </div>
          </section>
        </Reveal3D>

        {/* ===================================================================
            4. INSTITUTIONAL GOVERNANCE FOOTER BANNER (EXACT AboutPage STYLE)
           =================================================================== */}
        <Reveal3D delayMs={80}>
          <div className={`p-6 sm:p-8 rounded-3xl border ${glassSurface} backdrop-blur-2xl flex flex-col lg:flex-row items-center justify-between gap-6 lt-3d-shell`}>
            <div className="space-y-2 text-center lg:text-left">
              <h3 className="text-xl md:text-2xl font-black text-white flex items-center justify-center lg:justify-start gap-2.5">
                <ShieldCheck className="w-6 h-6 text-cyan-400 shrink-0" />
                JRMSU Institutional Facility Governance
              </h3>
              <p className="text-xs sm:text-sm text-slate-300 max-w-2xl leading-relaxed">
                Centralized telemetry nodes across ComLab 1, ComLab 2, ComLab 3, and the CCS Maintenance Bay ensure 100% asset tracking, anti-proxy QR sessions, and rapid AI-assisted fault resolution.
              </p>
            </div>

            <div className="flex gap-4 w-full lg:w-auto font-mono">
              <div className="flex-1 lg:flex-none px-6 py-3.5 bg-slate-950/90 rounded-2xl border border-slate-800 flex flex-col items-center justify-center min-w-[130px] shadow-lg">
                <span className="text-2xl font-black text-cyan-300">130</span>
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-0.5">
                  ComLab Nodes
                </span>
              </div>
              <div className="flex-1 lg:flex-none px-6 py-3.5 bg-slate-950/90 rounded-2xl border border-slate-800 flex flex-col items-center justify-center min-w-[130px] shadow-lg">
                <span className="text-2xl font-black text-emerald-400">99.9%</span>
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-0.5">
                  Sync Rate
                </span>
              </div>
            </div>
          </div>
        </Reveal3D>
      </div>
    </div>
  );
};

export default LaboratoriesPage;