import React, { useState, useEffect, useRef } from 'react';
import {
  ShieldCheck,
  Activity,
  Cpu,
  Sparkles,
  Building2,
  Server,
  CheckCircle2,
  Lock,
  Laptop,
  RefreshCw,
  AlertTriangle,
  Target,
  Users,
  CalendarRange,
  Maximize2,
  X,
  Layers,
  Database,
  QrCode,
  Radio,
  ArrowRight,
} from 'lucide-react';
import { useLandingTheme } from '@/layouts/LandingLayout';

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
  maxTilt = 6,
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
      glareRef.current.style.background = `radial-gradient(circle at ${(px * 100).toFixed(1)}% ${(py * 100).toFixed(1)}%, rgba(56, 189, 248, 0.22), transparent 62%)`;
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
      { threshold: 0.12, rootMargin: '0px 0px -36px 0px' }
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

export const AboutPage: React.FC = () => {
  const { isDarkMode } = useLandingTheme();

  // Dynamic Real-time Node Status Counter for the 3D Telemetry Showcase
  const [activeNodes, setActiveNodes] = useState<number>(126);
  const [latency, setLatency] = useState<number>(1.1);
  const [activeStep, setActiveStep] = useState<number>(0);
  const [isPipelinePaused, setIsPipelinePaused] = useState<boolean>(false);
  const [activeMemberIdx, setActiveMemberIdx] = useState<number>(0);
  const [isImageZoomed, setIsImageZoomed] = useState<boolean>(false);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setLatency(Number((0.8 + Math.random() * 0.6).toFixed(1)));
      setActiveNodes((prev) => {
        const delta = Math.random() > 0.5 ? 1 : -1;
        return Math.min(130, Math.max(122, prev + delta));
      });
    }, 1600);
    return () => window.clearInterval(timer);
  }, []);

  // Auto-advance workflow highlight (pauses cleanly when user hovers or inspects a card)
  useEffect(() => {
    if (isPipelinePaused) return;
    const stepTimer = window.setInterval(() => {
      setActiveStep((prev) => (prev + 1) % 5);
    }, 3600);
    return () => window.clearInterval(stepTimer);
  }, [isPipelinePaused]);

  // Accurate End-to-End LabTrack System Workflow Pipeline
  const systemWorkflow = [
    {
      step: '01',
      title: 'QR & SignalR Telemetry',
      role: 'Anti-Proxy Check-In & Pulse',
      desc: 'Workstations across ComLab 1, 2 & 3 authenticate student sessions via QR check-in and emit 59-second SignalR heartbeats for CPU, RAM, and thermal health.',
      tech: 'SignalR + 59s Heartbeat Guard',
      detail: 'VLAN 101–103 live telemetry prevents proxy check-ins and auto-closes idle workstation sessions.',
      icon: <QrCode className="w-5 h-5 text-amber-400" />,
      glow: 'from-amber-500/25 to-orange-500/10 border-amber-400/50',
      badge: 'text-amber-300 bg-amber-500/15 border-amber-400/30',
    },
    {
      step: '02',
      title: 'Axios & JWT Auth Gateway',
      role: 'Encrypted API Transport',
      desc: 'Frontend requests inject JWT Bearer tokens with timeout protection, role validation, and automatic 401 session-clearing interceptors.',
      tech: 'Axios + Zustand Persist',
      detail: 'Strict Role-Based Access Control isolates Admin, Instructor, and Student portals end-to-end.',
      icon: <Lock className="w-5 h-5 text-emerald-400" />,
      glow: 'from-emerald-500/25 to-teal-500/10 border-emerald-400/50',
      badge: 'text-emerald-300 bg-emerald-500/15 border-emerald-400/30',
    },
    {
      step: '03',
      title: 'C# .NET 8 Core API',
      role: 'Operations & public Schema',
      desc: 'Manages workstation inventories, room timetables, incident reports, financial repair budgets, and real-time SignalR hub broadcasts.',
      tech: 'ASP.NET Core 8 + EF Core',
      detail: 'Persists core institutional tables cleanly inside the PostgreSQL public schema with ACID compliance.',
      icon: <Server className="w-5 h-5 text-blue-400" />,
      glow: 'from-blue-500/25 to-cyan-500/10 border-blue-400/50',
      badge: 'text-blue-300 bg-blue-500/15 border-blue-400/30',
    },
    {
      step: '04',
      title: 'FastAPI AI & pgvector',
      role: 'Predictive RAG Diagnostics',
      desc: 'Python AI microservice runs vector similarity search and hardware fault diagnostics inside labtrack_schema to catch thermal or hardware failures early.',
      tech: 'FastAPI + pgvector + SQLAlchemy',
      detail: 'Dual-schema PostgreSQL isolation keeps vector embeddings fast without touching EF Core migrations.',
      icon: <Cpu className="w-5 h-5 text-purple-400" />,
      glow: 'from-purple-500/25 to-indigo-500/10 border-purple-400/50',
      badge: 'text-purple-300 bg-purple-500/15 border-purple-400/30',
    },
    {
      step: '05',
      title: 'React 18 Executive Portal',
      role: 'Unified 3D Command Center',
      desc: 'Delivers live ComLab radar maps, offline/online Dapitan Campus views, technician dispatch workflows, and exportable institutional audit reports.',
      tech: 'React 18 + Vite + TypeScript',
      detail: 'Hardware-accelerated 60fps UI built for zero-lag monitoring on desktop and mobile devices.',
      icon: <Activity className="w-5 h-5 text-cyan-400" />,
      glow: 'from-cyan-500/25 to-blue-500/10 border-cyan-400/50',
      badge: 'text-cyan-300 bg-cyan-500/15 border-cyan-400/30',
    },
  ];

  // Why It Was Built & Impact Advantages (Accurate to LabTrack)
  const whyBuiltReasons = [
    {
      title: 'Eliminates Manual Lab Inspection',
      desc: 'Replaces slow paper logbooks and manual PC checking with automated, live workstation telemetry across ComLab 1, 2, and 3.',
      icon: <RefreshCw className="w-5 h-5 text-blue-400" />,
      tag: 'Automated Telemetry',
      accent: 'hover:border-blue-400/60',
    },
    {
      title: 'Anti-Proxy QR & Asset Security',
      desc: 'Every workstation session is QR-verified with 59s heartbeat protection while high-value hardware specs remain tracked against tampering.',
      icon: <ShieldCheck className="w-5 h-5 text-emerald-400" />,
      tag: 'Asset Protection',
      accent: 'hover:border-emerald-400/60',
    },
    {
      title: 'Zero Timetable & Room Conflicts',
      desc: 'Centralized laboratory scheduling and instant instructor clearances eliminate double-booked rooms across BSIS, BSIT, and BSCS classes.',
      icon: <CheckCircle2 className="w-5 h-5 text-cyan-400" />,
      tag: 'Conflict-Free',
      accent: 'hover:border-cyan-400/60',
    },
    {
      title: 'AI-Assisted Technician Dispatch',
      desc: 'Python FastAPI + pgvector diagnostics surface probable causes and repair estimates so technicians resolve faults before classes are disrupted.',
      icon: <AlertTriangle className="w-5 h-5 text-amber-400" />,
      tag: 'Predictive AI',
      accent: 'hover:border-amber-400/60',
    },
  ];

  // Organized Team & Gantt Execution Breakdown
  const teamExecutionPillars = [
    {
      phase: 'PHASE 01',
      name: 'Mary Aprilieta Aligato',
      role: 'Project Manager',
      summary:
        'Leads project planning, milestone tracking, team coordination, and quality assurance across the entire development schedule.',
      deliverable: 'Project Charter & Sprint Governance',
      progress: 100,
      badge: 'bg-pink-500/15 text-pink-300 border-pink-400/40',
      bar: 'from-pink-500 to-rose-400',
    },
    {
      phase: 'PHASE 02',
      name: 'Cora Cayetano',
      role: 'Business / System Analyst',
      summary:
        'Analyzes laboratory pain points, gathers faculty and student requirements, and defines core functional specifications.',
      deliverable: 'System Requirements & Workflow Specs',
      progress: 100,
      badge: 'bg-sky-500/15 text-sky-300 border-sky-400/40',
      bar: 'from-sky-500 to-cyan-400',
    },
    {
      phase: 'PHASE 03',
      name: 'Dhan Lester Igdao',
      role: 'UI/UX Designer',
      summary:
        'Designs the responsive 3D glassmorphic layout, interactive workstation maps, and intuitive navigation across all portals.',
      deliverable: 'Interactive Prototypes & Design System',
      progress: 100,
      badge: 'bg-amber-500/15 text-amber-300 border-amber-400/40',
      bar: 'from-amber-400 to-yellow-300',
    },
    {
      phase: 'PHASE 04',
      name: 'John Sven Morales',
      role: 'Programmer / Developer',
      summary:
        'Engineers the full-stack React frontend, C# .NET 8 Web API, Python FastAPI AI microservice, and real-time SignalR telemetry sync.',
      deliverable: 'Full-Stack Codebase & AI Integration',
      progress: 100,
      badge: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/40',
      bar: 'from-emerald-400 to-cyan-400',
    },
    {
      phase: 'PHASE 05',
      name: 'Aviegel Fernandez',
      role: 'Database Designer',
      summary:
        'Architects the split-schema PostgreSQL database (public + labtrack_schema), entity relationships, pgvector tables, and audit logs.',
      deliverable: 'PostgreSQL Dual-Schema & Data Integrity',
      progress: 100,
      badge: 'bg-purple-500/15 text-purple-300 border-purple-400/40',
      bar: 'from-purple-500 to-indigo-400',
    },
  ];

  const activeWorkflowItem = systemWorkflow[activeStep];
  const activeMember = teamExecutionPillars[activeMemberIdx];
  const glassSurface = isDarkMode
    ? 'bg-slate-950/88 border-slate-800/95'
    : 'bg-slate-900/86 border-white/15';

  return (
    <div className="relative z-10 py-14 md:py-22 px-4 sm:px-6 lg:px-12 min-h-screen flex items-center justify-center select-none font-sans text-slate-100">
      {/* 60FPS PURE-GPU 3D TRANSITION & DEPTH ENGINE */}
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

        @keyframes ltFloatPanel {
          0%, 100% { transform: translate3d(0, 0px, 0); }
          50% { transform: translate3d(0, -7px, 0); }
        }
        .lt-float-panel {
          animation: ltFloatPanel 6s ease-in-out infinite;
          will-change: transform;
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

      <div className="max-w-7xl mx-auto w-full space-y-14 sm:space-y-16">
        {/* ===================================================================
            1. ASYMMETRIC 3D ENTERPRISE SPLIT HERO
           =================================================================== */}
        <Reveal3D delayMs={40}>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            {/* LEFT: ABOUT HEADER, ACCURATE OVERVIEW & 3D METRIC TILES */}
            <div className="lg:col-span-7 space-y-7">
              <div className="space-y-5">
                <div className="inline-flex items-center gap-2 px-5 py-2 rounded-full border border-cyan-300/60 bg-slate-950/85 backdrop-blur-md text-cyan-200 text-xs font-mono font-black tracking-[0.2em] uppercase lt-badge-glow">
                  <Sparkles className="w-4 h-4 text-amber-300" />
                  <span>About The System</span>
                </div>

                <h2 className="text-4xl sm:text-5xl md:text-6xl font-black text-white tracking-tight leading-[1.06] drop-shadow-[0_6px_20px_rgba(0,0,0,0.85)]">
                  About{' '}
                  <span className="text-transparent bg-clip-text bg-gradient-to-r from-cyan-300 via-blue-400 to-amber-300">
                    LabTrack
                  </span>
                </h2>

                <p className="text-base sm:text-lg text-slate-100 font-semibold leading-relaxed max-w-3xl drop-shadow-[0_2px_12px_rgba(0,0,0,0.95)]">
                  LabTrack is the official computer laboratory management, anti-proxy QR telemetry, and predictive AI diagnostics portal engineered for{' '}
                  <span className="text-cyan-300 font-extrabold">JRMSU Dapitan Main Campus</span>. It unites real-time hardware monitoring, conflict-free lab scheduling, and intelligent fault resolution for students, instructors, and IT administrators.
                </p>
              </div>

              {/* 3D INTERACTIVE INSTITUTIONAL STATS STRIP */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 font-mono">
                <TiltCard3D
                  maxTilt={7}
                  className={`p-4 rounded-2xl ${glassSurface} border hover:border-cyan-400/60 lt-3d-shell space-y-1`}
                >
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                    Target Campus
                  </span>
                  <p className="text-lg font-black text-cyan-300">JRMSU Main</p>
                  <span className="text-[10px] text-slate-400 block">Dapitan City • Gate 2</span>
                </TiltCard3D>

                <TiltCard3D
                  maxTilt={7}
                  className={`p-4 rounded-2xl ${glassSurface} border hover:border-emerald-400/60 lt-3d-shell space-y-1`}
                >
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                    Fleet Coverage
                  </span>
                  <p className="text-lg font-black text-emerald-300">130 Workstations</p>
                  <span className="text-[10px] text-slate-400 block">ComLab 1, 2 &amp; 3</span>
                </TiltCard3D>

                <TiltCard3D
                  maxTilt={7}
                  className={`col-span-2 sm:col-span-1 p-4 rounded-2xl ${glassSurface} border hover:border-purple-400/60 lt-3d-shell space-y-1`}
                >
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                    Data Architecture
                  </span>
                  <p className="text-lg font-black text-purple-300">Split-Schema DB</p>
                  <span className="text-[10px] text-slate-400 block">PostgreSQL + pgvector</span>
                </TiltCard3D>
              </div>
            </div>

            {/* RIGHT: 3D FLOATING LIVE CAMPUS TELEMETRY SHOWCASE */}
            <div className="lg:col-span-5">
              <div className="lt-float-panel">
                <TiltCard3D
                  maxTilt={5}
                  className="relative p-[2px] rounded-[2.2rem] bg-gradient-to-br from-cyan-400/60 via-blue-500/35 to-purple-500/50 shadow-[0_28px_70px_rgba(0,0,0,0.75)]"
                >
                  <div className="relative rounded-[2.1rem] bg-slate-950/95 backdrop-blur-2xl p-6 sm:p-7 space-y-5 overflow-hidden">
                    <div className="absolute -top-12 -right-12 w-48 h-48 bg-cyan-500/15 blur-[70px] rounded-full pointer-events-none" />
                    <div className="absolute -bottom-16 -left-12 w-48 h-48 bg-purple-600/15 blur-[70px] rounded-full pointer-events-none" />

                    {/* Status Header */}
                    <div className="relative flex items-center justify-between border-b border-slate-800/90 pb-4 font-mono">
                      <div className="flex items-center gap-2.5">
                        <span className="relative flex h-3 w-3">
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                          <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-500 shadow-[0_0_10px_#10b981]" />
                        </span>
                        <span className="text-xs font-black text-white uppercase tracking-wider">
                          CAMPUS CORE TELEMETRY
                        </span>
                      </div>
                      <span className="text-[10px] font-bold px-2.5 py-1 rounded-lg bg-slate-900 border border-cyan-500/30 text-cyan-300 tabular-nums">
                        {latency}ms Latency
                      </span>
                    </div>

                    {/* Accurate 4-Layer Microservice Stack */}
                    <div className="relative space-y-2.5 font-mono text-xs">
                      {[
                        {
                          title: 'C# .NET 8 Core API',
                          sub: 'LabTrack.CSharp • SignalR + EF Core',
                          status: 'ONLINE',
                          icon: <Server className="w-4 h-4" />,
                          iconCls: 'bg-blue-500/20 text-blue-300 border-blue-400/35',
                          badgeCls: 'text-emerald-300 bg-emerald-500/15 border-emerald-400/30',
                        },
                        {
                          title: 'Python FastAPI AI Engine',
                          sub: 'LabTrack.Python • RAG Diagnostics',
                          status: 'ACTIVE',
                          icon: <Cpu className="w-4 h-4" />,
                          iconCls: 'bg-purple-500/20 text-purple-300 border-purple-400/35',
                          badgeCls: 'text-emerald-300 bg-emerald-500/15 border-emerald-400/30',
                        },
                        {
                          title: 'PostgreSQL + pgvector',
                          sub: 'public + labtrack_schema Vector DB',
                          status: 'SYNCED',
                          icon: <Database className="w-4 h-4" />,
                          iconCls: 'bg-amber-500/20 text-amber-300 border-amber-400/35',
                          badgeCls: 'text-amber-300 bg-amber-500/15 border-amber-400/30',
                        },
                        {
                          title: 'React 18 TypeScript Portal',
                          sub: 'Admin • Instructor • Student UI',
                          status: '60FPS',
                          icon: <Laptop className="w-4 h-4" />,
                          iconCls: 'bg-cyan-500/20 text-cyan-300 border-cyan-400/35',
                          badgeCls: 'text-cyan-300 bg-cyan-500/15 border-cyan-400/30',
                        },
                      ].map((node, idx) => (
                        <div
                          key={idx}
                          className="p-3 rounded-2xl bg-slate-900/90 border border-slate-800 hover:border-cyan-400/45 transition-all duration-300 hover:translate-x-1 flex items-center justify-between gap-2"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className={`p-2 rounded-xl border shrink-0 ${node.iconCls}`}>
                              {node.icon}
                            </div>
                            <div className="min-w-0">
                              <p className="text-white font-bold truncate">{node.title}</p>
                              <span className="text-[10px] text-slate-400 block font-sans truncate">
                                {node.sub}
                              </span>
                            </div>
                          </div>
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-md border shrink-0 ${node.badgeCls}`}
                          >
                            {node.status}
                          </span>
                        </div>
                      ))}
                    </div>

                    {/* Active Workstation Capacity Bar with Luminous Shimmer */}
                    <div className="relative p-4 rounded-2xl bg-slate-900/75 border border-slate-800 space-y-2 font-mono">
                      <div className="flex justify-between items-center text-xs font-bold">
                        <span className="text-slate-400 flex items-center gap-1.5">
                          <Radio className="w-3.5 h-3.5 text-cyan-400 animate-pulse" />
                          ComLab 1–3 Load
                        </span>
                        <span className="text-cyan-300 tabular-nums">{activeNodes} / 130 Online</span>
                      </div>
                      <div className="relative w-full bg-slate-950 h-2.5 rounded-full overflow-hidden border border-slate-800">
                        <div
                          className="relative h-full rounded-full bg-gradient-to-r from-blue-500 via-cyan-400 to-amber-300 transition-all duration-700 ease-out overflow-hidden"
                          style={{ width: `${(activeNodes / 130) * 100}%` }}
                        >
                          <div className="w-1/3 h-full bg-gradient-to-r from-transparent via-white/70 to-transparent lt-sheen-bar" />
                        </div>
                      </div>
                    </div>
                  </div>
                </TiltCard3D>
              </div>
            </div>
          </div>
        </Reveal3D>

        {/* ===================================================================
            2. 3D INTERACTIVE GANTT CHART & TEAM ORGANIZATION
           =================================================================== */}
        <Reveal3D delayMs={80}>
          <div className={`p-6 sm:p-8 md:p-10 rounded-3xl ${glassSurface} border backdrop-blur-2xl space-y-8 lt-3d-shell`}>
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-slate-800/90 pb-5">
              <div className="space-y-1">
                <span className="text-xs font-mono font-bold text-cyan-400 uppercase tracking-widest flex items-center gap-1.5">
                  <CalendarRange className="w-4 h-4 text-blue-400" />
                  PROJECT GANTT CHART &amp; TEAM ORGANIZATION
                </span>
                <h3 className="text-2xl font-black text-white">
                  Development Roadmap &amp; Engineering Team Structure
                </h3>
                <p className="text-xs sm:text-sm text-slate-300 max-w-3xl">
                  Systematic capstone schedule and role distribution behind LabTrack, uniting project management, system analysis, UI/UX design, full-stack programming, and dual-schema database engineering.
                </p>
              </div>
              <span className="text-xs font-mono px-3.5 py-1.5 rounded-xl bg-emerald-950/90 border border-emerald-500/40 text-emerald-300 font-bold flex items-center gap-1.5 shrink-0">
                <Users className="w-3.5 h-3.5 text-emerald-400" /> 5 Core Specialists
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
              {/* LEFT (5 COLS): 3D FRAMED GANTT CHART + ACTIVE MEMBER SPOTLIGHT */}
              <div className="lg:col-span-5 space-y-4">
                <TiltCard3D
                  maxTilt={6}
                  onClick={() => setIsImageZoomed(true)}
                  title="Click to preview full chart"
                  className="group w-full rounded-2xl p-[2px] bg-gradient-to-br from-cyan-400/55 via-blue-500/35 to-purple-500/40 shadow-2xl cursor-pointer"
                >
                  <div className="rounded-[14px] bg-slate-950 overflow-hidden">
                    <div className="px-3.5 py-2.5 bg-slate-900/95 border-b border-slate-800 flex items-center justify-between text-[10px] font-mono">
                      <div className="flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-full bg-rose-500" />
                        <span className="w-2.5 h-2.5 rounded-full bg-amber-400" />
                        <span className="w-2.5 h-2.5 rounded-full bg-emerald-400" />
                        <span className="text-slate-300 font-bold ml-1.5">LabTrack_Gantt_Chart</span>
                      </div>
                      <span className="text-cyan-400 group-hover:text-white flex items-center gap-1 font-bold transition-colors">
                        <Maximize2 className="w-3 h-3" /> Expand
                      </span>
                    </div>

                    <div className="p-2.5 bg-slate-950 flex items-center justify-center overflow-hidden">
                      <img
                        src="/assets/images/sven.jpg"
                        alt="LabTrack Gantt Chart & Team Structure"
                        className="w-full max-h-[260px] sm:max-h-[290px] object-contain rounded-lg transition-transform duration-500 ease-out group-hover:scale-[1.03]"
                      />
                    </div>

                    <div className="px-3.5 py-2 bg-slate-900/90 border-t border-slate-800 flex items-center justify-between text-[10px] font-mono text-slate-400">
                      <span>JRMSU BSIS Capstone Project</span>
                      <span className="text-emerald-400 font-bold">100% Completed</span>
                    </div>
                  </div>
                </TiltCard3D>

                {/* SMOOTH ANIMATED SPOTLIGHT CARD FOR SELECTED TEAM MEMBER */}
                <div
                  key={activeMember.phase}
                  className="lt-swap-3d p-4 rounded-2xl bg-slate-950/90 border border-cyan-500/35 shadow-xl space-y-2.5 font-mono"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-bold text-cyan-400 uppercase tracking-widest">
                      ACTIVE PHASE SPOTLIGHT • {activeMember.phase}
                    </span>
                    <span className="text-[10px] font-bold text-emerald-400">
                      {activeMember.progress}% VERIFIED
                    </span>
                  </div>
                  <p className="text-sm font-black text-white font-sans">
                    {activeMember.name} — <span className="text-cyan-300">{activeMember.role}</span>
                  </p>
                  <div className="w-full h-2 rounded-full bg-slate-900 border border-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full bg-gradient-to-r ${activeMember.bar} transition-all duration-700`}
                      style={{ width: `${activeMember.progress}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-slate-300 font-sans">
                    Deliverable: <strong className="text-white">{activeMember.deliverable}</strong>
                  </p>
                </div>
              </div>

              {/* RIGHT (7 COLS): SMOOTH INTERACTIVE 3D PHASE CARDS */}
              <div className="lg:col-span-7 space-y-3">
                {teamExecutionPillars.map((item, idx) => {
                  const isSelected = activeMemberIdx === idx;
                  return (
                    <div
                      key={item.phase}
                      onClick={() => setActiveMemberIdx(idx)}
                      className={`p-4 rounded-2xl border cursor-pointer transition-all duration-300 ease-out ${
                        isSelected
                          ? 'bg-slate-950 border-cyan-400/75 shadow-[0_12px_32px_rgba(6,182,212,0.22)] translate-x-1.5 scale-[1.01]'
                          : 'bg-slate-950/70 hover:bg-slate-950/95 border-slate-800/90 hover:border-slate-700 hover:translate-x-1'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                        <div className="flex items-center gap-2">
                          <span
                            className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded border transition-colors duration-300 ${
                              isSelected
                                ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200'
                                : 'bg-slate-900 border-slate-800 text-cyan-400'
                            }`}
                          >
                            {item.phase}
                          </span>
                          <h4 className="text-sm font-black text-white">{item.name}</h4>
                        </div>
                        <span className={`text-[10px] font-mono font-bold px-2.5 py-0.5 rounded-full border ${item.badge}`}>
                          {item.role}
                        </span>
                      </div>

                      <p className="text-xs text-slate-300 leading-relaxed">{item.summary}</p>

                      <div className="mt-2.5 pt-2 border-t border-slate-800/80 flex items-center justify-between text-[10px] font-mono">
                        <span className="text-slate-400">
                          Key Deliverable: <strong className="text-cyan-300">{item.deliverable}</strong>
                        </span>
                        <span className="text-emerald-400 font-bold flex items-center gap-1">
                          <CheckCircle2 className="w-3 h-3" /> Verified
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </Reveal3D>

        {/* ===================================================================
            3. WHY LABTRACK WAS BUILT (STAGGERED 3D TILT CARDS)
           =================================================================== */}
        <Reveal3D delayMs={100}>
          <div className={`p-7 md:p-10 rounded-3xl ${glassSurface} border backdrop-blur-2xl space-y-8 lt-3d-shell`}>
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-slate-800/90 pb-5">
              <div>
                <span className="text-xs font-mono font-bold text-blue-400 uppercase tracking-widest block">
                  SYSTEM PURPOSE &amp; INSTITUTIONAL IMPACT
                </span>
                <h3 className="text-2xl font-black text-white">
                  Why LabTrack Was Built &amp; Why It Is Essential
                </h3>
              </div>
              <span className="text-xs font-mono px-3.5 py-1.5 rounded-xl bg-blue-950/90 border border-blue-500/40 text-blue-300 font-bold flex items-center gap-1.5 shrink-0">
                <Target className="w-3.5 h-3.5 text-blue-400" /> Operational Excellence
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
              {whyBuiltReasons.map((item, idx) => (
                <Reveal3D key={idx} delayMs={idx * 90}>
                  <TiltCard3D
                    maxTilt={7}
                    className={`h-full p-6 rounded-2xl bg-slate-950/85 border border-slate-800 ${item.accent} space-y-3 flex flex-col justify-between shadow-xl`}
                  >
                    <div className="space-y-3.5">
                      <div className="flex items-center justify-between">
                        <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800 shadow-inner">
                          {item.icon}
                        </div>
                        <span className="text-[10px] font-mono font-bold text-slate-300 px-2.5 py-0.5 rounded-md bg-slate-900 border border-slate-800">
                          {item.tag}
                        </span>
                      </div>

                      <h4 className="text-base font-black text-white leading-snug">{item.title}</h4>
                      <p className="text-xs text-slate-300 leading-relaxed">{item.desc}</p>
                    </div>
                  </TiltCard3D>
                </Reveal3D>
              ))}
            </div>
          </div>
        </Reveal3D>

        {/* ===================================================================
            4. END-TO-END 3D SYSTEM ARCHITECTURE & WORKFLOW PIPELINE
           =================================================================== */}
        <Reveal3D delayMs={100}>
          <div
            onMouseEnter={() => setIsPipelinePaused(true)}
            onMouseLeave={() => setIsPipelinePaused(false)}
            className={`p-7 md:p-10 rounded-3xl ${glassSurface} border backdrop-blur-2xl space-y-7 lt-3d-shell`}
          >
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-slate-800/90 pb-5">
              <div>
                <span className="text-xs font-mono font-bold text-cyan-400 uppercase tracking-widest flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-cyan-400" />
                  SYSTEM ARCHITECTURE &amp; LIVE WORKFLOW
                </span>
                <h3 className="text-2xl font-black text-white">
                  How LabTrack Operates End-to-End
                </h3>
              </div>
              <span className="text-xs font-mono px-3.5 py-1.5 rounded-xl bg-slate-950 border border-emerald-500/40 text-emerald-300 font-bold flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                {isPipelinePaused ? 'Inspection Paused' : 'Live Auto-Cycle'}
              </span>
            </div>

            {/* Smooth Animated Progress Track Connecting Steps 01 -> 05 */}
            <div className="relative h-1.5 w-full rounded-full bg-slate-950 border border-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-amber-400 via-cyan-400 to-purple-500 transition-all duration-700 ease-out"
                style={{ width: `${((activeStep + 1) / systemWorkflow.length) * 100}%` }}
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
              {systemWorkflow.map((wf, idx) => {
                const isActive = activeStep === idx;
                return (
                  <TiltCard3D
                    key={wf.step}
                    maxTilt={6}
                    onClick={() => setActiveStep(idx)}
                    className={`p-5 rounded-2xl border cursor-pointer flex flex-col justify-between space-y-3 transition-all duration-500 ${
                      isActive
                        ? `bg-gradient-to-b ${wf.glow} shadow-[0_16px_38px_rgba(6,182,212,0.28)] -translate-y-1.5`
                        : 'bg-slate-950/65 hover:bg-slate-950/90 border-slate-800/90'
                    }`}
                  >
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <span
                          className={`text-xs font-mono font-black px-2 py-0.5 rounded-md border ${
                            isActive ? wf.badge : 'text-slate-500 bg-slate-900 border-slate-800'
                          }`}
                        >
                          {wf.step}
                        </span>
                        <div className="p-2 rounded-xl bg-slate-900 border border-slate-800">
                          {wf.icon}
                        </div>
                      </div>

                      <div>
                        <h4 className="text-sm font-black text-white leading-tight">{wf.title}</h4>
                        <span className="text-[10px] font-mono text-cyan-300 block mt-0.5">
                          {wf.role}
                        </span>
                      </div>

                      <p className="text-[11px] text-slate-300 leading-relaxed">{wf.desc}</p>
                    </div>

                    <span className="text-[9.5px] font-mono px-2 py-1 rounded-lg bg-slate-950/90 border border-slate-800 text-slate-300 block text-center">
                      {wf.tech}
                    </span>
                  </TiltCard3D>
                );
              })}
            </div>

            {/* Smooth Transitioning Active Stage Readout Bar */}
            <div
              key={activeWorkflowItem.step}
              className="lt-swap-3d p-4 rounded-2xl bg-slate-950/90 border border-cyan-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3 font-mono text-xs"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className={`px-2.5 py-1 rounded-lg border font-black shrink-0 ${activeWorkflowItem.badge}`}>
                  STEP {activeWorkflowItem.step}
                </span>
                <p className="text-slate-200 font-sans text-xs sm:text-sm truncate">
                  <strong className="text-white">{activeWorkflowItem.title}:</strong>{' '}
                  {activeWorkflowItem.detail}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveStep((prev) => (prev + 1) % systemWorkflow.length)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-400/40 font-bold shrink-0 cursor-pointer transition"
              >
                <span>Next Stage</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </Reveal3D>

        {/* ===================================================================
            5. THREE CORE VALUE 3D PILLAR CARDS
           =================================================================== */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {[
            {
              title: 'Secure',
              desc: 'Enterprise-grade protection for campus assets, JWT bearer token injection, anti-proxy QR sessions, and strict role-based isolation.',
              icon: <ShieldCheck className="w-6 h-6 text-blue-400" />,
              iconWrap: 'bg-blue-500/15 border-blue-400/30',
              hoverBorder: 'hover:border-blue-400/60',
            },
            {
              title: 'Real-Time',
              desc: 'Live SignalR heartbeat streaming and workstation utilization monitoring across every computer in ComLab 1, ComLab 2, and ComLab 3.',
              icon: <Activity className="w-6 h-6 text-emerald-400" />,
              iconWrap: 'bg-emerald-500/15 border-emerald-400/30',
              hoverBorder: 'hover:border-emerald-400/60',
            },
            {
              title: 'AI-Driven',
              desc: 'FastAPI + pgvector predictive diagnostics empower JRMSU technicians, instructors, and administrators to maintain near-zero downtime.',
              icon: <Cpu className="w-6 h-6 text-amber-400" />,
              iconWrap: 'bg-amber-500/15 border-amber-400/30',
              hoverBorder: 'hover:border-amber-400/60',
            },
          ].map((pillar, idx) => (
            <Reveal3D key={pillar.title} delayMs={idx * 100}>
              <TiltCard3D
                maxTilt={7}
                className={`group h-full p-6 md:p-8 rounded-3xl ${glassSurface} border ${pillar.hoverBorder} backdrop-blur-xl lt-3d-shell`}
              >
                <div
                  className={`w-12 h-12 rounded-2xl border flex items-center justify-center mb-5 group-hover:scale-110 transition-transform duration-300 ${pillar.iconWrap}`}
                >
                  {pillar.icon}
                </div>
                <h3 className="text-xl font-black text-white mb-2">{pillar.title}</h3>
                <p className="text-xs sm:text-sm text-slate-300 font-medium leading-relaxed">
                  {pillar.desc}
                </p>
              </TiltCard3D>
            </Reveal3D>
          ))}
        </div>

        {/* ===================================================================
            6. INSTITUTIONAL FOOTER BANNER
           =================================================================== */}
        <Reveal3D delayMs={80}>
          <div
            className={`p-6 sm:p-7 rounded-3xl border ${glassSurface} backdrop-blur-xl flex flex-col sm:flex-row items-center justify-between gap-4 font-mono text-xs lt-3d-shell`}
          >
            <div className="flex items-center gap-3 text-slate-200">
              <Building2 className="w-5 h-5 text-cyan-400 shrink-0" />
              <span>Jose Rizal Memorial State University — Dapitan Main Campus</span>
            </div>
            <div className="flex items-center gap-2 text-emerald-400 font-bold">
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              <span>Official LabTrack Telemetry &amp; AI Facility Portal</span>
            </div>
          </div>
        </Reveal3D>
      </div>

      {/* CLICK-TO-ZOOM 3D MODAL FOR FULL GANTT CHART PREVIEW */}
      {isImageZoomed && (
        <div
          onClick={() => setIsImageZoomed(false)}
          className="fixed inset-0 z-[9999] bg-slate-950/90 backdrop-blur-md flex items-center justify-center p-4 cursor-zoom-out"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="lt-swap-3d relative max-w-4xl w-full bg-slate-900 border border-cyan-400/40 rounded-3xl p-3 sm:p-4 shadow-[0_25px_70px_rgba(0,0,0,0.85)]"
          >
            <button
              type="button"
              onClick={() => setIsImageZoomed(false)}
              className="absolute top-4 right-4 p-2 rounded-full bg-slate-950/90 hover:bg-rose-600 text-white border border-white/20 transition cursor-pointer"
              aria-label="Close chart preview"
            >
              <X className="w-5 h-5" />
            </button>
            <img
              src="/assets/images/sven.jpg"
              alt="LabTrack Gantt Chart Full Preview"
              className="w-full max-h-[80vh] object-contain rounded-2xl"
            />
          </div>
        </div>
      )}
    </div>
  );
};

export default AboutPage;