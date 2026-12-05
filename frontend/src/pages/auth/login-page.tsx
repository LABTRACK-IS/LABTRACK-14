import '@/components/SkeletonLoader3D';
import React, { useState, useRef, useEffect, useCallback } from 'react';
import { useNavigate, useParams, useLocation, Link } from "react-router-dom";
import {
  Lock,
  Eye,
  EyeOff,
  User,
  Key,
  ShieldCheck,
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Loader2,
} from "lucide-react";
import { AuthLayout, AuthRole } from '@/layouts/AuthLayout';
import apiClient from "@/lib/api-client";

type CardMotion = 'idle' | 'out-left' | 'in-right' | 'out-right' | 'in-left';
type CoreMode = 'idle' | 'email' | 'password-shield' | 'password-open' | 'loading' | 'error' | 'verified';

const RETURNING_ROLE_KEY_PREFIX = 'labtrack_returning_portal_';
const AUTH_ORIGIN_KEY = 'labtrack_auth_last_origin_v3';

const resolveLoginHeader = (
  roleStr: string,
  portalLabel: string,
  search: string,
  state: unknown
): { title: string; subtitle: string } => {
  try {
    const params = new URLSearchParams(search);
    const stateObj = (state && typeof state === 'object' ? state : null) as Record<string, unknown> | null;
    const isExplicitLogout =
      params.get('loggedOut') === 'true' ||
      params.get('loggedOut') === '1' ||
      params.get('logout') === 'true' ||
      params.get('logout') === '1' ||
      Boolean(stateObj?.loggedOut) ||
      sessionStorage.getItem('labtrack_just_logged_out') === 'true';

    if (isExplicitLogout) {
      sessionStorage.removeItem('labtrack_just_logged_out');
      return {
        title: 'Welcome Back',
        subtitle: `Sign in again to your ${portalLabel} portal`,
      };
    }

    const origin = sessionStorage.getItem(AUTH_ORIGIN_KEY);
    if (origin === `${roleStr}:register_done`) {
      return {
        title: 'Welcome',
        subtitle: `Your ${portalLabel} account is ready — sign in below`,
      };
    }

    if (origin === `${roleStr}:forgot_done` || origin === `${roleStr}:forgot`) {
      return {
        title: 'Welcome Back',
        subtitle: `Sign in to your ${portalLabel} portal`,
      };
    }

    if (localStorage.getItem(`${RETURNING_ROLE_KEY_PREFIX}${roleStr}`) === 'true') {
      return {
        title: 'Welcome Back',
        subtitle: `Sign in to your ${portalLabel} portal`,
      };
    }
  } catch {}

  return {
    title: 'Welcome',
    subtitle: `Sign in to your ${portalLabel} portal`,
  };
};

