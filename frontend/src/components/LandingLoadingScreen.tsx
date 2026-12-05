import React, { useEffect, useRef, useState } from 'react';
import {
  Cpu,
  Database,
  QrCode,
  Radio,
  ShieldCheck,
  Sparkles,
  Timer,
} from 'lucide-react';

interface LandingLoadingScreenProps {
  onComplete: () => void;
  onRevealStart?: () => void;
}

const HERO_BG_SRC = '/assets/images/sven%20gawapo.jpg';
const TOTAL_LOAD_DURATION_MS = 6400; // Calm, unhurried cinematic loading (~6.4s)

const LOADING_STAGES = [
  { min: 0, text: 'Booting JRMSU LabTrack 3D Telemetry Core...' },
  { min: 22, text: 'Connecting to LabTrack .NET 8 API Gateway & PostgreSQL...' },
  { min: 48, text: 'Establishing Real-Time SignalR Workstation Heartbeat...' },
  { min: 72, text: 'Initializing Predictive AI Diagnostics & pgvector Engine...' },
  { min: 90, text: 'Verifying Anti-Proxy QR Security & Campus Lab Nodes...' },
  { min: 100, text: 'All Systems Verified \u2014 Entering JRMSU LabTrack Portal...' },
];

const SYSTEM_TIPS = [
  'Scan any workstation QR code to begin an anti-proxy verified computer laboratory session.',
  'Real-time SignalR telemetry tracks active lab PCs and flags hardware anomalies automatically.',
  'LabTrack Predictive AI analyzes repair logs and diagnostics to prevent workstation downtime.',
  'Instructors can verify live room availability and reserve campus computer labs without conflicts.',
];

const SUBSYSTEMS = [
  { id: 'api', label: 'API GATEWAY', threshold: 20, Icon: Radio },
  { id: 'db', label: 'POSTGRESQL', threshold: 45, Icon: Database },
  { id: 'ai', label: 'AI ENGINE', threshold: 70, Icon: Cpu },
  { id: 'qr', label: 'QR SECURITY', threshold: 90, Icon: QrCode },
] as const;

const SPARKS = [
  { left: '6%', size: 3, delay: '0s', duration: '7.8s', color: 'rgba(56,189,248,0.92)' },
  { left: '16%', size: 2.5, delay: '1.4s', duration: '8.4s', color: 'rgba(251,191,36,0.92)' },
  { left: '28%', size: 3.5, delay: '0.6s', duration: '7.5s', color: 'rgba(34,211,238,0.88)' },
  { left: '41%', size: 2.5, delay: '2.1s', duration: '8.8s', color: 'rgba(167,139,250,0.88)' },
  { left: '56%', size: 3.5, delay: '1.0s', duration: '7.9s', color: 'rgba(56,189,248,0.92)' },
  { left: '70%', size: 3, delay: '0.3s', duration: '8.2s', color: 'rgba(250,204,21,0.92)' },
  { left: '83%', size: 3, delay: '1.7s', duration: '7.6s', color: 'rgba(96,165,250,0.92)' },
  { left: '93%', size: 2.5, delay: '0.8s', duration: '8.5s', color: 'rgba(192,132,252,0.88)' },
];

