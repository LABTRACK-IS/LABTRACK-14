import React, { useState, createContext, useContext, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Link, Outlet, useLocation, useNavigate } from "react-router-dom";
import { Moon, Sun, Menu, X } from "lucide-react";
import { LandingLoadingScreen } from '@/components/LandingLoadingScreen';

const ThemeContext = createContext({ isDarkMode: false, toggleTheme: () => {} });
export const useLandingTheme = () => useContext(ThemeContext);

// ============================================================================
// CUSTOM ANIMATED LABTRACK WORKSTATION + TELEMETRY ICON (Unique IDs per mount)
// ============================================================================
const LabTrackLogoIcon: React.FC<{ idSuffix: string; compact?: boolean; isDarkMode?: boolean }> = ({
  idSuffix,
  compact = false,
  isDarkMode = false,
}) => {
  const sizeClass = compact ? 'w-8 h-8 rounded-lg' : 'w-9 h-9 sm:w-10 sm:h-10 rounded-xl';
  const innerRadius = compact ? 'rounded-[6.5px]' : 'rounded-[10.5px]';

  return (
    <div
      className={`relative ${sizeClass} p-[1.5px] bg-gradient-to-br from-cyan-300 via-blue-500 to-amber-300 lt-logo-3d shrink-0 ${
        isDarkMode
          ? 'shadow-[0_0_18px_rgba(37,99,235,0.85)]'
          : 'shadow-[0_0_16px_rgba(59,130,246,0.7)]'
      }`}
    >
      <div
        className={`relative w-full h-full ${innerRadius} bg-gradient-to-br from-slate-900 via-blue-950 to-slate-950 flex items-center justify-center overflow-hidden`}
      >
        {/* Top Glass Specular Highlight */}
        <div className="absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/25 to-transparent pointer-events-none" />
        {/* Smooth Ambient Light Sweep */}
        <div className="absolute inset-0 pointer-events-none overflow-hidden">
          <div className="w-1/2 h-full bg-gradient-to-r from-transparent via-white/35 to-transparent lt-logo-sheen" />
        </div>

        <svg
          viewBox="0 0 36 36"
          className="w-[82%] h-[82%] relative z-10"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id={`ltBezel-${idSuffix}`} x1="4" y1="6" x2="32" y2="26" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#67e8f9" />
              <stop offset="55%" stopColor="#3b82f6" />
              <stop offset="100%" stopColor="#fbbf24" />
            </linearGradient>
            <linearGradient id={`ltPulse-${idSuffix}`} x1="7" y1="16" x2="29" y2="16" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#38bdf8" />
              <stop offset="55%" stopColor="#34d399" />
              <stop offset="100%" stopColor="#fde047" />
            </linearGradient>
          </defs>

          {/* Anti-Proxy QR Corner Lock Brackets */}
          <path d="M5 9.5V6.5H8" stroke="#67e8f9" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" opacity="0.85" />
          <path d="M31 9.5V6.5H28" stroke="#fbbf24" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" opacity="0.85" />
          <path d="M5 23.5V26.5H8" stroke="#38bdf8" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" opacity="0.85" />
          <path d="M31 23.5V26.5H28" stroke="#34d399" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" opacity="0.85" />

          {/* Laboratory Workstation Monitor Frame */}
          <rect
            x="6.5"
            y="8"
            width="23"
            height="15.5"
            rx="2.8"
            fill="#020617"
            fillOpacity="0.9"
            stroke={`url(#ltBezel-${idSuffix})`}
            strokeWidth="1.6"
          />

          {/* Monitor Stand & Base */}
          <path d="M15.2 23.8V27.4M20.8 23.8V27.4" stroke="#93c5fd" strokeWidth="1.5" strokeLinecap="round" />
          <path d="M11.8 28.2H24.2" stroke="#fbbf24" strokeWidth="1.8" strokeLinecap="round" />

          {/* Faint Base Telemetry Track */}
          <path
            d="M8.8 16H12.6L14.6 11.8L17.4 20.2L20.1 14L22 16H27.2"
            stroke="#1e3a8a"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {/* Live Animated SignalR Telemetry Heartbeat Pulse */}
          <path
            d="M8.8 16H12.6L14.6 11.8L17.4 20.2L20.1 14L22 16H27.2"
            stroke={`url(#ltPulse-${idSuffix})`}
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="lt-logo-pulse-line"
          />

          {/* Active Workstation Status LED */}
          <circle cx="26.5" cy="10.8" r="1.35" fill="#34d399" className="lt-logo-led" />
        </svg>
      </div>
    </div>
  );
};

