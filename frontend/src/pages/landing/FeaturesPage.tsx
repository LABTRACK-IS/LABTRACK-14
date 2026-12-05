import React, { useState, useEffect, useRef } from 'react';
import {
  Zap,
  ShieldCheck,
  Users,
  Activity,
  Cpu,
  CheckCircle2,
  Wrench,
  ArrowRight,
  QrCode,
  Radio,
  Database,
  Lock,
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

export const FeaturesPage: React.FC = () => {
  const { isDarkMode } = useLandingTheme();
  const [activeFeature, setActiveFeature] = useState<number>(0);

  // Real-time smooth telemetry states
  const [cpuUsage, setCpuUsage] = useState<number>(24.2);
  const [memoryUsage, setMemoryUsage] = useState<number>(41.5);
  const [activeNodes, setActiveNodes] = useState<number>(126);
  const [waveTick, setWaveTick] = useState<number>(0);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setWaveTick((prev) => prev + 1);
      setCpuUsage(() => Number((18 + Math.random() * 18).toFixed(1)));
      setMemoryUsage(() => Number((38 + Math.random() * 10).toFixed(1)));
      setActiveNodes((prev) => {
        const delta = Math.random() > 0.5 ? 1 : -1;
        return Math.min(130, Math.max(122, prev + delta));
      });
    }, 1100);

    return () => window.clearInterval(timer);
  }, []);

  // 5 ACCURATE LABTRACK CORE SYSTEM PILLARS
  const featurePillars = [
    {
      id: 'telemetry',
      title: 'Real-Time SignalR Telemetry',
      shortDesc: 'Monitor CPU, RAM, thermal health, and active sessions across ComLab 1, 2 & 3 instantly.',
      detailedDesc:
        'Continuous SignalR telemetry streams live hardware metrics from all 130 workstations across ComLab 1, ComLab 2, and ComLab 3 (VLAN 101–103) to prevent freezing and crashes during coding exams.',
      whyBuilt:
        'Built to eliminate tedious manual checking of individual laboratory computers. It automatically flags system bottlenecks and thermal spikes before students or instructors experience lag.',
      whyGreat:
        'Gives administrators real-time campus-wide visibility, guarantees smooth execution for instructors during practical exams, and ensures uninterrupted workstation performance for students.',
      answerHighlight: 'Live SignalR workstation health metrics eliminate unexpected downtime.',
      icon: <Zap className="w-5 h-5 text-amber-400" />,
      accentColor: 'from-amber-500 to-orange-500',
      activeBorder: 'border-amber-400/70 shadow-[0_14px_35px_rgba(245,158,11,0.22)]',
      dotColor: 'bg-amber-400 shadow-[0_0_12px_rgba(251,191,36,0.95)]',
      statsBadge: `${cpuUsage}% Avg CPU Load`,
      type: 'TELEMETRY_VIEW',
    },
    {
      id: 'qrcode',
      title: 'Anti-Proxy QR Session Check-In',
      shortDesc: 'Scan workstation QR codes with mobile phones for verified 2-second login and 59s heartbeat lock.',
      detailedDesc:
        'Students scan the unique QR code displayed on their assigned workstation. LabTrack verifies identity, checks the active class schedule, unlocks the session, and logs attendance automatically—removing manual logbooks and proxy sign-ins.',
      whyBuilt:
        'Built to eliminate long lab queues, manual attendance errors, and proxy check-ins. It replaces paper sign-in sheets with a 3-step contactless flow (Scan → Verify → Unlock) backed by a 59s heartbeat guard.',
      whyGreat:
        'Cuts student login time to under 2 seconds, saves instructors 10–15 minutes per class period, and provides administrators with tamper-proof session logs and live seat utilization.',
      answerHighlight: '3-Step contactless flow (Scan → Verify → Unlock) with 59s heartbeat guard.',
      icon: <QrCode className="w-5 h-5 text-cyan-400" />,
      accentColor: 'from-cyan-500 to-blue-500',
      activeBorder: 'border-cyan-400/70 shadow-[0_14px_35px_rgba(6,182,212,0.25)]',
      dotColor: 'bg-cyan-400 shadow-[0_0_12px_rgba(34,211,238,0.95)]',
      statsBadge: '< 2s Mobile Login',
      type: 'QRCODE_VIEW',
    },
    {
      id: 'security',
      title: 'Secure Asset & Role Tracking',
      shortDesc: 'Protect hardware inventory, component history, JWT sessions, and institutional audit logs.',
      detailedDesc:
        'Hardware asset tagging, JWT Bearer token interceptors with 401 auto-clearing, and split-schema PostgreSQL audit logs keep all 130 laboratory nodes and user roles strictly protected.',
      whyBuilt:
        'Built to prevent unauthorized swapping or loss of high-value workstation hardware—such as RTX GPUs, NVMe drives, and RAM modules—while enforcing strict role separation across portals.',
      whyGreat:
        'Protects admin, instructor, and student sessions with encrypted authentication while instantly flagging missing or altered workstation specs inside the C# .NET 8 audit ledger.',
      answerHighlight: 'JWT Bearer security + PostgreSQL audit logs safeguard all 130 campus nodes.',
      icon: <ShieldCheck className="w-5 h-5 text-emerald-400" />,
      accentColor: 'from-emerald-500 to-teal-500',
      activeBorder: 'border-emerald-400/70 shadow-[0_14px_35px_rgba(16,185,129,0.24)]',
      dotColor: 'bg-emerald-400 shadow-[0_0_12px_rgba(52,211,153,0.95)]',
      statsBadge: 'AES-256 & JWT Guard',
      type: 'SECURITY_VIEW',
    },
    {
      id: 'scheduling',
      title: 'Conflict-Free Lab Scheduling',
      shortDesc: 'Coordinate ComLab 1, 2 & 3 reservations, class timetables, and seat allocations effortlessly.',
      detailedDesc:
        'Smart timetable validation prevents room reservation overlaps and automates faculty clearances so transitions between BSIS, BSIT, and BSCS laboratory classes stay completely seamless.',
      whyBuilt:
        'Built to eliminate double-booked computer rooms, timetable conflicts, and slow paper clearance approvals across JRMSU Dapitan Main Campus laboratories.',
      whyGreat:
        'Guarantees zero room overlaps, saves administrators hours of manual timetable coordination, and ensures instructors and students always enter a ready, conflict-free lab.',
      answerHighlight: 'Zero schedule overlaps across ComLab 1, ComLab 2, and ComLab 3.',
      icon: <Users className="w-5 h-5 text-blue-400" />,
      accentColor: 'from-blue-500 to-cyan-500',
      activeBorder: 'border-blue-400/70 shadow-[0_14px_35px_rgba(59,130,246,0.25)]',
      dotColor: 'bg-blue-400 shadow-[0_0_12px_rgba(96,165,250,0.95)]',
      statsBadge: 'Zero Conflict Engine',
      type: 'SCHEDULING_VIEW',
    },
    {
      id: 'diagnostics',
      title: 'Predictive AI Diagnostics',
      shortDesc: 'Python FastAPI + pgvector RAG engine detects hardware faults and dispatches repairs fast.',
      detailedDesc:
        'Powered by Python FastAPI and PostgreSQL pgvector (labtrack_schema), LabTrack analyzes telemetry thresholds and repair history to flag overheating or hardware degradation before classes start.',
      whyBuilt:
        'Built to replace slow verbal or paper repair requests. Faulty machines are automatically diagnosed with probable causes and estimated repair budgets for rapid technician dispatch.',
      whyGreat:
        'Dispatches actionable work orders in under 15 minutes, keeps lab uptime near 99.9%, and prevents broken workstations from disrupting hands-on laboratory activities.',
      answerHighlight: 'FastAPI + pgvector AI flags faults early and dispatches technicians in < 15m.',
      icon: <Wrench className="w-5 h-5 text-purple-400" />,
      accentColor: 'from-purple-500 to-indigo-500',
      activeBorder: 'border-purple-400/70 shadow-[0_14px_35px_rgba(168,85,247,0.25)]',
      dotColor: 'bg-purple-400 shadow-[0_0_12px_rgba(192,132,252,0.95)]',
      statsBadge: 'FastAPI + pgvector',
      type: 'DIAGNOSTICS_VIEW',
    },
  ];

  const currentFeature = featurePillars[activeFeature];
  const glassSurface = isDarkMode
    ? 'bg-slate-950/88 border-slate-800/95'
    : 'bg-slate-900/86 border-white/15';

  return (
    <div className="relative z-10 py-14 md:py-22 px-4 sm:px-6 lg:px-12 min-h-screen select-none font-sans text-slate-100">
      {/* 60FPS PURE-GPU 3D TRANSITION & INTERACTIVE ANIMATIONS */}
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
          transform: perspective(1200px) translate3d(0, 30px, -34px) rotateX(5deg) scale(0.975);
          transition:
            opacity 0.78s cubic-bezier(0.22, 1, 0.36, 1),
            transform 0.86s cubic-bezier(0.22, 1, 0.36, 1);
          will-change: opacity, transform;
        }
        .lt-reveal-visible {
          opacity: 1;
          transform: perspective(1200px) translate3d(0, 0, 0) rotateX(0deg) scale(1);
        }

        @keyframes ltFeatureSwap3D {
          0% {
            opacity: 0;
            transform: perspective(1100px) translate3d(0, 14px, -16px) rotateX(2.5deg) scale(0.985);
          }
          100% {
            opacity: 1;
            transform: perspective(1100px) translate3d(0, 0, 0) rotateX(0deg) scale(1);
          }
        }
        .lt-feature-swap {
          animation: ltFeatureSwap3D 0.46s cubic-bezier(0.22, 1, 0.36, 1) both;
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

        @keyframes ltQrLaser {
          0%, 100% { transform: translate3d(0, 4px, 0); opacity: 0.9; }
          50% { transform: translate3d(0, 62px, 0); opacity: 1; }
        }
        .lt-qr-laser {
          animation: ltQrLaser 2.2s ease-in-out infinite;
          will-change: transform;
        }

        .lt-3d-shell {
          box-shadow:
            0 24px 60px -15px rgba(0, 0, 0, 0.72),
            inset 0 1px 0 rgba(255, 255, 255, 0.14);
        }
      `}</style>

      <div className="max-w-7xl mx-auto space-y-14 sm:space-y-16">
        {/* ===================================================================
            1. HEADER SECTION
           =================================================================== */}
        <Reveal3D delayMs={40}>
          <div className="text-center space-y-5 max-w-4xl mx-auto">
            <div className="inline-flex items-center gap-2 px-5 py-2 rounded-full border border-cyan-300/60 bg-slate-950/85 backdrop-blur-md text-cyan-200 text-xs font-mono font-black tracking-[0.2em] uppercase lt-badge-glow">
              <Activity className="w-4 h-4 text-emerald-400 animate-pulse" />
              <span>System Capabilities</span>
            </div>

            <h2 className="text-4xl sm:text-5xl md:text-6xl font-black text-white tracking-tight leading-[1.06] drop-shadow-[0_6px_20px_rgba(0,0,0,0.85)]">
              Why use{' '}
              <span className="text-transparent bg-clip-text bg-gradient-to-r from-cyan-300 via-blue-400 to-amber-300">
                LabTrack?
              </span>
            </h2>

            <p className="text-base sm:text-lg text-slate-100 font-semibold leading-relaxed max-w-3xl mx-auto drop-shadow-[0_2px_12px_rgba(0,0,0,0.95)]">
              Experience unified computer laboratory control combining SignalR telemetry, anti-proxy QR check-in, conflict-free scheduling, and FastAPI predictive AI diagnostics across JRMSU Dapitan Main Campus.
            </p>
          </div>
        </Reveal3D>

        {/* ===================================================================
            2. MODERN 3D SPLIT INTERACTIVE FEATURE SHOWCASE
           =================================================================== */}
        <Reveal3D delayMs={90}>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 items-stretch">
            {/* LEFT (5 COLS): INTERACTIVE 3D FEATURE PILLARS SELECTOR */}
            <div className="lg:col-span-5 flex flex-col justify-between space-y-3">
              {featurePillars.map((pillar, idx) => {
                const isSelected = activeFeature === idx;
                return (
                  <div
                    key={pillar.id}
                    onClick={() => setActiveFeature(idx)}
                    className={`
                      group p-4 rounded-2xl border transition-all duration-300 ease-out cursor-pointer
                      flex flex-col justify-between space-y-2 backdrop-blur-xl relative overflow-hidden
                      ${
                        isSelected
                          ? `bg-slate-950/95 ${pillar.activeBorder} translate-x-1.5 scale-[1.015]`
                          : `${glassSurface} hover:bg-slate-900/90 hover:border-white/25 hover:translate-x-1`
                      }
                    `}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`p-2.5 rounded-xl bg-slate-950 border border-slate-800 shrink-0 transition-transform duration-300 ${
                            isSelected ? 'scale-105 ring-2 ring-cyan-400/40' : 'group-hover:scale-105'
                          }`}
                        >
                          {pillar.icon}
                        </div>
                        <div className="min-w-0">
                          <h3 className="text-sm sm:text-base font-black text-white group-hover:text-cyan-300 transition-colors truncate">
                            {pillar.title}
                          </h3>
                          <span className="text-[10px] font-mono font-bold text-slate-400">
                            {pillar.statsBadge}
                          </span>
                        </div>
                      </div>

                      <div
                        className={`w-2.5 h-2.5 rounded-full shrink-0 transition-all duration-300 ${
                          isSelected ? pillar.dotColor : 'bg-slate-700'
                        }`}
                      />
                    </div>

                    <p className="text-xs text-slate-300 font-medium leading-relaxed">
                      {pillar.shortDesc}
                    </p>

                    <div className="pt-2 border-t border-white/10 flex items-center gap-2 text-[10px] font-mono font-bold text-emerald-400">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-400" />
                      <span className="truncate">{pillar.answerHighlight}</span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* RIGHT (7 COLS): 3D LIVE FEATURE CANVAS PREVIEW */}
            <div className="lg:col-span-7 flex">
              <TiltCard3D
                maxTilt={3.5}
                className={`w-full relative overflow-hidden ${glassSurface} border rounded-3xl p-6 sm:p-8 backdrop-blur-2xl lt-3d-shell flex flex-col justify-between space-y-6`}
              >
                {/* Ambient Internal Feature Glow */}
                <div
                  className={`absolute -top-24 -right-24 w-72 h-72 bg-gradient-to-br ${currentFeature.accentColor} opacity-15 blur-[95px] rounded-full pointer-events-none transition-all duration-500`}
                />

                {/* Smoothly Animated Feature Content Wrapper */}
                <div key={currentFeature.id} className="lt-feature-swap relative z-10 space-y-5 flex-1 flex flex-col justify-between">
                  <div className="space-y-5">
                    {/* Canvas Header */}
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/90 pb-4">
                      <div className="flex items-center gap-3">
                        <div className="p-3 bg-slate-950 rounded-2xl border border-slate-800 shadow-inner">
                          {currentFeature.icon}
                        </div>
                        <div>
                          <span className="text-[10px] font-mono font-bold text-cyan-400 uppercase tracking-widest block">
                            ACTIVE FEATURE PREVIEW • 0{activeFeature + 1} / 0{featurePillars.length}
                          </span>
                          <h3 className="text-xl sm:text-2xl font-black text-white">
                            {currentFeature.title}
                          </h3>
                        </div>
                      </div>

                      <span className="px-3 py-1.5 bg-slate-950 rounded-xl border border-emerald-500/35 text-xs font-mono text-emerald-400 font-bold flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                        Live Node Sync
                      </span>
                    </div>

                    {/* Detailed Description */}
                    <p className="text-xs sm:text-sm text-slate-100 font-semibold leading-relaxed">
                      {currentFeature.detailedDesc}
                    </p>

                    {/* Why Built & Why Advantageous Cards */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 font-mono text-xs">
                      <div className="p-4 rounded-2xl bg-slate-950/85 border border-slate-800 hover:border-blue-500/40 transition-colors space-y-1.5">
                        <span className="text-[10px] font-bold text-cyan-400 uppercase tracking-wider block">
                          WHY IT WAS BUILT
                        </span>
                        <p className="text-slate-300 font-sans text-xs leading-relaxed">
                          {currentFeature.whyBuilt}
                        </p>
                      </div>

                      <div className="p-4 rounded-2xl bg-slate-950/85 border border-slate-800 hover:border-emerald-500/40 transition-colors space-y-1.5">
                        <span className="text-[10px] font-bold text-emerald-400 uppercase tracking-wider block">
                          WHY IT IS ADVANTAGEOUS
                        </span>
                        <p className="text-slate-300 font-sans text-xs leading-relaxed">
                          {currentFeature.whyGreat}
                        </p>
                      </div>
                    </div>

                    {/* DYNAMIC INTERACTIVE WIDGET PER FEATURE */}
                    {currentFeature.type === 'TELEMETRY_VIEW' && (
                      <div className="p-5 rounded-2xl bg-slate-950/95 border border-slate-800 space-y-4 font-mono">
                        <div className="flex justify-between items-center text-xs font-bold text-slate-400">
                          <span className="flex items-center gap-1.5">
                            <Radio className="w-3.5 h-3.5 text-cyan-400 animate-pulse" />
                            ComLab 1–3 Live Telemetry
                          </span>
                          <span className="text-cyan-400 tabular-nums">{activeNodes} / 130 Nodes Online</span>
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                          <div className="p-3 bg-slate-900/90 rounded-xl border border-slate-800 space-y-1.5">
                            <span className="text-[10px] text-slate-400 block uppercase">CPU Load</span>
                            <p className="text-xl font-black text-amber-400 tabular-nums">{cpuUsage}%</p>
                            <div className="w-full bg-slate-950 h-1.5 rounded-full overflow-hidden">
                              <div
                                className="bg-gradient-to-r from-amber-500 to-yellow-300 h-full transition-all duration-700 ease-in-out"
                                style={{ width: `${cpuUsage}%` }}
                              />
                            </div>
                          </div>

                          <div className="p-3 bg-slate-900/90 rounded-xl border border-slate-800 space-y-1.5">
                            <span className="text-[10px] text-slate-400 block uppercase">Memory Allocation</span>
                            <p className="text-xl font-black text-cyan-400 tabular-nums">{memoryUsage}%</p>
                            <div className="w-full bg-slate-950 h-1.5 rounded-full overflow-hidden">
                              <div
                                className="bg-gradient-to-r from-blue-500 to-cyan-300 h-full transition-all duration-700 ease-in-out"
                                style={{ width: `${memoryUsage}%` }}
                              />
                            </div>
                          </div>
                        </div>

                        <div className="h-14 flex items-end justify-between gap-1.5 pt-1">
                          {[...Array(14)].map((_, idx) => {
                            const waveHeight = 50 + Math.sin((waveTick + idx) * 0.5) * 35;
                            return (
                              <div
                                key={idx}
                                className="w-full rounded-t bg-gradient-to-t from-blue-600 via-cyan-400 to-amber-300 transition-all duration-700 ease-in-out"
                                style={{ height: `${Math.min(100, Math.max(15, waveHeight))}%` }}
                              />
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {currentFeature.type === 'QRCODE_VIEW' && (
                      <div className="p-5 rounded-2xl bg-slate-950/95 border border-slate-800 space-y-3 font-mono text-xs">
                        <div className="flex justify-between items-center text-slate-400 border-b border-slate-800 pb-2">
                          <span>QR CHECK-IN &amp; 59S HEARTBEAT PROTOCOL</span>
                          <span className="text-cyan-400 font-bold">SCAN READY</span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                          <div className="p-4 bg-slate-900/90 rounded-xl border border-cyan-500/35 flex flex-col items-center justify-center text-center space-y-2">
                            <div className="relative w-20 h-20 bg-white rounded-xl flex items-center justify-center p-2 shadow-[0_0_24px_rgba(34,211,238,0.3)] overflow-hidden">
                              <QrCode className="w-full h-full text-slate-950" />
                              <div className="absolute inset-x-1 top-0 h-0.5 bg-cyan-400 shadow-[0_0_10px_#22d3ee] lt-qr-laser" />
                            </div>
                            <span className="text-[10px] text-cyan-300 font-bold">
                              ComLab 2 • WS-14 (VLAN 102)
                            </span>
                          </div>
                          <div className="space-y-2">
                            <div className="p-2.5 bg-slate-900/90 rounded-xl border border-slate-800 flex justify-between items-center">
                              <span className="text-slate-300">Mobile Camera Scan</span>
                              <span className="text-emerald-400 font-bold">&lt; 2 Seconds</span>
                            </div>
                            <div className="p-2.5 bg-slate-900/90 rounded-xl border border-slate-800 flex justify-between items-center">
                              <span className="text-slate-300">Heartbeat Guard</span>
                              <span className="text-amber-300 font-bold">59s Auto-Lock</span>
                            </div>
                            <div className="p-2.5 bg-slate-900/90 rounded-xl border border-slate-800 flex justify-between items-center">
                              <span className="text-slate-300">Attendance Logged</span>
                              <span className="text-cyan-400 font-bold">Automatic</span>
                            </div>
                          </div>
                        </div>
                      </div>
                    )}

                    {currentFeature.type === 'SECURITY_VIEW' && (
                      <div className="p-5 rounded-2xl bg-slate-950/95 border border-slate-800 space-y-3 font-mono text-xs">
                        <div className="flex justify-between items-center text-slate-400 border-b border-slate-800 pb-2">
                          <span className="flex items-center gap-1.5">
                            <Lock className="w-3.5 h-3.5 text-emerald-400" />
                            SECURITY &amp; ASSET AUDIT PROTOCOL
                          </span>
                          <span className="text-emerald-400 font-bold">ACTIVE AUDIT</span>
                        </div>
                        <div className="space-y-2">
                          <div className="p-2.5 bg-slate-900/90 rounded-xl border border-slate-800 flex justify-between items-center">
                            <span className="text-slate-300">JWT Bearer Interceptor</span>
                            <span className="text-emerald-400 font-bold">401 Auto-Clear Active</span>
                          </div>
                          <div className="p-2.5 bg-slate-900/90 rounded-xl border border-slate-800 flex justify-between items-center">
                            <span className="text-slate-300">Hardware Anti-Tamper Check</span>
                            <span className="text-cyan-400 font-bold">130 Nodes Verified</span>
                          </div>
                          <div className="p-2.5 bg-slate-900/90 rounded-xl border border-slate-800 flex justify-between items-center">
                            <span className="text-slate-300">Split-Schema Isolation</span>
                            <span className="text-amber-300 font-bold">public + labtrack_schema</span>
                          </div>
                        </div>
                      </div>
                    )}

                    {currentFeature.type === 'SCHEDULING_VIEW' && (
                      <div className="p-5 rounded-2xl bg-slate-950/95 border border-slate-800 space-y-3 font-mono text-xs">
                        <div className="flex justify-between items-center text-slate-400 border-b border-slate-800 pb-2">
                          <span>TIMETABLE RESERVATION ENGINE</span>
                          <span className="text-blue-400 font-bold">ComLab 1–3 Synced</span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[11px]">
                          {[
                            { room: 'ComLab 1 (BSIS 3A)', subject: 'Information Systems', used: 42, cap: 45, bar: 'from-cyan-400 to-blue-500' },
                            { room: 'ComLab 2 (BSIT 2B)', subject: 'Network Security', used: 39, cap: 45, bar: 'from-blue-400 to-indigo-500' },
                            { room: 'ComLab 3 (BSCS 4A)', subject: 'AI & Data Lab', used: 36, cap: 40, bar: 'from-emerald-400 to-teal-500' },
                          ].map((slot) => (
                            <div key={slot.room} className="p-2.5 bg-slate-900/90 rounded-xl border border-slate-800 space-y-1.5">
                              <span className="text-slate-400 text-[10px] block truncate">{slot.room}</span>
                              <p className="text-white font-bold truncate">{slot.subject}</p>
                              <div className="w-full h-1.5 bg-slate-950 rounded-full overflow-hidden">
                                <div
                                  className={`h-full rounded-full bg-gradient-to-r ${slot.bar}`}
                                  style={{ width: `${Math.round((slot.used / slot.cap) * 100)}%` }}
                                />
                              </div>
                              <span className="text-emerald-400 block text-[10px]">
                                {slot.used} / {slot.cap} Seats Active
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {currentFeature.type === 'DIAGNOSTICS_VIEW' && (
                      <div className="p-5 rounded-2xl bg-slate-950/95 border border-slate-800 space-y-3 font-mono text-xs">
                        <div className="flex justify-between items-center text-slate-400 border-b border-slate-800 pb-2">
                          <span className="flex items-center gap-1.5">
                            <Cpu className="w-3.5 h-3.5 text-purple-400" />
                            FASTAPI AI + PGVECTOR DIAGNOSTICS
                          </span>
                          <span className="text-purple-400 font-bold">Auto-Ticketing Active</span>
                        </div>
                        <div className="p-3.5 bg-slate-900/90 rounded-xl border border-purple-500/35 text-purple-300 space-y-2">
                          <div className="flex justify-between items-center">
                            <span className="font-bold">[Diagnostic Scan #4092]</span>
                            <span className="text-[10px] text-emerald-400 font-bold flex items-center gap-1">
                              <Database className="w-3 h-3" /> pgvector 0.8.6
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-300 font-sans leading-relaxed">
                            ComLab 3 RTX workstation thermal profiles are nominal at 42°C average. Vector RAG anomaly check confirms zero hardware faults queued for repair.
                          </p>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Bottom Impact Summary & Interactive Step Switcher */}
                  <div className="space-y-4 pt-1">
                    <div className="p-4 rounded-2xl bg-gradient-to-r from-blue-950/70 via-slate-950/90 to-indigo-950/70 border border-cyan-500/30 space-y-1.5">
                      <span className="text-[10px] font-mono font-bold text-cyan-400 uppercase tracking-widest block">
                        WHY USE LABTRACK? KEY VALUE PROPOSITION
                      </span>
                      <p className="text-xs text-slate-200 font-medium leading-relaxed">
                        LabTrack unifies mobile QR check-ins, live SignalR telemetry, encrypted asset security, conflict-free scheduling, and FastAPI predictive diagnostics into one dashboard—cutting IT maintenance overhead by over{' '}
                        <strong className="text-emerald-400 font-bold">75%</strong> across JRMSU Dapitan Main Campus laboratories.
                      </p>
                    </div>

                    <div className="pt-2 border-t border-slate-800/90 flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                      <span className="text-emerald-400 font-bold flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5" /> JRMSU LabTrack • 100% Operational
                      </span>
                      <button
                        type="button"
                        onClick={() => setActiveFeature((prev) => (prev + 1) % featurePillars.length)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-400/40 font-bold cursor-pointer transition"
                      >
                        <span>Next Capability</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </TiltCard3D>
            </div>
          </div>
        </Reveal3D>

        {/* ===================================================================
            3. BOTTOM 3D METRICS STRIP
           =================================================================== */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 font-mono">
          {[
            { label: 'Campus Fleet', value: '130', suffix: 'Nodes (3 Labs)', color: 'text-cyan-300', border: 'hover:border-cyan-400/60' },
            { label: 'Cluster Uptime', value: '99.98%', suffix: 'Live SLA', color: 'text-emerald-300', border: 'hover:border-emerald-400/60' },
            { label: 'Auth Security', value: 'AES-256', suffix: 'JWT + QR', color: 'text-blue-300', border: 'hover:border-blue-400/60' },
            { label: 'AI Dispatch', value: '< 15m', suffix: 'FastAPI RAG', color: 'text-purple-300', border: 'hover:border-purple-400/60' },
          ].map((stat, idx) => (
            <Reveal3D key={stat.label} delayMs={idx * 80}>
              <TiltCard3D
                maxTilt={7}
                className={`p-5 rounded-2xl ${glassSurface} border ${stat.border} text-center space-y-1 lt-3d-shell`}
              >
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block">
                  {stat.label}
                </span>
                <p className={`text-2xl font-black ${stat.color}`}>{stat.value}</p>
                <span className="text-[10px] text-slate-400 block font-sans">{stat.suffix}</span>
              </TiltCard3D>
            </Reveal3D>
          ))}
        </div>
      </div>
    </div>
  );
};

export default FeaturesPage;