export const LandingLoadingScreen: React.FC<LandingLoadingScreenProps> = ({
  onComplete,
  onRevealStart,
}) => {
  const [stageIdx, setStageIdx] = useState(0);
  const [milestonePct, setMilestonePct] = useState(0);
  const [countdownSec, setCountdownSec] = useState(Math.ceil(TOTAL_LOAD_DURATION_MS / 1000));
  const [tipIndex, setTipIndex] = useState(0);
  const [isReady, setIsReady] = useState(false);
  const [isExiting, setIsExiting] = useState(false);

  const bgTiltRef = useRef<HTMLDivElement | null>(null);
  const barFillRef = useRef<HTMLDivElement | null>(null);
  const barFlareRef = useRef<HTMLDivElement | null>(null);
  const percentTextRef = useRef<HTMLSpanElement | null>(null);

  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;
  const onRevealStartRef = useRef(onRevealStart);
  onRevealStartRef.current = onRevealStart;
  const completedRef = useRef(false);

  const clearInstantSplash = () => {
    document.documentElement.classList.remove('lt-has-instant-splash');
    const el = document.getElementById('lt-instant-splash');
    if (el) el.remove();
  };

  useEffect(() => {
    const fallback = window.setTimeout(clearInstantSplash, 140);
    return () => {
      window.clearTimeout(fallback);
      clearInstantSplash();
    };
  }, []);

  useEffect(() => {
    const tipTimer = window.setInterval(() => {
      setTipIndex((prev) => (prev + 1) % SYSTEM_TIPS.length);
    }, 2800);
    return () => window.clearInterval(tipTimer);
  }, []);

  // Subtle living 3D cursor drift on the background (top-anchored so logo stays untouched)
  useEffect(() => {
    const el = bgTiltRef.current;
    if (!el) return;

    let targetRx = 0;
    let targetRy = 0;
    let curRx = 0;
    let curRy = 0;
    let tiltRaf = 0;

    const handleMove = (e: MouseEvent) => {
      const nx = e.clientX / window.innerWidth - 0.5;
      const ny = e.clientY / window.innerHeight - 0.5;
      targetRy = nx * 1.6;
      targetRx = -ny * 1.1;
    };

    const handleLeave = () => {
      targetRx = 0;
      targetRy = 0;
    };

    const loop = () => {
      curRx += (targetRx - curRx) * 0.055;
      curRy += (targetRy - curRy) * 0.055;
      el.style.transform = `perspective(1600px) rotateX(${curRx.toFixed(3)}deg) rotateY(${curRy.toFixed(3)}deg)`;
      tiltRaf = window.requestAnimationFrame(loop);
    };

    window.addEventListener('mousemove', handleMove, { passive: true });
    window.addEventListener('mouseleave', handleLeave, { passive: true });
    tiltRaf = window.requestAnimationFrame(loop);

    return () => {
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseleave', handleLeave);
      window.cancelAnimationFrame(tiltRaf);
    };
  }, []);

  // Silky 60fps progress curve + synced zero-snap exit handoff
  useEffect(() => {
    let rafId = 0;
    let initRaf1 = 0;
    let initRaf2 = 0;
    let exitTimerA: number | null = null;
    let exitTimerB: number | null = null;
    let reached100 = false;
    let lastStage = 0;
    let lastMilestone = 0;
    let lastSec = Math.ceil(TOTAL_LOAD_DURATION_MS / 1000);
    let startTime = 0;

    const finishSafely = () => {
      if (completedRef.current) return;
      completedRef.current = true;
      clearInstantSplash();
      onCompleteRef.current();
    };

    const triggerExit = () => {
      if (reached100) return;
      reached100 = true;

      if (barFillRef.current) {
        barFillRef.current.style.transform = 'scaleX(1)';
      }
      if (barFlareRef.current) {
        barFlareRef.current.style.left = '100%';
        barFlareRef.current.style.opacity = '0';
      }
      if (percentTextRef.current) {
        percentTextRef.current.textContent = '100%';
      }

      setStageIdx(LOADING_STAGES.length - 1);
      setMilestonePct(100);
      setCountdownSec(0);
      setIsReady(true);

      // Hold 100% briefly, then trigger choreographed dissolve + synced landing reveal
      exitTimerA = window.setTimeout(() => {
        setIsExiting(true);
        onRevealStartRef.current?.();
        // Wait 1350ms so BOTH loader fade (1200ms) and LandingLayout reveal (1150ms) finish 100% before unmount
        exitTimerB = window.setTimeout(() => {
          finishSafely();
        }, 1350);
      }, 280);
    };

    const tick = (now: number) => {
      const elapsed = Math.max(0, now - startTime);
      const t = Math.min(1, elapsed / TOTAL_LOAD_DURATION_MS);
      const remainingMs = Math.max(0, TOTAL_LOAD_DURATION_MS - elapsed);

      const sine = 0.5 - 0.5 * Math.cos(Math.PI * t);
      const smoothOut = 1 - Math.pow(1 - t, 2.05);
      const ratio = Math.min(1, sine * 0.56 + smoothOut * 0.44);
      const pct = ratio * 100;
      const whole = Math.floor(pct);

      if (barFillRef.current) {
        barFillRef.current.style.transform = `scaleX(${ratio.toFixed(4)})`;
      }
      if (barFlareRef.current) {
        barFlareRef.current.style.left = `${pct.toFixed(2)}%`;
        barFlareRef.current.style.opacity = pct > 1.2 && pct < 99.5 ? '1' : '0';
      }
      if (percentTextRef.current) {
        percentTextRef.current.textContent = `${whole}%`;
      }

      let nextStage = 0;
      for (let i = LOADING_STAGES.length - 1; i >= 0; i--) {
        if (whole >= LOADING_STAGES[i].min) {
          nextStage = i;
          break;
        }
      }
      if (nextStage !== lastStage) {
        lastStage = nextStage;
        setStageIdx(nextStage);
      }

      const nextMilestone =
        whole >= 90 ? 90 : whole >= 70 ? 70 : whole >= 45 ? 45 : whole >= 20 ? 20 : 0;
      if (nextMilestone !== lastMilestone) {
        lastMilestone = nextMilestone;
        setMilestonePct(nextMilestone);
      }

      const nextSec = Math.ceil(remainingMs / 1000);
      if (nextSec !== lastSec) {
        lastSec = nextSec;
        setCountdownSec(nextSec);
      }

      if (t < 1) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        triggerExit();
      }
    };

    initRaf1 = window.requestAnimationFrame(() => {
      initRaf2 = window.requestAnimationFrame((ts) => {
        startTime = ts;
        rafId = window.requestAnimationFrame(tick);
      });
    });

    const failsafeTimer = window.setTimeout(() => {
      triggerExit();
    }, TOTAL_LOAD_DURATION_MS + 1800);

    return () => {
      window.cancelAnimationFrame(initRaf1);
      window.cancelAnimationFrame(initRaf2);
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(failsafeTimer);
      if (exitTimerA !== null) window.clearTimeout(exitTimerA);
      if (exitTimerB !== null) window.clearTimeout(exitTimerB);
    };
  }, []);

  const currentStage = LOADING_STAGES[stageIdx]?.text || LOADING_STAGES[0].text;

  return (
    <div
      className={`fixed inset-0 z-[9999] overflow-hidden select-none bg-[#030712] lt-ml-root ${
        isExiting ? 'lt-ml-exiting pointer-events-none' : ''
      }`}
      aria-label="Loading JRMSU LabTrack"
    >
      <style>{`
        /* Choreographed 60fps pure-GPU cross-dissolve into the landing page */
        .lt-ml-root {
          opacity: 1;
          transform: translate3d(0, 0, 0) scale(1);
          transition:
            opacity 1.2s cubic-bezier(0.25, 0.1, 0.25, 1),
            transform 1.2s cubic-bezier(0.22, 1, 0.36, 1);
          will-change: opacity, transform;
        }
        .lt-ml-exiting {
          opacity: 0;
          transform: translate3d(0, 0, 0) scale(1.032);
        }

        /* HUD & Dock smoothly glide away first so the artwork melts cleanly into the landing page */
        .lt-ml-top-hud {
          transition:
            opacity 0.55s cubic-bezier(0.22, 1, 0.36, 1),
            transform 0.55s cubic-bezier(0.22, 1, 0.36, 1);
          will-change: opacity, transform;
        }
        .lt-ml-exiting .lt-ml-top-hud {
          opacity: 0;
          transform: translate3d(0, -14px, 0);
        }

        .lt-ml-bottom-dock {
          transition:
            opacity 0.58s cubic-bezier(0.22, 1, 0.36, 1),
            transform 0.58s cubic-bezier(0.22, 1, 0.36, 1);
          will-change: opacity, transform;
        }
        .lt-ml-exiting .lt-ml-bottom-dock {
          opacity: 0;
          transform: translate3d(0, 22px, 0);
        }

        /* Top-anchored gentle living breath — pure GPU transform (zero filter lag during exit) */
        .lt-ml-living-img {
          transform-origin: 50% 0%;
          animation: ltMlLivingBreath 9.5s ease-in-out infinite;
          will-change: transform;
        }

        .lt-ml-aura-a {
          animation: ltMlAuraDriftA 8.5s ease-in-out infinite;
          will-change: transform, opacity;
        }

        .lt-ml-aura-b {
          animation: ltMlAuraDriftB 10.5s ease-in-out infinite;
          will-change: transform, opacity;
        }

        .lt-ml-sheen-primary {
          animation: ltMlSheenSweep 6.4s cubic-bezier(0.4, 0, 0.2, 1) infinite;
          will-change: transform, opacity;
        }

        .lt-ml-sheen-soft {
          animation: ltMlSheenSweep 9.2s cubic-bezier(0.4, 0, 0.2, 1) 2.6s infinite;
          will-change: transform, opacity;
        }

        .lt-ml-spark {
          animation-name: ltMlSparkFloat;
          animation-timing-function: linear;
          animation-iteration-count: infinite;
          will-change: transform, opacity;
        }

        .lt-ml-bar-flow {
          background-image: linear-gradient(
            110deg,
            rgba(255, 255, 255, 0) 0%,
            rgba(255, 255, 255, 0.42) 46%,
            rgba(255, 255, 255, 0.92) 50%,
            rgba(255, 255, 255, 0.42) 54%,
            rgba(255, 255, 255, 0) 100%
          );
          animation: ltMlBarShimmer 1.65s linear infinite;
          will-change: transform;
        }

        .lt-ml-bar-stripes {
          background-image: repeating-linear-gradient(
            -55deg,
            rgba(255, 255, 255, 0.2) 0px,
            rgba(255, 255, 255, 0.2) 10px,
            transparent 10px,
            transparent 22px
          );
          background-size: 32px 32px;
          animation: ltMlStripeMove 1.05s linear infinite;
        }

        .lt-ml-chamfer {
          clip-path: polygon(
            11px 0%,
            calc(100% - 11px) 0%,
            100% 50%,
            calc(100% - 11px) 100%,
            11px 100%,
            0% 50%
          );
        }

        @keyframes ltMlLivingBreath {
          0%, 100% { transform: translate3d(0, 0, 0) scale(1); }
          50% { transform: translate3d(0, 2px, 0) scale(1.024); }
        }

        @keyframes ltMlAuraDriftA {
          0%, 100% { transform: translate3d(-4%, -2%, 0) scale(1); opacity: 0.28; }
          50% { transform: translate3d(6%, 4%, 0) scale(1.16); opacity: 0.5; }
        }

        @keyframes ltMlAuraDriftB {
          0%, 100% { transform: translate3d(4%, 3%, 0) scale(1.06); opacity: 0.24; }
          50% { transform: translate3d(-5%, -3%, 0) scale(0.96); opacity: 0.44; }
        }

        @keyframes ltMlSheenSweep {
          0% { transform: translate3d(-135%, 0, 0) skewX(-22deg); opacity: 0; }
          25% { opacity: 0.26; }
          60% { opacity: 0.1; }
          100% { transform: translate3d(235%, 0, 0) skewX(-22deg); opacity: 0; }
        }

        @keyframes ltMlSparkFloat {
          0% { transform: translate3d(0, 0, 0) scale(0.65); opacity: 0; }
          15% { opacity: 0.9; }
          85% { opacity: 0.65; }
          100% { transform: translate3d(16px, -105vh, 0) scale(1.12); opacity: 0; }
        }

        @keyframes ltMlBarShimmer {
          0% { transform: translate3d(-100%, 0, 0); }
          100% { transform: translate3d(300%, 0, 0); }
        }

        @keyframes ltMlStripeMove {
          0% { background-position: 0 0; }
          100% { background-position: 32px 0; }
        }
      `}</style>

      {/* 1. LIVING FULL-SCREEN 3D HERO BACKGROUND */}
      <div
        ref={bgTiltRef}
        className="absolute inset-0 overflow-hidden"
        style={{ willChange: 'transform', transformOrigin: '50% 0%' }}
      >
        <img
          src={HERO_BG_SRC}
          alt="LabTrack AI Lab Engine"
          draggable={false}
          decoding="sync"
          onLoad={clearInstantSplash}
          className="w-full h-full object-cover object-top lt-ml-living-img"
        />

        <div
          className="absolute -left-24 top-[14%] w-[42vw] h-[42vw] max-w-[540px] max-h-[540px] rounded-full pointer-events-none mix-blend-screen lt-ml-aura-a"
          style={{
            background:
              'radial-gradient(circle, rgba(56,189,248,0.45) 0%, rgba(59,130,246,0.16) 45%, transparent 72%)',
          }}
        />
        <div
          className="absolute -right-24 top-[22%] w-[44vw] h-[44vw] max-w-[560px] max-h-[560px] rounded-full pointer-events-none mix-blend-screen lt-ml-aura-b"
          style={{
            background:
              'radial-gradient(circle, rgba(168,85,247,0.42) 0%, rgba(34,211,238,0.16) 48%, transparent 72%)',
          }}
        />

        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              'radial-gradient(ellipse at 50% 42%, rgba(2,6,23,0) 54%, rgba(2,6,23,0.4) 100%)',
          }}
        />

        <div className="absolute inset-0 overflow-hidden pointer-events-none">
          <div
            className="w-1/3 h-full lt-ml-sheen-primary"
            style={{
              background:
                'linear-gradient(90deg, transparent 0%, rgba(125,211,252,0.24) 50%, rgba(251,191,36,0.16) 58%, transparent 100%)',
            }}
          />
          <div
            className="absolute inset-y-0 left-0 w-1/4 lt-ml-sheen-soft"
            style={{
              background:
                'linear-gradient(90deg, transparent 0%, rgba(192,132,252,0.2) 50%, transparent 100%)',
            }}
          />
        </div>
      </div>

      {/* 2. FLOATING LUMINOUS SPARKS */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none z-10">
        {SPARKS.map((p, idx) => (
          <span
            key={idx}
            className="absolute rounded-full lt-ml-spark"
            style={{
              left: p.left,
              bottom: '-14px',
              width: `${p.size}px`,
              height: `${p.size}px`,
              backgroundColor: p.color,
              boxShadow: `0 0 10px ${p.color}, 0 0 22px ${p.color}`,
              animationDelay: p.delay,
              animationDuration: p.duration,
            }}
          />
        ))}
      </div>

      {/* 3. CORNER-ONLY TOP HUD */}
      <div className="relative z-20 flex items-center justify-between px-4 sm:px-7 pt-3 sm:pt-4 pointer-events-none lt-ml-top-hud">
        <div className="flex items-center gap-2 px-3 py-1 rounded-full bg-slate-950/75 border border-cyan-400/45 shadow-[0_4px_16px_rgba(0,0,0,0.4)]">
          <span className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />
          <span className="text-[10px] sm:text-xs font-mono font-bold tracking-[0.16em] text-cyan-100 uppercase">
            JRMSU {'\u2022'} LABTRACK v2.5.0
          </span>
        </div>

        <div className="flex items-center gap-2">
          <div className="hidden md:flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-950/75 border border-blue-400/40 shadow-[0_4px_16px_rgba(0,0,0,0.4)]">
            <ShieldCheck className="w-3.5 h-3.5 text-cyan-300" />
            <span className="text-[10px] font-mono font-semibold tracking-[0.14em] text-blue-100 uppercase">
              PREDICTIVE AI
            </span>
          </div>

          <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-950/80 border border-amber-400/60 shadow-[0_4px_16px_rgba(0,0,0,0.4)]">
            <Timer className="w-3.5 h-3.5 text-amber-300" />
            <span className="text-[10px] sm:text-xs font-mono font-bold tracking-[0.14em] text-amber-200 uppercase tabular-nums">
              {isReady ? 'READY' : `0${countdownSec}s`}
            </span>
          </div>
        </div>
      </div>

      {/* 4. BOTTOM ML-STYLE 3D LOADING DOCK */}
      <div className="absolute inset-x-0 bottom-0 z-20 px-5 sm:px-10 md:px-16 pb-5 sm:pb-6 pt-12 bg-gradient-to-t from-[#020617]/95 via-[#020617]/75 to-transparent lt-ml-bottom-dock">
        <div className="max-w-5xl mx-auto">
          <div className="flex flex-wrap items-end justify-between gap-3 mb-2">
            <div className="flex flex-col gap-1.5 min-w-0">
              <div className="hidden sm:flex items-center gap-2">
                {SUBSYSTEMS.map(({ id, label, threshold, Icon }) => {
                  const active = milestonePct >= threshold;
                  return (
                    <span
                      key={id}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-[10px] font-mono font-bold tracking-wider uppercase border transition-colors duration-300 ${
                        active
                          ? 'bg-cyan-500/20 border-cyan-300/60 text-cyan-100'
                          : 'bg-slate-900/70 border-slate-700/70 text-slate-400'
                      }`}
                    >
                      <Icon className={`w-3 h-3 ${active ? 'text-amber-300' : 'text-slate-500'}`} />
                      {label}
                    </span>
                  );
                })}
              </div>

              <div className="flex items-center gap-2 min-w-0">
                <Sparkles className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-amber-300 shrink-0" />
                <span className="text-xs sm:text-sm font-semibold tracking-wide text-white truncate">
                  {currentStage}
                </span>
              </div>
            </div>

            <div className="flex items-baseline gap-2 shrink-0">
              <span className="text-[10px] sm:text-xs font-mono font-bold tracking-[0.2em] uppercase text-cyan-200/90">
                {isReady ? 'LAUNCHING' : 'LOADING'}
              </span>
              <span
                ref={percentTextRef}
                className="text-xl sm:text-3xl font-mono font-black tabular-nums text-transparent bg-clip-text bg-gradient-to-b from-white via-cyan-200 to-amber-300"
              >
                0%
              </span>
            </div>
          </div>

          <div className="relative">
            <div className="relative p-[2.5px] lt-ml-chamfer bg-gradient-to-r from-cyan-400 via-amber-300 to-indigo-500 shadow-[0_0_24px_rgba(56,189,248,0.45),0_8px_22px_rgba(0,0,0,0.85)]">
              <div className="relative h-3.5 sm:h-4 w-full lt-ml-chamfer bg-slate-950/95 overflow-hidden">
                <div
                  className="absolute inset-0 opacity-20 pointer-events-none z-10"
                  style={{
                    backgroundImage:
                      'repeating-linear-gradient(90deg, transparent, transparent 28px, rgba(255,255,255,0.55) 28px, rgba(255,255,255,0.55) 30px)',
                  }}
                />
                <div className="absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/20 to-transparent pointer-events-none z-20" />

                <div
                  ref={barFillRef}
                  className="relative h-full w-full origin-left bg-gradient-to-r from-blue-600 via-cyan-400 to-amber-300"
                  style={{
                    transform: 'scaleX(0)',
                    willChange: 'transform',
                    boxShadow: '0 0 18px rgba(34,211,238,0.9), 0 0 30px rgba(251,191,36,0.6)',
                  }}
                >
                  <div className="absolute inset-0 lt-ml-bar-stripes opacity-75" />
                  <div className="absolute inset-0 overflow-hidden">
                    <div className="w-1/3 h-full lt-ml-bar-flow" />
                  </div>
                </div>
              </div>
            </div>

            <div
              ref={barFlareRef}
              className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 pointer-events-none z-30 transition-opacity duration-200"
              style={{ left: '0%', opacity: 0, willChange: 'left, opacity' }}
            >
              <div
                className="w-3.5 h-3.5 sm:w-4 sm:h-4 rotate-45 bg-white border border-amber-200"
                style={{
                  boxShadow: '0 0 10px #ffffff, 0 0 20px #38bdf8, 0 0 34px #fbbf24',
                }}
              />
            </div>
          </div>

          <div className="mt-3 flex flex-col sm:flex-row items-center justify-between gap-2 text-center sm:text-left">
            <p className="text-[11px] sm:text-xs text-slate-100 font-medium tracking-wide">
              <span className="inline-block mr-2 px-2 py-0.5 rounded bg-gradient-to-r from-amber-500/30 to-cyan-500/25 border border-amber-300/60 text-amber-200 font-mono font-bold tracking-wider uppercase text-[10px]">
                TIP
              </span>
              {SYSTEM_TIPS[tipIndex]}
            </p>
            <span className="text-[10px] font-mono text-cyan-200/90 tracking-[0.18em] uppercase shrink-0">
              {isReady ? 'SYSTEM READY' : 'JRMSU DAPITAN MAIN'}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};

export default LandingLoadingScreen;