// ============================================================================
// REALISTIC 3D ISOMETRIC BIOMETRIC WORKSTATION CORE (REACTS TO LIVE INPUT STATE)
// ============================================================================
const Realistic3DSecurityCore: React.FC<{ mode: CoreMode }> = ({ mode }) => {
  const isError = mode === 'error';
  const isVerified = mode === 'verified';
  const isShield = mode === 'password-shield';
  const isLoading = mode === 'loading';
  const isEmail = mode === 'email';

  const accent = isVerified
    ? '#10b981'
    : isError
      ? '#f43f5e'
      : isShield
        ? '#818cf8'
        : isLoading
          ? '#38bdf8'
          : '#2563eb';

  const accentBright = isVerified
    ? '#6ee7b7'
    : isError
      ? '#fda4af'
      : isShield
        ? '#c7d2fe'
        : '#7dd3fc';

  const screenTop = isVerified
    ? '#059669'
    : isError
      ? '#be123c'
      : isShield
        ? '#3730a3'
        : '#1d4ed8';

  const screenBottom = isVerified
    ? '#022c22'
    : isError
      ? '#4c0519'
      : isShield
        ? '#1e1b4b'
        : '#0f172a';

  return (
    <div className="relative w-32 h-24 mx-auto flex items-center justify-center select-none">
      {/* Ground Volumetric Glow */}
      <div
        aria-hidden="true"
        className="absolute bottom-1 left-1/2 -translate-x-1/2 w-24 h-5 rounded-full blur-md transition-colors duration-300 opacity-55"
        style={{ background: `radial-gradient(ellipse, ${accent} 0%, transparent 72%)` }}
      />

      {isVerified && (
        <span className="absolute inset-2 rounded-full border-2 border-emerald-400/80 animate-shockwave-gpu pointer-events-none" />
      )}

      <svg
        viewBox="0 0 200 136"
        className="w-full h-full relative z-10 lt3d-core-float drop-shadow-[0_12px_16px_rgba(15,23,42,0.38)]"
      >
        <defs>
          <linearGradient id="ltCoreDeskTop" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#334155" />
            <stop offset="55%" stopColor="#1e293b" />
            <stop offset="100%" stopColor="#0f172a" />
          </linearGradient>
          <linearGradient id="ltCoreScreen" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={screenTop} />
            <stop offset="100%" stopColor={screenBottom} />
          </linearGradient>
          <linearGradient id="ltCoreTowerFront" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#334155" />
            <stop offset="100%" stopColor="#0f172a" />
          </linearGradient>
          <linearGradient id="ltCoreGlass" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.26" />
            <stop offset="50%" stopColor="#ffffff" stopOpacity="0.05" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* 1. EXTRUDED 3D ISOMETRIC PLATFORM */}
        <g>
          <polygon points="100,128 18,98 100,68 182,98" fill="#020617" fillOpacity="0.32" />
          <polygon
            points="100,118 20,90 100,62 180,90"
            fill="url(#ltCoreDeskTop)"
            stroke={accentBright}
            strokeWidth="1.4"
            strokeOpacity="0.8"
          />
          <polygon points="20,90 100,118 100,126 20,98" fill="#0f172a" />
          <polygon points="180,90 100,118 100,126 180,98" fill="#020617" />
          <polyline
            points="28,94 100,120 172,94"
            fill="none"
            stroke={accent}
            strokeWidth="1.7"
            strokeLinecap="round"
          />
          <polyline
            points="58,92 100,106 144,90"
            fill="none"
            stroke={accentBright}
            strokeWidth="1.4"
            strokeDasharray="4 3"
            className="lt3d-trace-flow"
          />
        </g>

        {/* 2. 3D TEMPERED-GLASS SERVER TOWER */}
        <g>
          <polygon points="134,26 156,18 174,24 152,32" fill="#475569" stroke="#94a3b8" strokeWidth="0.8" />
          <polygon points="134,26 152,32 152,92 134,86" fill="#020617" stroke={accent} strokeWidth="1.3" />
          <polygon points="152,32 174,24 174,84 152,92" fill="url(#ltCoreTowerFront)" stroke="#475569" strokeWidth="1" />
          <line x1="163" y1="32" x2="163" y2="81" stroke={accentBright} strokeWidth="2.4" strokeLinecap="round" />
          <circle cx="163" cy="29" r="2.1" fill="#ffffff" className={isLoading ? 'animate-ping' : ''} />
          <circle cx="163" cy="29" r="2" fill="#ffffff" />

          {/* Dual Spinning Cooling Fans */}
          <g
            className={isLoading ? 'animate-gyro-fast' : 'animate-gyro-slow'}
            style={{ transformOrigin: '143px 46px' }}
          >
            <circle cx="143" cy="46" r="5.5" fill="none" stroke={accentBright} strokeWidth="1.5" strokeDasharray="3 2" />
            <line x1="143" y1="41.5" x2="143" y2="50.5" stroke={accentBright} strokeWidth="1.1" />
            <line x1="138.5" y1="46" x2="147.5" y2="46" stroke={accentBright} strokeWidth="1.1" />
          </g>
          <g
            className={isLoading ? 'animate-gyro-fast' : 'animate-gyro-rev'}
            style={{ transformOrigin: '143px 74px' }}
          >
            <circle cx="143" cy="74" r="5.5" fill="none" stroke={accent} strokeWidth="1.5" strokeDasharray="3 2" />
            <line x1="143" y1="69.5" x2="143" y2="78.5" stroke={accent} strokeWidth="1.1" />
            <line x1="138.5" y1="74" x2="147.5" y2="74" stroke={accent} strokeWidth="1.1" />
          </g>
        </g>

        {/* 3. 3D ANGLED SECURITY DISPLAY MONITOR */}
        <g>
          <polygon points="72,94 96,86 108,90 84,98" fill="#475569" />
          <polygon points="82,69 91,66 91,90 82,93" fill="#334155" />
          <polygon points="30,28 118,9 124,12 36,31" fill="#64748b" />
          <polygon points="118,9 124,12 124,66 118,63" fill="#1e293b" />
          <polygon points="30,28 118,9 118,64 30,83" fill="#0f172a" stroke="#94a3b8" strokeWidth="1.5" />
          <polygon points="34,31 114,14 114,60 34,77" fill="url(#ltCoreScreen)" stroke={accentBright} strokeWidth="0.9" />
          <polygon points="34,31 78,21 56,72 34,77" fill="url(#ltCoreGlass)" />

          {/* Screen UI Contents */}
          <g transform="translate(38, 36) skewY(-12.2)">
            <rect x="0" y="0" width="70" height="6.5" rx="1.5" fill="#020617" fillOpacity="0.55" />
            <circle cx="4" cy="3.2" r="1.2" fill="#f43f5e" />
            <circle cx="8" cy="3.2" r="1.2" fill="#fbbf24" />
            <circle cx="12" cy="3.2" r="1.2" fill="#10b981" />
            <text x="67" y="4.8" textAnchor="end" fill="#e2e8f0" fontSize="4.8" fontFamily="monospace" fontWeight="900">
              {isVerified ? 'UNLOCKED' : isError ? 'DENIED' : isShield ? 'ENCRYPTED' : isLoading ? 'SYNCING' : 'LABTRACK'}
            </text>

            {isVerified ? (
              <path
                d="M 27,23 L 33,29 L 45,16"
                fill="none"
                stroke="#6ee7b7"
                strokeWidth="3.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="animate-check-draw"
              />
            ) : isShield ? (
              <g>
                <rect x="26" y="19" width="18" height="13" rx="2.5" fill="#e0e7ff" />
                <path
                  d="M 30,19 V 15 A 5,5 0 0 1 40,15 V 19"
                  fill="none"
                  stroke="#c7d2fe"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                />
                <circle cx="35" cy="25.5" r="1.7" fill="#312e81" />
              </g>
            ) : isError ? (
              <g>
                <path d="M 29,16 L 41,28 M 41,16 L 29,28" stroke="#fecdd3" strokeWidth="3" strokeLinecap="round" />
              </g>
            ) : (
              <g>
                <line x1="5" y1="15" x2={isEmail ? '56' : '38'} y2="15" stroke="#ffffff" strokeWidth="2.4" strokeLinecap="round" />
                <line x1="5" y1="22" x2={isLoading ? '64' : '48'} y2="22" stroke={accentBright} strokeWidth="2" strokeLinecap="round" />
                <line x1="5" y1="29" x2="32" y2="29" stroke="#cbd5e1" strokeWidth="1.6" strokeLinecap="round" />
                <circle cx="58" cy="27" r="5" fill="#020617" fillOpacity="0.55" stroke={accentBright} strokeWidth="1.2" />
                <circle cx="58" cy="27" r="2" fill={accentBright} className={isEmail || isLoading ? 'animate-pulse' : ''} />
              </g>
            )}
          </g>

          <circle cx="113" cy="63" r="1.6" fill={isError ? '#f43f5e' : '#34d399'} />
        </g>

        {/* 4. 3D ISOMETRIC KEYBOARD & MOUSE */}
        <g>
          <polygon points="46,96 102,78 113,84 57,102" fill="#1e293b" stroke={accent} strokeWidth="1" />
          <line x1="54" y1="96" x2="101" y2="81" stroke="#e2e8f0" strokeWidth="1.5" strokeDasharray="3 2" />
          <line x1="57" y1="99" x2="104" y2="84" stroke={accentBright} strokeWidth="1.4" strokeDasharray="4 2" />
          <ellipse cx="121" cy="87" rx="5.5" ry="3.4" fill="#0f172a" stroke={accentBright} strokeWidth="1" />
        </g>
      </svg>
    </div>
  );
};

