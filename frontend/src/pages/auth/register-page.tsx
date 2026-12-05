import React, { useState, useRef, useEffect, useCallback } from 'react';
import { useNavigate, useParams, Link } from "react-router-dom";
import {
  Lock, Eye, EyeOff, Mail, MapPin, Key, AlertCircle, Sparkles,
  ShieldCheck, BadgeCheck, Search, CheckCircle2, Building2, Loader2,
  ArrowLeft, Check
} from "lucide-react";
import { AuthLayout, AuthRole } from '@/layouts/AuthLayout';
import apiClient from '@/lib/api-client';

interface VerifiedRosterProfile {
  institutionalId: string;
  firstName: string;
  lastName: string;
  fullName: string;
  email: string;
  department: string;
  userCategory: string;
  isClaimed: boolean;
}

type CardMotion = 'idle' | 'out-left' | 'in-right' | 'out-right' | 'in-left';
type RegCoreMode = 'idle' | 'verifying' | 'verified' | 'password-shield' | 'submitting' | 'error';

// ============================================================================
// REALISTIC 3D ISOMETRIC ROSTER ACTIVATION CORE (REACTS TO LIVE INPUT STATE)
// ============================================================================
const Realistic3DRegisterCore: React.FC<{ mode: RegCoreMode; isAdmin: boolean }> = ({ mode, isAdmin }) => {
  const isError = mode === 'error';
  const isVerified = mode === 'verified';
  const isShield = mode === 'password-shield';
  const isBusy = mode === 'verifying' || mode === 'submitting';

  const accent = isError
    ? '#f43f5e'
    : isVerified
      ? '#10b981'
      : isShield
        ? '#818cf8'
        : isAdmin
          ? '#6366f1'
          : '#2563eb';

  const accentBright = isError
    ? '#fda4af'
    : isVerified
      ? '#6ee7b7'
      : isShield
        ? '#c7d2fe'
        : '#7dd3fc';

  const screenTop = isError
    ? '#be123c'
    : isVerified
      ? '#059669'
      : isShield
        ? '#3730a3'
        : isAdmin
          ? '#4338ca'
          : '#1d4ed8';

  const screenBottom = isError
    ? '#4c0519'
    : isVerified
      ? '#022c22'
      : isShield
        ? '#1e1b4b'
        : '#0f172a';

  return (
    <div className="relative w-32 h-22 mx-auto flex items-center justify-center select-none">
      <div
        aria-hidden="true"
        className="absolute bottom-1 left-1/2 -translate-x-1/2 w-24 h-5 rounded-full blur-md transition-colors duration-300 opacity-55"
        style={{ background: `radial-gradient(ellipse, ${accent} 0%, transparent 72%)` }}
      />

      {isVerified && (
        <span className="absolute inset-1 rounded-full border-2 border-emerald-400/75 animate-reg-shockwave pointer-events-none" />
      )}

      <svg
        viewBox="0 0 200 136"
        className="w-full h-full relative z-10 lt3d-reg-float drop-shadow-[0_12px_16px_rgba(15,23,42,0.36)]"
      >
        <defs>
          <linearGradient id="regCoreDesk" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#334155" />
            <stop offset="55%" stopColor="#1e293b" />
            <stop offset="100%" stopColor="#0f172a" />
          </linearGradient>
          <linearGradient id="regCoreScreen" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={screenTop} />
            <stop offset="100%" stopColor={screenBottom} />
          </linearGradient>
          <linearGradient id="regCoreTower" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#334155" />
            <stop offset="100%" stopColor="#0f172a" />
          </linearGradient>
          <linearGradient id="regCoreGlass" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.26" />
            <stop offset="50%" stopColor="#ffffff" stopOpacity="0.04" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* Extruded 3D Isometric Desk Base */}
        <g>
          <polygon points="100,128 18,98 100,68 182,98" fill="#020617" fillOpacity="0.32" />
          <polygon
            points="100,118 20,90 100,62 180,90"
            fill="url(#regCoreDesk)"
            stroke={accentBright}
            strokeWidth="1.4"
            strokeOpacity="0.8"
          />
          <polygon points="20,90 100,118 100,126 20,98" fill="#0f172a" />
          <polygon points="180,90 100,118 100,126 180,98" fill="#020617" />
          <polyline points="28,94 100,120 172,94" fill="none" stroke={accent} strokeWidth="1.7" strokeLinecap="round" />
          <polyline
            points="58,92 100,106 144,90"
            fill="none"
            stroke={accentBright}
            strokeWidth="1.4"
            strokeDasharray="4 3"
            className="lt3d-reg-trace"
          />
        </g>

        {/* 3D Tempered-Glass Tower */}
        <g>
          <polygon points="134,26 156,18 174,24 152,32" fill="#475569" stroke="#94a3b8" strokeWidth="0.8" />
          <polygon points="134,26 152,32 152,92 134,86" fill="#020617" stroke={accent} strokeWidth="1.3" />
          <polygon points="152,32 174,24 174,84 152,92" fill="url(#regCoreTower)" stroke="#475569" strokeWidth="1" />
          <line x1="163" y1="32" x2="163" y2="81" stroke={accentBright} strokeWidth="2.4" strokeLinecap="round" />
          <circle cx="163" cy="29" r="2.1" fill="#ffffff" className={isBusy ? 'animate-ping' : ''} />
          <circle cx="163" cy="29" r="2" fill="#ffffff" />

          <g
            className={isBusy ? 'lt3d-reg-spin-fast' : 'lt3d-reg-spin-slow'}
            style={{ transformOrigin: '143px 46px' }}
          >
            <circle cx="143" cy="46" r="5.5" fill="none" stroke={accentBright} strokeWidth="1.5" strokeDasharray="3 2" />
            <line x1="143" y1="41.5" x2="143" y2="50.5" stroke={accentBright} strokeWidth="1.1" />
            <line x1="138.5" y1="46" x2="147.5" y2="46" stroke={accentBright} strokeWidth="1.1" />
          </g>
          <g
            className={isBusy ? 'lt3d-reg-spin-fast' : 'lt3d-reg-spin-rev'}
            style={{ transformOrigin: '143px 74px' }}
          >
            <circle cx="143" cy="74" r="5.5" fill="none" stroke={accent} strokeWidth="1.5" strokeDasharray="3 2" />
            <line x1="143" y1="69.5" x2="143" y2="78.5" stroke={accent} strokeWidth="1.1" />
            <line x1="138.5" y1="74" x2="147.5" y2="74" stroke={accent} strokeWidth="1.1" />
          </g>
        </g>

        {/* 3D Angled Activation Display Monitor */}
        <g>
          <polygon points="72,94 96,86 108,90 84,98" fill="#475569" />
          <polygon points="82,69 91,66 91,90 82,93" fill="#334155" />
          <polygon points="30,28 118,9 124,12 36,31" fill="#64748b" />
          <polygon points="118,9 124,12 124,66 118,63" fill="#1e293b" />
          <polygon points="30,28 118,9 118,64 30,83" fill="#0f172a" stroke="#94a3b8" strokeWidth="1.5" />
          <polygon points="34,31 114,14 114,60 34,77" fill="url(#regCoreScreen)" stroke={accentBright} strokeWidth="0.9" />
          <polygon points="34,31 78,21 56,72 34,77" fill="url(#regCoreGlass)" />

          <g transform="translate(38, 36) skewY(-12.2)">
            <rect x="0" y="0" width="70" height="6.5" rx="1.5" fill="#020617" fillOpacity="0.55" />
            <circle cx="4" cy="3.2" r="1.2" fill="#f43f5e" />
            <circle cx="8" cy="3.2" r="1.2" fill="#fbbf24" />
            <circle cx="12" cy="3.2" r="1.2" fill="#10b981" />
            <text x="67" y="4.8" textAnchor="end" fill="#e2e8f0" fontSize="4.8" fontFamily="monospace" fontWeight="900">
              {isError ? 'DENIED' : isVerified ? 'ROSTER OK' : isShield ? 'ENCRYPTED' : isBusy ? 'CHECKING' : 'ROSTER ID'}
            </text>

            {isVerified ? (
              <path
                d="M 27,23 L 33,29 L 45,16"
                fill="none"
                stroke="#6ee7b7"
                strokeWidth="3.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="animate-reg-check"
              />
            ) : isShield ? (
              <g>
                <rect x="26" y="19" width="18" height="13" rx="2.5" fill="#e0e7ff" />
                <path d="M 30,19 V 15 A 5,5 0 0 1 40,15 V 19" fill="none" stroke="#c7d2fe" strokeWidth="2.4" strokeLinecap="round" />
                <circle cx="35" cy="25.5" r="1.7" fill="#312e81" />
              </g>
            ) : isError ? (
              <path d="M 29,16 L 41,28 M 41,16 L 29,28" stroke="#fecdd3" strokeWidth="3" strokeLinecap="round" />
            ) : (
              <g>
                <rect x="6" y="13" width="15" height="17" rx="2" fill="#ffffff" fillOpacity="0.18" stroke={accentBright} strokeWidth="0.9" />
                <circle cx="13.5" cy="19" r="2.7" fill={accentBright} />
                <path d="M 9.5,27 C 9.5,24 17.5,24 17.5,27" stroke={accentBright} strokeWidth="1.4" fill="none" strokeLinecap="round" />
                <line x1="26" y1="16" x2="62" y2="16" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" />
                <line x1="26" y1="22" x2="54" y2="22" stroke={accentBright} strokeWidth="1.8" strokeLinecap="round" />
                <line x1="26" y1="28" x2="46" y2="28" stroke="#cbd5e1" strokeWidth="1.5" strokeLinecap="round" />
              </g>
            )}
          </g>

          <circle cx="113" cy="63" r="1.6" fill={isError ? '#f43f5e' : '#34d399'} />
        </g>

        {/* Mechanical Keyboard & Mouse */}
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

export const RegisterPage: React.FC = () => {
  const navigate = useNavigate();
  const { role = "instructor" } = useParams<{ role: string }>();
  const authRole = (role.toLowerCase() as AuthRole) || "instructor";
  const isAdminPortal = String(authRole) === "admin";
  const expectedCategory = isAdminPortal ? "ADMIN" : "INSTRUCTOR";
  const sampleId = isAdminPortal ? "ADM-2026-101" : "FAC-2026-101";

  const [step, setStep] = useState<1 | 2>(1);
  const [cardMotion, setCardMotion] = useState<CardMotion>('idle');
  const [idJustVerified, setIdJustVerified] = useState(false);

  const [institutionalId, setInstitutionalId] = useState("");
  const [verifiedProfile, setVerifiedProfile] = useState<VerifiedRosterProfile | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);

  const [email, setEmail] = useState("");
  const campus = "Dapitan Main Campus";
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [pin, setPin] = useState("");
  const [isPinFocused, setIsPinFocused] = useState(false);
  const [focusedField, setFocusedField] = useState<'none' | 'password'>('none');

  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [error, setError] = useState("");
  const [lastError, setLastError] = useState("");
  const [errorShakeKey, setErrorShakeKey] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);

  const pinInputRef = useRef<HTMLInputElement>(null);
  const tiltSurfaceRef = useRef<HTMLDivElement>(null);
  const glareRef = useRef<HTMLDivElement>(null);
  const timersRef = useRef<number[]>([]);

  // Spring-damped 60FPS 3D pointer tilt (zero React re-renders)
  const tiltTargetRef = useRef({ rx: 0, ry: 0, gx: 50, gy: 20, go: 0 });
  const tiltCurrentRef = useRef({ rx: 0, ry: 0, gx: 50, gy: 20, go: 0 });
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
        glareRef.current.style.background = `radial-gradient(circle 300px at ${cur.gx.toFixed(1)}% ${cur.gy.toFixed(1)}%, rgba(255,255,255,0.22), rgba(56,189,248,0.08) 45%, transparent 72%)`;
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

  const handleCardPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse' || cardMotion !== 'idle' || isSuccess) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const px = (e.clientX - rect.left) / rect.width;
    const py = (e.clientY - rect.top) / rect.height;

    tiltTargetRef.current = {
      rx: (0.5 - py) * 6.5,
      ry: (px - 0.5) * 8.0,
      gx: px * 100,
      gy: py * 100,
      go: 0.65,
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
    const forward = targetStep === 2;
    resetTilt();
    startTiltLoop();
    setCardMotion(forward ? 'out-left' : 'out-right');

    schedule(() => {
      setStep(targetStep);
      setCardMotion(forward ? 'in-right' : 'in-left');

      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          setCardMotion('idle');
        });
      });
    }, 230);
  };

  const handleVerifyId = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (isVerifying || idJustVerified || cardMotion !== 'idle') return;

    const cleanId = institutionalId.trim().toUpperCase();
    if (!cleanId) {
      showError(
        `Please enter your official ${isAdminPortal ? "Admin / Technician" : "Faculty / Employee"} ID Number (e.g., ${sampleId}).`
      );
      return;
    }

    clearError();
    setIsVerifying(true);
    setVerifiedProfile(null);

    try {
      const res = await apiClient.get(`/api/v1/auth/verify-id/${encodeURIComponent(cleanId)}`, {
        params: { category: expectedCategory },
      });
      const payload = res?.data?.data ?? res?.data ?? {};

      if (!payload.isValid) {
        showError(
          payload.message ||
            (isAdminPortal
              ? "Admin ID is not pre-authorized in the official Admin roster. Contact an existing System Administrator."
              : "Faculty ID not found in the official university roster.")
        );
        return;
      }

      if (payload.isClaimed) {
        showError(payload.message || `ID ${cleanId} is already activated. Please sign in instead.`);
        return;
      }

      const profile: VerifiedRosterProfile = {
        institutionalId: payload.institutionalId || cleanId,
        firstName: payload.firstName || "",
        lastName: payload.lastName || "",
        fullName: payload.fullName || `${payload.firstName || ""} ${payload.lastName || ""}`.trim(),
        email: payload.email || "",
        department: payload.department || (isAdminPortal ? "Laboratory Operations" : "College of Computing Studies"),
        userCategory: payload.userCategory || expectedCategory,
        isClaimed: !!payload.isClaimed,
      };

      setVerifiedProfile(profile);
      setInstitutionalId(profile.institutionalId);
      setEmail(profile.email);
      setIdJustVerified(true);

      schedule(() => {
        transitionToStep(2);
        schedule(() => setIdJustVerified(false), 300);
      }, 280);
    } catch (err: any) {
      const msg =
        err?.response?.data?.error?.message ||
        err?.response?.data?.message ||
        err?.message ||
        "Unable to verify ID. Please check your connection.";
      showError(msg);
    } finally {
      setIsVerifying(false);
    }
  };

  const handleBackToVerify = () => {
    if (isLoading || cardMotion !== 'idle') return;
    clearError();
    transitionToStep(1);
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading || isSuccess || cardMotion !== 'idle') return;
    clearError();

    if (!verifiedProfile) {
      return showError(`Please verify your official ${isAdminPortal ? "Admin" : "Faculty"} ID Number first.`);
    }
    if (!password || password.length < 6) {
      return showError("Please create a password (at least 6 characters).");
    }
    if (password !== confirmPassword) {
      return showError("Passwords do not match.");
    }
    if (pin.length !== 6) {
      return showError("Security PIN must be exactly 6 digits.");
    }

    setIsLoading(true);

    try {
      await apiClient.post("/api/v1/auth/register", {
        institutionalId: verifiedProfile.institutionalId,
        email: email.trim() || verifiedProfile.email,
        password,
        firstName: verifiedProfile.firstName,
        lastName: verifiedProfile.lastName,
        role: isAdminPortal ? "ADMIN_TECHNICIAN" : "INSTRUCTOR",
        pin,
        campus,
        schoolId: verifiedProfile.institutionalId,
      });
      setIsLoading(false);
      setIsSuccess(true);
      schedule(() => navigate(`/login/${authRole}`), 2600);
    } catch (err: any) {
      const msg =
        err?.response?.data?.error?.message ||
        err?.response?.data?.message ||
        err?.message ||
        "Account activation failed. Please try again.";
      showError(msg);
      setIsLoading(false);
    }
  };

  const passwordsMatch = confirmPassword.length > 0 && password === confirmPassword;
  const passwordsMismatch = confirmPassword.length > 0 && password !== confirmPassword;

  const coreMode: RegCoreMode = error
    ? 'error'
    : isLoading
      ? 'submitting'
      : isVerifying
        ? 'verifying'
        : idJustVerified || (step === 2 && focusedField !== 'password')
          ? 'verified'
          : focusedField === 'password' && !showPassword
            ? 'password-shield'
            : 'idle';

  const cardMotionClass =
    cardMotion === 'out-left'
      ? 'lt3d-reg-out-left'
      : cardMotion === 'in-right'
        ? 'lt3d-reg-in-right'
        : cardMotion === 'out-right'
          ? 'lt3d-reg-out-right'
          : cardMotion === 'in-left'
            ? 'lt3d-reg-in-left'
            : 'lt3d-reg-idle';

  return (
    <AuthLayout role={authRole}>
      <style>{`
        .lt3d-reg-stage {
          perspective: 1400px;
          perspective-origin: 50% 45%;
        }
        .lt3d-reg-wrapper {
          transform-style: preserve-3d;
          will-change: transform, opacity;
        }
        .lt3d-reg-idle {
          opacity: 1;
          transform: translate3d(0, 0, 0) rotateY(0deg) scale(1);
          transition: transform 420ms cubic-bezier(0.22, 1, 0.36, 1), opacity 300ms ease-out;
        }
        .lt3d-reg-out-left {
          opacity: 0;
          transform: translate3d(-26px, 0, -70px) rotateY(-24deg) scale(0.94);
          transition: transform 220ms cubic-bezier(0.4, 0, 1, 1), opacity 200ms ease-in;
          pointer-events: none;
        }
        .lt3d-reg-in-right {
          opacity: 0;
          transform: translate3d(26px, 0, -70px) rotateY(24deg) scale(0.94);
          transition: none;
          pointer-events: none;
        }
        .lt3d-reg-out-right {
          opacity: 0;
          transform: translate3d(26px, 0, -70px) rotateY(24deg) scale(0.94);
          transition: transform 220ms cubic-bezier(0.4, 0, 1, 1), opacity 200ms ease-in;
          pointer-events: none;
        }
        .lt3d-reg-in-left {
          opacity: 0;
          transform: translate3d(-26px, 0, -70px) rotateY(-24deg) scale(0.94);
          transition: none;
          pointer-events: none;
        }
        .lt3d-reg-tilt {
          transform-style: preserve-3d;
          will-change: transform;
        }
        .lt3d-reg-card {
          background: linear-gradient(180deg, rgba(255,255,255,0.98) 0%, rgba(244,248,253,0.96) 100%);
          border: 1.5px solid rgba(255,255,255,0.88);
          box-shadow:
            0 10px 0 rgba(148, 163, 184, 0.42),
            0 28px 60px -12px rgba(2, 6, 23, 0.52),
            inset 0 1.5px 0 rgba(255, 255, 255, 1);
        }
        .lt3d-reg-btn {
          box-shadow:
            0 4px 0 #1e3a8a,
            0 10px 22px rgba(37, 99, 235, 0.34),
            inset 0 1px 0 rgba(255, 255, 255, 0.38);
          transition: transform 160ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 160ms ease, filter 160ms ease;
        }
        .lt3d-reg-btn:hover:not(:disabled) {
          transform: translateY(-2px);
          filter: brightness(1.05);
          box-shadow:
            0 6px 0 #1e3a8a,
            0 16px 28px rgba(37, 99, 235, 0.42),
            inset 0 1px 0 rgba(255, 255, 255, 0.45);
        }
        .lt3d-reg-btn:active:not(:disabled) {
          transform: translateY(2px);
          box-shadow: 0 1px 0 #1e3a8a;
        }
        .lt3d-reg-btn-ok {
          box-shadow:
            0 4px 0 #065f46,
            0 12px 24px rgba(16, 185, 129, 0.38),
            inset 0 1px 0 rgba(255, 255, 255, 0.38);
        }
        .lt3d-reg-pin-slot {
          box-shadow: inset 0 2px 6px rgba(15, 23, 42, 0.1), 0 2px 0 rgba(203, 213, 225, 0.6);
          transition: transform 170ms cubic-bezier(0.22, 1, 0.36, 1), border-color 170ms ease, background-color 170ms ease, box-shadow 170ms ease;
        }
        .lt3d-reg-pin-filled {
          transform: translateY(-2px) scale(1.03);
          box-shadow: inset 0 1px 4px rgba(15, 23, 42, 0.08), 0 4px 10px rgba(37, 99, 235, 0.22), 0 3px 0 rgba(37, 99, 235, 0.35);
        }
        @keyframes lt3dRegEnter {
          0% { opacity: 0; transform: translate3d(0, 18px, -40px) rotateX(5deg) scale(0.96); }
          100% { opacity: 1; transform: translate3d(0, 0, 0) rotateX(0deg) scale(1); }
        }
        @keyframes lt3dRegRecoil {
          0%, 100% { transform: translate3d(0, 0, 0) rotateY(0deg); }
          18% { transform: translate3d(-7px, 0, 0) rotateY(-3.5deg); }
          38% { transform: translate3d(6px, 0, 0) rotateY(3deg); }
          58% { transform: translate3d(-4px, 0, 0) rotateY(-1.8deg); }
          78% { transform: translate3d(2px, 0, 0) rotateY(0.9deg); }
        }
        @keyframes lt3dRegFloat {
          0%, 100% { transform: translate3d(0, 0, 0); }
          50% { transform: translate3d(0, -3.5px, 0); }
        }
        @keyframes lt3dRegTrace { to { stroke-dashoffset: -28; } }
        @keyframes lt3dRegSpin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
        @keyframes lt3dRegSpinRev { from { transform: rotate(360deg); } to { transform: rotate(0deg); } }
        @keyframes regShockwave { 0% { transform: scale(0.8); opacity: 0.8; } 100% { transform: scale(1.85); opacity: 0; } }
        @keyframes regCheckDraw { 0% { stroke-dashoffset: 36; } 100% { stroke-dashoffset: 0; } }
        @keyframes regPinPop { 0% { opacity: 0; transform: scale(0.25); } 65% { opacity: 1; transform: scale(1.25); } 100% { opacity: 1; transform: scale(1); } }
        @keyframes regCaret { 0%, 49% { opacity: 1; } 50%, 100% { opacity: 0.15; } }
        @keyframes dash { to { stroke-dashoffset: 0; } }
        @keyframes progress { 0% { width: 0%; } 100% { width: 100%; } }

        .lt3d-reg-enter { animation: lt3dRegEnter 420ms cubic-bezier(0.22, 1, 0.36, 1) both; }
        .lt3d-reg-recoil { animation: lt3dRegRecoil 360ms cubic-bezier(0.36, 0.07, 0.19, 0.97) both; }
        .lt3d-reg-float { animation: lt3dRegFloat 3.6s ease-in-out infinite; }
        .lt3d-reg-trace { animation: lt3dRegTrace 1.9s linear infinite; }
        .lt3d-reg-spin-slow { animation: lt3dRegSpin 14s linear infinite; }
        .lt3d-reg-spin-fast { animation: lt3dRegSpin 0.9s linear infinite; }
        .lt3d-reg-spin-rev { animation: lt3dRegSpinRev 9s linear infinite; }
        .animate-reg-shockwave { animation: regShockwave 600ms cubic-bezier(0.16, 1, 0.3, 1) forwards; }
        .animate-reg-check { stroke-dasharray: 36; stroke-dashoffset: 36; animation: regCheckDraw 280ms ease-out forwards; }
        .animate-reg-pin-dot { animation: regPinPop 200ms cubic-bezier(0.22, 1, 0.36, 1) both; }
        .animate-reg-caret { animation: regCaret 1s ease-in-out infinite; }
        .animate-draw { animation: dash 0.8s ease-in-out 0.2s forwards; }
        .animate-progress { animation: progress 2.6s linear forwards; }
      `}</style>

      {/* SUCCESS MODAL */}
      {isSuccess && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/90 backdrop-blur-xl p-4 animate-in fade-in duration-500">
          <div className="relative bg-slate-900 border-2 border-emerald-400/50 rounded-3xl p-8 sm:p-10 flex flex-col items-center text-center shadow-[0_12px_0_#020617,0_25px_60px_rgba(0,0,0,0.65)] animate-in zoom-in-95 slide-in-from-bottom-4 duration-500 w-full max-w-md">
            <div className="relative w-20 h-20 sm:w-24 sm:h-24 mb-6">
              <div className="absolute inset-0 rounded-full border-2 border-emerald-500/30 animate-ping" />
              <div className="absolute inset-0 flex items-center justify-center bg-emerald-500/15 rounded-full border border-emerald-400/40">
                <svg className="w-12 h-12 sm:w-14 sm:h-14 text-emerald-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M5 12l4 4L19 6" className="animate-draw" strokeDasharray="100" strokeDashoffset="100" />
                </svg>
              </div>
            </div>

            <h2 className="text-2xl sm:text-3xl font-black text-white mb-2 tracking-tight">
              Account Activated!
            </h2>
            <p className="text-sm text-slate-400 mb-7 leading-relaxed max-w-sm">
              Welcome, <strong className="text-white">{verifiedProfile?.fullName}</strong>.
              Sign in anytime using your ID (<span className="text-cyan-300 font-mono">{verifiedProfile?.institutionalId}</span>) or email and 6-digit PIN.
            </p>

            <div className="w-full bg-gradient-to-br from-slate-800/80 to-slate-900/80 border border-slate-700/80 rounded-2xl px-6 py-5 mb-7">
              <div className="flex items-center justify-center gap-1.5 mb-2">
                <Sparkles className="w-3 h-3 text-amber-400" />
                <span className="text-[10px] font-bold text-amber-300/90 uppercase tracking-[0.2em]">
                  {isAdminPortal ? "Verified Admin Authority Profile" : "Verified Institutional Profile"}
                </span>
                <Sparkles className="w-3 h-3 text-amber-400" />
              </div>
              <p className="text-xl sm:text-2xl font-black text-white tracking-tight leading-tight mb-2">
                {campus}
              </p>
              <div className="flex items-center justify-center gap-1.5">
                <MapPin className="w-3 h-3 text-emerald-400 shrink-0" />
                <span className="text-[11px] font-semibold text-emerald-300/90 tracking-wide">
                  {verifiedProfile?.department}
                </span>
              </div>
            </div>

            <div className="w-full space-y-2.5">
              <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                <div className="h-full bg-emerald-500 animate-progress rounded-full" />
              </div>
              <p className="text-[10px] text-slate-500 uppercase tracking-widest font-semibold animate-pulse">
                Taking you to {isAdminPortal ? "Admin" : "Faculty"} Sign-In...
              </p>
            </div>
          </div>
        </div>
      )}

      {/* MAIN 2-STAGE 3D ACTIVATION CARD */}
      <div className="lt3d-reg-stage w-full h-full flex flex-col items-center justify-center lt3d-reg-enter relative">
        <div
          className={`w-full max-w-md sm:max-w-lg relative z-40 lt3d-reg-wrapper ${cardMotionClass}`}
          onPointerMove={handleCardPointerMove}
          onPointerLeave={handleCardPointerLeave}
        >
          <div ref={tiltSurfaceRef} className="lt3d-reg-tilt relative w-full">
            <div key={errorShakeKey} className={errorShakeKey > 0 && error ? 'lt3d-reg-recoil' : ''}>
              <div className="relative lt3d-reg-card rounded-3xl p-6 sm:p-7 w-full overflow-hidden">
                {/* Specular Glass Glare Overlay */}
                <div
                  ref={glareRef}
                  aria-hidden="true"
                  className="absolute inset-0 rounded-3xl pointer-events-none opacity-0 z-30"
                />

                {/* Top Precision Laser Accent */}
                <div
                  className={`absolute top-0 inset-x-10 h-[3px] rounded-b-full transition-colors duration-300 ${
                    error
                      ? 'bg-gradient-to-r from-transparent via-rose-500 to-transparent'
                      : step === 2 || idJustVerified
                        ? 'bg-gradient-to-r from-transparent via-emerald-500 to-transparent'
                        : isAdminPortal
                          ? 'bg-gradient-to-r from-transparent via-indigo-500 to-transparent'
                          : 'bg-gradient-to-r from-transparent via-blue-500 to-transparent'
                  }`}
                />

                {/* Symmetrical 2-Step Activation Progress Bar */}
                <div className="flex items-center justify-center gap-2 mb-4">
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-extrabold tracking-wide border transition-colors ${
                      step === 2 || idJustVerified
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                        : 'bg-blue-50 border-blue-200 text-blue-700'
                    }`}
                  >
                    {step === 2 || idJustVerified ? (
                      <CheckCircle2 className="w-3 h-3" />
                    ) : (
                      <span className="w-1.5 h-1.5 rounded-full bg-blue-600" />
                    )}
                    1. Verify Roster ID
                  </span>
                  <span
                    className={`w-5 h-[2px] rounded-full transition-colors ${
                      step === 2 ? 'bg-emerald-400' : 'bg-slate-200'
                    }`}
                  />
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-extrabold tracking-wide border transition-colors ${
                      step === 2
                        ? 'bg-blue-50 border-blue-200 text-blue-700'
                        : 'bg-slate-100 border-slate-200 text-slate-400'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        step === 2 ? 'bg-blue-600 animate-pulse' : 'bg-slate-300'
                      }`}
                    />
                    2. Set Password &amp; PIN
                  </span>
                </div>

                {/* Smooth Accordion Error Banner */}
                <div
                  className={`grid transition-[grid-template-rows,opacity,margin] duration-200 ease-out ${
                    error ? 'grid-rows-[1fr] opacity-100 mb-4' : 'grid-rows-[0fr] opacity-0 mb-0'
                  }`}
                >
                  <div className="overflow-hidden">
                    <div className="bg-rose-50 text-rose-600 px-3 py-2.5 rounded-xl text-[11px] font-bold text-center border border-rose-200 flex items-center justify-center gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{error || lastError}</span>
                    </div>
                  </div>
                </div>

                {step === 1 ? (
                  /* =========================================================
                     STAGE 1: ROSTER ID VERIFICATION
                     ========================================================= */
                  <div>
                    <div className="text-center mb-5">
                      <Realistic3DRegisterCore mode={coreMode} isAdmin={isAdminPortal} />

                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[9.5px] font-extrabold uppercase tracking-wider mt-1.5 mb-1.5 border ${
                          isAdminPortal
                            ? "bg-indigo-50 border-indigo-200 text-indigo-700"
                            : "bg-blue-50 border-blue-200 text-blue-700"
                        }`}
                      >
                        {isAdminPortal ? <ShieldCheck className="w-3 h-3" /> : <BadgeCheck className="w-3 h-3" />}
                        {isAdminPortal ? "Pre-Authorized Admin / Tech Activation" : "Official University Roster Activation"}
                      </span>

                      <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
                        {isAdminPortal ? "Activate Admin Account" : "Activate Instructor Account"}
                      </h2>
                      <p className="text-xs text-slate-500 mt-1 font-medium">
                        {isAdminPortal
                          ? "Enter your pre-authorized Admin / Technician ID Number to unlock account setup"
                          : "Enter your official Faculty / Employee ID Number to unlock account setup"}
                      </p>
                    </div>

                    <form onSubmit={(e) => void handleVerifyId(e)} className="space-y-4">
                      <div>
                        <label className="block text-[10px] font-extrabold text-slate-700 uppercase tracking-wider mb-1.5">
                          {isAdminPortal ? "Authorized Admin / Technician ID Number" : "Official Faculty / Employee ID Number"}
                        </label>
                        <div className="relative group">
                          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 group-focus-within:text-blue-600 transition-colors pointer-events-none" />
                          <input
                            type="text"
                            autoFocus
                            value={institutionalId}
                            onChange={(e) => {
                              setInstitutionalId(e.target.value.toUpperCase());
                              if (verifiedProfile) setVerifiedProfile(null);
                              clearError();
                            }}
                            placeholder={`e.g., ${sampleId}`}
                            disabled={isVerifying || idJustVerified}
                            className={`w-full bg-slate-50/90 border-2 text-slate-900 placeholder-slate-400 text-xs sm:text-sm rounded-xl pl-10 pr-3.5 py-2.5 outline-none shadow-[inset_0_2px_4px_rgba(15,23,42,0.05)] focus:bg-white focus:ring-4 font-mono font-bold tracking-wider uppercase transition-all ${
                              error
                                ? 'border-rose-300 focus:border-rose-500 focus:ring-rose-500/15'
                                : 'border-slate-200 focus:border-blue-500 focus:ring-blue-500/15'
                            }`}
                            required
                          />
                        </div>
                      </div>

                      <button
                        type="submit"
                        disabled={isVerifying || idJustVerified || !institutionalId.trim()}
                        className={`w-full font-extrabold py-3 rounded-xl text-xs sm:text-sm tracking-wide flex items-center justify-center gap-2 cursor-pointer ${
                          idJustVerified
                            ? 'bg-gradient-to-b from-emerald-500 to-emerald-600 text-white lt3d-reg-btn-ok'
                            : 'bg-gradient-to-b from-blue-500 to-blue-600 text-white lt3d-reg-btn disabled:opacity-55 disabled:cursor-not-allowed'
                        }`}
                      >
                        {idJustVerified ? (
                          <>
                            <CheckCircle2 className="w-4 h-4" />
                            <span>Identity Verified — Opening Setup...</span>
                          </>
                        ) : isVerifying ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>Verifying Roster ID...</span>
                          </>
                        ) : (
                          <span>Verify Roster ID</span>
                        )}
                      </button>
                    </form>
                  </div>
                ) : (
                  /* =========================================================
                     STAGE 2: VERIFIED PROFILE + PASSWORD & 6-DIGIT PIN SETUP
                     ========================================================= */
                  <div className="space-y-4">
                    {/* Verified Identity Summary Banner */}
                    {verifiedProfile && (
                      <div className="p-3.5 rounded-2xl bg-emerald-50/95 border-2 border-emerald-200 shadow-[0_4px_0_#a7f3d0] text-left">
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span className="inline-flex items-center gap-1.5 text-[10.5px] font-black text-emerald-800 uppercase tracking-wide">
                            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                            {isAdminPortal ? "Admin Authority Verified" : "Roster Identity Verified"}
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-emerald-600 text-white font-mono text-[10px] font-bold">
                            {verifiedProfile.institutionalId}
                          </span>
                        </div>
                        <p className="text-sm font-black text-slate-900">{verifiedProfile.fullName}</p>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-[11px] text-slate-600">
                          <span className="inline-flex items-center gap-1">
                            <Building2 className="w-3.5 h-3.5 text-emerald-600" /> {verifiedProfile.department}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="w-3.5 h-3.5 text-emerald-600" /> {campus}
                          </span>
                        </div>
                      </div>
                    )}

                    <form onSubmit={handleRegister} className="space-y-3.5">
                      <div>
                        <label className="block text-[10px] font-extrabold text-slate-700 uppercase tracking-wider mb-1">
                          Institutional Email (Editable)
                        </label>
                        <div className="relative group">
                          <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 group-focus-within:text-blue-600 transition-colors pointer-events-none" />
                          <input
                            type="email"
                            value={email}
                            onChange={(e) => {
                              setEmail(e.target.value);
                              clearError();
                            }}
                            placeholder={isAdminPortal ? "admin@jrmsu.edu.ph" : "faculty@jrmsu.edu.ph"}
                            className="w-full bg-slate-50/90 border-2 border-slate-200 text-slate-900 placeholder-slate-400 text-xs rounded-xl pl-10 pr-3.5 py-2.5 outline-none shadow-[inset_0_2px_4px_rgba(15,23,42,0.05)] focus:border-blue-500 focus:bg-white focus:ring-4 focus:ring-blue-500/15 transition-all font-medium"
                            required
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[10px] font-extrabold text-slate-700 uppercase tracking-wider mb-1">
                            Password
                          </label>
                          <div className="relative group">
                            <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 group-focus-within:text-blue-600 transition-colors pointer-events-none" />
                            <input
                              type={showPassword ? "text" : "password"}
                              value={password}
                              onFocus={() => setFocusedField('password')}
                              onBlur={() => setFocusedField('none')}
                              onChange={(e) => {
                                setPassword(e.target.value);
                                clearError();
                              }}
                              placeholder="Min. 6 characters"
                              className="w-full bg-slate-50/90 border-2 border-slate-200 text-slate-900 placeholder-slate-400 text-xs rounded-xl pl-10 pr-9 py-2.5 outline-none shadow-[inset_0_2px_4px_rgba(15,23,42,0.05)] focus:border-blue-500 focus:bg-white focus:ring-4 focus:ring-blue-500/15 transition-all font-medium"
                              required
                            />
                            <button
                              type="button"
                              onClick={() => setShowPassword(!showPassword)}
                              aria-label={showPassword ? "Hide password" : "Show password"}
                              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                            >
                              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                            </button>
                          </div>
                        </div>

                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label className="text-[10px] font-extrabold text-slate-700 uppercase tracking-wider">
                              Confirm Password
                            </label>
                            {passwordsMatch && (
                              <span className="inline-flex items-center gap-0.5 text-[9.5px] font-extrabold text-emerald-600">
                                <Check className="w-3 h-3" /> Match
                              </span>
                            )}
                            {passwordsMismatch && (
                              <span className="text-[9.5px] font-extrabold text-rose-500">Mismatch</span>
                            )}
                          </div>
                          <div className="relative group">
                            <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 group-focus-within:text-blue-600 transition-colors pointer-events-none" />
                            <input
                              type={showConfirmPassword ? "text" : "password"}
                              value={confirmPassword}
                              onFocus={() => setFocusedField('password')}
                              onBlur={() => setFocusedField('none')}
                              onChange={(e) => {
                                setConfirmPassword(e.target.value);
                                clearError();
                              }}
                              placeholder="Re-type password"
                              className={`w-full bg-slate-50/90 border-2 text-slate-900 placeholder-slate-400 text-xs rounded-xl pl-10 pr-9 py-2.5 outline-none shadow-[inset_0_2px_4px_rgba(15,23,42,0.05)] focus:bg-white focus:ring-4 transition-all font-medium ${
                                passwordsMismatch
                                  ? 'border-rose-300 focus:border-rose-500 focus:ring-rose-500/15'
                                  : passwordsMatch
                                    ? 'border-emerald-300 focus:border-emerald-500 focus:ring-emerald-500/15'
                                    : 'border-slate-200 focus:border-blue-500 focus:ring-blue-500/15'
                              }`}
                              required
                            />
                            <button
                              type="button"
                              onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                              aria-label={showConfirmPassword ? "Hide confirm password" : "Show confirm password"}
                              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                            >
                              {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* 6-SLOT 3D RECESSED SECURITY PIN MATRIX */}
                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <label className="text-[10px] font-extrabold text-slate-700 uppercase tracking-wider flex items-center gap-1">
                            <Key className="w-3 h-3 text-blue-600" />
                            <span>{isAdminPortal ? "6-Digit Admin Authority PIN" : "6-Digit Security PIN"}</span>
                          </label>
                          <span className="text-[10px] font-mono font-bold text-slate-400">
                            {pin.length} / 6
                          </span>
                        </div>

                        <div
                          onClick={() => pinInputRef.current?.focus({ preventScroll: true })}
                          className="relative w-full cursor-text"
                        >
                          <input
                            ref={pinInputRef}
                            type="password"
                            maxLength={6}
                            minLength={6}
                            autoComplete="off"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            aria-label="6-digit Security PIN"
                            value={pin}
                            onFocus={() => setIsPinFocused(true)}
                            onBlur={() => setIsPinFocused(false)}
                            onChange={(e) => {
                              setPin(e.target.value.replace(/\D/g, '').slice(0, 6));
                              clearError();
                            }}
                            onPaste={(e) => e.preventDefault()}
                            onCopy={(e) => e.preventDefault()}
                            onCut={(e) => e.preventDefault()}
                            className="absolute inset-0 w-full h-full opacity-0 z-20 cursor-pointer"
                            required
                          />

                          <div className="grid grid-cols-6 gap-2 relative z-10 pointer-events-none">
                            {[0, 1, 2, 3, 4, 5].map((idx) => {
                              const filled = idx < pin.length;
                              const isCurrent = isPinFocused && idx === pin.length;
                              return (
                                <div
                                  key={idx}
                                  className={`h-11 rounded-xl border-2 flex items-center justify-center lt3d-reg-pin-slot ${
                                    filled
                                      ? 'bg-blue-50 border-blue-500 lt3d-reg-pin-filled'
                                      : isCurrent
                                        ? 'bg-white border-blue-500 ring-2 ring-blue-500/20'
                                        : 'bg-slate-50 border-slate-200'
                                  }`}
                                >
                                  {filled ? (
                                    <span className="w-2.5 h-2.5 rounded-full bg-blue-600 animate-reg-pin-dot" />
                                  ) : isCurrent ? (
                                    <span className="w-0.5 h-4 rounded-full bg-blue-600 animate-reg-caret" />
                                  ) : (
                                    <span className="w-1.5 h-1.5 rounded-full bg-slate-300" />
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>

                        <p className="text-[10px] text-slate-500 mt-1.5">
                          Required for 2-stage security verification during {isAdminPortal ? "Admin" : "Faculty"} sign-in.
                        </p>
                      </div>

                      <div className="flex items-center gap-2.5 pt-1">
                        <button
                          type="button"
                          onClick={handleBackToVerify}
                          disabled={isLoading}
                          className="px-3.5 py-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs flex items-center gap-1.5 transition cursor-pointer shrink-0 disabled:opacity-50"
                        >
                          <ArrowLeft className="w-3.5 h-3.5" />
                          <span>Change ID</span>
                        </button>

                        <button
                          type="submit"
                          disabled={isLoading || pin.length !== 6}
                          className="flex-1 bg-gradient-to-b from-blue-500 to-blue-600 text-white font-extrabold py-3 rounded-xl text-xs sm:text-sm tracking-wide lt3d-reg-btn flex items-center justify-center gap-2 disabled:opacity-55 disabled:cursor-not-allowed cursor-pointer"
                        >
                          {isLoading ? (
                            <>
                              <Loader2 className="w-4 h-4 animate-spin" />
                              <span>Activating...</span>
                            </>
                          ) : isAdminPortal ? (
                            <span>Activate Admin Account</span>
                          ) : (
                            <span>Activate Instructor Account</span>
                          )}
                        </button>
                      </div>
                    </form>
                  </div>
                )}

                <div className="mt-5 pt-3.5 border-t border-slate-200/80 text-center space-y-1">
                  <p className="text-xs text-slate-500">
                    Already have an account?{' '}
                    <Link to={`/login/${authRole}`} className="font-extrabold text-blue-600 hover:underline">
                      Sign in
                    </Link>
                  </p>
                  <p className="text-[10px] text-slate-400">
                    {isAdminPortal
                      ? "Only Admin / Technician IDs pre-authorized by an existing System Administrator can activate an account."
                      : "Students do not need an account — scan any workstation QR code directly."}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </AuthLayout>
  );
};

export default RegisterPage;