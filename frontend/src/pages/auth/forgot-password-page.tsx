import React, { useState, useEffect, useRef, useCallback } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Link, useParams, useNavigate } from "react-router-dom";
import {
  Mail, ArrowLeft, Send, Loader2, KeyRound, Lock, Eye, EyeOff,
  CheckCircle2, ShieldCheck, RefreshCw, AlertCircle, Check, Key, X
} from "lucide-react";
import { AuthLayout, AuthRole } from '@/layouts/AuthLayout';
import apiClient from "@/lib/api-client";

type CardMotion = 'idle' | 'out-left' | 'in-right' | 'out-right' | 'in-left';
type RecoveryCoreMode = 'email' | 'otp' | 'password' | 'password-shield' | 'loading' | 'error' | 'success';

const formatNameFromEmail = (rawEmail: string): string => {
  const local = (rawEmail || "").split("@")[0] || "";
  const cleaned = local
    .replace(/[._-]+/g, " ")
    .replace(/\d+/g, "")
    .trim();
  if (!cleaned) return "LabTrack User";
  return cleaned
    .split(/\s+/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
};

// ============================================================================
// REACT 3D GMAIL EMAIL COMPONENT (SENT VIA API; BACKEND INJECTS REAL DB NAME + OTP)
// ============================================================================
const RecoveryGmailEmailTemplate: React.FC<{ roleLabel: string }> = ({ roleLabel }) => {
  const digitTokens = ["{{D0}}", "{{D1}}", "{{D2}}", "{{D3}}", "{{D4}}", "{{D5}}"];

  return (
    <html>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
      </head>
      <body
        style={{
          margin: 0,
          padding: 0,
          backgroundColor: "#020617",
          fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
        }}
      >
        <table
          role="presentation"
          width="100%"
          cellSpacing={0}
          cellPadding={0}
          style={{
            background: "radial-gradient(circle at top, #0f172a 0%, #020617 70%)",
            padding: "36px 16px",
          }}
        >
          <tbody>
            <tr>
              <td align="center">
                {/* 3D Elevated Recovery Card Matching ForgotPasswordPage */}
                <table
                  role="presentation"
                  width="100%"
                  cellSpacing={0}
                  cellPadding={0}
                  style={{
                    maxWidth: "520px",
                    borderRadius: "24px",
                    background: "linear-gradient(155deg, #0f172a 0%, #172554 55%, #0c192c 100%)",
                    border: "1.5px solid rgba(56, 189, 248, 0.42)",
                    boxShadow: "0 12px 0 #020617, 0 28px 60px rgba(0, 0, 0, 0.68)",
                    overflow: "hidden",
                  }}
                >
                  <tbody>
                    {/* Top Blue-Cyan Specular Bar */}
                    <tr>
                      <td
                        style={{
                          height: "4px",
                          background: "linear-gradient(90deg, #2563eb, #06b6d4, #38bdf8)",
                        }}
                      />
                    </tr>

                    {/* 3D Brand Header */}
                    <tr>
                      <td style={{ padding: "28px 32px 14px", textAlign: "center" }}>
                        <div
                          style={{
                            display: "inline-block",
                            padding: "10px 20px",
                            borderRadius: "14px",
                            background: "linear-gradient(180deg, #2563eb 0%, #1e3a8a 100%)",
                            border: "1px solid rgba(125, 211, 252, 0.45)",
                            boxShadow: "0 5px 0 #172554, 0 12px 24px rgba(37, 99, 235, 0.42)",
                            color: "#ffffff",
                            fontSize: "15px",
                            fontWeight: 900,
                            letterSpacing: "3px",
                          }}
                        >
                          LABTRACK
                        </div>
                        <p
                          style={{
                            margin: "12px 0 0",
                            color: "#7dd3fc",
                            fontSize: "11px",
                            fontWeight: 700,
                            letterSpacing: "2px",
                            textTransform: "uppercase",
                          }}
                        >
                          {roleLabel} Security Verification
                        </p>
                      </td>
                    </tr>

                    {/* Real Name Greeting (Injected from PostgreSQL) */}
                    <tr>
                      <td style={{ padding: "8px 32px 18px", color: "#e2e8f0" }}>
                        <h1
                          style={{
                            margin: "0 0 10px",
                            fontSize: "22px",
                            fontWeight: 800,
                            color: "#ffffff",
                          }}
                        >
                          Hello, {"{{NAME}}"}!
                        </h1>
                        <p
                          style={{
                            margin: 0,
                            fontSize: "14px",
                            lineHeight: 1.6,
                            color: "#94a3b8",
                          }}
                        >
                          We received a password reset request for your LabTrack account (
                          <strong style={{ color: "#e2e8f0" }}>{"{{EMAIL}}"}</strong>). Enter the 6-digit
                          verification code below to continue:
                        </p>
                      </td>
                    </tr>

                    {/* 3D Raised 6-Digit OTP Tiles */}
                    <tr>
                      <td align="center" style={{ padding: "6px 20px 26px" }}>
                        <table role="presentation" cellSpacing={0} cellPadding={0}>
                          <tbody>
                            <tr>
                              {digitTokens.map((token, idx) => (
                                <td key={idx} align="center" style={{ padding: "0 4px" }}>
                                  <div
                                    style={{
                                      width: "44px",
                                      height: "54px",
                                      lineHeight: "54px",
                                      borderRadius: "12px",
                                      background: "linear-gradient(180deg, #1e293b 0%, #0f172a 100%)",
                                      border: "1.5px solid #38bdf8",
                                      boxShadow:
                                        "0 6px 0 #0284c7, 0 12px 20px rgba(2, 132, 199, 0.35), inset 0 1px 0 rgba(255, 255, 255, 0.22)",
                                      color: "#ffffff",
                                      fontFamily: "'Courier New', Courier, monospace",
                                      fontSize: "26px",
                                      fontWeight: 900,
                                      textAlign: "center",
                                    }}
                                  >
                                    {token}
                                  </div>
                                </td>
                              ))}
                            </tr>
                          </tbody>
                        </table>
                        <p
                          style={{
                            margin: "18px 0 0",
                            fontSize: "12px",
                            color: "#38bdf8",
                            fontWeight: 700,
                          }}
                        >
                          Valid for 10 minutes &bull; Do not share this code with anyone
                        </p>
                      </td>
                    </tr>

                    {/* Footer */}
                    <tr>
                      <td
                        style={{
                          padding: "18px 32px 26px",
                          borderTop: "1px solid rgba(56, 189, 248, 0.18)",
                          backgroundColor: "rgba(2, 6, 23, 0.5)",
                          textAlign: "center",
                        }}
                      >
                        <p
                          style={{
                            margin: 0,
                            fontSize: "11.5px",
                            lineHeight: 1.5,
                            color: "#64748b",
                          }}
                        >
                          If you did not request this password reset, you can safely ignore this email.
                          <br />
                          <strong style={{ color: "#94a3b8" }}>
                            Secured by JRMSU IT Infrastructure &bull; LabTrack
                          </strong>
                        </p>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </td>
            </tr>
          </tbody>
        </table>
      </body>
    </html>
  );
};

// ============================================================================
// REALISTIC ISOMETRIC RECOVERY WORKSTATION CORE (REACTS TO LIVE RECOVERY STEP)
// ============================================================================
const Realistic3DRecoveryCore: React.FC<{ mode: RecoveryCoreMode }> = ({ mode }) => {
  const isError = mode === 'error';
  const isSuccess = mode === 'success';
  const isShield = mode === 'password-shield';
  const isLoading = mode === 'loading';
  const isOtp = mode === 'otp';

  const accent = isSuccess
    ? '#10b981'
    : isError
      ? '#f43f5e'
      : isShield
        ? '#818cf8'
        : isOtp
          ? '#06b6d4'
          : '#2563eb';

  const accentBright = isSuccess
    ? '#6ee7b7'
    : isError
      ? '#fda4af'
      : isShield
        ? '#c7d2fe'
        : '#7dd3fc';

  const screenTop = isSuccess
    ? '#059669'
    : isError
      ? '#be123c'
      : isShield
        ? '#3730a3'
        : isOtp
          ? '#0e7490'
          : '#1d4ed8';

  const screenBottom = isSuccess
    ? '#022c22'
    : isError
      ? '#4c0519'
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

      {isSuccess && (
        <span className="absolute inset-1 rounded-full border-2 border-emerald-400/80 animate-fp-shockwave pointer-events-none" />
      )}

      <svg
        viewBox="0 0 200 136"
        className="w-full h-full relative z-10 lt3d-fp-float drop-shadow-[0_12px_16px_rgba(15,23,42,0.36)]"
      >
        <defs>
          <linearGradient id="fpCoreDesk" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#334155" />
            <stop offset="55%" stopColor="#1e293b" />
            <stop offset="100%" stopColor="#0f172a" />
          </linearGradient>
          <linearGradient id="fpCoreScreen" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={screenTop} />
            <stop offset="100%" stopColor={screenBottom} />
          </linearGradient>
          <linearGradient id="fpCoreTower" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#334155" />
            <stop offset="100%" stopColor="#0f172a" />
          </linearGradient>
          <linearGradient id="fpCoreGlass" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.26" />
            <stop offset="50%" stopColor="#ffffff" stopOpacity="0.04" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* Extruded Isometric Desk Base */}
        <g>
          <polygon points="100,128 18,98 100,68 182,98" fill="#020617" fillOpacity="0.32" />
          <polygon
            points="100,118 20,90 100,62 180,90"
            fill="url(#fpCoreDesk)"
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
            className="lt3d-fp-trace"
          />
        </g>

        {/* Tempered-Glass Tower */}
        <g>
          <polygon points="134,26 156,18 174,24 152,32" fill="#475569" stroke="#94a3b8" strokeWidth="0.8" />
          <polygon points="134,26 152,32 152,92 134,86" fill="#020617" stroke={accent} strokeWidth="1.3" />
          <polygon points="152,32 174,24 174,84 152,92" fill="url(#fpCoreTower)" stroke="#475569" strokeWidth="1" />
          <line x1="163" y1="32" x2="163" y2="81" stroke={accentBright} strokeWidth="2.4" strokeLinecap="round" />
          <circle cx="163" cy="29" r="2.1" fill="#ffffff" className={isLoading ? 'animate-ping' : ''} />
          <circle cx="163" cy="29" r="2" fill="#ffffff" />

          <g
            className={isLoading ? 'lt3d-fp-spin-fast' : 'lt3d-fp-spin-slow'}
            style={{ transformOrigin: '143px 46px' }}
          >
            <circle cx="143" cy="46" r="5.5" fill="none" stroke={accentBright} strokeWidth="1.5" strokeDasharray="3 2" />
            <line x1="143" y1="41.5" x2="143" y2="50.5" stroke={accentBright} strokeWidth="1.1" />
            <line x1="138.5" y1="46" x2="147.5" y2="46" stroke={accentBright} strokeWidth="1.1" />
          </g>
          <g
            className={isLoading ? 'lt3d-fp-spin-fast' : 'lt3d-fp-spin-rev'}
            style={{ transformOrigin: '143px 74px' }}
          >
            <circle cx="143" cy="74" r="5.5" fill="none" stroke={accent} strokeWidth="1.5" strokeDasharray="3 2" />
            <line x1="143" y1="69.5" x2="143" y2="78.5" stroke={accent} strokeWidth="1.1" />
            <line x1="138.5" y1="74" x2="147.5" y2="74" stroke={accent} strokeWidth="1.1" />
          </g>
        </g>

        {/* Angled Recovery Monitor */}
        <g>
          <polygon points="72,94 96,86 108,90 84,98" fill="#475569" />
          <polygon points="82,69 91,66 91,90 82,93" fill="#334155" />
          <polygon points="30,28 118,9 124,12 36,31" fill="#64748b" />
          <polygon points="118,9 124,12 124,66 118,63" fill="#1e293b" />
          <polygon points="30,28 118,9 118,64 30,83" fill="#0f172a" stroke="#94a3b8" strokeWidth="1.5" />
          <polygon points="34,31 114,14 114,60 34,77" fill="url(#fpCoreScreen)" stroke={accentBright} strokeWidth="0.9" />
          <polygon points="34,31 78,21 56,72 34,77" fill="url(#fpCoreGlass)" />

          <g transform="translate(38, 36) skewY(-12.2)">
            <rect x="0" y="0" width="70" height="6.5" rx="1.5" fill="#020617" fillOpacity="0.55" />
            <circle cx="4" cy="3.2" r="1.2" fill="#f43f5e" />
            <circle cx="8" cy="3.2" r="1.2" fill="#38bdf8" />
            <circle cx="12" cy="3.2" r="1.2" fill="#10b981" />
            <text x="67" y="4.8" textAnchor="end" fill="#e2e8f0" fontSize="4.8" fontFamily="monospace" fontWeight="900">
              {isSuccess ? 'UPDATED' : isError ? 'FAILED' : isShield ? 'ENCRYPTED' : isOtp ? 'OTP CHECK' : isLoading ? 'SENDING' : 'RECOVERY'}
            </text>

            {isSuccess ? (
              <path
                d="M 27,23 L 33,29 L 45,16"
                fill="none"
                stroke="#6ee7b7"
                strokeWidth="3.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="animate-fp-check"
              />
            ) : isShield ? (
              <g>
                <rect x="26" y="19" width="18" height="13" rx="2.5" fill="#e0e7ff" />
                <path d="M 30,19 V 15 A 5,5 0 0 1 40,15 V 19" fill="none" stroke="#c7d2fe" strokeWidth="2.4" strokeLinecap="round" />
                <circle cx="35" cy="25.5" r="1.7" fill="#312e81" />
              </g>
            ) : isError ? (
              <path d="M 29,16 L 41,28 M 41,16 L 29,28" stroke="#fecdd3" strokeWidth="3" strokeLinecap="round" />
            ) : isOtp ? (
              <g>
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <rect
                    key={i}
                    x={6 + i * 10}
                    y="17"
                    width="7.5"
                    height="12"
                    rx="1.6"
                    fill="#ffffff"
                    fillOpacity="0.22"
                    stroke={accentBright}
                    strokeWidth="0.9"
                  />
                ))}
              </g>
            ) : (
              /* Crisp Mail Envelope Graphic */
              <g>
                <rect x="19" y="13" width="32" height="20" rx="2.5" fill="#ffffff" fillOpacity="0.16" stroke={accentBright} strokeWidth="1.2" />
                <polyline points="20,15 35,24 50,15" fill="none" stroke="#ffffff" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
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

export const ForgotPasswordPage: React.FC = () => {
  const navigate = useNavigate();
  const { role = "admin" } = useParams<{ role: string }>();
  const authRole = (role.toLowerCase() as AuthRole) || "admin";

  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [cardMotion, setCardMotion] = useState<CardMotion>('idle');

  const [email, setEmail] = useState("");
  const [recipientName, setRecipientName] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [isOtpFocused, setIsOtpFocused] = useState(false);

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [newPin, setNewPin] = useState("");
  const [isPinFocused, setIsPinFocused] = useState(false);
  const [focusedField, setFocusedField] = useState<'none' | 'password'>('none');

  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");
  const [lastError, setLastError] = useState("");
  const [errorShakeKey, setErrorShakeKey] = useState(0);
  const [infoMessage, setInfoMessage] = useState("");

  const otpInputRef = useRef<HTMLInputElement>(null);
  const pinInputRef = useRef<HTMLInputElement>(null);
  const tiltSurfaceRef = useRef<HTMLDivElement>(null);
  const glareRef = useRef<HTMLDivElement>(null);
  const timersRef = useRef<number[]>([]);

  // Spring-damped 60FPS pointer tilt (zero React re-renders)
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
        glareRef.current.style.background = `radial-gradient(circle 290px at ${cur.gx.toFixed(1)}% ${cur.gy.toFixed(1)}%, rgba(255,255,255,0.22), rgba(56,189,248,0.08) 45%, transparent 72%)`;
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
    if (e.pointerType !== 'mouse' || cardMotion !== 'idle' || step === 4) return;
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

  const transitionToStep = (targetStep: 1 | 2 | 3 | 4) => {
    if (targetStep === step) return;
    const forward = targetStep > step;
    resetTilt();
    startTiltLoop();
    setCardMotion(forward ? 'out-left' : 'out-right');

    schedule(() => {
      setStep(targetStep);
      setCardMotion(forward ? 'in-right' : 'in-left');

      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          setCardMotion('idle');
          if (targetStep === 2) {
            schedule(() => {
              otpInputRef.current?.focus({ preventScroll: true });
            }, 130);
          }
        });
      });
    }, 230);
  };

  // STEP 1: SEND 6-DIGIT VERIFICATION CODE TO GMAIL WITH REACT 3D TEMPLATE
  const handleSendCode = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (isLoading || cardMotion !== 'idle') return;
    if (!email.trim()) {
      showError("Please enter your registered Gmail address.");
      return;
    }

    clearError();
    setInfoMessage("");
    setIsLoading(true);

    try {
      const roleLabel = authRole === "admin" ? "Admin" : "Instructor";
      const emailTemplate = `<!DOCTYPE html>${renderToStaticMarkup(
        <RecoveryGmailEmailTemplate roleLabel={roleLabel} />
      )}`;

      const resp = await apiClient.post("/api/v1/auth/forgot-password", {
        email: email.trim().toLowerCase(),
        role: authRole,
        emailTemplate,
      });
      const payload = resp.data?.data || resp.data || {};
      const wasSmtpSent = Boolean(payload.smtpSent);

      // Extract real user name dynamically from PostgreSQL response (never hardcoded)
      const resolvedName = String(
        payload.userName ||
        payload.fullName ||
        payload.full_name ||
        payload.name ||
        payload.user?.fullName ||
        payload.user?.full_name ||
        payload.user?.name ||
        ""
      ).trim() || formatNameFromEmail(email.trim());

      setRecipientName(resolvedName);
      setInfoMessage(
        wasSmtpSent
          ? `A 6-digit verification code was sent to ${email.trim()}. Check your Gmail inbox.`
          : `Check your Gmail inbox (${email.trim()}) for the 6-digit verification code.`
      );
      if (step !== 2) {
        transitionToStep(2);
      }
    } catch (err: any) {
      const msg =
        err?.response?.data?.error?.message ||
        err?.response?.data?.message ||
        "Could not send verification code. Please verify your registered email address.";
      showError(msg);
    } finally {
      setIsLoading(false);
    }
  };

  // STEP 2: VERIFY 6-DIGIT CODE
  const handleVerifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading || cardMotion !== 'idle') return;
    if (otpCode.trim().length !== 6) {
      showError("Please enter the 6-digit verification code.");
      return;
    }

    clearError();
    setIsLoading(true);

    try {
      await apiClient.post("/api/v1/auth/verify-reset-code", {
        email: email.trim().toLowerCase(),
        code: otpCode.trim(),
      });
      transitionToStep(3);
    } catch (err: any) {
      const msg =
        err?.response?.data?.error?.message ||
        err?.response?.data?.message ||
        "Invalid or expired 6-digit verification code.";
      showError(msg);
    } finally {
      setIsLoading(false);
    }
  };

  // STEP 3: SAVE NEW PASSWORD (& OPTIONAL PIN) IN POSTGRESQL
  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading || cardMotion !== 'idle') return;
    clearError();

    if (newPassword.length < 6) {
      showError("New password must be at least 6 characters long.");
      return;
    }
    if (newPassword !== confirmPassword) {
      showError("Passwords do not match.");
      return;
    }
    if (newPin && newPin.length !== 6) {
      showError("If updating your Security PIN, it must be exactly 6 digits.");
      return;
    }

    setIsLoading(true);

    try {
      await apiClient.post("/api/v1/auth/reset-password", {
        email: email.trim().toLowerCase(),
        code: otpCode.trim(),
        newPassword,
        newPin: newPin.trim() || null,
      });
      transitionToStep(4);
      schedule(() => {
        navigate(`/login/${authRole}`);
      }, 2600);
    } catch (err: any) {
      const msg =
        err?.response?.data?.error?.message ||
        err?.response?.data?.message ||
        "Failed to reset password. Please try again.";
      showError(msg);
    } finally {
      setIsLoading(false);
    }
  };

  const displayName = recipientName || formatNameFromEmail(email);
  const passwordsMatch = confirmPassword.length > 0 && newPassword === confirmPassword;
  const passwordsMismatch = confirmPassword.length > 0 && newPassword !== confirmPassword;

  const coreMode: RecoveryCoreMode = step === 4
    ? 'success'
    : error
      ? 'error'
      : isLoading
        ? 'loading'
        : step === 3
          ? (focusedField === 'password' && !showPassword ? 'password-shield' : 'password')
          : step === 2
            ? 'otp'
            : 'email';

  const cardMotionClass =
    cardMotion === 'out-left'
      ? 'lt3d-fp-out-left'
      : cardMotion === 'in-right'
        ? 'lt3d-fp-in-right'
        : cardMotion === 'out-right'
          ? 'lt3d-fp-out-right'
          : cardMotion === 'in-left'
            ? 'lt3d-fp-in-left'
            : 'lt3d-fp-idle';

  return (
    <AuthLayout role={authRole}>
      <style>{`
        .lt3d-fp-stage {
          perspective: 1400px;
          perspective-origin: 50% 45%;
        }
        .lt3d-fp-wrapper {
          transform-style: preserve-3d;
          will-change: transform, opacity;
        }
        .lt3d-fp-idle {
          opacity: 1;
          transform: translate3d(0, 0, 0) rotateY(0deg) scale(1);
          transition: transform 420ms cubic-bezier(0.22, 1, 0.36, 1), opacity 300ms ease-out;
        }
        .lt3d-fp-out-left {
          opacity: 0;
          transform: translate3d(-26px, 0, -70px) rotateY(-24deg) scale(0.94);
          transition: transform 220ms cubic-bezier(0.4, 0, 1, 1), opacity 200ms ease-in;
          pointer-events: none;
        }
        .lt3d-fp-in-right {
          opacity: 0;
          transform: translate3d(26px, 0, -70px) rotateY(24deg) scale(0.94);
          transition: none;
          pointer-events: none;
        }
        .lt3d-fp-out-right {
          opacity: 0;
          transform: translate3d(26px, 0, -70px) rotateY(24deg) scale(0.94);
          transition: transform 220ms cubic-bezier(0.4, 0, 1, 1), opacity 200ms ease-in;
          pointer-events: none;
        }
        .lt3d-fp-in-left {
          opacity: 0;
          transform: translate3d(-26px, 0, -70px) rotateY(-24deg) scale(0.94);
          transition: none;
          pointer-events: none;
        }
        .lt3d-fp-tilt {
          transform-style: preserve-3d;
          will-change: transform;
        }
        .lt3d-fp-card {
          background: linear-gradient(180deg, rgba(255,255,255,0.98) 0%, rgba(244,248,253,0.96) 100%);
          border: 1.5px solid rgba(255,255,255,0.88);
          box-shadow:
            0 10px 0 rgba(148, 163, 184, 0.42),
            0 28px 60px -12px rgba(2, 6, 23, 0.52),
            inset 0 1.5px 0 rgba(255, 255, 255, 1);
        }
        .lt3d-fp-btn {
          box-shadow:
            0 4px 0 #1e3a8a,
            0 10px 22px rgba(37, 99, 235, 0.34),
            inset 0 1px 0 rgba(255, 255, 255, 0.38);
          transition: transform 160ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 160ms ease, filter 160ms ease;
        }
        .lt3d-fp-btn:hover:not(:disabled) {
          transform: translateY(-2px);
          filter: brightness(1.05);
          box-shadow:
            0 6px 0 #1e3a8a,
            0 16px 28px rgba(37, 99, 235, 0.42),
            inset 0 1px 0 rgba(255, 255, 255, 0.45);
        }
        .lt3d-fp-btn:active:not(:disabled) {
          transform: translateY(2px);
          box-shadow: 0 1px 0 #1e3a8a;
        }
        .lt3d-fp-btn-emerald {
          box-shadow:
            0 4px 0 #065f46,
            0 10px 22px rgba(16, 185, 129, 0.34),
            inset 0 1px 0 rgba(255, 255, 255, 0.38);
          transition: transform 160ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 160ms ease, filter 160ms ease;
        }
        .lt3d-fp-btn-emerald:hover:not(:disabled) {
          transform: translateY(-2px);
          filter: brightness(1.05);
          box-shadow:
            0 6px 0 #065f46,
            0 16px 28px rgba(16, 185, 129, 0.42),
            inset 0 1px 0 rgba(255, 255, 255, 0.45);
        }
        .lt3d-fp-btn-emerald:active:not(:disabled) {
          transform: translateY(2px);
          box-shadow: 0 1px 0 #065f46;
        }
        .lt3d-fp-slot {
          box-shadow: inset 0 2px 6px rgba(15, 23, 42, 0.1), 0 2px 0 rgba(203, 213, 225, 0.65);
          transition: transform 170ms cubic-bezier(0.22, 1, 0.36, 1), border-color 170ms ease, background-color 170ms ease, box-shadow 170ms ease;
        }
        .lt3d-fp-slot-filled {
          transform: translateY(-2px) scale(1.03);
          box-shadow: inset 0 1px 4px rgba(15, 23, 42, 0.08), 0 4px 10px rgba(37, 99, 235, 0.22), 0 3px 0 rgba(37, 99, 235, 0.38);
        }
        @keyframes lt3dFpEnter {
          0% { opacity: 0; transform: translate3d(0, 18px, -40px) rotateX(5deg) scale(0.96); }
          100% { opacity: 1; transform: translate3d(0, 0, 0) rotateX(0deg) scale(1); }
        }
        @keyframes lt3dFpRecoil {
          0%, 100% { transform: translate3d(0, 0, 0) rotateY(0deg); }
          18% { transform: translate3d(-7px, 0, 0) rotateY(-3.5deg); }
          38% { transform: translate3d(6px, 0, 0) rotateY(3deg); }
          58% { transform: translate3d(-4px, 0, 0) rotateY(-1.8deg); }
          78% { transform: translate3d(2px, 0, 0) rotateY(0.9deg); }
        }
        @keyframes lt3dFpFloat {
          0%, 100% { transform: translate3d(0, 0, 0); }
          50% { transform: translate3d(0, -3.5px, 0); }
        }
        @keyframes lt3dFpTrace { to { stroke-dashoffset: -28; } }
        @keyframes lt3dFpSpin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
        @keyframes lt3dFpSpinRev { from { transform: rotate(360deg); } to { transform: rotate(0deg); } }
        @keyframes fpShockwave { 0% { transform: scale(0.8); opacity: 0.85; } 100% { transform: scale(1.9); opacity: 0; } }
        @keyframes fpCheckDraw { 0% { stroke-dashoffset: 36; } 100% { stroke-dashoffset: 0; } }
        @keyframes fpPop { 0% { opacity: 0; transform: scale(0.35); } 65% { opacity: 1; transform: scale(1.18); } 100% { opacity: 1; transform: scale(1); } }
        @keyframes fpCaret { 0%, 49% { opacity: 1; } 50%, 100% { opacity: 0.15; } }
        @keyframes fpProgress { 0% { width: 0%; } 100% { width: 100%; } }

        .lt3d-fp-enter { animation: lt3dFpEnter 420ms cubic-bezier(0.22, 1, 0.36, 1) both; }
        .lt3d-fp-recoil { animation: lt3dFpRecoil 360ms cubic-bezier(0.36, 0.07, 0.19, 0.97) both; }
        .lt3d-fp-float { animation: lt3dFpFloat 3.6s ease-in-out infinite; }
        .lt3d-fp-trace { animation: lt3dFpTrace 1.9s linear infinite; }
        .lt3d-fp-spin-slow { animation: lt3dFpSpin 14s linear infinite; }
        .lt3d-fp-spin-fast { animation: lt3dFpSpin 0.9s linear infinite; }
        .lt3d-fp-spin-rev { animation: lt3dFpSpinRev 9s linear infinite; }
        .animate-fp-shockwave { animation: fpShockwave 600ms cubic-bezier(0.16, 1, 0.3, 1) forwards; }
        .animate-fp-check { stroke-dasharray: 36; stroke-dashoffset: 36; animation: fpCheckDraw 300ms ease-out forwards; }
        .animate-fp-pop { animation: fpPop 200ms cubic-bezier(0.22, 1, 0.36, 1) both; }
        .animate-fp-caret { animation: fpCaret 1s ease-in-out infinite; }
        .animate-fp-progress { animation: fpProgress 2.6s linear forwards; }
      `}</style>

      <div className="lt3d-fp-stage w-full h-full flex flex-col items-center justify-center lt3d-fp-enter relative">
        <div
          className={`w-full max-w-md relative z-40 lt3d-fp-wrapper ${cardMotionClass}`}
          onPointerMove={handleCardPointerMove}
          onPointerLeave={handleCardPointerLeave}
        >
          <div ref={tiltSurfaceRef} className="lt3d-fp-tilt relative w-full">
            <div key={errorShakeKey} className={errorShakeKey > 0 && error ? 'lt3d-fp-recoil' : ''}>
              <div className="relative lt3d-fp-card rounded-3xl p-6 sm:p-7 w-full overflow-hidden">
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
                      : step === 4 || step === 3
                        ? 'bg-gradient-to-r from-transparent via-emerald-500 to-transparent'
                        : step === 2
                          ? 'bg-gradient-to-r from-transparent via-cyan-500 to-transparent'
                          : 'bg-gradient-to-r from-transparent via-blue-500 to-transparent'
                  }`}
                />

                {/* SYMMETRICAL 3-STEP PROGRESS BAR */}
                {step < 4 && (
                  <div className="flex items-center justify-between gap-2 mb-5">
                    {[
                      { num: 1, label: "Gmail" },
                      { num: 2, label: "6-Digit Code" },
                      { num: 3, label: "New Password" },
                    ].map((s) => {
                      const done = step > s.num;
                      const active = step === s.num;
                      return (
                        <div key={s.num} className="flex-1 flex flex-col items-center gap-1">
                          <div
                            className={`w-full h-1.5 rounded-full transition-all duration-300 ${
                              done
                                ? "bg-emerald-500"
                                : active
                                  ? "bg-blue-600"
                                  : "bg-slate-200"
                            }`}
                          />
                          <span
                            className={`text-[9.5px] font-extrabold uppercase tracking-wider flex items-center gap-1 ${
                              done
                                ? "text-emerald-600"
                                : active
                                  ? "text-blue-600"
                                  : "text-slate-400"
                            }`}
                          >
                            {done && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                            {s.num}. {s.label}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* SMOOTH ACCORDION ERROR BANNER */}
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

                {/* ===========================================================
                    STEP 1: ENTER REGISTERED GMAIL ADDRESS
                   =========================================================== */}
                {step === 1 && (
                  <>
                    <div className="text-center mb-5">
                      <Realistic3DRecoveryCore mode={coreMode} />
                      <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight mt-1">
                        Forgot Password?
                      </h2>
                      <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                        Enter your registered Gmail address and we will send a{" "}
                        <strong className="text-slate-700">6-digit verification code</strong> to reset your password.
                      </p>
                    </div>

                    <form onSubmit={(e) => void handleSendCode(e)} className="space-y-4">
                      <div>
                        <label className="block text-[10px] font-extrabold text-slate-700 uppercase tracking-wider mb-1.5">
                          Registered Gmail / Institutional Email
                        </label>
                        <div className="relative group">
                          <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 group-focus-within:text-blue-600 transition-colors pointer-events-none" />
                          <input
                            type="email"
                            autoFocus
                            value={email}
                            onChange={(e) => {
                              setEmail(e.target.value);
                              clearError();
                            }}
                            disabled={isLoading}
                            placeholder="yourname@gmail.com"
                            className={`w-full bg-slate-50/90 border-2 text-slate-900 placeholder-slate-400 text-xs sm:text-sm rounded-xl pl-10 pr-4 py-2.5 outline-none shadow-[inset_0_2px_4px_rgba(15,23,42,0.05)] focus:bg-white focus:ring-4 transition-all font-semibold ${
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
                        disabled={isLoading}
                        className="w-full bg-gradient-to-b from-blue-500 to-blue-600 text-white font-extrabold py-3 rounded-xl lt3d-fp-btn flex items-center justify-center gap-2 text-xs sm:text-sm disabled:opacity-60 cursor-pointer"
                      >
                        {isLoading ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>Sending 6-Digit Code...</span>
                          </>
                        ) : (
                          <>
                            <span>Send 6-Digit Verification Code</span>
                            <Send className="w-4 h-4" />
                          </>
                        )}
                      </button>
                    </form>
                  </>
                )}

                {/* ===========================================================
                    STEP 2: ENTER 6-DIGIT VERIFICATION CODE FROM GMAIL
                   =========================================================== */}
                {step === 2 && (
                  <>
                    <div className="text-center mb-4">
                      <Realistic3DRecoveryCore mode={coreMode} />
                      <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight mt-1">
                        Enter 6-Digit Code
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {infoMessage || `We sent a 6-digit code to ${email}`}
                      </p>
                    </div>

                    <form onSubmit={handleVerifyCode} className="space-y-4">
                      {/* PERFECTLY ALIGNED 6-SLOT OTP CODE MATRIX (PASTE-FRIENDLY) */}
                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <label className="text-[10px] font-extrabold text-slate-700 uppercase tracking-wider flex items-center gap-1">
                            <KeyRound className="w-3 h-3 text-blue-600" />
                            <span>6-Digit Verification Code</span>
                          </label>
                          <span className="text-[10px] font-mono font-bold text-slate-400">
                            {otpCode.length} / 6
                          </span>
                        </div>

                        <div
                          onClick={() => otpInputRef.current?.focus({ preventScroll: true })}
                          className="relative w-full cursor-text"
                        >
                          <input
                            ref={otpInputRef}
                            type="text"
                            maxLength={6}
                            inputMode="numeric"
                            pattern="[0-9]*"
                            autoComplete="one-time-code"
                            aria-label="6-Digit Verification Code"
                            value={otpCode}
                            onFocus={() => setIsOtpFocused(true)}
                            onBlur={() => setIsOtpFocused(false)}
                            onChange={(e) => {
                              setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6));
                              clearError();
                            }}
                            disabled={isLoading}
                            className="absolute inset-0 w-full h-full opacity-0 z-20 cursor-pointer"
                            required
                          />

                          <div className="grid grid-cols-6 gap-2 relative z-10 pointer-events-none">
                            {[0, 1, 2, 3, 4, 5].map((idx) => {
                              const digit = otpCode[idx] || "";
                              const isCurrent = isOtpFocused && !isLoading && idx === otpCode.length;
                              return (
                                <div
                                  key={idx}
                                  className={`h-12 rounded-2xl border-2 flex items-center justify-center font-mono text-lg font-black lt3d-fp-slot ${
                                    error
                                      ? 'bg-rose-50 border-rose-300 text-rose-700'
                                      : digit
                                        ? 'bg-blue-50 border-blue-500 text-blue-900 lt3d-fp-slot-filled'
                                        : isCurrent
                                          ? 'bg-white border-blue-500 ring-2 ring-blue-500/20'
                                          : 'bg-slate-50 border-slate-200 text-slate-400'
                                  }`}
                                >
                                  {digit ? (
                                    <span className="animate-fp-pop">{digit}</span>
                                  ) : isCurrent ? (
                                    <span className="w-0.5 h-5 rounded-full bg-blue-600 animate-fp-caret" />
                                  ) : (
                                    <span className="w-1.5 h-1.5 rounded-full bg-slate-300" />
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>

                      <button
                        type="submit"
                        disabled={isLoading || otpCode.length !== 6}
                        className="w-full bg-gradient-to-b from-blue-500 to-blue-600 text-white font-extrabold py-3 rounded-xl lt3d-fp-btn flex items-center justify-center gap-2 text-xs sm:text-sm disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                      >
                        {isLoading ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>Verifying Code...</span>
                          </>
                        ) : (
                          <>
                            <ShieldCheck className="w-4 h-4" />
                            <span>Verify 6-Digit Code</span>
                          </>
                        )}
                      </button>

                      <div className="flex items-center justify-between text-xs pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            clearError();
                            transitionToStep(1);
                          }}
                          disabled={isLoading}
                          className="font-bold text-slate-500 hover:text-slate-800 cursor-pointer transition"
                        >
                          Change Email
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSendCode()}
                          disabled={isLoading}
                          className="font-bold text-blue-600 hover:underline flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} /> Resend Code
                        </button>
                      </div>
                    </form>
                  </>
                )}

                {/* ===========================================================
                    STEP 3: CREATE NEW PASSWORD (& OPTIONAL 6-DIGIT PIN)
                   =========================================================== */}
                {step === 3 && (
                  <>
                    <div className="text-center mb-4">
                      <Realistic3DRecoveryCore mode={coreMode} />
                      <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight mt-1">
                        Set New Password
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5 truncate px-2">
                        Verified for <strong className="text-slate-700">{displayName}</strong> ({email})
                      </p>
                    </div>

                    <form onSubmit={handleResetPassword} className="space-y-3.5">
                      <div>
                        <label className="block text-[10px] font-extrabold text-slate-700 uppercase tracking-wider mb-1">
                          New Password
                        </label>
                        <div className="relative group">
                          <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 group-focus-within:text-blue-600 transition-colors pointer-events-none" />
                          <input
                            type={showPassword ? "text" : "password"}
                            autoFocus
                            value={newPassword}
                            onFocus={() => setFocusedField('password')}
                            onBlur={() => setFocusedField('none')}
                            onChange={(e) => {
                              setNewPassword(e.target.value);
                              clearError();
                            }}
                            placeholder="Minimum 6 characters"
                            className="w-full bg-slate-50/90 border-2 border-slate-200 text-slate-900 placeholder-slate-400 text-xs sm:text-sm rounded-xl pl-10 pr-10 py-2.5 outline-none shadow-[inset_0_2px_4px_rgba(15,23,42,0.05)] focus:border-blue-500 focus:bg-white focus:ring-4 focus:ring-blue-500/15 font-semibold transition-all"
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
                            Confirm New Password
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
                            placeholder="Re-enter new password"
                            className={`w-full bg-slate-50/90 border-2 text-slate-900 placeholder-slate-400 text-xs sm:text-sm rounded-xl pl-10 pr-10 py-2.5 outline-none shadow-[inset_0_2px_4px_rgba(15,23,42,0.05)] focus:bg-white focus:ring-4 font-semibold transition-all ${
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

                      {/* OPTIONAL 6-SLOT SECURITY PIN MATRIX */}
                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <label className="text-[10px] font-extrabold text-slate-700 uppercase tracking-wider flex items-center gap-1">
                            <Key className="w-3 h-3 text-blue-600" />
                            <span>New 6-Digit Security PIN (Optional)</span>
                          </label>
                          {newPin.length > 0 ? (
                            <button
                              type="button"
                              onClick={() => setNewPin("")}
                              className="text-[10px] font-bold text-rose-500 hover:underline flex items-center gap-0.5 cursor-pointer"
                            >
                              <X className="w-3 h-3" /> Clear
                            </button>
                          ) : (
                            <span className="text-[9.5px] font-semibold text-slate-400">Leave blank to keep</span>
                          )}
                        </div>

                        <div
                          onClick={() => pinInputRef.current?.focus({ preventScroll: true })}
                          className="relative w-full cursor-text"
                        >
                          <input
                            ref={pinInputRef}
                            type="password"
                            maxLength={6}
                            autoComplete="off"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            aria-label="Optional new 6-digit Security PIN"
                            value={newPin}
                            onFocus={() => setIsPinFocused(true)}
                            onBlur={() => setIsPinFocused(false)}
                            onChange={(e) => {
                              setNewPin(e.target.value.replace(/\D/g, "").slice(0, 6));
                              clearError();
                            }}
                            onPaste={(e) => e.preventDefault()}
                            onCopy={(e) => e.preventDefault()}
                            onCut={(e) => e.preventDefault()}
                            className="absolute inset-0 w-full h-full opacity-0 z-20 cursor-pointer"
                          />

                          <div className="grid grid-cols-6 gap-2 relative z-10 pointer-events-none">
                            {[0, 1, 2, 3, 4, 5].map((idx) => {
                              const filled = idx < newPin.length;
                              const isCurrent = isPinFocused && idx === newPin.length;
                              return (
                                <div
                                  key={idx}
                                  className={`h-10 rounded-xl border-2 flex items-center justify-center lt3d-fp-slot ${
                                    filled
                                      ? 'bg-emerald-50 border-emerald-500 lt3d-fp-slot-filled'
                                      : isCurrent
                                        ? 'bg-white border-blue-500 ring-2 ring-blue-500/20'
                                        : 'bg-slate-50 border-slate-200'
                                  }`}
                                >
                                  {filled ? (
                                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-600 animate-fp-pop" />
                                  ) : isCurrent ? (
                                    <span className="w-0.5 h-4 rounded-full bg-blue-600 animate-fp-caret" />
                                  ) : (
                                    <span className="w-1.5 h-1.5 rounded-full bg-slate-300" />
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>

                      <button
                        type="submit"
                        disabled={isLoading}
                        className="w-full bg-gradient-to-b from-emerald-500 to-emerald-600 text-white font-extrabold py-3 rounded-xl lt3d-fp-btn-emerald flex items-center justify-center gap-2 text-xs sm:text-sm disabled:opacity-60 cursor-pointer mt-2"
                      >
                        {isLoading ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>Updating Password...</span>
                          </>
                        ) : (
                          <>
                            <CheckCircle2 className="w-4 h-4" />
                            <span>Save New Password</span>
                          </>
                        )}
                      </button>
                    </form>
                  </>
                )}

                {/* ===========================================================
                    STEP 4: PASSWORD RESET SUCCESS SCREEN
                   =========================================================== */}
                {step === 4 && (
                  <div className="py-4 text-center space-y-4">
                    <Realistic3DRecoveryCore mode="success" />
                    <div className="space-y-1">
                      <h2 className="text-2xl font-black text-slate-900 tracking-tight">
                        Password Updated!
                      </h2>
                      <p className="text-xs sm:text-sm text-slate-500 leading-relaxed max-w-sm mx-auto">
                        All set, <strong className="text-slate-800">{displayName}</strong>! Your LabTrack password for{" "}
                        <strong className="text-slate-800">{email}</strong> has been updated. Redirecting you to Sign In...
                      </p>
                    </div>
                    <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                      <div className="h-full bg-emerald-500 animate-fp-progress rounded-full" />
                    </div>
                    <div className="pt-1">
                      <Link
                        to={`/login/${authRole}`}
                        className="inline-flex items-center justify-center px-6 py-2.5 rounded-xl bg-gradient-to-b from-blue-500 to-blue-600 text-white font-extrabold text-xs lt3d-fp-btn"
                      >
                        Go to Sign In Now
                      </Link>
                    </div>
                  </div>
                )}

                {step < 4 && (
                  <div className="mt-5 pt-4 border-t border-slate-200/80 text-center">
                    <Link
                      to={`/login/${authRole}`}
                      className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-500 hover:text-slate-900 transition"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" /> Back to Login
                    </Link>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </AuthLayout>
  );
};

export default ForgotPasswordPage;