export const LoginPage: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { role = "admin" } = useParams<{ role: string }>();
  const authRole = (role.toLowerCase() as AuthRole) || "admin";

  const roleStr = String(authRole || 'admin');
  const portalLabel =
    roleStr === 'admin'
      ? 'Administrator'
      : roleStr === 'instructor'
        ? 'Instructor'
        : roleStr.charAt(0).toUpperCase() + roleStr.slice(1);

  const [headerContent, setHeaderContent] = useState<{ title: string; subtitle: string }>(() =>
    resolveLoginHeader(roleStr, portalLabel, location.search, location.state)
  );

  useEffect(() => {
    setHeaderContent(resolveLoginHeader(roleStr, portalLabel, location.search, location.state));
  }, [roleStr, portalLabel, location.search, location.state]);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [pin, setPin] = useState("");
  const [focusedField, setFocusedField] = useState<'none' | 'email' | 'password'>('none');
  const [isPinFocused, setIsPinFocused] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [step, setStep] = useState<1 | 2>(1);
  const [cardMotion, setCardMotion] = useState<CardMotion>('idle');
  const [loginVerified, setLoginVerified] = useState(false);

  const [error, setError] = useState("");
  const [lastError, setLastError] = useState("");
  const [errorShakeKey, setErrorShakeKey] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [loggedInUser, setLoggedInUser] = useState<any>(null);
  const [accessToken, setAccessToken] = useState<string>("");
  const [success, setSuccess] = useState(false);
  const [isExiting, setIsExiting] = useState(false);

  const pinInputRef = useRef<HTMLInputElement>(null);
  const tiltSurfaceRef = useRef<HTMLDivElement>(null);
  const glareRef = useRef<HTMLDivElement>(null);
  const timersRef = useRef<number[]>([]);

  // Smooth spring-damped 60FPS 3D pointer tilt state (zero React re-renders)
  const tiltTargetRef = useRef({ rx: 0, ry: 0, gx: 50, gy: 25, go: 0 });
  const tiltCurrentRef = useRef({ rx: 0, ry: 0, gx: 50, gy: 25, go: 0 });
  const tiltRafRef = useRef<number | null>(null);

  const schedule = (fn: () => void, ms: number) => {
    const id = window.setTimeout(fn, ms);
    timersRef.current.push(id);
    return id;
  };

  useEffect(() => {
    return () => {
      timersRef.current.forEach((id) => window.clearTimeout(id));
      if (tiltRafRef.current !== null) {
        window.cancelAnimationFrame(tiltRafRef.current);
      }
    };
  }, []);

  const resetTilt = useCallback(() => {
    tiltTargetRef.current = { rx: 0, ry: 0, gx: 50, gy: 20, go: 0 };
  }, []);

  const startTiltLoop = useCallback(() => {
    if (tiltRafRef.current !== null) return;

    const tick = () => {
      const cur = tiltCurrentRef.current;
      const tgt = tiltTargetRef.current;
      const lerp = 0.14;

      cur.rx += (tgt.rx - cur.rx) * lerp;
      cur.ry += (tgt.ry - cur.ry) * lerp;
      cur.gx += (tgt.gx - cur.gx) * lerp;
      cur.gy += (tgt.gy - cur.gy) * lerp;
      cur.go += (tgt.go - cur.go) * lerp;

      if (tiltSurfaceRef.current) {
        tiltSurfaceRef.current.style.transform =
          `rotateX(${cur.rx.toFixed(3)}deg) rotateY(${cur.ry.toFixed(3)}deg) translateZ(0px)`;
      }
      if (glareRef.current) {
        glareRef.current.style.opacity = cur.go.toFixed(3);
        glareRef.current.style.background = `radial-gradient(circle 280px at ${cur.gx.toFixed(1)}% ${cur.gy.toFixed(1)}%, rgba(255,255,255,0.22), rgba(56,189,248,0.08) 45%, transparent 72%)`;
      }

      const settled =
        Math.abs(tgt.rx - cur.rx) < 0.015 &&
        Math.abs(tgt.ry - cur.ry) < 0.015 &&
        Math.abs(tgt.go - cur.go) < 0.008;

      if (settled) {
        if (tiltSurfaceRef.current) {
          tiltSurfaceRef.current.style.transform =
            `rotateX(${tgt.rx}deg) rotateY(${tgt.ry}deg) translateZ(0px)`;
        }
        if (glareRef.current) {
          glareRef.current.style.opacity = String(tgt.go);
        }
        tiltRafRef.current = null;
        return;
      }

      tiltRafRef.current = window.requestAnimationFrame(tick);
    };

    tiltRafRef.current = window.requestAnimationFrame(tick);
  }, []);

  useEffect(() => {
    if (cardMotion !== 'idle' || isExiting || success) {
      resetTilt();
      startTiltLoop();
    }
  }, [cardMotion, isExiting, success, resetTilt, startTiltLoop]);

  const handleCardPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse' || cardMotion !== 'idle' || isExiting) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const px = (e.clientX - rect.left) / rect.width;
    const py = (e.clientY - rect.top) / rect.height;

    tiltTargetRef.current = {
      rx: (0.5 - py) * 7.5,
      ry: (px - 0.5) * 9.0,
      gx: px * 100,
      gy: py * 100,
      go: step === 2 ? 0.85 : 0.65,
    };
    startTiltLoop();
  };

  const handleCardPointerLeave = () => {
    resetTilt();
    startTiltLoop();
  };

  const showError = (msg: string) => {
    setLastError(msg);
    setError(msg);
    setErrorShakeKey((k) => k + 1);
  };

  const clearError = () => {
    if (error) setError("");
  };

  const transitionToStep = (targetStep: 1 | 2) => {
    const goingToPin = targetStep === 2;
    resetTilt();
    startTiltLoop();
    setCardMotion(goingToPin ? 'out-left' : 'out-right');

    schedule(() => {
      setStep(targetStep);
      setCardMotion(goingToPin ? 'in-right' : 'in-left');

      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          setCardMotion('idle');
          if (goingToPin) {
            schedule(() => {
              pinInputRef.current?.focus({ preventScroll: true });
            }, 140);
          }
        });
      });
    }, 240);
  };

  const extractError = (err: any): string => {
    const data = err?.response?.data;
    if (!data) return err?.message || "Connection error. Please try again.";
    if (data.error?.message) return data.error.message;
    if (data.message) return data.message;
    return err?.response?.status === 401 ? "Invalid credentials." : "Login failed.";
  };

  const extractAuthData = (response: any) => {
    const root = response?.data || {};
    const inner = root.data || root;
    const token = inner.accessToken || inner.token || root.accessToken || root.token || "";
    const rawUser = inner.user || root.user || (inner.email ? inner : null);
    const instId = inner.institutionalId || root.institutionalId || rawUser?.institutionalId;
    const user = rawUser ? { ...rawUser, ...(instId ? { institutionalId: instId } : {}) } : null;
    return { token, user };
  };

  const getDashboard = (roleName: string): string => {
    const r = String(roleName || "").toLowerCase().trim();
    if (r === "admin" || r === "administrator" || r === "admin_technician" || r === "technician" || r === "lab_technician") return "/admin";
    if (r === "instructor" || r === "teacher") return "/instructor";
    if (r === "student" || r === "learner") return "/student";
    return "/admin";
  };

  const persistToken = (tok: string, usr: any) => {
    // Strictly tab-isolated sessionStorage ONLY — never persist tokens or user data to localStorage
    localStorage.removeItem("labtrack_token");
    localStorage.removeItem("labtrack_user");
    try {
      // Mark this portal role as returning so future visits/logouts show "Welcome Back" accurately
      localStorage.setItem(`${RETURNING_ROLE_KEY_PREFIX}${roleStr}`, "true");
    } catch {}
    if (tok) {
      sessionStorage.setItem("labtrack_token", tok);
    }
    if (usr) {
      sessionStorage.setItem("labtrack_user", JSON.stringify(usr));
    }
    sessionStorage.setItem("labtrack_pin_verified", "true");
    window.dispatchEvent(new Event("labtrack-auth-updated"));
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading || loginVerified || cardMotion !== 'idle') return;
    clearError();
    setIsLoading(true);

    try {
      const response = await apiClient.post("/api/v1/auth/login", {
        usernameOrEmail: email.trim(),
        password,
        rememberMe: false,
        expectedRole: authRole.toUpperCase(),
      });
      const { token, user } = extractAuthData(response);
      if (!user) {
        showError("Invalid response from server.");
        setIsLoading(false);
        return;
      }

      // ROLE ISOLATION
      const userRole = String(user.role || '').toLowerCase().trim();
      const expectedRole = String(authRole || '').toLowerCase().trim();
      const isAdminRole = userRole === 'admin' || userRole === 'administrator' || userRole === 'admin_technician' || userRole === 'technician';
      const isInstructorRole = userRole === 'instructor' || userRole === 'teacher';
      const isStudentRole = userRole === 'student' || userRole === 'learner';
      let roleMatches = false;
      if (expectedRole === 'admin') roleMatches = isAdminRole;
      else if (expectedRole === 'instructor') roleMatches = isInstructorRole;
      else if (expectedRole === 'student') roleMatches = isStudentRole;
      else roleMatches = (userRole === expectedRole);

      if (!roleMatches) {
        const portalName =
          expectedRole === 'admin'
            ? 'Administrator'
            : expectedRole === 'instructor'
              ? 'Instructor'
              : expectedRole.charAt(0).toUpperCase() + expectedRole.slice(1);
        showError(`This account is not a ${portalName}. You cannot log in here.`);
        setIsLoading(false);
        return;
      }

      setLoggedInUser(user);
      setAccessToken(token || "");

      setIsLoading(false);
      setLoginVerified(true);
      setPin("");

      schedule(() => {
        transitionToStep(2);
        schedule(() => setLoginVerified(false), 300);
      }, 240);
    } catch (err: any) {
      showError(extractError(err));
      setIsLoading(false);
    }
  };

  const handlePinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading || success || cardMotion !== 'idle') return;

    if (pin.length !== 6) {
      showError("PIN must be exactly 6 digits.");
      return;
    }

    clearError();
    setIsLoading(true);

    const go = (tok: string, usr: any) => {
      persistToken(tok, usr);
      setSuccess(true);
      setIsLoading(false);
      const path = getDashboard(usr?.role || "admin");

      schedule(() => setIsExiting(true), 240);
      schedule(() => {
        navigate(path, { replace: true });
        (window as any).__ltTriggerPortalSkeleton?.(850);
      }, 420);
    };

    try {
      const response = await apiClient.post("/api/v1/auth/verify-pin", {
        usernameOrEmail: (loggedInUser?.email || email).trim(),
        pin,
        expectedRole: authRole.toUpperCase(),
      });

      const { token, user } = extractAuthData(response);
      go(token || accessToken, user || loggedInUser);
    } catch (err: any) {
      const status = err?.response?.status;

      if (status === 403) {
        showError(extractError(err));
      } else if (status === 401 || status === 400) {
        showError("Invalid PIN. Please try again.");
        setPin("");
        window.requestAnimationFrame(() => {
          pinInputRef.current?.focus({ preventScroll: true });
        });
      } else {
        showError(extractError(err) || "PIN verification failed. Please try again.");
      }
      setIsLoading(false);
    }
  };

  const handleBackToLogin = () => {
    if (isLoading || success || cardMotion !== 'idle') return;
    clearError();
    setPin("");
    transitionToStep(1);
  };

  const coreMode: CoreMode = loginVerified
    ? 'verified'
    : isLoading
      ? 'loading'
      : error
        ? 'error'
        : focusedField === 'password'
          ? (showPassword ? 'password-open' : 'password-shield')
          : focusedField === 'email'
            ? 'email'
            : 'idle';

  // Reactive 6-segment circular progress for the Biometric Vault Ring
  const ringRadius = 31;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const pinProgressRatio = success ? 1 : pin.length / 6;
  const ringDashOffset = ringCircumference * (1 - pinProgressRatio);

  const cardMotionClass =
    cardMotion === 'out-left'
      ? 'lt3d-out-left'
      : cardMotion === 'in-right'
        ? 'lt3d-in-right'
        : cardMotion === 'out-right'
          ? 'lt3d-out-right'
          : cardMotion === 'in-left'
            ? 'lt3d-in-left'
            : 'lt3d-idle';

  return (
    <AuthLayout role={authRole}>
      <style>{`
        .lt3d-stage {
          perspective: 1400px;
          perspective-origin: 50% 45%;
        }

        .lt3d-card-wrapper {
          transform-style: preserve-3d;
          will-change: transform, opacity;
        }

        .lt3d-idle {
          opacity: 1;
          transform: translate3d(0, 0, 0) rotateY(0deg) rotateX(0deg) scale(1);
          transition:
            transform 420ms cubic-bezier(0.22, 1, 0.36, 1),
            opacity 320ms ease-out;
        }
        .lt3d-out-left {
          opacity: 0;
          transform: translate3d(-26px, 0, -70px) rotateY(-24deg) scale(0.94);
          transition:
            transform 230ms cubic-bezier(0.4, 0, 1, 1),
            opacity 210ms ease-in;
          pointer-events: none;
        }
        .lt3d-in-right {
          opacity: 0;
          transform: translate3d(26px, 0, -70px) rotateY(24deg) scale(0.94);
          transition: none;
          pointer-events: none;
        }
        .lt3d-out-right {
          opacity: 0;
          transform: translate3d(26px, 0, -70px) rotateY(24deg) scale(0.94);
          transition:
            transform 230ms cubic-bezier(0.4, 0, 1, 1),
            opacity 210ms ease-in;
          pointer-events: none;
        }
        .lt3d-in-left {
          opacity: 0;
          transform: translate3d(-26px, 0, -70px) rotateY(-24deg) scale(0.94);
          transition: none;
          pointer-events: none;
        }

        .lt3d-tilt-surface {
          transform-style: preserve-3d;
          will-change: transform;
        }

        .lt3d-layer-lift {
          transform: translateZ(18px);
        }

        .lt3d-light-card {
          background: linear-gradient(180deg, rgba(255,255,255,0.98) 0%, rgba(244,248,253,0.96) 100%);
          border: 1.5px solid rgba(255,255,255,0.88);
          box-shadow:
            0 10px 0 rgba(148, 163, 184, 0.42),
            0 28px 60px -12px rgba(2, 6, 23, 0.52),
            inset 0 1.5px 0 rgba(255, 255, 255, 1);
        }

        .lt3d-vault-card {
          background: linear-gradient(155deg, rgba(15,23,42,0.97) 0%, rgba(11,19,38,0.96) 55%, rgba(2,6,23,0.99) 100%);
          box-shadow:
            0 12px 0 rgba(2, 6, 23, 0.85),
            0 32px 68px -12px rgba(0, 0, 0, 0.72),
            inset 0 1.5px 0 rgba(148, 163, 184, 0.25);
        }

        .lt3d-btn-primary {
          box-shadow:
            0 4px 0 #1e3a8a,
            0 10px 22px rgba(37, 99, 235, 0.36),
            inset 0 1px 0 rgba(255, 255, 255, 0.38);
          transition: transform 160ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 160ms ease, filter 160ms ease;
        }
        .lt3d-btn-primary:hover:not(:disabled) {
          transform: translateY(-2px);
          filter: brightness(1.05);
          box-shadow:
            0 6px 0 #1e3a8a,
            0 16px 28px rgba(37, 99, 235, 0.44),
            inset 0 1px 0 rgba(255, 255, 255, 0.45);
        }
        .lt3d-btn-primary:active:not(:disabled) {
          transform: translateY(2px);
          box-shadow:
            0 1px 0 #1e3a8a,
            0 4px 10px rgba(37, 99, 235, 0.3);
        }

        .lt3d-btn-success {
          box-shadow:
            0 4px 0 #065f46,
            0 12px 24px rgba(16, 185, 129, 0.38),
            inset 0 1px 0 rgba(255, 255, 255, 0.38);
        }

        .lt3d-pin-slot {
          box-shadow:
            inset 0 3px 8px rgba(2, 6, 23, 0.85),
            0 2px 0 rgba(255, 255, 255, 0.05);
          transition:
            transform 180ms cubic-bezier(0.22, 1, 0.36, 1),
            border-color 180ms ease,
            background-color 180ms ease,
            box-shadow 180ms ease;
        }
        .lt3d-pin-slot-filled {
          transform: translateY(-2px) scale(1.03);
          box-shadow:
            inset 0 2px 6px rgba(2, 6, 23, 0.65),
            0 4px 12px rgba(56, 189, 248, 0.28),
            0 3px 0 rgba(14, 116, 144, 0.6);
        }
        .lt3d-pin-slot-active {
          transform: translateY(-1px);
          box-shadow:
            inset 0 2px 6px rgba(2, 6, 23, 0.75),
            0 0 0 2px rgba(56, 189, 248, 0.22);
        }

        @keyframes lt3dPageEnter {
          0% { opacity: 0; transform: translate3d(0, 18px, -40px) rotateX(6deg) scale(0.96); }
          100% { opacity: 1; transform: translate3d(0, 0, 0) rotateX(0deg) scale(1); }
        }
        @keyframes lt3dCoreFloat {
          0%, 100% { transform: translate3d(0, 0, 0); }
          50% { transform: translate3d(0, -4px, 0); }
        }
        @keyframes lt3dTraceFlow {
          to { stroke-dashoffset: -28; }
        }
        @keyframes lt3dErrorRecoil {
          0%, 100% { transform: translate3d(0, 0, 0) rotateY(0deg); }
          18% { transform: translate3d(-7px, 0, 0) rotateY(-4deg); }
          38% { transform: translate3d(6px, 0, 0) rotateY(3.5deg); }
          58% { transform: translate3d(-4px, 0, 0) rotateY(-2deg); }
          78% { transform: translate3d(2px, 0, 0) rotateY(1deg); }
        }
        @keyframes popInGpu {
          0% { opacity: 0; transform: scale(0.5); }
          70% { opacity: 1; transform: scale(1.12); }
          100% { opacity: 1; transform: scale(1); }
        }
        @keyframes pinDotPop {
          0% { opacity: 0; transform: scale(0.25); }
          65% { opacity: 1; transform: scale(1.28); }
          100% { opacity: 1; transform: scale(1); }
        }
        @keyframes checkDraw {
          0% { stroke-dashoffset: 36; }
          100% { stroke-dashoffset: 0; }
        }
        @keyframes shockwaveGpu {
          0% { transform: scale(0.82); opacity: 0.85; }
          100% { transform: scale(2.0); opacity: 0; }
        }
        @keyframes shieldScanGpu {
          0% { transform: translate3d(0, -140%, 0); opacity: 0; }
          25%, 75% { opacity: 0.9; }
          100% { transform: translate3d(0, 240%, 0); opacity: 0; }
        }
        @keyframes floatBreatheGpu {
          0%, 100% { transform: translate3d(0, 0, 0); }
          50% { transform: translate3d(0, -3.5px, 0); }
        }
        @keyframes gyroSpinSlow {
          0% { transform: rotate(0deg); }
          100% { transform: rotate(360deg); }
        }
        @keyframes gyroSpinReverse {
          0% { transform: rotate(360deg); }
          100% { transform: rotate(0deg); }
        }
        @keyframes auraOpacityGpu {
          0%, 100% { opacity: 0.42; }
          50% { opacity: 0.72; }
        }
        @keyframes caretBlink {
          0%, 49% { opacity: 1; }
          50%, 100% { opacity: 0.15; }
        }

        .lt3d-page-enter {
          animation: lt3dPageEnter 420ms cubic-bezier(0.22, 1, 0.36, 1) both;
          will-change: transform, opacity;
        }
        .lt3d-core-float {
          animation: lt3dCoreFloat 3.6s ease-in-out infinite;
          will-change: transform;
        }
        .lt3d-trace-flow {
          animation: lt3dTraceFlow 1.9s linear infinite;
        }
        .lt3d-error-recoil {
          animation: lt3dErrorRecoil 360ms cubic-bezier(0.36, 0.07, 0.19, 0.97) both;
        }
        .animate-pop-gpu { animation: popInGpu 260ms cubic-bezier(0.22, 1, 0.36, 1) both; }
        .animate-pin-dot { animation: pinDotPop 200ms cubic-bezier(0.22, 1, 0.36, 1) both; }
        .animate-check-draw {
          stroke-dasharray: 36;
          stroke-dashoffset: 36;
          animation: checkDraw 280ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
        .animate-shockwave-gpu { animation: shockwaveGpu 600ms cubic-bezier(0.16, 1, 0.3, 1) forwards; }
        .animate-shield-scan {
          animation: shieldScanGpu 2.8s ease-in-out infinite;
          will-change: transform, opacity;
        }
        .animate-float-gpu {
          animation: floatBreatheGpu 3.2s ease-in-out infinite;
          will-change: transform;
        }
        .animate-gyro-slow {
          animation: gyroSpinSlow 14s linear infinite;
          will-change: transform;
        }
        .animate-gyro-fast {
          animation: gyroSpinSlow 0.95s linear infinite;
          will-change: transform;
        }
        .animate-gyro-rev {
          animation: gyroSpinReverse 9s linear infinite;
          will-change: transform;
        }
        .animate-aura-gpu {
          animation: auraOpacityGpu 4s ease-in-out infinite;
          will-change: opacity;
        }
        .animate-caret-blink {
          animation: caretBlink 1s ease-in-out infinite;
        }
      `}</style>

      <div
        className={`lt3d-stage w-full h-full flex flex-col items-center justify-center relative transition-[opacity,transform] duration-200 ease-out ${
          isExiting
            ? 'opacity-0 scale-[1.04] pointer-events-none'
            : 'lt3d-page-enter'
        }`}
      >
        <div
          className={`w-full max-w-md relative z-40 lt3d-card-wrapper ${cardMotionClass}`}
          onPointerMove={handleCardPointerMove}
          onPointerLeave={handleCardPointerLeave}
        >
          {/* Interactive 3D Pointer Tilt Container */}
          <div ref={tiltSurfaceRef} className="lt3d-tilt-surface relative w-full">
            <div key={errorShakeKey} className={errorShakeKey > 0 && error ? 'lt3d-error-recoil' : ''}>
              {step === 1 ? (
                /* =============================================================
                   STEP 1: REALISTIC EXTRUDED CREDENTIALS CONSOLE
                   ============================================================= */
                <div className="relative lt3d-light-card rounded-3xl p-6 sm:p-7 w-full overflow-hidden">
                  <div
                    ref={glareRef}
                    aria-hidden="true"
                    className="absolute inset-0 rounded-3xl pointer-events-none opacity-0 z-30"
                  />

                  {/* Top Precision Accent Beam */}
                  <div
                    className={`absolute top-0 inset-x-10 h-[3px] rounded-b-full transition-colors duration-300 ${
                      loginVerified
                        ? 'bg-gradient-to-r from-transparent via-emerald-500 to-transparent'
                        : error
                          ? 'bg-gradient-to-r from-transparent via-rose-500 to-transparent'
                          : focusedField === 'password' && !showPassword
                            ? 'bg-gradient-to-r from-transparent via-indigo-500 to-transparent'
                            : 'bg-gradient-to-r from-transparent via-blue-500 to-transparent'
                    }`}
                  />

                  {/* Symmetrical 2-Step Auth Progress Pill */}
                  <div className="flex items-center justify-center gap-2 mb-3">
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-blue-50 border border-blue-200/80 text-[10px] font-extrabold text-blue-700 tracking-wide">
                      <span className="w-1.5 h-1.5 rounded-full bg-blue-600" />
                      1. Credentials
                    </span>
                    <span className="w-5 h-[2px] rounded-full bg-slate-200" />
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-100 border border-slate-200/80 text-[10px] font-bold text-slate-400 tracking-wide">
                      <span className="w-1.5 h-1.5 rounded-full bg-slate-300" />
                      2. Security PIN
                    </span>
                  </div>

                  {/* Realistic Isometric Security Workstation Core + Dynamic Header */}
                  <div className="text-center mb-4 lt3d-layer-lift">
                    <Realistic3DSecurityCore mode={coreMode} />

                    <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight mt-1">
                      {headerContent.title}
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5 font-medium">
                      {headerContent.subtitle}
                    </p>
                  </div>

                  {/* Smooth Accordion Error Banner */}
                  <div
                    className={`grid transition-[grid-template-rows,opacity,margin] duration-200 ease-out ${
                      error ? 'grid-rows-[1fr] opacity-100 mb-4' : 'grid-rows-[0fr] opacity-0 mb-0'
                    }`}
                  >
                    <div className="overflow-hidden">
                      <div className="bg-rose-50 text-rose-600 px-3 py-2.5 rounded-xl text-[11px] font-bold text-center border border-rose-200 flex items-center justify-center gap-2 shadow-2xs">
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        <span>{error || lastError}</span>
                      </div>
                    </div>
                  </div>

                  <form onSubmit={handleLoginSubmit} className="space-y-4">
                    <div>
                      <label className="block text-[10px] font-extrabold text-slate-700 uppercase tracking-wider mb-1.5">
                        {roleStr === 'admin' ? 'Admin ID or Email' : 'Faculty ID or Email'}
                      </label>
                      <div className="relative group">
                        <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 group-focus-within:text-blue-600 transition-colors pointer-events-none" />
                        <input
                          type="text"
                          autoComplete="username"
                          value={email}
                          onFocus={() => setFocusedField('email')}
                          onBlur={() => setFocusedField('none')}
                          onChange={(e) => {
                            setEmail(e.target.value);
                            clearError();
                          }}
                          disabled={isLoading || loginVerified}
                          placeholder={
                            roleStr === 'admin'
                              ? 'ADM-2026-001 or admin@labtrack.local'
                              : 'FAC-2026-001 or name@jrmsu.edu.ph'
                          }
                          className={`w-full bg-slate-50/90 border-2 text-slate-900 placeholder-slate-400 pl-10 pr-3.5 py-2.5 rounded-xl text-xs font-medium outline-none shadow-[inset_0_2px_4px_rgba(15,23,42,0.05)] focus:bg-white focus:ring-4 transition-all duration-150 ${
                            error
                              ? 'border-rose-300 focus:border-rose-500 focus:ring-rose-500/15'
                              : 'border-slate-200 focus:border-blue-500 focus:ring-blue-500/15'
                          }`}
                          required
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[10px] font-extrabold text-slate-700 uppercase tracking-wider mb-1.5">
                        Password
                      </label>
                      <div className="relative group">
                        <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 group-focus-within:text-blue-600 transition-colors pointer-events-none" />
                        <input
                          type={showPassword ? "text" : "password"}
                          autoComplete="current-password"
                          value={password}
                          onFocus={() => setFocusedField('password')}
                          onBlur={() => setFocusedField('none')}
                          onChange={(e) => {
                            setPassword(e.target.value);
                            clearError();
                          }}
                          disabled={isLoading || loginVerified}
                          placeholder="Enter your password"
                          className={`w-full bg-slate-50/90 border-2 text-slate-900 placeholder-slate-400 pl-10 pr-10 py-2.5 rounded-xl text-xs font-medium outline-none shadow-[inset_0_2px_4px_rgba(15,23,42,0.05)] focus:bg-white focus:ring-4 transition-all duration-150 ${
                            error
                              ? 'border-rose-300 focus:border-rose-500 focus:ring-rose-500/15'
                              : 'border-slate-200 focus:border-blue-500 focus:ring-blue-500/15'
                          }`}
                          required
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword(!showPassword)}
                          aria-label={showPassword ? "Hide password" : "Show password"}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 transition-colors cursor-pointer"
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                      <div className="flex justify-end mt-1.5">
                        <Link
                          to={`/forgot-password/${authRole}`}
                          className="text-[10.5px] font-bold text-blue-600 hover:text-blue-700 hover:underline"
                        >
                          Forgot Password?
                        </Link>
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={isLoading || loginVerified}
                      className={`w-full font-extrabold py-3 rounded-xl text-xs tracking-wide flex items-center justify-center gap-2 cursor-pointer ${
                        loginVerified
                          ? 'bg-gradient-to-b from-emerald-500 to-emerald-600 text-white lt3d-btn-success'
                          : 'bg-gradient-to-b from-blue-500 to-blue-600 text-white lt3d-btn-primary disabled:opacity-60 disabled:cursor-wait'
                      }`}
                    >
                      {loginVerified ? (
                        <>
                          <CheckCircle2 className="w-4 h-4 animate-pop-gpu" />
                          <span>Verified — Opening Security PIN...</span>
                        </>
                      ) : isLoading ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Verifying Credentials...</span>
                        </>
                      ) : (
                        <span>Continue to Security PIN</span>
                      )}
                    </button>
                  </form>

                  <div className="mt-5 pt-4 border-t border-slate-200/80 text-center text-[11px] text-slate-500">
                    No account yet?{' '}
                    <Link to={`/register/${authRole}`} className="font-extrabold text-blue-600 hover:underline">
                      Create Account
                    </Link>
                  </div>
                </div>
              ) : (
                /* =============================================================
                   STEP 2: BIOMETRIC SECURITY PIN VAULT
                   ============================================================= */
                <div className="relative w-full">
                  <div
                    className={`absolute -inset-2.5 rounded-[32px] blur-2xl pointer-events-none animate-aura-gpu ${
                      success
                        ? 'bg-gradient-to-br from-emerald-500/40 via-teal-400/30 to-emerald-500/40'
                        : error
                          ? 'bg-gradient-to-br from-rose-500/30 via-orange-500/20 to-rose-500/30'
                          : 'bg-gradient-to-br from-blue-500/30 via-cyan-400/25 to-indigo-500/30'
                    }`}
                  />

                  <div
                    className={`relative lt3d-vault-card rounded-3xl overflow-hidden backdrop-blur-md border-2 transition-colors duration-250 ${
                      success
                        ? 'border-emerald-400/75'
                        : error
                          ? 'border-rose-400/60'
                          : pin.length === 6
                            ? 'border-cyan-400/65'
                            : 'border-white/15'
                    }`}
                  >
                    <div
                      ref={glareRef}
                      aria-hidden="true"
                      className="absolute inset-0 rounded-3xl pointer-events-none opacity-0 z-30"
                    />

                    {/* Top Precision Laser Edge */}
                    <div
                      className={`absolute top-0 left-1/2 -translate-x-1/2 w-56 h-[2.5px] rounded-full transition-colors duration-250 ${
                        success
                          ? 'bg-gradient-to-r from-transparent via-emerald-400 to-transparent'
                          : error
                            ? 'bg-gradient-to-r from-transparent via-rose-400 to-transparent'
                            : 'bg-gradient-to-r from-transparent via-cyan-400 to-transparent'
                      }`}
                    />

                    {/* Symmetrical HUD Corner Brackets */}
                    <div
                      className={`absolute top-2.5 left-2.5 w-5 h-5 rounded-tl-xl pointer-events-none border-t-2 border-l-2 transition-colors duration-200 ${
                        success ? 'border-emerald-400/80' : 'border-cyan-400/45'
                      }`}
                    />
                    <div
                      className={`absolute top-2.5 right-2.5 w-5 h-5 rounded-tr-xl pointer-events-none border-t-2 border-r-2 transition-colors duration-200 ${
                        success ? 'border-emerald-400/80' : 'border-cyan-400/45'
                      }`}
                    />
                    <div
                      className={`absolute bottom-2.5 left-2.5 w-5 h-5 rounded-bl-xl pointer-events-none border-b-2 border-l-2 transition-colors duration-200 ${
                        success ? 'border-emerald-400/60' : 'border-blue-400/30'
                      }`}
                    />
                    <div
                      className={`absolute bottom-2.5 right-2.5 w-5 h-5 rounded-br-xl pointer-events-none border-b-2 border-r-2 transition-colors duration-200 ${
                        success ? 'border-emerald-400/60' : 'border-blue-400/30'
                      }`}
                    />

                    <div className="relative p-6 sm:p-7 text-center z-10">
                      {/* Symmetrical 2-Step Auth Progress Pill */}
                      <div className="flex items-center justify-center gap-2 mb-5">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-400/35 text-[10px] font-bold text-emerald-300 tracking-wide">
                          <CheckCircle2 className="w-3 h-3" />
                          1. Verified
                        </span>
                        <span className="w-5 h-[2px] rounded-full bg-cyan-400/40" />
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-cyan-500/20 border border-cyan-400/50 text-[10px] font-extrabold text-cyan-200 tracking-wide">
                          <span className="w-1.5 h-1.5 rounded-full bg-cyan-300 animate-pulse" />
                          2. Security PIN
                        </span>
                      </div>

                      {/* Concentric Gyroscope & Reactive 6-Digit Progress Ring */}
                      <div className="relative w-20 h-20 mx-auto mb-4 flex items-center justify-center lt3d-layer-lift">
                        {success && (
                          <>
                            <span className="absolute inset-0 rounded-full border-2 border-emerald-400/85 animate-shockwave-gpu pointer-events-none" />
                            <span
                              className="absolute inset-2 rounded-full border border-teal-300/70 animate-shockwave-gpu pointer-events-none"
                              style={{ animationDelay: '120ms' }}
                            />
                          </>
                        )}

                        <span
                          aria-hidden="true"
                          className={`absolute -inset-1 rounded-full border border-dashed pointer-events-none transition-colors duration-300 ${
                            success
                              ? 'border-emerald-400/70'
                              : isLoading
                                ? 'border-cyan-300 animate-gyro-fast'
                                : 'border-cyan-400/35 animate-gyro-slow'
                          }`}
                        />

                        <span
                          aria-hidden="true"
                          className={`absolute inset-1 rounded-full border border-dotted pointer-events-none ${
                            success
                              ? 'border-teal-300/60'
                              : 'border-blue-400/35 animate-gyro-rev'
                          }`}
                        />

                        <svg
                          viewBox="0 0 72 72"
                          className="absolute inset-0 w-full h-full -rotate-90 pointer-events-none"
                        >
                          <circle
                            cx="36"
                            cy="36"
                            r={ringRadius}
                            fill="none"
                            stroke="rgba(51, 65, 85, 0.55)"
                            strokeWidth="3"
                          />
                          <circle
                            cx="36"
                            cy="36"
                            r={ringRadius}
                            fill="none"
                            stroke={success ? '#34d399' : error ? '#fb7185' : '#38bdf8'}
                            strokeWidth="3.2"
                            strokeLinecap="round"
                            strokeDasharray={ringCircumference}
                            strokeDashoffset={ringDashOffset}
                            style={{ transition: 'stroke-dashoffset 220ms cubic-bezier(0.22,1,0.36,1), stroke 200ms ease' }}
                          />
                        </svg>

                        <div
                          className={`w-12 h-12 rounded-2xl flex items-center justify-center border shadow-[0_6px_0_rgba(2,6,23,0.9),0_10px_22px_rgba(6,182,212,0.28)] transition-[transform,background-color,border-color] duration-200 relative overflow-hidden ${
                            success
                              ? 'bg-emerald-500/30 border-emerald-300/80 scale-110'
                              : error
                                ? 'bg-rose-500/20 border-rose-400/60'
                                : 'bg-gradient-to-b from-blue-600/35 to-slate-900/90 border-cyan-400/55 animate-float-gpu'
                          }`}
                        >
                          {!success && (
                            <span
                              aria-hidden="true"
                              className="absolute inset-x-0 h-4 bg-gradient-to-b from-transparent via-cyan-300/40 to-transparent animate-shield-scan pointer-events-none"
                            />
                          )}

                          {success ? (
                            <svg
                              className="w-6 h-6 text-emerald-300 animate-pop-gpu"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="3"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            >
                              <path d="M5 13l4 4L19 7" className="animate-check-draw" />
                            </svg>
                          ) : (
                            <ShieldCheck className="w-6 h-6 text-cyan-300 relative z-10" />
                          )}
                        </div>
                      </div>

                      <h2
                        className={`text-lg sm:text-xl font-black mb-1 tracking-tight transition-colors duration-150 ${
                          success ? 'text-emerald-300' : 'text-white'
                        }`}
                      >
                        {success ? "Identity Verified!" : "Enter Security PIN"}
                      </h2>
                      <p className="text-[11px] text-slate-400 mb-5 truncate px-2">
                        {success
                          ? "Unlocking your workspace..."
                          : `6-digit vault code for ${loggedInUser?.email || email}`}
                      </p>

                      {/* Smooth Accordion Error Banner */}
                      <div
                        className={`grid transition-[grid-template-rows,opacity,margin] duration-200 ease-out ${
                          error ? 'grid-rows-[1fr] opacity-100 mb-4' : 'grid-rows-[0fr] opacity-0 mb-0'
                        }`}
                      >
                        <div className="overflow-hidden">
                          <div className="bg-rose-500/20 text-rose-300 px-3 py-2 rounded-xl text-xs font-bold border border-rose-500/40 flex items-center justify-center gap-1.5">
                            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                            <span>{error || lastError}</span>
                          </div>
                        </div>
                      </div>

                      <form onSubmit={handlePinSubmit} className="space-y-5">
                        {/* PERFECTLY ALIGNED 6-SLOT RECESSED PIN MATRIX */}
                        <div className="space-y-2.5">
                          <div
                            onClick={() => pinInputRef.current?.focus({ preventScroll: true })}
                            className="relative mx-auto w-full max-w-[320px] cursor-text"
                          >
                            <input
                              ref={pinInputRef}
                              type="password"
                              maxLength={6}
                              autoComplete="off"
                              inputMode="numeric"
                              pattern="[0-9]*"
                              aria-label="6-digit Security PIN"
                              value={pin}
                              onFocus={() => setIsPinFocused(true)}
                              onBlur={() => setIsPinFocused(false)}
                              onChange={(e) => {
                                const val = e.target.value.replace(/\D/g, '').slice(0, 6);
                                setPin(val);
                                clearError();
                              }}
                              onPaste={(e) => e.preventDefault()}
                              onCopy={(e) => e.preventDefault()}
                              onCut={(e) => e.preventDefault()}
                              disabled={isLoading || success}
                              className="absolute inset-0 w-full h-full opacity-0 z-20 cursor-pointer disabled:cursor-not-allowed"
                              required
                            />

                            <div className="grid grid-cols-6 gap-2 sm:gap-2.5 relative z-10 pointer-events-none">
                              {[0, 1, 2, 3, 4, 5].map((idx) => {
                                const filled = idx < pin.length;
                                const isCurrent = isPinFocused && !isLoading && !success && idx === pin.length;

                                return (
                                  <div
                                    key={idx}
                                    className={`h-12 sm:h-13 rounded-2xl border-2 flex items-center justify-center lt3d-pin-slot ${
                                      success
                                        ? 'bg-emerald-950/60 border-emerald-400/80 lt3d-pin-slot-filled'
                                        : error
                                          ? 'bg-rose-950/40 border-rose-400/70'
                                          : filled
                                            ? 'bg-blue-950/60 border-cyan-400/80 lt3d-pin-slot-filled'
                                            : isCurrent
                                              ? 'bg-slate-900/95 border-cyan-400 lt3d-pin-slot-active'
                                              : 'bg-slate-950/80 border-slate-700/85'
                                    }`}
                                  >
                                    {filled ? (
                                      <span
                                        className={`w-3 h-3 rounded-full animate-pin-dot ${
                                          success
                                            ? 'bg-emerald-300 shadow-[0_0_10px_rgba(52,211,153,0.9)]'
                                            : 'bg-cyan-300 shadow-[0_0_10px_rgba(56,189,248,0.9)]'
                                        }`}
                                      />
                                    ) : isCurrent ? (
                                      <span className="w-0.5 h-5 rounded-full bg-cyan-400 animate-caret-blink" />
                                    ) : (
                                      <span className="w-1.5 h-1.5 rounded-full bg-slate-700" />
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>

                          <div className="flex items-center justify-center gap-1.5 text-[10px] font-mono font-bold text-slate-400">
                            <Key className="w-3 h-3 text-cyan-400" />
                            <span>
                              {success ? '6 / 6 VERIFIED' : `${pin.length} / 6 DIGITS ENTERED`}
                            </span>
                          </div>
                        </div>

                        <button
                          type="submit"
                          disabled={isLoading || success || pin.length !== 6}
                          className={`w-full font-black py-3 rounded-2xl text-xs sm:text-sm tracking-wider flex items-center justify-center gap-2 ${
                            success
                              ? 'bg-gradient-to-b from-emerald-500 to-emerald-600 text-white lt3d-btn-success cursor-default'
                              : isLoading
                                ? 'bg-blue-500/80 text-white cursor-wait'
                                : pin.length === 6
                                  ? 'bg-gradient-to-b from-blue-500 to-blue-600 text-white lt3d-btn-primary cursor-pointer'
                                  : 'bg-slate-800/80 text-slate-500 border border-slate-700/80 cursor-not-allowed'
                          }`}
                        >
                          {success ? (
                            <span className="animate-pop-gpu flex items-center gap-1.5">
                              <CheckCircle2 className="w-4 h-4" /> ACCESS GRANTED
                            </span>
                          ) : isLoading ? (
                            <>
                              <Loader2 className="w-4 h-4 animate-spin" />
                              <span>VERIFYING PIN...</span>
                            </>
                          ) : (
                            <span>UNLOCK PORTAL</span>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={handleBackToLogin}
                          disabled={isLoading || success}
                          className="inline-flex items-center justify-center gap-1.5 text-[11px] font-bold text-slate-400 hover:text-cyan-300 transition-colors duration-150 disabled:opacity-40 cursor-pointer"
                        >
                          <ArrowLeft className="w-3.5 h-3.5" />
                          <span>Back to Login</span>
                        </button>
                      </form>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </AuthLayout>
  );
};

export default LoginPage;