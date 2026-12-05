import React, { useState, useEffect, useRef, memo } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  ShieldCheck,
  Activity,
  Bot,
  Wrench,
  Sparkles,
  Building2,
  FileText,
  CheckCircle2,
  Users,
  Lock,
  CalendarRange,
  Maximize2,
  X,
  Crown,
  Code2,
  Database,
  Layout,
  FileSpreadsheet,
  Radio,
} from 'lucide-react';
import { useLandingTheme } from '@/layouts/LandingLayout';

const TELEMETRY_BAR_PROFILES: Record<'analytics' | 'network', number[]> = {
  analytics: [62, 78, 46, 88, 72, 85, 92, 68, 84, 58, 95, 80, 74, 86, 91],
  network: [74, 86, 79, 66, 92, 88, 73, 95, 84, 78, 90, 82, 70, 89, 93],
};

// ============================================================================
// 1. PURE-GPU 3D INTERACTIVE TILT CARD (Zero React Re-renders, 60fps Smooth)
// ============================================================================
interface TiltCard3DProps {
  children: React.ReactNode;
  className?: string;
  maxTilt?: number;
  onClick?: () => void;
  title?: string;
}

const TiltCard3D: React.FC<TiltCard3DProps> = ({
  children,
  className = '',
  maxTilt = 5.5,
  onClick,
  title,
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
      glareRef.current.style.background = `radial-gradient(circle at ${(px * 100).toFixed(1)}% ${(py * 100).toFixed(1)}%, rgba(255, 255, 255, 0.16), transparent 60%)`;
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
      title={title}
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
// 2. SCROLL-TRIGGERED STAGGERED 3D BOX REVEAL (Silky Depth Entrance)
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
      { threshold: 0.1, rootMargin: '0px 0px -30px 0px' }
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

// ============================================================================
// 3. ISOLATED 60FPS CRYSTAL-GLASS LIVE TELEMETRY WIDGET (Analytics & Net Only)
// ============================================================================
const LiveTelemetryNodeWidget: React.FC = memo(() => {
  const [telemetryCount, setTelemetryCount] = useState<number>(150525);
  const [activeNodesCount, setActiveNodesCount] = useState<number>(126);
  const [cpuUsage, setCpuUsage] = useState<number>(24.8);
  const [throughputMbps, setThroughputMbps] = useState<number>(942);
  const [netLatencyMs, setNetLatencyMs] = useState<number>(1.2);
  const [activeTab, setActiveTab] = useState<'analytics' | 'network'>('analytics');

  useEffect(() => {
    const timer = window.setInterval(() => {
      setTelemetryCount((prev) => prev + Math.floor(Math.random() * 12) + 4);
      setCpuUsage(() => Number((20 + Math.random() * 14).toFixed(1)));
      setThroughputMbps(() => Math.floor(880 + Math.random() * 115));
      setNetLatencyMs(() => Number((0.9 + Math.random() * 0.7).toFixed(1)));
      setActiveNodesCount((prev) => {
        const delta = Math.random() > 0.5 ? 1 : -1;
        return Math.min(130, Math.max(120, prev + delta));
      });
    }, 1800);

    return () => window.clearInterval(timer);
  }, []);

  const currentBars = TELEMETRY_BAR_PROFILES[activeTab];

  const metricLabel =
    activeTab === 'network' ? 'VLAN 101–103 Throughput' : 'SignalR Telemetry Stream';

  const metricValue =
    activeTab === 'network'
      ? `${throughputMbps} Mbps`
      : `${telemetryCount.toLocaleString()} events`;

  const bottomLeftLabel =
    activeTab === 'network' ? 'CCS Fiber Uplink' : 'ComLab 1–3 Status';

  const bottomLeftValue =
    activeTab === 'network'
      ? `10 Gbps Trunk • ${netLatencyMs}ms Ping`
      : `${activeNodesCount} / 130 Nodes Active`;

  const bottomRightLabel = activeTab === 'network' ? 'Packet Sync' : 'CPU Load';

  const bottomRightValue = activeTab === 'network' ? '99.9% OK' : `${cpuUsage}% Avg`;

  const handleSelectTab = (tab: 'analytics' | 'network') => (
    e: React.MouseEvent<HTMLButtonElement>
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setActiveTab(tab);
  };

  return (
    <div className="lt-float-panel w-full max-w-lg">
      <TiltCard3D
        maxTilt={3.5}
        className="relative w-full aspect-auto sm:aspect-[4/3] rounded-[2rem] overflow-hidden bg-black/50 backdrop-blur-2xl border border-white/20 lt-glass-3d p-5 sm:p-6 flex flex-col justify-between space-y-4 gpu-layer"
      >
        <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/45 to-transparent pointer-events-none" />

        {/* Interactive Header Bar (Analytics & Net Only) */}
        <div className="relative z-30 flex flex-wrap justify-between items-center border-b border-white/12 pb-3 gap-2 text-xs font-mono">
          <div className="flex items-center gap-2 text-white font-black">
            <span className="relative flex h-2.5 w-2.5">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-400" />
            </span>
            <span className="text-[11px] sm:text-xs tracking-wider">LIVE TELEMETRY NODE</span>
          </div>

          <div
            className="relative z-30 flex items-center gap-1 bg-white/10 p-1 rounded-xl border border-white/15 text-[10px] pointer-events-auto"
            role="tablist"
            aria-label="Live Telemetry Mode"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'analytics'}
              onPointerDown={(e) => {
                e.stopPropagation();
                setActiveTab('analytics');
              }}
              onClick={handleSelectTab('analytics')}
              className={`px-2.5 py-1 rounded-lg font-bold transition cursor-pointer select-none ${
                activeTab === 'analytics'
                  ? 'bg-white text-slate-950 font-black shadow-sm'
                  : 'text-white/80 hover:text-white hover:bg-white/15'
              }`}
            >
              Analytics
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'network'}
              onPointerDown={(e) => {
                e.stopPropagation();
                setActiveTab('network');
              }}
              onClick={handleSelectTab('network')}
              className={`px-2.5 py-1 rounded-lg font-bold transition cursor-pointer select-none ${
                activeTab === 'network'
                  ? 'bg-white text-slate-950 font-black shadow-sm'
                  : 'text-white/80 hover:text-white hover:bg-white/15'
              }`}
            >
              Net
            </button>
          </div>

          <span className="px-2.5 py-0.5 bg-emerald-400/15 border border-emerald-400/35 text-emerald-300 rounded-md font-bold text-[10px] flex items-center gap-1">
            <Radio className="w-3 h-3 animate-pulse" />
            SYNC
          </span>
        </div>

        {/* 60FPS Pure GPU Bar Chart */}
        <div key={`chart-${activeTab}`} className="relative z-20 my-1 space-y-2.5 lt-swap-3d">
          <div className="flex justify-between items-center text-[11px] font-mono text-white/80">
            <span>{metricLabel}</span>
            <span
              className={`font-black tabular-nums ${
                activeTab === 'network' ? 'text-emerald-300' : 'text-white'
              }`}
            >
              {metricValue}
            </span>
          </div>

          <div className="h-28 sm:h-32 flex items-end justify-between gap-1 sm:gap-1.5 pt-2 w-full overflow-hidden">
            {currentBars.map((baseHeight, idx) => (
              <div
                key={`${activeTab}-${idx}`}
                title={
                  activeTab === 'network'
                    ? `VLAN Node #${idx + 1}: ${Math.round(baseHeight * 10.5)} Mbps`
                    : `Workstation Cluster #${idx + 1}: ${baseHeight}% Load`
                }
                className={`w-full rounded-t gpu-bar transition-all duration-300 ${
                  activeTab === 'network'
                    ? 'bg-gradient-to-t from-emerald-500 via-emerald-300 to-white'
                    : 'bg-gradient-to-t from-white/30 via-white/75 to-white'
                }`}
                style={{
                  height: `${baseHeight}%`,
                  animationDelay: `${idx * -0.18}s`,
                }}
              />
            ))}
          </div>
        </div>

        {/* Bottom Glass Status Strip */}
        <div
          key={`status-${activeTab}`}
          className="relative z-20 p-3.5 bg-white/8 backdrop-blur-md rounded-2xl text-white flex items-center justify-between gap-3 border border-white/15 font-mono text-xs lt-swap-3d"
        >
          <div className="min-w-0">
            <span className="text-[10px] font-bold text-white/65 block uppercase tracking-wider">
              {bottomLeftLabel}
            </span>
            <h4 className="text-[11px] sm:text-xs font-black text-white tabular-nums truncate">
              {bottomLeftValue}
            </h4>
          </div>
          <div className="text-right shrink-0">
            <span className="text-[10px] text-white/65 block uppercase">
              {bottomRightLabel}
            </span>
            <span className="text-xs sm:text-sm font-black text-emerald-300 tabular-nums">
              {bottomRightValue}
            </span>
          </div>
        </div>
      </TiltCard3D>
    </div>
  );
});