export const LandingLayout: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const [isDarkMode, setIsDarkMode] = useState(false);
  const [showLandingLoader, setShowLandingLoader] = useState(true);
  const [revealStage, setRevealStage] = useState<'waiting' | 'revealing' | 'ready'>('waiting');
  const [routeChangeCount, setRouteChangeCount] = useState(0);
  const prevPathRef = useRef(location.pathname);

  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [frontPlayer, setFrontPlayer] = useState<'A' | 'B'>('A');
  const [videoSrc, setVideoSrc] = useState<string>("/assets/vedio/vedio.mp4");

  useEffect(() => {
    if (prevPathRef.current !== location.pathname) {
      prevPathRef.current = location.pathname;
      setRouteChangeCount((c) => c + 1);
      setIsMobileMenuOpen(false);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [location.pathname]);

  useEffect(() => {
    if (!isMobileMenuOpen) {
      document.body.style.overflow = '';
      return;
    }
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsMobileMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = '';
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isMobileMenuOpen]);

  const handleRevealStart = useCallback(() => {
    setRevealStage('revealing');
  }, []);

  const handleLoaderComplete = useCallback(() => {
    setShowLandingLoader(false);
    setRevealStage('ready');
  }, []);

  const handleMobileNav = useCallback(
    (path: string) => {
      setIsMobileMenuOpen(false);
      if (location.pathname !== path) {
        navigate(path);
      } else {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    },
    [location.pathname, navigate]
  );

  const videoARef = useRef<HTMLVideoElement | null>(null);
  const videoBRef = useRef<HTMLVideoElement | null>(null);
  const isSwitchingRef = useRef<boolean>(false);

  const toggleTheme = () => setIsDarkMode(!isDarkMode);

  // 1. I-load ang video sa RAM (Blob URL) isang beses lang para 0ms disk lag kapag naglu-loop
  useEffect(() => {
    let objectUrl = "";
    fetch("/assets/vedio/vedio.mp4")
      .then((res) => {
        if (!res.ok) throw new Error("Fallback to direct path");
        return res.blob();
      })
      .then((blob) => {
        objectUrl = URL.createObjectURL(blob);
        setVideoSrc(objectUrl);
      })
      .catch(() => {
        setVideoSrc("/assets/vedio/vedio.mp4");
      });

    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, []);

  // 2. MAGAAN AT ZERO-LAG NA GPU CROSSFADE LOOP (Walang requestAnimationFrame overhead)
  useEffect(() => {
    const vidA = videoARef.current;
    const vidB = videoBRef.current;
    if (!vidA || !vidB) return;

    vidA.muted = true;
    vidB.muted = true;
    vidA.playsInline = true;
    vidB.playsInline = true;

    vidA.currentTime = 0;
    vidA.play().catch(() => {});

    const FADE_TIME = 0.75; // 0.75s overlap bago matapos para walang makikitang cut

    const onTimeUpdateA = () => {
      if (frontPlayer !== 'A' || isSwitchingRef.current || !vidA.duration) return;
      if (vidA.duration - vidA.currentTime <= FADE_TIME) {
        isSwitchingRef.current = true;
        vidB.currentTime = 0;
        vidB.play().catch(() => {});
        setFrontPlayer('B');
        window.setTimeout(() => {
          vidA.pause();
          vidA.currentTime = 0;
          isSwitchingRef.current = false;
        }, FADE_TIME * 1000);
      }
    };

    const onTimeUpdateB = () => {
      if (frontPlayer !== 'B' || isSwitchingRef.current || !vidB.duration) return;
      if (vidB.duration - vidB.currentTime <= FADE_TIME) {
        isSwitchingRef.current = true;
        vidA.currentTime = 0;
        vidA.play().catch(() => {});
        setFrontPlayer('A');
        window.setTimeout(() => {
          vidB.pause();
          vidB.currentTime = 0;
          isSwitchingRef.current = false;
        }, FADE_TIME * 1000);
      }
    };

    vidA.addEventListener('timeupdate', onTimeUpdateA);
    vidB.addEventListener('timeupdate', onTimeUpdateB);

    return () => {
      vidA.removeEventListener('timeupdate', onTimeUpdateA);
      vidB.removeEventListener('timeupdate', onTimeUpdateB);
    };
  }, [frontPlayer, videoSrc]);

  const navLinks = [
    { name: "Home", path: "/" },
    { name: "Laboratories", path: "/laboratories" },
    { name: "Features", path: "/features" },
    { name: "About Us", path: "/about" },
  ];

  return (
    <ThemeContext.Provider value={{ isDarkMode, toggleTheme }}>
      {showLandingLoader && <LandingLoadingScreen onRevealStart={handleRevealStart} onComplete={handleLoaderComplete} />}
      <div className={`min-h-screen flex flex-col font-sans relative transition-colors duration-500 overflow-x-clip lt-landing-${revealStage} ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
        
        {/* HARDWARE-ACCELERATED 3D TRANSITIONS (60FPS, ZERO LAG) */}
        <style>{`
          .scene-3d-viewport {
            perspective: 1400px;
          }

          @keyframes page-3d-smooth {
            0% {
              opacity: 0;
              transform: translate3d(0, 24px, -40px) rotateX(4deg);
            }
            100% {
              opacity: 1;
              transform: translate3d(0, 0, 0) rotateX(0deg);
            }
          }

          .animate-page-3d {
            backface-visibility: hidden;
            will-change: transform, opacity;
            animation: page-3d-smooth 0.45s cubic-bezier(0.22, 1, 0.36, 1) forwards;
          }

          .nav-3d-glass {
            box-shadow:
              0 12px 30px -8px rgba(0, 0, 0, 0.55),
              inset 0 1px 0 rgba(255, 255, 255, 0.16);
          }

          .btn-3d-pop {
            transition: transform 0.25s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.25s ease;
            will-change: transform;
          }

          .btn-3d-pop:hover {
            transform: translate3d(0, -2.5px, 0) scale(1.03);
          }

          .btn-3d-pop:active {
            transform: translate3d(0, 1px, 0) scale(0.97);
          }

          .nav-link-3d {
            transition: transform 0.22s ease, color 0.22s ease;
          }

          .nav-link-3d:hover {
            transform: translate3d(0, -2px, 0);
          }

          /* === LABTRACK ACCURATE ANIMATED LOGO ICON === */
          .lt-logo-3d {
            transition: transform 0.35s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.35s ease;
            will-change: transform;
          }
          .group:hover .lt-logo-3d {
            transform: perspective(500px) rotateY(-12deg) rotateX(8deg) scale(1.08);
            box-shadow: 0 0 24px rgba(56, 189, 248, 0.75), 0 6px 18px rgba(37, 99, 235, 0.6);
          }

          @keyframes ltLogoPulseDraw {
            0% {
              stroke-dashoffset: 38;
              opacity: 0.45;
            }
            45% {
              stroke-dashoffset: 0;
              opacity: 1;
            }
            80% {
              stroke-dashoffset: 0;
              opacity: 1;
            }
            100% {
              stroke-dashoffset: -38;
              opacity: 0.35;
            }
          }
          .lt-logo-pulse-line {
            stroke-dasharray: 38;
            animation: ltLogoPulseDraw 2.4s cubic-bezier(0.4, 0, 0.2, 1) infinite;
          }

          @keyframes ltLogoSheenMove {
            0%, 60% { transform: translate3d(-160%, 0, 0) skewX(-24deg); opacity: 0; }
            75% { opacity: 0.9; }
            100% { transform: translate3d(280%, 0, 0) skewX(-24deg); opacity: 0; }
          }
          .lt-logo-sheen {
            animation: ltLogoSheenMove 4.2s ease-in-out infinite;
            will-change: transform, opacity;
          }

          @keyframes ltLogoLedPulse {
            0%, 100% { opacity: 1; }
            50% { opacity: 0.3; }
          }
          .lt-logo-led {
            animation: ltLogoLedPulse 1.6s ease-in-out infinite;
          }

        /* === LT_CINEMATIC_TRANSITION_START === */
        /* Pure 60fps GPU reveal (no heavy blur/brightness lag, finishes inside loader 1350ms window -> zero snap!) */
        .lt-landing-waiting nav.nav-3d-glass {
          opacity: 0;
          transform: translate3d(0, -14px, 0);
        }
        .lt-landing-revealing nav.nav-3d-glass {
          opacity: 1;
          transform: translate3d(0, 0, 0);
          transition:
            opacity 850ms cubic-bezier(0.22, 1, 0.36, 1) 160ms,
            transform 880ms cubic-bezier(0.22, 1, 0.36, 1) 160ms !important;
          will-change: transform, opacity;
        }

        .lt-landing-waiting .lt-landing-stage {
          opacity: 0;
          transform: translate3d(0, 22px, 0) scale(0.99);
        }
        .lt-landing-revealing .lt-landing-stage {
          opacity: 1;
          transform: translate3d(0, 0, 0) scale(1);
          transition:
            opacity 920ms cubic-bezier(0.22, 1, 0.36, 1) 220ms,
            transform 940ms cubic-bezier(0.22, 1, 0.36, 1) 220ms !important;
          will-change: transform, opacity;
        }

        @keyframes ltTopRevealBeam {
          0% { transform: scaleX(0); opacity: 0.9; }
          65% { transform: scaleX(1); opacity: 0.75; }
          100% { transform: scaleX(1); opacity: 0; }
        }
        .lt-landing-revealing::before {
          content: "";
          position: fixed;
          top: 0;
          left: 0;
          right: 0;
          height: 2.5px;
          z-index: 9998;
          pointer-events: none;
          transform-origin: left center;
          background: linear-gradient(90deg, #2563eb 0%, #38bdf8 50%, #fbbf24 100%);
          box-shadow: 0 0 16px rgba(56, 189, 248, 0.8);
          animation: ltTopRevealBeam 1120ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }

        @keyframes ltLandingRouteGlide {
          0% {
            opacity: 0;
            transform: translate3d(0, 18px, 0) scale(0.992);
          }
          100% {
            opacity: 1;
            transform: translate3d(0, 0, 0) scale(1);
          }
        }
        .animate-page-3d {
          animation: ltLandingRouteGlide 620ms cubic-bezier(0.22, 1, 0.36, 1) both !important;
          will-change: transform, opacity;
        }
        /* === LT_CINEMATIC_TRANSITION_END === */
      `}</style>

        {/* ULTRA HD SEAMLESS DUAL-VIDEO BACKGROUND (PURE GPU, ZERO LAG, ZERO CUT) */}
        <div className="fixed inset-0 z-0 bg-slate-950 overflow-hidden pointer-events-none">
          <video
            ref={videoARef}
            src={videoSrc}
            autoPlay
            muted
            playsInline
            preload="auto"
            className={`absolute inset-0 w-full h-full object-cover object-center transition-opacity duration-700 ease-linear ${
              frontPlayer === 'A' ? 'opacity-100 z-10' : 'opacity-0 z-0'
            }`}
            style={{
              transform: 'translateZ(0)',
              backfaceVisibility: 'hidden',
              willChange: 'opacity',
            }}
          />

          <video
            ref={videoBRef}
            src={videoSrc}
            muted
            playsInline
            preload="auto"
            className={`absolute inset-0 w-full h-full object-cover object-center transition-opacity duration-700 ease-linear ${
              frontPlayer === 'B' ? 'opacity-100 z-10' : 'opacity-0 z-0'
            }`}
            style={{
              transform: 'translateZ(0)',
              backfaceVisibility: 'hidden',
              willChange: 'opacity',
            }}
          />
          
          {/* LIGHT OVERLAY PARA MALINAW ANG HD VIDEO */}
          {isDarkMode ? (
            <div className="absolute inset-0 z-20 bg-gradient-to-t from-[#020617]/70 via-slate-950/20 to-slate-950/55" />
          ) : (
            <div className="absolute inset-0 z-20 bg-gradient-to-t from-slate-950/55 via-transparent to-slate-900/35" />
          )}
        </div>

        {/* 3D GLASS NAVBAR */}
        <nav className={`fixed top-0 left-0 right-0 z-50 px-3 sm:px-6 lg:px-12 py-3 sm:py-4 flex items-center justify-between gap-2 border-b transition-colors duration-500 nav-3d-glass ${isDarkMode ? 'bg-slate-950/80 border-slate-800' : 'bg-slate-950/45 border-white/15'} backdrop-blur-md`}>
          
          <Link to="/" className="flex items-center gap-1.5 sm:gap-2.5 group btn-3d-pop min-w-0 shrink">
            <LabTrackLogoIcon idSuffix="nav" isDarkMode={isDarkMode} />
            <span className="text-sm sm:text-xl font-black tracking-widest uppercase text-white drop-shadow-md truncate">
              LabTrack
            </span>
          </Link>

          <div className={`hidden md:flex items-center gap-6 lg:gap-8 text-xs sm:text-sm font-bold ${isDarkMode ? 'text-slate-300' : 'text-white'}`}>
            {navLinks.map((link) => (
              <Link 
                key={link.name} 
                to={link.path}
                className={`relative group py-1 nav-link-3d drop-shadow-md ${location.pathname === link.path ? 'text-blue-400' : 'hover:text-blue-200'}`}
              >
                {link.name}
                <span className={`absolute -bottom-1 left-0 h-0.5 bg-blue-400 rounded-full transition-all duration-300 origin-left ${location.pathname === link.path ? 'w-full' : 'w-0 group-hover:w-full'}`}></span>
              </Link>
            ))}
          </div>

          {/* NAVIGATION ACTIONS */}
          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={toggleTheme}
              className={`p-1.5 sm:p-2 rounded-full transition-transform duration-300 hover:rotate-180 hover:scale-110 cursor-pointer shrink-0 ${isDarkMode ? 'hover:bg-slate-800 text-amber-400' : 'hover:bg-white/20 text-white'}`}
              title="Toggle Theme"
            >
              {isDarkMode ? <Sun className="w-4 h-4 sm:w-5 sm:h-5" /> : <Moon className="w-4 h-4 sm:w-5 sm:h-5" />}
            </button>
            
            <Link
              to="/register/admin"
              className={`btn-3d-pop whitespace-nowrap text-[10px] sm:text-xs md:text-sm font-bold px-2.5 sm:px-4 py-1.5 sm:py-2 border rounded-xl shrink-0 ${isDarkMode ? 'border-slate-600 text-white hover:bg-slate-800' : 'border-white/40 text-white hover:bg-white/20'}`}
            >
              Sign-up
            </Link>

            <Link
              to="/login/admin"
              className="btn-3d-pop whitespace-nowrap text-[10px] sm:text-xs md:text-sm font-bold text-white bg-amber-600 hover:bg-amber-500 shadow-md px-3 sm:px-5 md:px-6 py-1.5 sm:py-2 rounded-xl shrink-0"
            >
              Login
            </Link>

            <button
              type="button"
              aria-label={isMobileMenuOpen ? "Close menu" : "Open menu"}
              aria-expanded={isMobileMenuOpen}
              onClick={(e) => {
                e.stopPropagation();
                setIsMobileMenuOpen((prev) => !prev);
              }}
              style={{ touchAction: 'manipulation' }}
              className="md:hidden shrink-0 p-2 ml-0.5 text-white hover:bg-white/15 rounded-lg cursor-pointer"
            >
              {isMobileMenuOpen ? (
                <X className="w-5 h-5 sm:w-6 sm:h-6" />
              ) : (
                <Menu className="w-5 h-5 sm:w-6 sm:h-6" />
              )}
            </button>
          </div>
        </nav>

        {/* MOBILE SIDE DRAWER (LabTrack Dark-Blue Glass Theme — Portal above all overlays) */}
        {typeof document !== 'undefined' &&
          createPortal(
            <>
              {isMobileMenuOpen && (
                <div
                  style={{ position: 'fixed', inset: 0, zIndex: 100010 }}
                  className="bg-slate-950/70 backdrop-blur-sm md:hidden transition-opacity"
                  onClick={() => setIsMobileMenuOpen(false)}
                />
              )}

              <aside
                role="dialog"
                aria-modal={isMobileMenuOpen}
                aria-hidden={!isMobileMenuOpen}
                onClick={(e) => e.stopPropagation()}
                style={{
                  position: 'fixed',
                  top: 0,
                  right: 0,
                  height: '100dvh',
                  zIndex: 100020,
                }}
                className={`w-[250px] backdrop-blur-2xl shadow-[0_20px_50px_rgba(2,6,23,0.85)] border-l transform transition-transform duration-300 ease-in-out md:hidden flex flex-col overflow-hidden ${
                  isDarkMode
                    ? 'bg-gradient-to-b from-[#020617]/95 via-slate-950/95 to-[#081633]/95 border-blue-500/25 text-white'
                    : 'bg-gradient-to-b from-slate-950/92 via-[#0b1936]/92 to-slate-950/95 border-cyan-400/20 text-white'
                } ${
                  isMobileMenuOpen
                    ? 'translate-x-0 pointer-events-auto'
                    : 'translate-x-full pointer-events-none'
                }`}
              >
                {/* Top Subtle Glass Edge Accent */}
                <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-cyan-400/50 to-transparent pointer-events-none" />

                <div className="flex items-center justify-between p-4 border-b border-white/10 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleMobileNav('/')}
                    style={{ touchAction: 'manipulation' }}
                    className="flex items-center gap-2 group cursor-pointer"
                  >
                    <LabTrackLogoIcon idSuffix="drawer" compact isDarkMode={isDarkMode} />
                    <span className="text-sm font-black tracking-widest uppercase text-white drop-shadow">
                      LabTrack
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label="Close menu"
                    onClick={() => setIsMobileMenuOpen(false)}
                    style={{ touchAction: 'manipulation' }}
                    className="p-1.5 text-slate-300 hover:text-white hover:bg-white/10 rounded-lg transition cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div
                  className="flex-1 min-h-0 overflow-y-auto overscroll-contain py-4 px-3 flex flex-col gap-1.5"
                  style={{ WebkitOverflowScrolling: 'touch', touchAction: 'pan-y' }}
                >
                  {navLinks.map((link) => {
                    const isActive = location.pathname === link.path;
                    return (
                      <button
                        key={link.name}
                        type="button"
                        onClick={() => handleMobileNav(link.path)}
                        style={{ touchAction: 'manipulation' }}
                        className={`w-full text-left py-2.5 px-3.5 rounded-xl text-xs font-bold tracking-wide transition-all duration-200 cursor-pointer flex items-center justify-between ${
                          isActive
                            ? 'bg-gradient-to-r from-blue-600/35 to-cyan-500/20 text-cyan-300 border border-cyan-400/40 shadow-[0_0_14px_rgba(56,189,248,0.18)]'
                            : 'text-slate-200 hover:bg-white/10 hover:text-white border border-transparent'
                        }`}
                      >
                        <span>{link.name}</span>
                        {isActive && (
                          <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 shadow-[0_0_8px_#22d3ee]" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </aside>
            </>,
            document.body
          )}

        {/* MAIN CONTENT WITH SMOOTH 3D PAGE TRANSITION */}
        <main className="flex-1 relative z-10 pt-[60px] sm:pt-[72px] scene-3d-viewport">
          <div key={location.pathname} className={`w-full h-full lt-landing-stage ${routeChangeCount > 0 ? 'animate-page-3d' : ''}`}>
            <Outlet />
          </div>
        </main>
      </div>
    </ThemeContext.Provider>
  );
};

export default LandingLayout;