LiveTelemetryNodeWidget.displayName = 'LiveTelemetryNodeWidget';

export const HomePage: React.FC = () => {
  const { isDarkMode } = useLandingTheme();
  const [selectedTeamIdx, setSelectedTeamIdx] = useState<number>(0);
  const [isChartZoomed, setIsChartZoomed] = useState<boolean>(false);

  // Neutral Transparent Crystal-Glass Surfaces for non-Gantt cards
  const glassCard = isDarkMode
    ? 'bg-black/55 border-white/15 hover:border-white/35'
    : 'bg-black/45 border-white/20 hover:border-white/40';

  // High-Contrast Dark-Blue Box Surfaces specifically for the Gantt Chart & Team Matrix
  const ganttBoxShell = isDarkMode
    ? 'bg-slate-950/92 border-blue-500/30'
    : 'bg-slate-900/92 border-blue-400/30';

  // Accurate Team & Gantt Execution Matrix
  const homeTeamBento = [
    {
      step: '01',
      name: 'Mary Aprilieta Aligato',
      role: 'Project Manager',
      timeline: 'Months 1 – 6',
      task: 'Project Charter, Timeline Governance & Final Defense QA',
      desc: 'Organizes project tasks and deadlines, monitors member contributions, and ensures all activities meet the institutional plan.',
      icon: Crown,
      accentBorder: 'hover:border-pink-400/60',
      activeBorder: 'border-pink-500 shadow-[0_12px_32px_rgba(236,72,153,0.28)]',
      badge: 'bg-pink-500/15 text-pink-300 border-pink-400/40',
      barColor: 'from-pink-500 to-rose-400',
    },
    {
      step: '02',
      name: 'Cora Cayetano',
      role: 'Business / System Analyst',
      timeline: 'Months 1 – 3',
      task: 'System Requirements, Workflow Analysis & Functional Specs',
      desc: 'Identifies the core laboratory problems, gathers user requirements, and bridges operational needs with system design.',
      icon: FileSpreadsheet,
      accentBorder: 'hover:border-sky-400/60',
      activeBorder: 'border-sky-500 shadow-[0_12px_32px_rgba(14,165,233,0.28)]',
      badge: 'bg-sky-500/15 text-sky-300 border-sky-400/40',
      barColor: 'from-sky-500 to-blue-400',
    },
    {
      step: '03',
      name: 'Dhan Lester Igdao',
      role: 'UI/UX Designer',
      timeline: 'Months 2 – 5',
      task: '3D Glassmorphic Layout, Wireframes & Interactive Prototypes',
      desc: 'Plans the visual appearance, creates responsive interface prototypes, and ensures clear navigation across all portals.',
      icon: Layout,
      accentBorder: 'hover:border-amber-400/60',
      activeBorder: 'border-amber-500 shadow-[0_12px_32px_rgba(245,158,11,0.28)]',
      badge: 'bg-amber-500/15 text-amber-300 border-amber-400/40',
      barColor: 'from-amber-500 to-orange-400',
    },
    {
      step: '04',
      name: 'John Sven Morales',
      role: 'Programmer / Developer',
      timeline: 'Months 3 – 6',
      task: 'Full-Stack React 18, C# .NET 8 Core API & Python FastAPI AI',
      desc: 'Turns approved designs into working features, writes system code, connects SignalR live telemetry, and integrates predictive AI diagnostics.',
      icon: Code2,
      accentBorder: 'hover:border-emerald-400/60',
      activeBorder: 'border-emerald-500 shadow-[0_12px_32px_rgba(16,185,129,0.28)]',
      badge: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/40',
      barColor: 'from-emerald-500 to-teal-400',
    },
    {
      step: '05',
      name: 'Aviegel Fernandez',
      role: 'Database Designer',
      timeline: 'Months 2 – 5',
      task: 'Split-Schema PostgreSQL (public + labtrack_schema & pgvector)',
      desc: 'Architects the dual-schema PostgreSQL database, relational tables, pgvector embeddings storage, and high-integrity audit logs.',
      icon: Database,
      accentBorder: 'hover:border-purple-400/60',
      activeBorder: 'border-purple-500 shadow-[0_12px_32px_rgba(168,85,247,0.28)]',
      badge: 'bg-purple-500/15 text-purple-300 border-purple-400/40',
      barColor: 'from-purple-500 to-indigo-400',
    },
  ];

  const activeMember = homeTeamBento[selectedTeamIdx] || homeTeamBento[0];

  return (
    <div className="relative z-10 w-full min-h-screen py-12 sm:py-16 md:py-22 px-4 sm:px-6 lg:px-12 font-sans select-none text-white">
      {/* PURE 60FPS GPU 3D DEPTH & TRANSITION ENGINE */}
      <style>{`
        .gpu-layer {
          transform: translateZ(0);
          backface-visibility: hidden;
        }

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
            transform: perspective(1100px) translate3d(0, 12px, -14px) rotateX(2.5deg) scale(0.985);
          }
          100% {
            opacity: 1;
            transform: perspective(1100px) translate3d(0, 0, 0) rotateX(0deg) scale(1);
          }
        }
        .lt-swap-3d {
          animation: ltSwapIn3D 0.44s cubic-bezier(0.22, 1, 0.36, 1) both;
          will-change: opacity, transform;
        }

        @keyframes ltFloatPanel {
          0%, 100% { transform: translate3d(0, 0px, 0); }
          50% { transform: translate3d(0, -7px, 0); }
        }
        .lt-float-panel {
          animation: ltFloatPanel 6s ease-in-out infinite;
          will-change: transform;
        }

        @keyframes gpu-bar-wave {
          0%, 100% {
            transform: scaleY(0.84);
          }
          50% {
            transform: scaleY(1.04);
          }
        }
        .gpu-bar {
          transform-origin: bottom;
          will-change: transform;
          animation: gpu-bar-wave 2.4s ease-in-out infinite;
        }

        .lt-glass-3d {
          box-shadow:
            0 24px 60px -16px rgba(0, 0, 0, 0.6),
            inset 0 1px 0 rgba(255, 255, 255, 0.18);
        }

        .lt-btn-3d {
          transform: translateZ(0);
          backface-visibility: hidden;
          transition: transform 0.28s cubic-bezier(0.22, 1, 0.36, 1), background-color 0.25s ease, box-shadow 0.25s ease;
          will-change: transform;
        }
        .lt-btn-3d:hover {
          transform: translate3d(0, -3px, 0) scale(1.02);
        }
      `}</style>

      {/* ONE CONTINUOUS TRANSPARENT CANVAS — ZERO FULL-WIDTH OPAQUE BANDS */}
      <div className="max-w-7xl mx-auto w-full space-y-20 sm:space-y-24">
        {/* ===================================================================
            1. CRYSTAL-TRANSPARENT 3D HERO SECTION
           =================================================================== */}
        <section className="pt-4 sm:pt-8 md:pt-12">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
            {/* LEFT HERO COPY */}
            <Reveal3D delayMs={40} className="lg:col-span-6 space-y-6 sm:space-y-7">
              <div className="inline-flex items-center gap-2 px-5 py-2 rounded-full bg-white/12 backdrop-blur-xl border border-white/30 text-white text-xs font-mono font-black tracking-[0.2em] uppercase shadow-[0_8px_24px_rgba(0,0,0,0.3)]">
                <Sparkles className="w-4 h-4 text-amber-300" />
                <span>LabTrack System Portal</span>
              </div>

              <h1 className="text-4xl sm:text-6xl lg:text-7xl font-black tracking-tight leading-[1.04] flex flex-col gap-2">
                <span className="text-white drop-shadow-[0_6px_24px_rgba(0,0,0,0.9)]">
                  Smart Laboratory
                </span>
                <span className="text-transparent bg-clip-text bg-gradient-to-r from-white via-slate-200 to-amber-200 drop-shadow-[0_6px_20px_rgba(0,0,0,0.75)]">
                  Management &amp; <br /> Telemetry
                </span>
              </h1>

              <p className="text-base sm:text-xl text-white/95 leading-relaxed max-w-xl font-bold drop-shadow-[0_2px_14px_rgba(0,0,0,0.95)]">
                The official computer laboratory control platform for{' '}
                <span className="text-amber-200 font-extrabold">JRMSU Dapitan Main Campus</span>. Experience real-time SignalR workstation tracking, anti-proxy QR check-in, and predictive AI diagnostics.
              </p>

              <div className="flex flex-wrap items-center gap-4 pt-2">
                <Link
                  to="/login/admin"
                  className="lt-btn-3d px-6 sm:px-8 py-3.5 sm:py-4 bg-white hover:bg-slate-100 text-slate-950 rounded-xl font-black text-xs sm:text-sm shadow-[0_12px_30px_rgba(0,0,0,0.45)] flex items-center gap-2.5 active:scale-95"
                >
                  <span>ACCESS PORTAL</span>
                  <ArrowRight className="w-4 h-4" />
                </Link>

                <Link
                  to="/laboratories"
                  className="lt-btn-3d px-6 sm:px-8 py-3.5 sm:py-4 bg-black/45 hover:bg-black/60 text-white border border-white/30 backdrop-blur-xl shadow-xl rounded-xl font-black text-xs sm:text-sm flex items-center gap-2 active:scale-95"
                >
                  <span>EXPLORE FACILITIES</span>
                </Link>
              </div>
            </Reveal3D>

            {/* RIGHT HERO: FLOATING FROSTED-GLASS LIVE TELEMETRY WIDGET */}
            <Reveal3D delayMs={140} className="lg:col-span-6 relative flex justify-center w-full">
              <LiveTelemetryNodeWidget />
            </Reveal3D>
          </div>
        </section>

        {/* ===================================================================
            2. CORE SYSTEM MODULES (FLOATING CRYSTAL-GLASS 3D CARDS)
           =================================================================== */}
        <section className="space-y-10">
          <Reveal3D delayMs={50}>
            <div className="flex flex-col md:flex-row items-start md:items-end justify-between gap-6">
              <div className="space-y-2.5">
                <span className="text-xs font-mono font-black text-white/80 uppercase tracking-[0.22em] block drop-shadow">
                  System Modules
                </span>
                <h2 className="text-3xl sm:text-5xl font-black text-white tracking-tight drop-shadow-[0_4px_18px_rgba(0,0,0,0.85)] leading-tight">
                  Comprehensive Laboratory <br className="hidden sm:inline" />
                  Solutions
                </h2>
              </div>

              <div className="flex flex-col items-start md:items-end gap-4 max-w-md">
                <p className="text-sm font-bold text-white/90 leading-relaxed drop-shadow-[0_2px_10px_rgba(0,0,0,0.9)]">
                  Empowering JRMSU ComLab 1, 2 &amp; 3 with real-time facility telemetry, encrypted QR access, and predictive AI fault resolution.
                </p>
                <Link
                  to="/laboratories"
                  className="lt-btn-3d px-6 py-3 bg-black/45 hover:bg-black/60 backdrop-blur-xl border border-white/25 text-white rounded-xl text-xs font-mono font-black flex items-center gap-2 shadow-xl"
                >
                  <span>VIEW ALL FACILITIES</span>
                  <ArrowRight className="w-4 h-4" />
                </Link>
              </div>
            </div>
          </Reveal3D>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            {[
              {
                title: 'Asset & QR Security',
                desc: 'JWT role isolation, anti-proxy QR sessions, and 59s heartbeat protection for all 130 lab nodes.',
                img: 'https://images.unsplash.com/photo-1563986768609-322da13575f3?auto=format&fit=crop&q=80&w=600',
                alt: 'Asset Security',
                icon: <ShieldCheck className="w-7 h-7 text-white mb-2" />,
              },
              {
                title: 'SignalR Telemetry',
                desc: 'Real-time monitoring of workstation status, CPU load, thermal health, and VLAN 101–103 traffic.',
                img: 'https://images.unsplash.com/photo-1522071820081-009f0129c71c?auto=format&fit=crop&q=80&w=600',
                alt: 'Digital Telemetry',
                icon: <Activity className="w-7 h-7 text-emerald-300 mb-2" />,
              },
              {
                title: 'Predictive AI Engine',
                desc: 'Python FastAPI + pgvector RAG diagnostics surface probable hardware causes before class disruption.',
                img: 'https://images.unsplash.com/photo-1531482615713-2afd69097998?auto=format&fit=crop&q=80&w=600',
                alt: 'AI Diagnostics',
                icon: <Bot className="w-7 h-7 text-amber-300 mb-2" />,
              },
              {
                title: 'Hardware Maintenance',
                desc: 'Streamlined incident ticketing, repair cost tracking, and rapid < 15m technician dispatch.',
                img: 'https://images.unsplash.com/photo-1581092160607-ee22621dd758?auto=format&fit=crop&q=80&w=600',
                alt: 'Hardware Maintenance',
                icon: <Wrench className="w-7 h-7 text-white mb-2" />,
              },
            ].map((mod, idx) => (
              <Reveal3D key={mod.title} delayMs={idx * 90}>
                <TiltCard3D
                  maxTilt={7}
                  className="relative rounded-3xl overflow-hidden h-80 group bg-black/45 backdrop-blur-xl border border-white/20 hover:border-white/45 lt-glass-3d"
                >
                  <img
                    src={mod.img}
                    alt={mod.alt}
                    loading="lazy"
                    decoding="async"
                    className="w-full h-full object-cover opacity-55 group-hover:opacity-70 group-hover:scale-105 transition-all duration-700 ease-out"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/45 to-transparent" />
                  <div className="absolute bottom-5 left-5 right-5 text-white space-y-2">
                    <div className="p-2.5 rounded-2xl bg-white/10 backdrop-blur-md border border-white/20 w-fit">
                      {mod.icon}
                    </div>
                    <h3 className="text-lg font-black">{mod.title}</h3>
                    <p className="text-xs font-medium text-white/80 leading-relaxed line-clamp-3">
                      {mod.desc}
                    </p>
                  </div>
                </TiltCard3D>
              </Reveal3D>
            ))}
          </div>
        </section>

        {/* ===================================================================
            3. PROJECT GANTT CHART & TEAM MATRIX (SOLID DARK-BLUE READABLE BOXES)
           =================================================================== */}
        <Reveal3D delayMs={60}>
          <section className={`p-6 sm:p-8 md:p-10 rounded-[2rem] ${ganttBoxShell} backdrop-blur-2xl border lt-glass-3d space-y-8`}>
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 border-b border-slate-800 pb-6">
              <div className="space-y-2.5">
                <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-blue-500/15 border border-blue-400/35 text-cyan-300 text-xs font-mono font-bold uppercase tracking-widest">
                  <CalendarRange className="w-3.5 h-3.5 text-blue-400" />
                  <span>System Creators &amp; Engineering Timeline</span>
                </div>
                <h2 className="text-3xl sm:text-5xl font-black text-white tracking-tight">
                  Project Gantt Chart &amp; <span className="text-blue-400">Team Matrix</span>
                </h2>
                <p className="text-xs sm:text-sm text-slate-200 font-medium max-w-2xl leading-relaxed">
                  Engineered through a synchronized 5-role software lifecycle—combining project governance, system analysis, 3D UI/UX design, full-stack development, and split-schema PostgreSQL architecture.
                </p>
              </div>

              <Link
                to="/about"
                className="lt-btn-3d px-5 py-3 rounded-xl bg-slate-950 hover:bg-blue-950 border border-blue-500/40 text-cyan-300 text-xs font-black font-mono flex items-center gap-2 w-fit shrink-0 shadow-lg"
              >
                <span>FULL SYSTEM BLUEPRINT</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>

            {/* TOP SPLIT: DARK-BLUE GANTT CHART VIEWER (5 COLS) + ACTIVE SPOTLIGHT & TOP 2 CARDS (7 COLS) */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
              {/* LEFT: 3D DARK-BLUE GANTT CHART WINDOW */}
              <div className="lg:col-span-5 flex">
                <TiltCard3D
                  maxTilt={5}
                  className="w-full flex flex-col justify-between rounded-3xl bg-slate-950/95 border border-blue-500/30 hover:border-blue-400/60 p-4 sm:p-5 shadow-xl"
                >
                  <div className="space-y-3">
                    <div className="px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-between text-[10px] font-mono">
                      <div className="flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-full bg-rose-500" />
                        <span className="w-2.5 h-2.5 rounded-full bg-amber-400" />
                        <span className="w-2.5 h-2.5 rounded-full bg-emerald-400" />
                        <span className="text-slate-100 font-bold ml-1.5">LabTrack_Gantt_Chart</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setIsChartZoomed(true)}
                        className="text-cyan-400 hover:text-white flex items-center gap-1 font-bold cursor-pointer transition-colors"
                      >
                        <Maximize2 className="w-3 h-3" /> Expand
                      </button>
                    </div>

                    <div
                      onClick={() => setIsChartZoomed(true)}
                      title="Click to zoom chart"
                      className="group relative rounded-2xl bg-slate-900/90 border border-slate-800 p-2.5 flex items-center justify-center overflow-hidden cursor-pointer"
                    >
                      <img
                        src="/assets/images/sven.jpg"
                        alt="LabTrack Project Gantt Chart"
                        loading="lazy"
                        decoding="async"
                        className="w-full max-h-[245px] sm:max-h-[270px] object-contain rounded-lg transition-transform duration-500 ease-out group-hover:scale-[1.03]"
                      />
                    </div>
                  </div>

                  <div className="mt-4 pt-3 border-t border-slate-800 flex items-center justify-between text-[11px] font-mono">
                    <span className="text-slate-300 flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 text-blue-400" /> 5 Core Specialists
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 font-bold">
                      100% Verified
                    </span>
                  </div>
                </TiltCard3D>
              </div>

              {/* RIGHT: SOLID DARK-BLUE ACTIVE ROLE SPOTLIGHT + FIRST 2 TEAM CARDS */}
              <div className="lg:col-span-7 flex flex-col justify-between gap-5">
                <div
                  key={activeMember.step}
                  className="lt-swap-3d p-5 sm:p-6 rounded-3xl bg-gradient-to-r from-slate-900 via-slate-950 to-blue-950 border border-blue-500/50 shadow-[0_14px_38px_rgba(30,58,138,0.35)] space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-mono font-black px-2.5 py-1 rounded-lg bg-blue-600 text-white">
                        ACTIVE PHASE {activeMember.step}
                      </span>
                      <span
                        className={`text-[10px] font-mono font-bold px-3 py-1 rounded-full border ${activeMember.badge}`}
                      >
                        {activeMember.role}
                      </span>
                    </div>
                    <span className="text-xs font-mono font-bold text-cyan-300">
                      {activeMember.timeline}
                    </span>
                  </div>

                  <div>
                    <h3 className="text-xl sm:text-2xl font-black text-white">{activeMember.name}</h3>
                    <p className="text-xs font-bold text-cyan-300 mt-0.5">{activeMember.task}</p>
                  </div>

                  <p className="text-xs text-slate-200 leading-relaxed">{activeMember.desc}</p>

                  <div className="w-full bg-slate-900 h-2 rounded-full overflow-hidden border border-slate-800">
                    <div className={`h-full w-full bg-gradient-to-r ${activeMember.barColor}`} />
                  </div>
                </div>

                {/* First 2 Dark-Blue Team Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  {homeTeamBento.slice(0, 2).map((member, idx) => {
                    const IconComp = member.icon;
                    const isSel = selectedTeamIdx === idx;
                    return (
                      <TiltCard3D
                        key={member.step}
                        maxTilt={6}
                        onClick={() => setSelectedTeamIdx(idx)}
                        className={`p-5 rounded-3xl bg-slate-950/95 border cursor-pointer flex flex-col justify-between space-y-3 ${
                          isSel ? member.activeBorder : `border-slate-800 ${member.accentBorder}`
                        }`}
                      >
                        <div className="space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <div className="p-2.5 rounded-2xl bg-slate-900 border border-slate-800 text-cyan-400">
                              <IconComp className="w-4 h-4" />
                            </div>
                            <span
                              className={`text-[10px] font-mono font-bold px-2.5 py-0.5 rounded-full border ${member.badge}`}
                            >
                              {member.role}
                            </span>
                          </div>
                          <div>
                            <h4 className="text-base font-black text-white">{member.name}</h4>
                            <p className="text-[11px] font-semibold text-slate-200 mt-0.5 line-clamp-1">
                              {member.task}
                            </p>
                          </div>
                        </div>

                        <div className="pt-2 border-t border-slate-800 flex items-center justify-between text-[10px] font-mono">
                          <span className="text-slate-400">{member.timeline}</span>
                          <span className="text-emerald-400 font-bold flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3" /> 100%
                          </span>
                        </div>
                      </TiltCard3D>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* BOTTOM 3-COLUMN DARK-BLUE TEAM CARDS */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {homeTeamBento.slice(2, 5).map((member, offsetIdx) => {
                const actualIdx = offsetIdx + 2;
                const IconComp = member.icon;
                const isSel = selectedTeamIdx === actualIdx;
                return (
                  <TiltCard3D
                    key={member.step}
                    maxTilt={6}
                    onClick={() => setSelectedTeamIdx(actualIdx)}
                    className={`h-full p-6 rounded-3xl bg-slate-950/95 border cursor-pointer flex flex-col justify-between space-y-4 ${
                      isSel ? member.activeBorder : `border-slate-800 ${member.accentBorder}`
                    }`}
                  >
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="p-2.5 rounded-2xl bg-slate-900 border border-slate-800 text-cyan-400">
                          <IconComp className="w-5 h-5" />
                        </div>
                        <span
                          className={`text-[10px] font-mono font-bold px-2.5 py-0.5 rounded-full border ${member.badge}`}
                        >
                          {member.role}
                        </span>
                      </div>

                      <div>
                        <h4 className="text-lg font-black text-white">{member.name}</h4>
                        <p className="text-xs font-bold text-cyan-300 mt-0.5">{member.task}</p>
                      </div>

                      <p className="text-xs text-slate-200 leading-relaxed">{member.desc}</p>
                    </div>

                    <div className="space-y-2 pt-2 border-t border-slate-800">
                      <div className="w-full bg-slate-900 h-1.5 rounded-full overflow-hidden">
                        <div className={`h-full w-full bg-gradient-to-r ${member.barColor}`} />
                      </div>
                      <div className="flex items-center justify-between text-[10px] font-mono">
                        <span className="text-slate-400">{member.timeline}</span>
                        <span className="text-emerald-400 font-bold flex items-center gap-1">
                          <CheckCircle2 className="w-3 h-3" /> Completed
                        </span>
                      </div>
                    </div>
                  </TiltCard3D>
                );
              })}
            </div>
          </section>
        </Reveal3D>

        {/* ===================================================================
            4. TRANSPARENT FACILITY METRICS & GOVERNANCE CARDS
           =================================================================== */}
        <section className="space-y-10 pb-6">
          <Reveal3D delayMs={60}>
            <div className={`grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6 p-6 sm:p-8 rounded-3xl ${glassCard} backdrop-blur-2xl border lt-glass-3d font-mono`}>
              <div className="space-y-1">
                <span className="text-[10px] font-bold text-white/65 uppercase tracking-widest block">
                  Workstation Fleet
                </span>
                <p className="text-2xl sm:text-3xl font-black text-white">
                  130 <span className="text-xs text-white/75 font-sans font-semibold">Nodes</span>
                </p>
                <span className="text-[10px] sm:text-[11px] text-white/75 font-sans block">
                  ComLab 1, 2 &amp; 3 (VLAN 101–103)
                </span>
              </div>

              <div className="space-y-1">
                <span className="text-[10px] font-bold text-white/65 uppercase tracking-widest block">
                  System Uptime
                </span>
                <p className="text-2xl sm:text-3xl font-black text-emerald-300">99.9%</p>
                <span className="text-[10px] sm:text-[11px] text-white/75 font-sans block">
                  Live SignalR Diagnostics
                </span>
              </div>

              <div className="space-y-1">
                <span className="text-[10px] font-bold text-white/65 uppercase tracking-widest block">
                  Security Compliance
                </span>
                <p className="text-2xl sm:text-3xl font-black text-white">100%</p>
                <span className="text-[10px] sm:text-[11px] text-white/75 font-sans block">
                  JWT + Anti-Proxy QR Auth
                </span>
              </div>

              <div className="space-y-1">
                <span className="text-[10px] font-bold text-white/65 uppercase tracking-widest block">
                  AI Dispatch
                </span>
                <p className="text-2xl sm:text-3xl font-black text-amber-300">&lt; 15m</p>
                <span className="text-[10px] sm:text-[11px] text-white/75 font-sans block">
                  FastAPI + pgvector Alerting
                </span>
              </div>
            </div>
          </Reveal3D>

          {/* 3 Floating Crystal-Glass Governance Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-7">
            {[
              {
                title: 'Campus Facility Governance',
                desc: 'Centralized control tailored for JRMSU Dapitan Main administration. Monitor ComLab 1–3 capacity, room timetables, and live asset health in real time.',
                tag: 'Multi-Room Infrastructure',
                icon: <Building2 className="w-6 h-6 text-white" />,
              },
              {
                title: 'Institutional Access Control',
                desc: 'Strict role-based isolation for Students, Instructors, and Administrators backed by encrypted JWT bearer tokens and 59-second QR session guards.',
                tag: 'Encrypted Auth Token Injection',
                icon: <Lock className="w-6 h-6 text-amber-300" />,
              },
              {
                title: 'Audit & Compliance Reports',
                desc: 'Exportable telemetry logs, maintenance budget ledgers, and AI diagnostic records stored cleanly across split-schema PostgreSQL tables.',
                tag: 'Automated Log Archival',
                icon: <FileText className="w-6 h-6 text-emerald-300" />,
              },
            ].map((card, idx) => (
              <Reveal3D key={card.title} delayMs={idx * 100}>
                <TiltCard3D
                  maxTilt={7}
                  className={`h-full p-7 sm:p-8 rounded-3xl ${glassCard} backdrop-blur-2xl border space-y-4 lt-glass-3d flex flex-col justify-between`}
                >
                  <div className="space-y-4">
                    <div className="p-3 bg-white/10 border border-white/20 rounded-2xl w-fit">
                      {card.icon}
                    </div>
                    <h3 className="text-xl font-black text-white">{card.title}</h3>
                    <p className="text-sm text-white/85 font-medium leading-relaxed">{card.desc}</p>
                  </div>
                  <div className="pt-2 flex items-center gap-2 text-xs font-mono font-bold text-emerald-300">
                    <CheckCircle2 className="w-4 h-4 text-emerald-300" />
                    <span>{card.tag}</span>
                  </div>
                </TiltCard3D>
              </Reveal3D>
            ))}
          </div>
        </section>
      </div>

      {/* CLICK-TO-ZOOM DARK-BLUE MODAL FOR GANTT CHART */}
      {isChartZoomed && (
        <div
          onClick={() => setIsChartZoomed(false)}
          className="fixed inset-0 z-[9999] bg-slate-950/90 backdrop-blur-md flex items-center justify-center p-4 cursor-zoom-out"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="lt-swap-3d relative max-w-4xl w-full bg-slate-900 border border-blue-500/40 rounded-3xl p-3 sm:p-4 shadow-[0_25px_70px_rgba(0,0,0,0.85)]"
          >
            <button
              type="button"
              onClick={() => setIsChartZoomed(false)}
              className="absolute top-4 right-4 p-2 rounded-full bg-slate-950 hover:bg-rose-600 text-white border border-white/20 transition cursor-pointer"
              aria-label="Close chart preview"
            >
              <X className="w-5 h-5" />
            </button>
            <img
              src="/assets/images/sven.jpg"
              alt="LabTrack Gantt Chart Full View"
              className="w-full max-h-[80vh] object-contain rounded-2xl"
            />
          </div>
        </div>
      )}
    </div>
  );
};

export default HomePage;