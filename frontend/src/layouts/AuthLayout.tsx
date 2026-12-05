import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, Monitor, ShieldCheck, Sparkles, Volume2, VolumeX } from "lucide-react";

export type AuthRole = "admin" | "instructor";

interface AuthLayoutProps {
  role: AuthRole;
  children: React.ReactNode;
}

const ROLE_CONTENT = {
  admin: {
    title: "LABTRACK",
    subtitle: "Computer Laboratory Assistant & Asset Management System",
    aiLine: "Powered by Real-Time LabTrack AI Assistant",
    tagline: "Monitor. Track. Manage.",
    accent: "text-blue-400",
  },
  instructor: {
    title: "LABTRACK",
    subtitle: "Faculty Portal for Lab Reservations & Student Monitoring",
    aiLine: "Powered by Real-Time LabTrack AI Assistant",
    tagline: "Reserve. Monitor. Guide.",
    accent: "text-blue-400",
  },
};

type MascotEmotion = 'cheerful' | 'confident' | 'excited' | 'reassuring' | 'helpful' | 'hurt' | 'annoyed' | 'angry';
type MascotGesture = 'wave' | 'point_down' | 'thumbs_up' | 'ok_hand' | 'open_palm' | 'defensive' | 'angry_fist';
type AuthScreenPhase =
  | 'login'
  | 'pin'
  | 'verified'
  | 'register_id'
  | 'register_otp'
  | 'register_password'
  | 'register_password_pin'
  | 'register_pin'
  | 'register_success'
  | 'forgot_email'
  | 'forgot_otp'
  | 'forgot_password'
  | 'forgot_success';

type LoginReturnOrigin = 'fresh' | 'register' | 'register_done' | 'forgot' | 'forgot_done';
type InteractionType = 'poke' | 'pull';

interface MascotScriptLine {
  headline: string;
  body: string;
  spoken: string;
  emotion: MascotEmotion;
  gesture: MascotGesture;
  pitch: number;
  rate: number;
}

const SOUND_TOGGLE_KEY = 'labtrack_mascot_sound_enabled_v2';
const AUTH_ORIGIN_KEY = 'labtrack_auth_last_origin_v3';
const AUTH_LAST_ROLE_KEY = 'labtrack_auth_last_role_v1';
const AUTH_GREETED_KEY = 'labtrack_auth_greeted_role_v1';

// Module-level speech coordinator so:
// 1. Chrome/Edge never drops speech right after a cancel() during route switches (e.g. clicking Sign In).
// 2. Verified login announcement keeps speaking smoothly even AFTER AuthLayout unmounts into Admin/Instructor portal.
let moduleLastCancelTs = 0;
let moduleCarryOverActive = false;
let moduleCarryOverUtterance: SpeechSynthesisUtterance | null = null;
let moduleCarryOverTimer: number | null = null;

const cancelSpeechTracked = () => {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    const synth = window.speechSynthesis;
    if (synth.speaking || synth.pending) {
      synth.cancel();
      moduleLastCancelTs = Date.now();
    }
  } catch {}
};

const clearModuleCarryOver = () => {
  moduleCarryOverActive = false;
  moduleCarryOverUtterance = null;
  if (moduleCarryOverTimer !== null) {
    window.clearTimeout(moduleCarryOverTimer);
    moduleCarryOverTimer = null;
  }
};

const hasGreetedRoleInSession = (role: AuthRole): boolean => {
  try {
    return sessionStorage.getItem(AUTH_GREETED_KEY) === role;
  } catch {
    return false;
  }
};

let hasConsumedPageReload = false;
const clearOriginIfPageReload = () => {
  if (hasConsumedPageReload || typeof window === 'undefined') return;
  hasConsumedPageReload = true;
  try {
    const nav = window.performance?.getEntriesByType?.('navigation')?.[0] as
      | PerformanceNavigationTiming
      | undefined;
    if (nav?.type === 'reload') {
      sessionStorage.removeItem(AUTH_ORIGIN_KEY);
    }
  } catch {}
};

const readStoredLoginOrigin = (role: AuthRole): LoginReturnOrigin => {
  clearOriginIfPageReload();
  try {
    const raw = sessionStorage.getItem(AUTH_ORIGIN_KEY);
    if (raw === `${role}:register_done`) return 'register_done';
    if (raw === `${role}:register`) return 'register';
    if (raw === `${role}:forgot_done`) return 'forgot_done';
    if (raw === `${role}:forgot`) return 'forgot';
  } catch {}
  return 'fresh';
};

const FEMALE_VOICE_HINTS = [
  'google us english', 'google uk english female', 'blessica', 'zira', 'hazel', 'susan',
  'aria', 'jenny', 'samantha', 'victoria', 'karen', 'moira', 'tessa', 'fiona', 'heera',
  'emma', 'sonia', 'libby', 'mia', 'ana', 'michelle', 'sara', 'ava', 'allison', 'katja',
  'hedda', 'sabina', 'hortense', 'julie', 'elsa', 'clara', 'luna', 'natasha', 'neerja',
  'female', 'woman', 'girl', '-sfg'
];

// Exact original male voice priority order
const MALE_VOICE_PRIORITY = [
  'angelo',
  'google uk english male',
  'microsoft guy',
  'microsoft andrew',
  'microsoft brian',
  'microsoft ryan',
  'microsoft christopher',
  'microsoft eric',
  'microsoft davis',
  'microsoft tony',
  'microsoft jason',
  'microsoft steffan',
  'microsoft roger',
  'microsoft george',
  'microsoft mark',
  'microsoft david',
  'daniel',
  'alex',
  'aaron',
  'arthur',
  'james',
  'oliver',
  'thomas',
  'matthew',
  'william',
  'liam',
  'noah',
  '-iom',
  '-tpd',
  '-tpf',
  '-rjs',
  'male',
];

const pickBestMaleVoice = (
  voices: SpeechSynthesisVoice[]
): { voice: SpeechSynthesisVoice | null; isFallbackPitchDown: boolean } => {
  if (!voices.length) return { voice: null, isFallbackPitchDown: false };

  const isFemale = (v: SpeechSynthesisVoice) => {
    const n = v.name.toLowerCase();
    return FEMALE_VOICE_HINTS.some((h) => n.includes(h));
  };

  const nonFemale = voices.filter((v) => !isFemale(v));

  for (const hint of MALE_VOICE_PRIORITY) {
    const match = nonFemale.find((v) => v.name.toLowerCase().includes(hint));
    if (match) return { voice: match, isFallbackPitchDown: false };
  }

  if (nonFemale.length > 0) {
    return { voice: nonFemale[0], isFallbackPitchDown: false };
  }

  return { voice: voices[0], isFallbackPitchDown: true };
};

const getTimeGreeting = (): string => {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) return 'Good morning';
  if (hour >= 12 && hour < 18) return 'Good afternoon';
  return 'Good evening';
};

// 3-Stage SUNDOT (Click/Tap) Reactions — 100% Aligned Text + Spoken
const POKE_REACTIONS: MascotScriptLine[] = [
  {
    headline: "Aray ko! Pakak!",
    body: "Huy! Ang sakit naman, huwag mo akong sundutin!",
    spoken: "Aray ko! Pakak! Huy, ang sakit naman! Huwag mo akong sundutin!",
    emotion: "hurt",
    gesture: "defensive",
    pitch: 1.0,
    rate: 0.98,
  },
  {
    headline: "Aray ko ulit! Pangalawa mo na 'yan ah!",
    body: "Paulit-ulit ka sa pagsundot, nakukulitan na ako sa'yo!",
    spoken: "Aray ko ulit! Pangalawa mo na yan ah! Paulit-ulit ka sa pagsundot, nakukulitan na ako sa'yo!",
    emotion: "annoyed",
    gesture: "angry_fist",
    pitch: 0.90,
    rate: 0.98,
  },
  {
    headline: "Pangatlo na ngani 'yan! Galit na talaga ako!",
    body: "Tigilan mo na ang pagsundot, hindi na kita tutulungan diyan!",
    spoken: "Pangatlo na ngani yan! Galit na talaga ako! Tigilan mo na ang pagsundot, hindi na kita tutulungan diyan!",
    emotion: "angry",
    gesture: "angry_fist",
    pitch: 0.82,
    rate: 1.02,
  },
];

// 3-Stage HILA (Drag/Pull) Reactions — 100% Aligned Text + Spoken
const PULL_REACTIONS: MascotScriptLine[] = [
  {
    headline: "Aray ko! Pakak!",
    body: "Huy! Ang sakit naman, huwag mo akong hilain!",
    spoken: "Aray ko! Pakak! Huy, ang sakit naman! Huwag mo akong hilain!",
    emotion: "hurt",
    gesture: "defensive",
    pitch: 1.0,
    rate: 0.98,
  },
  {
    headline: "Aray ko ulit! Pangalawa mo na 'yan ah!",
    body: "Paulit-ulit ka sa paghila, nakukulitan na ako sa'yo!",
    spoken: "Aray ko ulit! Pangalawa mo na yan ah! Paulit-ulit ka sa paghila, nakukulitan na ako sa'yo!",
    emotion: "annoyed",
    gesture: "angry_fist",
    pitch: 0.90,
    rate: 0.98,
  },
  {
    headline: "Pangatlo na ngani 'yan! Galit na talaga ako!",
    body: "Tigilan mo na ang paghila, hindi na kita tutulungan diyan!",
    spoken: "Pangatlo na ngani yan! Galit na talaga ako! Tigilan mo na ang paghila, hindi na kita tutulungan diyan!",
    emotion: "angry",
    gesture: "angry_fist",
    pitch: 0.82,
    rate: 1.02,
  },
];

const useSequentialTypewriter = (
  lines: string[],
  typeSpeed = 70,
  deleteSpeed = 25,
  pauseBetweenLines = 200,
  pauseAtEnd = 3000
) => {
  const [displayedLines, setDisplayedLines] = useState<string[]>(lines.map(() => ""));
  const [lineIndex, setLineIndex] = useState(0);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isPaused, setIsPaused] = useState(false);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    if (isPaused) {
      const currentPause =
        (lineIndex === lines.length - 1 && !isDeleting) || (lineIndex === 0 && isDeleting)
          ? pauseAtEnd
          : pauseBetweenLines;
      timer = setTimeout(() => setIsPaused(false), currentPause);
      return () => clearTimeout(timer);
    }
    const currentFullText = lines[lineIndex];
    const currentDisplayed = displayedLines[lineIndex];
    if (!isDeleting) {
      if (currentDisplayed.length < currentFullText.length) {
        timer = setTimeout(() => {
          setDisplayedLines((prev) => {
            const next = [...prev];
            next[lineIndex] = currentFullText.slice(0, currentDisplayed.length + 1);
            return next;
          });
        }, typeSpeed);
      } else {
        if (lineIndex < lines.length - 1) {
          setLineIndex(lineIndex + 1);
          setIsPaused(true);
        } else {
          setIsDeleting(true);
          setIsPaused(true);
        }
      }
    } else {
      if (currentDisplayed.length > 0) {
        timer = setTimeout(() => {
          setDisplayedLines((prev) => {
            const next = [...prev];
            next[lineIndex] = currentFullText.slice(0, currentDisplayed.length - 1);
            return next;
          });
        }, deleteSpeed);
      } else {
        if (lineIndex > 0) {
          setLineIndex(lineIndex - 1);
          setIsPaused(true);
        } else {
          setIsDeleting(false);
          setIsPaused(true);
        }
      }
    }
    return () => clearTimeout(timer);
  }, [displayedLines, lineIndex, isDeleting, isPaused, lines, typeSpeed, deleteSpeed, pauseBetweenLines, pauseAtEnd]);

  return displayedLines;
};

const TeamTrainMarquee: React.FC = () => (
  <div className="labtrack-train-text items-center gap-10 font-bold text-white/90 drop-shadow-[0_2px_8px_rgba(0,0,0,0.95)] whitespace-nowrap">
    <span>Project Manager: <strong className="text-blue-400">Mary Aprilieta Aligato</strong></span>
    <span>Programmer / Developer: <strong className="text-blue-400">John Sven Morales</strong></span>
    <span>UI/UX Designer: <strong className="text-blue-400">Dhan Lester Igdao</strong></span>
    <span>Database Designer: <strong className="text-blue-400">Aviegel Fernandez</strong></span>
    <span>Business/System Analyst: <strong className="text-blue-400">Cora Cayetano</strong></span>
    <span>Project Manager: <strong className="text-blue-400">Mary Aprilieta Aligato</strong></span>
    <span>Programmer / Developer: <strong className="text-blue-400">John Sven Morales</strong></span>
    <span>UI/UX Designer: <strong className="text-blue-400">Dhan Lester Igdao</strong></span>
    <span>Database Designer: <strong className="text-blue-400">Aviegel Fernandez</strong></span>
    <span>Business/System Analyst: <strong className="text-blue-400">Cora Cayetano</strong></span>
  </div>
);

const AnimatedDeveloperMascot: React.FC<{
  role: AuthRole;
  phase: AuthScreenPhase;
}> = ({ role, phase }) => {
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(SOUND_TOGGLE_KEY);
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });

  // StrictMode-safe synchronous read of return origin (only matches the SAME role)
  const [loginOrigin, setLoginOrigin] = useState<LoginReturnOrigin>(() =>
    phase === 'login' ? readStoredLoginOrigin(role) : 'fresh'
  );

  // 1-time Welcome Greeting on Register entry ONLY when coming fresh from Landing Page (never repeats after visiting Login)
  const [registerIntroActive, setRegisterIntroActive] = useState<boolean>(
    () => phase === 'register_id' && !hasGreetedRoleInSession(role)
  );

  const [pokeCount, setPokeCount] = useState(0);
  const [interactionType, setInteractionType] = useState<InteractionType>('poke');
  const [pokeHitKey, setPokeHitKey] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [isAudioSpeaking, setIsAudioSpeaking] = useState(false);
  const [isVisualTalking, setIsVisualTalking] = useState(false);
  const [mouthFrame, setMouthFrame] = useState<0 | 1 | 2 | 3>(0);
  const [greetWaveDone, setGreetWaveDone] = useState(false);

  const isMountedRef = useRef<boolean>(true);
  const mascotBoxRef = useRef<HTMLDivElement | null>(null);
  const elasticBodyRef = useRef<HTMLDivElement | null>(null);
  const eyePupilsRef = useRef<SVGGElement | null>(null);
  const lastDragEndRef = useRef<number>(0);
  const dragStartRef = useRef<{ x: number; y: number; active: boolean; moved: boolean }>({
    x: 0,
    y: 0,
    active: false,
    moved: false,
  });

  const initialLoginGreetRef = useRef<string | null>(null);
  const initialRegisterGreetRef = useRef<string | null>(null);
  const lastSpokenKeyRef = useRef<string>('');
  const needsGestureRetryRef = useRef<boolean>(false);
  const wasHiddenRef = useRef<boolean>(false);
  const blurredAtRef = useRef<number>(0);
  const lastReturnGreetAtRef = useRef<number>(0);
  const phaseRef = useRef<AuthScreenPhase>(phase);
  const roleRef = useRef<AuthRole>(role);

  const lockedVoiceRef = useRef<{ voice: SpeechSynthesisVoice | null; isFallbackPitchDown: boolean } | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const speakDelayTimerRef = useRef<number | null>(null);
  const speakWatchdogTimerRef = useRef<number | null>(null);
  const voiceFallbackTimerRef = useRef<number | null>(null);
  const returnGreetTimerRef = useRef<number | null>(null);
  const visualTalkTimerRef = useRef<number | null>(null);
  const introNextTimerRef = useRef<number | null>(null);
  const introSafetyTimerRef = useRef<number | null>(null);
  const waveTimerRef = useRef<number | null>(null);
  const cooldownTimerRef = useRef<number | null>(null);
  const pendingLineRef = useRef<MascotScriptLine | null>(null);
  const pendingOnDoneRef = useRef<(() => void) | null>(null);
  const pendingCarryOverRef = useRef<boolean>(false);
  const waitingForVoicesLineRef = useRef<MascotScriptLine | null>(null);
  const waitingForVoicesOnDoneRef = useRef<(() => void) | null>(null);
  const waitingForVoicesCarryOverRef = useRef<boolean>(false);
  const triggerLineRef = useRef<
    (line: MascotScriptLine, isFromGesture?: boolean, onDone?: () => void, carryOverOnUnmount?: boolean) => void
  >(() => {});
  const soundEnabledRef = useRef<boolean>(soundEnabled);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    phaseRef.current = phase;
    roleRef.current = role;
  }, [phase, role]);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
    try {
      localStorage.setItem(SOUND_TOGGLE_KEY, String(soundEnabled));
    } catch {}
  }, [soundEnabled]);

  // Cancel 1-time register intro immediately if user moves past register_id
  useEffect(() => {
    if (phase !== 'register_id' && registerIntroActive) {
      setRegisterIntroActive(false);
    }
  }, [phase, registerIntroActive]);

  // Role-strict & StrictMode-safe tracking of Register, Login, and Forgot Password flows
  useEffect(() => {
    if (phase === 'register_success') {
      try {
        sessionStorage.setItem(AUTH_ORIGIN_KEY, `${role}:register_done`);
        sessionStorage.setItem(AUTH_GREETED_KEY, role);
      } catch {}
      initialLoginGreetRef.current = null;
      return;
    }

    if (phase.startsWith('register_')) {
      try { sessionStorage.setItem(AUTH_ORIGIN_KEY, `${role}:register`); } catch {}
      if (!initialRegisterGreetRef.current) {
        initialRegisterGreetRef.current = getTimeGreeting();
      }
      initialLoginGreetRef.current = null;

      // Mark greeted after 350ms (StrictMode-safe) so returning from Sign In skips the Good evening greet
      const greetMarkTimer = window.setTimeout(() => {
        try {
          sessionStorage.setItem(AUTH_GREETED_KEY, role);
        } catch {}
      }, 350);
      return () => window.clearTimeout(greetMarkTimer);
    }

    if (phase === 'forgot_success') {
      try {
        sessionStorage.setItem(AUTH_ORIGIN_KEY, `${role}:forgot_done`);
        sessionStorage.setItem(AUTH_GREETED_KEY, role);
      } catch {}
      initialLoginGreetRef.current = null;
      return;
    }

    if (phase.startsWith('forgot_')) {
      try {
        sessionStorage.setItem(AUTH_ORIGIN_KEY, `${role}:forgot`);
        sessionStorage.setItem(AUTH_GREETED_KEY, role);
      } catch {}
      initialLoginGreetRef.current = null;
      return;
    }

    if (phase === 'login') {
      if (!initialLoginGreetRef.current) {
        initialLoginGreetRef.current = getTimeGreeting();
      }
      // Once user visits Login, mark greeted so clicking Create Account goes straight to Verify ID
      try {
        sessionStorage.setItem(AUTH_GREETED_KEY, role);
      } catch {}
      // Clear after 350ms so StrictMode's instant remount keeps the return origin, while a page refresh greets fresh
      const clearTimer = window.setTimeout(() => {
        try {
          sessionStorage.removeItem(AUTH_ORIGIN_KEY);
        } catch {}
      }, 350);
      return () => window.clearTimeout(clearTimer);
    }

    if (phase === 'verified') {
      try { sessionStorage.removeItem(AUTH_ORIGIN_KEY); } catch {}
    }
  }, [phase, role]);

  const portalLabel = role === 'admin' ? 'Admin' : 'Instructor';

  // Aligned Text + Voice for ALL steps (including full Admin / Instructor Verified arrival announcement)
  const phaseScript: MascotScriptLine = useMemo(() => {
    // ── CREATE ACCOUNT / REGISTER FLOW ──────────────────────────────────────
    if (phase === 'register_id') {
      // 1-time Welcome Greeting when entering fresh from Landing Page: waves smoothly, then points down!
      if (registerIntroActive) {
        const greet = initialRegisterGreetRef.current || getTimeGreeting();
        return {
          headline: `${greet}! Welcome!`,
          body: `Tara, gumawa na tayo ng ${portalLabel} account mo!`,
          spoken: `${greet}! Welcome! Tara, gumawa na tayo ng ${portalLabel} account mo.`,
          emotion: 'cheerful',
          gesture: 'wave',
          pitch: 0.94,
          rate: 0.94,
        };
      }

      // Verify ID step — smoothly points down at the form just like Login!
      return {
        headline: `Gumawa ng ${portalLabel} Account`,
        body: `I-verify muna ang ${portalLabel} ID mo sa ibaba.`,
        spoken: `Gumawa ng ${portalLabel} Account. I-verify muna ang ${portalLabel} ID mo sa ibaba.`,
        emotion: 'excited',
        gesture: 'point_down',
        pitch: 0.94,
        rate: 0.94,
      };
    }

    if (phase === 'register_otp') {
      return {
        headline: "I-verify natin ang Gmail mo!",
        body: "Ilagay ang 6-digit code na ipinadala sa Gmail mo.",
        spoken: "I-verify muna natin ang Gmail mo. Ilagay ang 6-digit code na ipinadala sa Gmail mo.",
        emotion: 'helpful',
        gesture: 'ok_hand',
        pitch: 0.93,
        rate: 0.94,
      };
    }

    if (phase === 'register_password_pin') {
      return {
        headline: "I-set ang Password at Security PIN!",
        body: "Gumawa ng password at 6-digit Security PIN mo sa ibaba.",
        spoken: "Ayos! I-set mo na ang password at 6-digit Security PIN mo sa ibaba.",
        emotion: 'confident',
        gesture: 'point_down',
        pitch: 0.94,
        rate: 0.94,
      };
    }

    if (phase === 'register_password') {
      return {
        headline: "I-set ang Account Password mo!",
        body: `Ilagay at kumpirmahin ang bagong ${portalLabel} password mo.`,
        spoken: `Ayos! Ilagay at kumpirmahin na ang bagong ${portalLabel} password mo sa ibaba.`,
        emotion: 'confident',
        gesture: 'point_down',
        pitch: 0.94,
        rate: 0.94,
      };
    }

    if (phase === 'register_pin') {
      return {
        headline: "I-set ang 6-Digit Security PIN!",
        body: "Pumili ng 6-digit Security PIN mo sa ibaba.",
        spoken: "Ayos! I-set mo na ang 6-digit Security PIN mo sa ibaba.",
        emotion: 'confident',
        gesture: 'point_down',
        pitch: 0.94,
        rate: 0.94,
      };
    }

    if (phase === 'register_success') {
      return {
        headline: "Tapos na ang registration mo!",
        body: `Handa na ang bagong ${portalLabel} account mo!`,
        spoken: `Ayos! Tapos na ang registration mo! Handa na ang bagong ${portalLabel} account mo.`,
        emotion: 'cheerful',
        gesture: 'thumbs_up',
        pitch: 0.96,
        rate: 0.95,
      };
    }

    // ── FORGOT PASSWORD FLOW ────────────────────────────────────────────────
    if (phase === 'forgot_email') {
      return {
        headline: "I-reset natin ang password mo!",
        body: "Ilagay ang Gmail para sa 6-digit code.",
        spoken: "Huwag mag-alala, i-reset natin ang password mo. Ilagay ang Gmail para sa 6-digit code.",
        emotion: 'reassuring',
        gesture: 'ok_hand',
        pitch: 0.92,
        rate: 0.94,
      };
    }

    if (phase === 'forgot_otp') {
      return {
        headline: "Naipadala na ang 6-digit code!",
        body: "I-check ang Gmail mo at ilagay ang code sa ibaba.",
        spoken: "Naipadala na ang 6-digit code! I-check ang Gmail mo at ilagay ang code sa ibaba.",
        emotion: 'confident',
        gesture: 'point_down',
        pitch: 0.94,
        rate: 0.94,
      };
    }

    if (phase === 'forgot_password') {
      return {
        headline: "Ayos! Gumawa ng bagong password!",
        body: "I-set ang bagong password at optional 6-digit PIN sa ibaba.",
        spoken: "Ayos! Gumawa ka na ng bagong password. Pwedeng mag-set din ng optional na 6-digit PIN sa ibaba.",
        emotion: 'excited',
        gesture: 'point_down',
        pitch: 0.94,
        rate: 0.94,
      };
    }

    if (phase === 'forgot_success') {
      return {
        headline: "Na-update na ang password mo!",
        body: "Babalik na tayo sa Login para makapag-sign in ka.",
        spoken: "Ayos! Na-update na ang password mo! Babalik na tayo sa Login para makapag-sign in ka.",
        emotion: 'cheerful',
        gesture: 'thumbs_up',
        pitch: 0.96,
        rate: 0.95,
      };
    }

    // ── LOGIN FLOW (PIN & VERIFIED — CONTINUOUS SPEECH EVEN INSIDE PORTAL) ──
    if (phase === 'pin') {
      return {
        headline: "Ayos! Security PIN na!",
        body: "Ilagay ang 6-digit PIN mo sa ibaba.",
        spoken: "Ayos! Security PIN na. Ilagay lang ang 6-digit PIN mo sa ibaba.",
        emotion: 'confident',
        gesture: 'point_down',
        pitch: 0.94,
        rate: 0.95,
      };
    }

    if (phase === 'verified') {
      return {
        headline: `Pasok na! Welcome, ${portalLabel}!`,
        body: `Nakapasok ka na sa ${portalLabel} Portal ng LabTrack!`,
        spoken:
          role === 'admin'
            ? "Pasok na! Welcome! Nakapasok ka na sa Admin page ng LabTrack. Handa na ang dashboard mo!"
            : "Pasok na! Welcome! Nakapasok ka na sa Instructor page ng LabTrack. Handa na ang faculty portal mo!",
        emotion: 'cheerful',
        gesture: 'thumbs_up',
        pitch: 0.96,
        rate: 0.95,
      };
    }

    // ── LOGIN FLOW (RETURN FROM CREATE / FORGOT VS FRESH GREETING) ──────────
    if (loginOrigin === 'register_done') {
      return {
        headline: "Tapos ka nang mag-create!",
        body: `Mag-sign in ka na gamit ang bagong ${portalLabel} account mo!`,
        spoken: `Ayos! Tapos ka nang mag-create. Mag-sign in ka na gamit ang bagong ${portalLabel} account mo.`,
        emotion: 'cheerful',
        gesture: 'point_down',
        pitch: 0.95,
        rate: 0.94,
      };
    }

    if (loginOrigin === 'register') {
      return {
        headline: "Tapos ka na bang mag-create?",
        body: `Mag-sign in ka na sa ${portalLabel} account mo sa ibaba!`,
        spoken: `Tapos ka na bang mag-create? Mag-sign in ka na sa ${portalLabel} account mo sa ibaba.`,
        emotion: 'confident',
        gesture: 'point_down',
        pitch: 0.94,
        rate: 0.94,
      };
    }

    if (loginOrigin === 'forgot_done') {
      return {
        headline: "Na-update na ang password mo!",
        body: `Mag-sign in ka na gamit ang bagong ${portalLabel} password mo.`,
        spoken: `Ayos! Na-update na ang password mo. Mag-sign in ka na gamit ang bagong ${portalLabel} password mo.`,
        emotion: 'cheerful',
        gesture: 'point_down',
        pitch: 0.95,
        rate: 0.94,
      };
    }

    if (loginOrigin === 'forgot') {
      return {
        headline: "Tapos ka na bang mag-reset?",
        body: `Subukan mo nang mag-sign in sa ${portalLabel} account mo!`,
        spoken: `Tapos ka na bang mag-reset ng password? Subukan mo nang mag-sign in sa ${portalLabel} account mo.`,
        emotion: 'reassuring',
        gesture: 'point_down',
        pitch: 0.93,
        rate: 0.94,
      };
    }

    const greet = initialLoginGreetRef.current || getTimeGreeting();
    return {
      headline: `${greet}! Welcome!`,
      body: `Mag-sign in sa ${portalLabel} account mo.`,
      spoken: `${greet}! Welcome! Mag-sign in sa ${portalLabel} account mo.`,
      emotion: 'cheerful',
      gesture: 'wave',
      pitch: 0.94,
      rate: 0.94,
    };
  }, [phase, role, portalLabel, loginOrigin, registerIntroActive]);

  const isWavingGreet =
    (phase === 'login' && loginOrigin === 'fresh') ||
    (phase === 'register_id' && registerIntroActive);

  // Smooth wave -> point_down transition synced with speech ("Good evening! Welcome!" -> "Mag-sign in / Tara...")
  const scheduleSmoothWaveToPoint = useCallback((delayMs: number) => {
    if (waveTimerRef.current) {
      window.clearTimeout(waveTimerRef.current);
      waveTimerRef.current = null;
    }
    waveTimerRef.current = window.setTimeout(() => {
      if (isMountedRef.current) setGreetWaveDone(true);
    }, delayMs);
  }, []);

  useEffect(() => {
    if (waveTimerRef.current) {
      window.clearTimeout(waveTimerRef.current);
      waveTimerRef.current = null;
    }
    if (!isWavingGreet) {
      setGreetWaveDone(true);
      return;
    }
    setGreetWaveDone(false);
    // Fallback timer if browser autoplay delays speech; rescheduled smoothly on utter.onstart
    scheduleSmoothWaveToPoint(2400);
    return () => {
      if (waveTimerRef.current) {
        window.clearTimeout(waveTimerRef.current);
        waveTimerRef.current = null;
      }
    };
  }, [isWavingGreet, scheduleSmoothWaveToPoint]);

  const reactionList = interactionType === 'pull' ? PULL_REACTIONS : POKE_REACTIONS;
  const activeScript: MascotScriptLine =
    pokeCount > 0
      ? reactionList[Math.min(pokeCount - 1, reactionList.length - 1)]
      : phaseScript;

  const resolveLockedVoice = useCallback(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      return { voice: null, isFallbackPitchDown: false };
    }
    if (lockedVoiceRef.current?.voice) {
      return lockedVoiceRef.current;
    }
    const voices = window.speechSynthesis.getVoices();
    if (voices.length > 0) {
      const picked = pickBestMaleVoice(voices);
      lockedVoiceRef.current = picked;
      return picked;
    }
    return { voice: null, isFallbackPitchDown: false };
  }, []);

  const playElasticBoingFx = useCallback((isPullRelease: boolean) => {
    if (!soundEnabledRef.current || document.hidden) return;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      if (!audioCtxRef.current) audioCtxRef.current = new AudioCtx();
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') void ctx.resume();

      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = isPullRelease ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(isPullRelease ? 220 : 340, now);
      osc.frequency.exponentialRampToValueAtTime(isPullRelease ? 520 : 140, now + 0.13);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.18, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.16);
    } catch {}
  }, []);

  const clearLocalSpeechTimers = useCallback(() => {
    if (speakDelayTimerRef.current) {
      window.clearTimeout(speakDelayTimerRef.current);
      speakDelayTimerRef.current = null;
    }
    if (speakWatchdogTimerRef.current) {
      window.clearTimeout(speakWatchdogTimerRef.current);
      speakWatchdogTimerRef.current = null;
    }
    if (voiceFallbackTimerRef.current) {
      window.clearTimeout(voiceFallbackTimerRef.current);
      voiceFallbackTimerRef.current = null;
    }
    if (returnGreetTimerRef.current) {
      window.clearTimeout(returnGreetTimerRef.current);
      returnGreetTimerRef.current = null;
    }
    if (visualTalkTimerRef.current) {
      window.clearTimeout(visualTalkTimerRef.current);
      visualTalkTimerRef.current = null;
    }
    if (introNextTimerRef.current) {
      window.clearTimeout(introNextTimerRef.current);
      introNextTimerRef.current = null;
    }
    if (introSafetyTimerRef.current) {
      window.clearTimeout(introSafetyTimerRef.current);
      introSafetyTimerRef.current = null;
    }
  }, []);

  const stopAudioOnly = useCallback(
    (forceCancelCarryOver = true) => {
      clearLocalSpeechTimers();
      if (isMountedRef.current) {
        setIsAudioSpeaking(false);
        setIsVisualTalking(false);
        setMouthFrame(0);
      }
      waitingForVoicesLineRef.current = null;
      waitingForVoicesOnDoneRef.current = null;
      waitingForVoicesCarryOverRef.current = false;
      utteranceRef.current = null;

      // Preserve verified arrival speech when AuthLayout unmounts into Admin/Instructor portal!
      if (!forceCancelCarryOver && (moduleCarryOverActive || phaseRef.current === 'verified')) {
        return;
      }

      clearModuleCarryOver();
      cancelSpeechTracked();
    },
    [clearLocalSpeechTimers]
  );

  // 100% RELIABLE AUDIO-LOCKED LIP-SYNC (Fixes Chrome cancel->speak drop & supports carry-over into Admin/Instructor portal)
  const triggerLine = useCallback(
    (line: MascotScriptLine, isFromGesture = false, onDone?: () => void, carryOverOnUnmount = false) => {
      if (typeof document !== 'undefined' && document.hidden) {
        stopAudioOnly(true);
        return;
      }

      // If starting a non-carryOver line, clear any previous carry-over lock
      if (!carryOverOnUnmount) {
        clearModuleCarryOver();
      } else {
        moduleCarryOverActive = true;
      }

      pendingLineRef.current = line;
      pendingOnDoneRef.current = onDone || null;
      pendingCarryOverRef.current = carryOverOnUnmount;
      needsGestureRetryRef.current = true;

      clearLocalSpeechTimers();

      let doneFired = false;
      const fireOnDoneOnce = () => {
        if (doneFired || !onDone || document.hidden) return;
        doneFired = true;
        if (introSafetyTimerRef.current) {
          window.clearTimeout(introSafetyTimerRef.current);
          introSafetyTimerRef.current = null;
        }
        introNextTimerRef.current = window.setTimeout(() => {
          if (!document.hidden && isMountedRef.current) onDone();
        }, 320);
      };

      // If muted or speechSynthesis unavailable, run smooth visual-only lip-sync
      if (!soundEnabledRef.current || typeof window === 'undefined' || !('speechSynthesis' in window)) {
        if (!carryOverOnUnmount) clearModuleCarryOver();
        cancelSpeechTracked();
        if (isMountedRef.current) {
          setIsVisualTalking(true);
          if (line.gesture === 'wave') {
            scheduleSmoothWaveToPoint(1900);
          }
        }
        const estimatedMs = Math.min(3800, Math.max(1700, line.spoken.length * 48));
        visualTalkTimerRef.current = window.setTimeout(() => {
          if (isMountedRef.current) {
            setIsVisualTalking(false);
            setMouthFrame(0);
          }
          fireOnDoneOnce();
        }, estimatedMs);
        return;
      }

      // Sound is ON -> keep mouth closed until utter.onstart fires so mouth & voice are 100% synced!
      if (isMountedRef.current) {
        setIsVisualTalking(false);
        setIsAudioSpeaking(false);
        setMouthFrame(0);
      }

      const doSpeak = (allowEmptyVoices = false, retryCount = 0) => {
        if (document.hidden || !soundEnabledRef.current) return;
        try {
          const synth = window.speechSynthesis;
          if (synth.paused) synth.resume();

          const { voice, isFallbackPitchDown } = resolveLockedVoice();
          if (!voice && !allowEmptyVoices && synth.getVoices().length === 0) {
            waitingForVoicesLineRef.current = line;
            waitingForVoicesOnDoneRef.current = onDone || null;
            waitingForVoicesCarryOverRef.current = carryOverOnUnmount;
            voiceFallbackTimerRef.current = window.setTimeout(() => {
              if (waitingForVoicesLineRef.current === line) {
                waitingForVoicesLineRef.current = null;
                waitingForVoicesOnDoneRef.current = null;
                waitingForVoicesCarryOverRef.current = false;
                doSpeak(true, retryCount);
              }
            }, 400);
            return;
          }

          const utter = new SpeechSynthesisUtterance(line.spoken);
          if (voice) {
            utter.voice = voice;
            utter.lang = voice.lang;
          }
          utter.pitch = isFallbackPitchDown ? Math.max(0.72, line.pitch - 0.16) : line.pitch;
          utter.rate = line.rate;
          utter.volume = 1.0;

          let hasStarted = false;

          utter.onstart = () => {
            hasStarted = true;
            if (speakWatchdogTimerRef.current) {
              window.clearTimeout(speakWatchdogTimerRef.current);
              speakWatchdogTimerRef.current = null;
            }
            needsGestureRetryRef.current = false;
            pendingLineRef.current = null;
            pendingOnDoneRef.current = null;
            pendingCarryOverRef.current = false;

            if (isMountedRef.current) {
              setIsAudioSpeaking(true);
              setMouthFrame(2);
              // Smoothly transition wave -> point_down synced to the end of "Good evening! Welcome!"
              if (line.gesture === 'wave') {
                scheduleSmoothWaveToPoint(1950);
              }
            }
            if (onDone) {
              const safetyMs = Math.max(4800, line.spoken.length * 98);
              introSafetyTimerRef.current = window.setTimeout(() => {
                if (isMountedRef.current) {
                  setIsAudioSpeaking(false);
                  setMouthFrame(0);
                }
                fireOnDoneOnce();
              }, safetyMs);
            }
          };

          utter.onboundary = () => {
            if (isMountedRef.current) {
              setMouthFrame((prev) => (prev === 2 ? 1 : prev === 1 ? 3 : 2));
            }
          };

          utter.onend = () => {
            if (speakWatchdogTimerRef.current) {
              window.clearTimeout(speakWatchdogTimerRef.current);
              speakWatchdogTimerRef.current = null;
            }
            if (carryOverOnUnmount && moduleCarryOverUtterance === utter) {
              clearModuleCarryOver();
            }
            if (isMountedRef.current) {
              setIsAudioSpeaking(false);
              setMouthFrame(0);
            }
            fireOnDoneOnce();
          };

          utter.onerror = (ev) => {
            if (speakWatchdogTimerRef.current) {
              window.clearTimeout(speakWatchdogTimerRef.current);
              speakWatchdogTimerRef.current = null;
            }
            if (carryOverOnUnmount && moduleCarryOverUtterance === utter) {
              clearModuleCarryOver();
            }
            if (isMountedRef.current) {
              setIsAudioSpeaking(false);
              setMouthFrame(0);
            }
            if (ev.error === 'not-allowed') {
              needsGestureRetryRef.current = true;
              pendingLineRef.current = line;
              pendingOnDoneRef.current = onDone || null;
              pendingCarryOverRef.current = carryOverOnUnmount;
            }
          };

          utteranceRef.current = utter;
          if (carryOverOnUnmount) {
            // Keep strong module-level reference so browser never GCs utterance after AuthLayout unmounts
            moduleCarryOverUtterance = utter;
            moduleCarryOverActive = true;
          }

          synth.speak(utter);

          // Chrome/Edge reliability watchdog: recover automatically if speak() silently stalls after cancel()
          const watchdogId = window.setTimeout(() => {
            if (hasStarted || document.hidden || !soundEnabledRef.current) return;
            try {
              if (synth.paused) synth.resume();
              if (!synth.speaking && !synth.pending && retryCount < 1) {
                doSpeak(true, retryCount + 1);
              }
            } catch {}
          }, 420);

          if (!carryOverOnUnmount) {
            speakWatchdogTimerRef.current = watchdogId;
          }
        } catch {
          if (isMountedRef.current) {
            setIsAudioSpeaking(false);
            setMouthFrame(0);
          }
        }
      };

      try {
        const synth = window.speechSynthesis;
        const wasBusy = synth.speaking || synth.pending;

        if (isFromGesture) {
          // Call synchronously inside user gesture so browser autoplay policy unlocks immediately
          if (wasBusy) {
            synth.cancel();
            moduleLastCancelTs = Date.now();
          }
          doSpeak(true);
          return;
        }

        if (wasBusy) {
          synth.cancel();
          moduleLastCancelTs = Date.now();
        }

        // Respect a 130ms cooldown after ANY cancel() (including unmount of previous route!) so Chrome never drops speech
        const elapsedSinceCancel = Date.now() - moduleLastCancelTs;
        const requiredWait = elapsedSinceCancel < 130 ? 130 - elapsedSinceCancel : 0;

        if (carryOverOnUnmount) {
          // Use module-level timer so Verified speech STILL fires even if route redirects to Admin/Instructor immediately!
          if (moduleCarryOverTimer !== null) {
            window.clearTimeout(moduleCarryOverTimer);
            moduleCarryOverTimer = null;
          }
          if (requiredWait > 0) {
            moduleCarryOverTimer = window.setTimeout(() => {
              moduleCarryOverTimer = null;
              doSpeak(true);
            }, requiredWait);
          } else {
            doSpeak(true);
          }
        } else if (requiredWait > 0) {
          speakDelayTimerRef.current = window.setTimeout(() => doSpeak(false), requiredWait);
        } else {
          doSpeak(false);
        }
      } catch {
        if (isMountedRef.current) setIsAudioSpeaking(false);
      }
    },
    [clearLocalSpeechTimers, resolveLockedVoice, scheduleSmoothWaveToPoint, stopAudioOnly]
  );

  useEffect(() => {
    triggerLineRef.current = triggerLine;
  }, [triggerLine]);

  // Preload & lock original male voice; on unmount, DO NOT cancel if verified arrival speech is carrying over into dashboard!
  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const warmUpVoices = () => {
      const voices = window.speechSynthesis.getVoices();
      if (voices.length > 0) {
        lockedVoiceRef.current = pickBestMaleVoice(voices);
        if (waitingForVoicesLineRef.current) {
          const queued = waitingForVoicesLineRef.current;
          const queuedOnDone = waitingForVoicesOnDoneRef.current || undefined;
          const queuedCarry = waitingForVoicesCarryOverRef.current;
          waitingForVoicesLineRef.current = null;
          waitingForVoicesOnDoneRef.current = null;
          waitingForVoicesCarryOverRef.current = false;
          if (voiceFallbackTimerRef.current) {
            window.clearTimeout(voiceFallbackTimerRef.current);
            voiceFallbackTimerRef.current = null;
          }
          triggerLineRef.current(queued, false, queuedOnDone, queuedCarry);
        }
      }
    };
    warmUpVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', warmUpVoices);
    return () => {
      window.speechSynthesis.removeEventListener?.('voiceschanged', warmUpVoices);
      if (cooldownTimerRef.current) window.clearTimeout(cooldownTimerRef.current);
      lastSpokenKeyRef.current = '';
      // false => allow verified carry-over speech to finish smoothly inside Admin/Instructor portal!
      stopAudioOnly(false);
    };
  }, [stopAudioOnly]);

  // AUTO-STOP WHEN LEAVING TAB/BROWSER (e.g. FB) & RE-GREET IMMEDIATELY UPON RETURNING TO LOGIN
  useEffect(() => {
    const replayLoginGreeting = () => {
      const now = Date.now();
      if (now - lastReturnGreetAtRef.current < 500) return;
      lastReturnGreetAtRef.current = now;

      if (phaseRef.current !== 'login') return;

      setPokeCount(0);
      const greet = getTimeGreeting();
      initialLoginGreetRef.current = greet;
      const label = roleRef.current === 'admin' ? 'Admin' : 'Instructor';
      const freshGreetLine: MascotScriptLine = {
        headline: `${greet}! Welcome!`,
        body: `Mag-sign in sa ${label} account mo.`,
        spoken: `${greet}! Welcome! Mag-sign in sa ${label} account mo.`,
        emotion: 'cheerful',
        gesture: 'wave',
        pitch: 0.94,
        rate: 0.94,
      };

      setLoginOrigin('fresh');
      setGreetWaveDone(false);
      scheduleSmoothWaveToPoint(2400);

      lastSpokenKeyRef.current = `${roleRef.current}:login:fresh:${freshGreetLine.headline}`;
      if (returnGreetTimerRef.current) window.clearTimeout(returnGreetTimerRef.current);
      returnGreetTimerRef.current = window.setTimeout(() => {
        if (!document.hidden && isMountedRef.current) {
          triggerLineRef.current(freshGreetLine, false);
        }
      }, 110);
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        wasHiddenRef.current = true;
        blurredAtRef.current = 0;
        needsGestureRetryRef.current = false;
        pendingLineRef.current = null;
        pendingOnDoneRef.current = null;
        pendingCarryOverRef.current = false;
        stopAudioOnly(true);
      } else if (wasHiddenRef.current) {
        wasHiddenRef.current = false;
        blurredAtRef.current = 0;
        replayLoginGreeting();
      }
    };

    const handleWindowBlur = () => {
      if (!document.hidden && !moduleCarryOverActive) {
        blurredAtRef.current = Date.now();
        needsGestureRetryRef.current = false;
        pendingLineRef.current = null;
        pendingOnDoneRef.current = null;
        pendingCarryOverRef.current = false;
        stopAudioOnly(false);
      }
    };

    const handleWindowFocus = () => {
      if (!document.hidden && !wasHiddenRef.current && blurredAtRef.current > 0) {
        const awayMs = Date.now() - blurredAtRef.current;
        blurredAtRef.current = 0;
        if (awayMs >= 700) {
          replayLoginGreeting();
        }
      }
    };

    const handlePageShow = (e: PageTransitionEvent) => {
      if (e.persisted) {
        replayLoginGreeting();
      }
    };

    const handlePageHide = () => {
      needsGestureRetryRef.current = false;
      pendingLineRef.current = null;
      pendingOnDoneRef.current = null;
      pendingCarryOverRef.current = false;
      stopAudioOnly(true);
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('focus', handleWindowFocus);
    window.addEventListener('pageshow', handlePageShow);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('focus', handleWindowFocus);
      window.removeEventListener('pageshow', handlePageShow);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handlePageHide);
    };
  }, [scheduleSmoothWaveToPoint, stopAudioOnly]);

  // Retry ONCE synchronously on first user gesture if browser autoplay blocked speech on refresh
  useEffect(() => {
    const speakOnFirstGesture = () => {
      if (!needsGestureRetryRef.current || !soundEnabledRef.current || !pendingLineRef.current) return;
      if (document.hidden) return;
      needsGestureRetryRef.current = false;
      const lineToSpeak = pendingLineRef.current;
      const doneToRun = pendingOnDoneRef.current || undefined;
      const carry = pendingCarryOverRef.current;
      pendingLineRef.current = null;
      pendingOnDoneRef.current = null;
      pendingCarryOverRef.current = false;
      triggerLine(lineToSpeak, true, doneToRun, carry);
    };

    window.addEventListener('pointerdown', speakOnFirstGesture, { passive: true });
    window.addEventListener('keydown', speakOnFirstGesture, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', speakOnFirstGesture);
      window.removeEventListener('keydown', speakOnFirstGesture);
    };
  }, [triggerLine]);

  // UNIVERSAL EYE TRACKING (DESKTOP MOUSE + MOBILE/CP TAP & ACTIVE INPUT FOCUS)
  useEffect(() => {
    const lookAtPoint = (clientX: number, clientY: number) => {
      const box = mascotBoxRef.current;
      const pupils = eyePupilsRef.current;
      if (!box || !pupils) return;

      const rect = box.getBoundingClientRect();
      const eyeCenterX = rect.left + rect.width * 0.53;
      const eyeCenterY = rect.top + rect.height * 0.35;

      const dx = clientX - eyeCenterX;
      const dy = clientY - eyeCenterY;
      const dist = Math.hypot(dx, dy) || 1;

      const maxX = 3.2;
      const maxY = 2.2;
      const ratio = Math.min(1, dist / 240);
      const offsetX = (dx / dist) * maxX * ratio;
      const offsetY = (dy / dist) * maxY * ratio;

      pupils.style.transform = `translate(${offsetX.toFixed(2)}px, ${offsetY.toFixed(2)}px)`;
    };

    const handlePointer = (e: PointerEvent) => {
      lookAtPoint(e.clientX, e.clientY);
    };

    const handleFocusIn = (e: FocusEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target || typeof target.getBoundingClientRect !== 'function') return;
      const r = target.getBoundingClientRect();
      if (r.width > 0 || r.height > 0) {
        lookAtPoint(r.left + r.width / 2, r.top + r.height / 2);
      }
    };

    window.addEventListener('pointermove', handlePointer, { passive: true });
    window.addEventListener('pointerdown', handlePointer, { passive: true });
    window.addEventListener('focusin', handleFocusIn, { passive: true });
    return () => {
      window.removeEventListener('pointermove', handlePointer);
      window.removeEventListener('pointerdown', handlePointer);
      window.removeEventListener('focusin', handleFocusIn);
    };
  }, []);

  // Speak ONCE per distinct step/origin across ALL flows (and carry over speech on Verified -> Portal!)
  useEffect(() => {
    setPokeCount(0);
    if (cooldownTimerRef.current) {
      window.clearTimeout(cooldownTimerRef.current);
      cooldownTimerRef.current = null;
    }

    const introTag = phase === 'register_id' ? (registerIntroActive ? 'intro' : 'verify') : 'std';
    const lineKey = `${role}:${phase}:${loginOrigin}:${introTag}:${phaseScript.headline}`;
    if (lastSpokenKeyRef.current === lineKey) return;

    lastSpokenKeyRef.current = lineKey;
    const onIntroComplete =
      phase === 'register_id' && registerIntroActive
        ? () => {
            try {
              sessionStorage.setItem(AUTH_GREETED_KEY, role);
            } catch {}
            setRegisterIntroActive(false);
          }
        : undefined;

    const shouldCarryOver = phase === 'verified';
    triggerLine(phaseScript, false, onIntroComplete, shouldCarryOver);
  }, [role, phase, loginOrigin, registerIntroActive, phaseScript, triggerLine]);

  const isTalkingNow = isAudioSpeaking || isVisualTalking;

  useEffect(() => {
    if (!isTalkingNow) {
      setMouthFrame(0);
      return;
    }
    const pattern: Array<0 | 1 | 2 | 3> = [2, 1, 3, 2, 1, 2, 3, 1];
    let step = 0;
    const lipTimer = window.setInterval(() => {
      setMouthFrame(pattern[step % pattern.length]);
      step += 1;
    }, 105);
    return () => window.clearInterval(lipTimer);
  }, [isTalkingNow]);

  const triggerPokeOrPullReaction = useCallback(
    (wasPulled: boolean) => {
      if (registerIntroActive) {
        try { sessionStorage.setItem(AUTH_GREETED_KEY, role); } catch {}
        setRegisterIntroActive(false);
      }
      const type: InteractionType = wasPulled ? 'pull' : 'poke';
      const list = wasPulled ? PULL_REACTIONS : POKE_REACTIONS;
      const nextPoke = Math.min(pokeCount + 1, list.length);
      const reaction = list[nextPoke - 1];

      setInteractionType(type);
      setPokeCount(nextPoke);
      setPokeHitKey((k) => k + 1);
      playElasticBoingFx(wasPulled);
      triggerLine(reaction, true, undefined, false);

      if (cooldownTimerRef.current) window.clearTimeout(cooldownTimerRef.current);
      cooldownTimerRef.current = window.setTimeout(() => {
        setPokeCount(0);
      }, 6500);
    },
    [pokeCount, registerIntroActive, role, playElasticBoingFx, triggerLine]
  );

  const handlePointerDownMascot = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartRef.current = { x: e.clientX, y: e.clientY, active: true, moved: false };
    setIsDragging(true);
    if (elasticBodyRef.current) {
      elasticBodyRef.current.style.transition = 'none';
    }
  };

  const handlePointerMoveMascot = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current.active || !elasticBodyRef.current) return;
    const rawDx = e.clientX - dragStartRef.current.x;
    const rawDy = e.clientY - dragStartRef.current.y;

    if (Math.hypot(rawDx, rawDy) > 6) {
      dragStartRef.current.moved = true;
    }

    const maxPull = 54;
    const tx = Math.max(-maxPull, Math.min(maxPull, rawDx * 0.65));
    const ty = Math.max(-maxPull, Math.min(maxPull, rawDy * 0.65));
    const stretchDist = Math.min(1, Math.hypot(tx, ty) / maxPull);
    const scaleX = 1 + (Math.abs(tx) / maxPull) * 0.16 - (Math.abs(ty) / maxPull) * 0.08;
    const scaleY = 1 + (Math.abs(ty) / maxPull) * 0.16 - (Math.abs(tx) / maxPull) * 0.08;
    const tiltDeg = (tx / maxPull) * 18;

    elasticBodyRef.current.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) rotate(${tiltDeg.toFixed(1)}deg) scale(${(
      scaleX + stretchDist * 0.04
    ).toFixed(3)}, ${(scaleY + stretchDist * 0.04).toFixed(3)})`;
  };

  const handlePointerReleaseMascot = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current.active) return;
    const wasPulled = dragStartRef.current.moved;
    dragStartRef.current.active = false;
    dragStartRef.current.moved = false;
    lastDragEndRef.current = Date.now();
    setIsDragging(false);

    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}

    if (elasticBodyRef.current) {
      elasticBodyRef.current.style.transition = 'transform 460ms cubic-bezier(0.34, 1.56, 0.64, 1)';
      elasticBodyRef.current.style.transform = 'translate3d(0px, 0px, 0) rotate(0deg) scale(1, 1)';
    }

    triggerPokeOrPullReaction(wasPulled);
  };

  const handleToggleSound = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (Date.now() - lastDragEndRef.current < 400) return;
    const nextSound = !soundEnabled;
    soundEnabledRef.current = nextSound;
    setSoundEnabled(nextSound);
    if (!nextSound) {
      needsGestureRetryRef.current = false;
      pendingLineRef.current = null;
      pendingOnDoneRef.current = null;
      pendingCarryOverRef.current = false;
      stopAudioOnly(true);
    } else {
      const onDone =
        pokeCount === 0 && phase === 'register_id' && registerIntroActive
          ? () => {
              try { sessionStorage.setItem(AUTH_GREETED_KEY, role); } catch {}
              setRegisterIntroActive(false);
            }
          : undefined;
      triggerLine(activeScript, true, onDone, phase === 'verified');
    }
  };

  const emotion = activeScript.emotion;
  const gesture: MascotGesture =
    pokeCount === 0 && isWavingGreet && greetWaveDone
      ? 'point_down'
      : activeScript.gesture;

  const isAngryOrHurt = isDragging || emotion === 'hurt' || emotion === 'annoyed' || emotion === 'angry';
  const isVeryAngry = emotion === 'angry';
  const isRegisterTheme = phase.startsWith('register_') || phase === 'verified';
  const isCreateFlow = phase.startsWith('register_') && !registerIntroActive;
  const isCreateSuccess = phase === 'register_success';
  const isForgotTheme = phase.startsWith('forgot_');

  const jawDropY = isTalkingNow
    ? mouthFrame === 2
      ? 2.8
      : mouthFrame === 3
        ? 1.9
        : mouthFrame === 1
          ? 1.2
          : 0
    : 0;

  // EXACT ORIGINAL COLORS PRESERVED (Blue Login, Emerald Register/Verified, Amber Forgot, Rose Angry/Hurt)
  const bubbleClasses = isAngryOrHurt
    ? 'bg-gradient-to-r from-rose-600/95 via-red-600/95 to-orange-600/95 border-rose-300/75 text-white'
    : isRegisterTheme
      ? 'bg-gradient-to-r from-emerald-600/95 via-teal-600/95 to-cyan-600/95 border-emerald-300/60 text-white'
      : isForgotTheme
        ? 'bg-gradient-to-r from-amber-500/95 via-orange-500/95 to-amber-600/95 border-amber-300/70 text-white'
        : 'bg-gradient-to-r from-blue-600/95 via-indigo-600/95 to-cyan-500/95 border-cyan-300/60 text-white';

  const tailClasses = isAngryOrHurt
    ? 'bg-orange-600 border-rose-300/75'
    : isRegisterTheme
      ? 'bg-cyan-600 border-emerald-300/60'
      : isForgotTheme
        ? 'bg-amber-600 border-amber-300/70'
        : 'bg-cyan-500 border-cyan-300/60';

  const auraHex = isAngryOrHurt
    ? '#ef4444'
    : isRegisterTheme
      ? '#10b981'
      : isForgotTheme
        ? '#f59e0b'
        : '#38bdf8';

  const hoodieTopHex = isRegisterTheme
    ? '#059669'
    : isForgotTheme
      ? '#d97706'
      : '#2563eb';

  const mascotBodyAnimClass = isDragging
    ? ''
    : isVeryAngry
      ? 'mascot-angry-shake'
      : isAngryOrHurt
        ? 'mascot-hit-recoil'
        : isCreateSuccess
          ? 'mascot-create-celebrate'
          : isCreateFlow
            ? 'mascot-create-float'
            : 'mascot-float';

  return (
    <div className="w-full flex items-end justify-end pr-2 sm:pr-4 -mb-2 sm:-mb-3 relative z-30 select-none">
      <div className="flex items-center gap-2 sm:gap-2.5">
        {/* COMPACT SPEECH BUBBLE */}
        <div
          key={`${phase}-${loginOrigin}-${registerIntroActive ? 'intro' : 'main'}-${interactionType}-${pokeCount}-${isDragging ? 'drag' : 'idle'}`}
          className={`group/bubble relative max-w-[225px] sm:max-w-[255px] px-3 py-1.5 rounded-xl backdrop-blur-2xl border shadow-[0_10px_24px_rgba(0,0,0,0.42)] animate-in fade-in zoom-in-95 duration-200 ${
            isDragging ? 'pointer-events-none' : ''
          } ${bubbleClasses}`}
        >
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={handleToggleSound}
            aria-label={soundEnabled ? 'Mute voice' : 'Unmute voice'}
            className={`absolute -top-2 -left-2 p-1 rounded-full bg-slate-900/90 hover:bg-slate-950 border border-white/30 text-white shadow-md transition-opacity duration-150 cursor-pointer active:scale-90 z-20 ${
              soundEnabled ? 'opacity-0 group-hover/bubble:opacity-100' : 'opacity-90'
            }`}
          >
            {soundEnabled ? (
              <Volume2 className="w-2.5 h-2.5" />
            ) : (
              <VolumeX className="w-2.5 h-2.5 text-rose-300" />
            )}
          </button>

          <div className="flex items-center gap-1">
            <Sparkles
              className={`w-3 h-3 shrink-0 ${
                isAngryOrHurt ? 'text-rose-200 animate-spin' : 'text-yellow-200 animate-pulse'
              }`}
            />
            <span className="text-[11px] sm:text-xs font-black tracking-tight drop-shadow leading-tight">
              {isDragging ? "Aray ko! Bitawan mo 'ko!" : activeScript.headline}
            </span>
          </div>
          <p className="text-[9.5px] font-bold text-white/95 leading-snug mt-0.5">
            {isDragging ? "Huy! Ang higpit ng hila mo!" : activeScript.body}
          </p>
          <div
            className={`w-2.5 h-2.5 rotate-45 absolute -right-[6px] top-1/2 -translate-y-1/2 border-t border-r ${tailClasses}`}
          />
        </div>

        {/* FLEXIBLE DRAGGABLE / PULLABLE 3D MALE CHARACTER */}
        <div
          ref={mascotBoxRef}
          onPointerDown={handlePointerDownMascot}
          onPointerMove={handlePointerMoveMascot}
          onPointerUp={handlePointerReleaseMascot}
          onPointerCancel={handlePointerReleaseMascot}
          style={{ touchAction: 'none' }}
          className={`w-20 h-20 sm:w-24 sm:h-24 shrink-0 ${
            isDragging ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        >
          <div ref={elasticBodyRef} className="w-full h-full will-change-transform">
            <div
              key={`${pokeHitKey}-${isCreateFlow ? phase : 'std'}`}
              className={`w-full h-full ${mascotBodyAnimClass}`}
            >
              <svg viewBox="0 0 160 160" className="w-full h-full drop-shadow-[0_12px_20px_rgba(0,0,0,0.6)] overflow-visible">
                <defs>
                  <radialGradient id="auraGrad" cx="50%" cy="50%" r="50%">
                    <stop offset="0%" stopColor={auraHex} stopOpacity={isAngryOrHurt ? "0.62" : "0.45"} />
                    <stop offset="100%" stopColor="#0f172a" stopOpacity="0" />
                  </radialGradient>
                  <radialGradient id="maleSkin3d" cx="40%" cy="30%" r="70%">
                    <stop offset="0%" stopColor={isVeryAngry || isDragging ? "#fecaca" : "#ffedd5"} />
                    <stop offset="55%" stopColor={isVeryAngry || isDragging ? "#fca5a5" : "#fed7aa"} />
                    <stop offset="92%" stopColor={isVeryAngry || isDragging ? "#e07a68" : "#e6a674"} />
                    <stop offset="100%" stopColor="#c98553" />
                  </radialGradient>
                  <linearGradient id="hoodieGrad" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor={hoodieTopHex} />
                    <stop offset="100%" stopColor="#1e1b4b" />
                  </linearGradient>
                  <linearGradient id="laptopGrad" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#f1f5f9" />
                    <stop offset="100%" stopColor="#64748b" />
                  </linearGradient>
                  <linearGradient id="screenGlow" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#06b6d4" />
                    <stop offset="100%" stopColor="#1d4ed8" />
                  </linearGradient>
                </defs>

                <circle cx="85" cy="85" r="65" fill="url(#auraGrad)" className="animate-pulse" />

                {/* CONTEXT-MATCHED SMOOTH LEFT ARM GESTURE (HAND #1) */}
                {isDragging ? (
                  <g key="drag-arm" className="mascot-defensive-arm">
                    <path d="M52 96 C30 78, 22 56, 36 42" stroke="url(#hoodieGrad)" strokeWidth="13" strokeLinecap="round" fill="none" />
                    <circle cx="38" cy="38" r="8.2" fill="url(#maleSkin3d)" stroke="#d99a6a" strokeWidth="1" />
                    <path d="M32 32 L29 25 M38 30 L38 23 M43 32 L46 26" stroke="#f3b07c" strokeWidth="2.6" strokeLinecap="round" />
                  </g>
                ) : gesture === 'wave' ? (
                  <g key="wave-arm" className="mascot-wave-greet">
                    <path d="M52 96 C32 84, 24 66, 30 48" stroke="url(#hoodieGrad)" strokeWidth="13" strokeLinecap="round" fill="none" />
                    <circle cx="30" cy="44" r="8.5" fill="url(#maleSkin3d)" />
                    <path d="M24 38 L21 31 M28 36 L27 28 M33 36 L34 29 M37 39 L40 34" stroke="#f3b07c" strokeWidth="2.8" strokeLinecap="round" />
                  </g>
                ) : gesture === 'point_down' ? (
                  <g key="point-down-arm" className="mascot-point-down">
                    <path d="M52 98 C34 106, 28 118, 34 134" stroke="url(#hoodieGrad)" strokeWidth="13" strokeLinecap="round" fill="none" />
                    <circle cx="35" cy="137" r="7.5" fill="url(#maleSkin3d)" />
                    <path d="M35 141 L35 153" stroke="#f3b07c" strokeWidth="3.6" strokeLinecap="round" />
                  </g>
                ) : gesture === 'thumbs_up' ? (
                  <g key="thumbs-up-arm" className="mascot-thumbs-up">
                    <path d="M52 98 C34 94, 28 80, 32 66" stroke="url(#hoodieGrad)" strokeWidth="13" strokeLinecap="round" fill="none" />
                    <rect x="24" y="56" width="15" height="13" rx="5.5" fill="url(#maleSkin3d)" stroke="#d99a6a" strokeWidth="1" />
                    <path d="M33 57 L35 45" stroke="#f3b07c" strokeWidth="4.2" strokeLinecap="round" />
                  </g>
                ) : gesture === 'ok_hand' ? (
                  <g key="ok-hand-arm" className="mascot-gesture-calm">
                    <path d="M52 96 C33 86, 25 70, 31 53" stroke="url(#hoodieGrad)" strokeWidth="13" strokeLinecap="round" fill="none" />
                    <circle cx="31" cy="48" r="8.2" fill="url(#maleSkin3d)" />
                    <circle cx="29" cy="46" r="4.2" fill="none" stroke="#c2410c" strokeWidth="2.2" />
                    <path d="M33 41 L36 32 M36 43 L40 35 M38 46 L43 40" stroke="#f3b07c" strokeWidth="2.8" strokeLinecap="round" />
                  </g>
                ) : gesture === 'open_palm' ? (
                  <g key="open-palm-arm" className={isCreateFlow ? "mascot-create-invite" : "mascot-gesture-explain"}>
                    <path d="M52 98 C34 96, 22 88, 22 76" stroke="url(#hoodieGrad)" strokeWidth="13" strokeLinecap="round" fill="none" />
                    <ellipse cx="21" cy="72" rx="9" ry="6.5" fill="url(#maleSkin3d)" transform="rotate(-15 21 72)" />
                    <path d="M13 69 L9 65 M16 66 L14 60 M21 65 L21 59 M26 67 L28 62" stroke="#f3b07c" strokeWidth="2.4" strokeLinecap="round" />
                  </g>
                ) : gesture === 'defensive' ? (
                  <g key="defensive-arm" className="mascot-defensive-arm">
                    <path d="M52 96 C36 86, 36 68, 48 58" stroke="url(#hoodieGrad)" strokeWidth="13" strokeLinecap="round" fill="none" />
                    <circle cx="50" cy="54" r="8.2" fill="url(#maleSkin3d)" stroke="#d99a6a" strokeWidth="1" />
                    <path d="M44 48 L42 42 M49 46 L49 39 M54 47 L56 41" stroke="#f3b07c" strokeWidth="2.6" strokeLinecap="round" />
                  </g>
                ) : (
                  <g key="angry-fist-arm" className="mascot-angry-fist">
                    <path d="M52 96 C30 88, 22 70, 28 52" stroke="url(#hoodieGrad)" strokeWidth="13" strokeLinecap="round" fill="none" />
                    <rect x="20" y="40" width="17" height="15" rx="6" fill="url(#maleSkin3d)" stroke="#b91c1c" strokeWidth="1.4" />
                    <line x1="25" y1="45" x2="25" y2="51" stroke="#c98553" strokeWidth="1.3" strokeLinecap="round" />
                    <line x1="29" y1="45" x2="29" y2="51" stroke="#c98553" strokeWidth="1.3" strokeLinecap="round" />
                    <line x1="33" y1="45" x2="33" y2="51" stroke="#c98553" strokeWidth="1.3" strokeLinecap="round" />
                  </g>
                )}

                {/* Male Hoodie Torso */}
                <path d="M48 145 C48 104, 62 92, 85 92 C108 92, 122 104, 122 145 Z" fill="url(#hoodieGrad)" stroke="#38bdf8" strokeWidth="1.5" />
                <path d="M72 92 L85 110 L98 92" fill="#0f172a" />
                <path d="M77 95 L85 116 L93 95" stroke="#38bdf8" strokeWidth="2" fill="none" />

                {/* Expressive Male Head + Eye Tracking + Moving Jaw */}
                <g className={isTalkingNow ? "mascot-head-talk" : "mascot-head-nod"}>
                  <rect x="77" y="80" width="16" height="16" rx="6" fill="#e6a674" />
                  <path
                    d={`M 59,56 C 59,30 111,30 111,56 C 111,74 103,${86 + jawDropY} 85,${88 + jawDropY} C 67,${86 + jawDropY} 59,74 59,56 Z`}
                    fill="url(#maleSkin3d)"
                    stroke={isVeryAngry || isDragging ? "#ef4444" : "#e09f6d"}
                    strokeWidth="1.2"
                  />

                  {/* Cheek Blush / Reddening When Hurt or Angry */}
                  {isAngryOrHurt && (
                    <g fill="#ef4444" fillOpacity={isVeryAngry ? "0.35" : "0.22"}>
                      <ellipse cx="67" cy="65" rx="5" ry="2.8" />
                      <ellipse cx="103" cy="65" rx="5" ry="2.8" />
                    </g>
                  )}

                  {/* Sweat Drop When Hurt or Being Pulled */}
                  {(emotion === 'hurt' || isDragging) && (
                    <path d="M107 40 Q111 46 107 49 Q103 46 107 40 Z" fill="#38bdf8" className="animate-bounce" />
                  )}

                  {/* Headset + Live Mic */}
                  <path d="M56 58 C56 26, 114 26, 114 58" stroke="#0f172a" strokeWidth="5.5" fill="none" strokeLinecap="round" />
                  <rect x="51" y="50" width="8" height="16" rx="4" fill="#06b6d4" stroke="#0f172a" strokeWidth="1.5" />
                  <rect x="111" y="50" width="8" height="16" rx="4" fill="#06b6d4" stroke="#0f172a" strokeWidth="1.5" />
                  <path d="M55 64 Q62 76 74 75" stroke="#0f172a" strokeWidth="2.5" fill="none" strokeLinecap="round" />
                  <circle cx="75" cy="75" r="2.6" fill={isAngryOrHurt ? "#ef4444" : isTalkingNow ? "#34d399" : "#10b981"} />
                  {isTalkingNow && (
                    <circle cx="75" cy="75" r="5.5" fill="none" stroke={isAngryOrHurt ? "#ef4444" : "#34d399"} strokeWidth="1.2" className="animate-ping" />
                  )}

                  {/* Original Male Short Hair */}
                  <path d="M58 52 C56 30, 74 22, 92 24 C108 26, 116 38, 112 52 C106 40, 94 36, 82 38 C70 40, 62 44, 58 52 Z" fill="#1e293b" />

                  {/* Anger Vein Mark + Steam Puffs */}
                  {(emotion === 'annoyed' || emotion === 'angry' || isDragging) && (
                    <g transform="translate(106, 29)" stroke="#ef4444" strokeWidth="2.2" fill="none" strokeLinecap="round" className="animate-pulse">
                      <path d="M0 3 Q3 3 3 0" />
                      <path d="M7 0 Q7 3 10 3" />
                      <path d="M0 7 Q3 7 3 10" />
                      <path d="M10 7 Q7 7 7 10" />
                    </g>
                  )}
                  {isVeryAngry && (
                    <g fill="#fca5a5" fillOpacity="0.85" className="animate-ping">
                      <circle cx="52" cy="36" r="3.2" />
                      <circle cx="118" cy="34" r="3.2" />
                    </g>
                  )}

                  {/* Expressive Male Eyebrows */}
                  <g
                    style={{
                      transform:
                        emotion === 'excited'
                          ? 'translateY(-1.8px)'
                          : emotion === 'reassuring'
                            ? 'translateY(-1px)'
                            : isTalkingNow && mouthFrame === 2 && !isAngryOrHurt
                              ? 'translateY(-1px)'
                              : 'translateY(0px)',
                      transition: 'transform 160ms ease',
                    }}
                  >
                    {emotion === 'angry' || emotion === 'annoyed' ? (
                      <>
                        <path d="M66 44 L80 50" stroke="#7f1d1d" strokeWidth="3.2" strokeLinecap="round" />
                        <path d="M104 44 L90 50" stroke="#7f1d1d" strokeWidth="3.2" strokeLinecap="round" />
                      </>
                    ) : emotion === 'hurt' || isDragging ? (
                      <>
                        <path d="M66 48.5 L79 44.5" stroke="#0f172a" strokeWidth="2.6" strokeLinecap="round" />
                        <path d="M104 48.5 L91 44.5" stroke="#0f172a" strokeWidth="2.6" strokeLinecap="round" />
                      </>
                    ) : emotion === 'confident' ? (
                      <>
                        <path d="M67 47.5 L79 48.2" stroke="#0f172a" strokeWidth="2.4" strokeLinecap="round" />
                        <path d="M91 48.2 L103 46.5" stroke="#0f172a" strokeWidth="2.4" strokeLinecap="round" />
                      </>
                    ) : (
                      <>
                        <path d="M67 47.8 Q73 45.2 79 47.8" stroke="#0f172a" strokeWidth="2.4" fill="none" strokeLinecap="round" />
                        <path d="M91 47.8 Q97 45.2 103 47.8" stroke="#0f172a" strokeWidth="2.4" fill="none" strokeLinecap="round" />
                      </>
                    )}
                  </g>

                  {/* Eyeglasses + UNIVERSAL EYE TRACKING (MOUSE + CP TAP + INPUT FOCUS) */}
                  <rect x="65" y="50" width="17" height="12" rx="4" fill="#ffffff" fillOpacity="0.88" stroke={isVeryAngry || isDragging ? "#ef4444" : "#0284c7"} strokeWidth="2.2" />
                  <rect x="88" y="50" width="17" height="12" rx="4" fill="#ffffff" fillOpacity="0.88" stroke={isVeryAngry || isDragging ? "#ef4444" : "#0284c7"} strokeWidth="2.2" />
                  <line x1="82" y1="55" x2="88" y2="55" stroke={isVeryAngry || isDragging ? "#ef4444" : "#0284c7"} strokeWidth="2.2" />

                  {emotion === 'hurt' || isDragging ? (
                    <g stroke="#0f172a" strokeWidth="2.4" fill="none" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M70 53 L76 56 L70 59" />
                      <path d="M100 53 L94 56 L100 59" />
                    </g>
                  ) : (
                    <g className="mascot-eye" style={{ transformOrigin: '85px 56px' }}>
                      <g ref={eyePupilsRef} style={{ transition: 'transform 75ms ease-out' }}>
                        <ellipse cx="73.5" cy="56" rx={isVeryAngry ? 2.8 : 3.2} ry={isVeryAngry ? 2.6 : 3.4} fill={isVeryAngry ? "#7f1d1d" : "#0f172a"} />
                        <ellipse cx="96.5" cy="56" rx={isVeryAngry ? 2.8 : 3.2} ry={isVeryAngry ? 2.6 : 3.4} fill={isVeryAngry ? "#7f1d1d" : "#0f172a"} />
                        <circle cx="74.5" cy="54.8" r="1.1" fill="#ffffff" />
                        <circle cx="97.5" cy="54.8" r="1.1" fill="#ffffff" />
                      </g>
                    </g>
                  )}

                  {/* Subtle Nose */}
                  <path d="M85 59 L84 64 Q85 65.5 87 64" stroke="#c98553" strokeWidth="1.5" fill="none" strokeLinecap="round" />

                  {/* DYNAMIC ANIMATED SPEAKING MOUTH (100% SYNCED WITH AUDIO) */}
                  <g
                    style={{
                      transform: `translateY(${(jawDropY * 0.45).toFixed(1)}px)`,
                      transition: 'transform 85ms ease-out',
                    }}
                  >
                    {isDragging ? (
                      <ellipse cx="85" cy="73.5" rx="5.2" ry="6.2" fill="#7f1d1d" stroke="#991b1b" strokeWidth="1.3" />
                    ) : isTalkingNow && isAngryOrHurt ? (
                      mouthFrame === 2 ? (
                        <g>
                          <path d="M75 73 Q85 65.5 95 73 Q93 81 85 80.5 Q77 81 75 73 Z" fill="#7f1d1d" stroke="#991b1b" strokeWidth="1.3" />
                          <path d="M78 71.2 L92 71.2" stroke="#ffffff" strokeWidth="1.8" strokeLinecap="round" />
                          <ellipse cx="85" cy="77.5" rx="3.8" ry="1.8" fill="#f43f5e" />
                        </g>
                      ) : mouthFrame === 3 ? (
                        <g>
                          <ellipse cx="85" cy="73.5" rx="4.4" ry="4.8" fill="#7f1d1d" stroke="#991b1b" strokeWidth="1.2" />
                          <ellipse cx="85" cy="76" rx="2.3" ry="1.3" fill="#f43f5e" />
                        </g>
                      ) : mouthFrame === 1 ? (
                        <g>
                          <path d="M76.5 73.5 Q85 68.5 93.5 73.5 Q91.5 77 85 76.5 Q78.5 77 76.5 73.5 Z" fill="#7f1d1d" stroke="#991b1b" strokeWidth="1.2" />
                          <path d="M79 72 L91 72" stroke="#ffffff" strokeWidth="1.4" strokeLinecap="round" />
                        </g>
                      ) : (
                        <path d="M77 74 Q85 69 93 74" stroke="#991b1b" strokeWidth="2.5" fill="none" strokeLinecap="round" />
                      )
                    ) : isTalkingNow && mouthFrame === 2 ? (
                      <g>
                        <path d="M76.5 68.5 Q85 67 93.5 68.5 Q92.5 78.5 85 78.5 Q77.5 78.5 76.5 68.5 Z" fill="#6b1d1d" stroke="#b45309" strokeWidth="1.1" />
                        <path d="M79 69 L91 69 L90.5 71.4 L79.5 71.4 Z" fill="#ffffff" />
                        <ellipse cx="85" cy="75.8" rx="3.8" ry="1.7" fill="#e11d48" />
                      </g>
                    ) : isTalkingNow && mouthFrame === 3 ? (
                      <g>
                        <ellipse cx="85" cy="72.8" rx="3.8" ry="4.4" fill="#6b1d1d" stroke="#b45309" strokeWidth="1.1" />
                        <ellipse cx="85" cy="75" rx="2.2" ry="1.3" fill="#e11d48" />
                      </g>
                    ) : isTalkingNow && mouthFrame === 1 ? (
                      <g>
                        <path d="M78 69.5 Q85 68.5 92 69.5 Q91 74.8 85 74.8 Q79 74.8 78 69.5 Z" fill="#6b1d1d" stroke="#b45309" strokeWidth="1" />
                        <path d="M80 70 L90 70 L89.5 71.5 L80.5 71.5 Z" fill="#ffffff" />
                      </g>
                    ) : isAngryOrHurt ? (
                      <path d="M77 74.5 Q85 68.5 93 74.5" stroke="#991b1b" strokeWidth="2.5" fill="none" strokeLinecap="round" />
                    ) : emotion === 'excited' || emotion === 'cheerful' ? (
                      <path d="M77 69 Q85 76.5 93 69 Q85 71 77 69 Z" fill="#ffffff" stroke="#c2410c" strokeWidth="1.5" strokeLinejoin="round" />
                    ) : (
                      <path d="M77.5 70 Q85 75.5 92.5 70" stroke="#c2410c" strokeWidth="2.4" fill="none" strokeLinecap="round" />
                    )}
                  </g>
                </g>

                {/* ANIMATED RIGHT ARM (CONNECTED TO LAPTOP HAND #2) */}
                <g className={isDragging ? "mascot-right-arm-drag" : "mascot-right-arm-work"}>
                  <path d="M116 102 C130 110, 131 123, 122 129" stroke="url(#hoodieGrad)" strokeWidth="12" strokeLinecap="round" fill="none" />
                </g>

                {/* Original Laptop + Single Right Hand Resting on Laptop (HAND #2) */}
                <g>
                  <polygon points="58,132 126,132 134,140 50,140" fill="#94a3b8" stroke="#1e293b" strokeWidth="1.2" />
                  <rect x="68" y="96" width="54" height="36" rx="5" fill="url(#laptopGrad)" stroke="#0f172a" strokeWidth="2" />
                  <rect x="72" y="100" width="46" height="28" rx="3" fill="url(#screenGlow)" />
                  <rect x="76" y="105" width="22" height="3" rx="1.5" fill="#67e8f9" className="animate-pulse" />
                  <rect x="76" y="111" width="34" height="2.5" rx="1.2" fill="#e0f2fe" />
                  <rect x="76" y="116" width="28" height="2.5" rx="1.2" fill="#34d399" />
                  <rect x="76" y="121" width="18" height="2.5" rx="1.2" fill="#fde047" />
                  <circle cx="108" cy="114" r="5" fill="#ffffff" fillOpacity="0.25" />
                  <text x="108" y="116.5" textAnchor="middle" fill="#ffffff" fontSize="6" fontWeight="bold" fontFamily="monospace">LT</text>
                  <circle cx="122" cy="129" r="6" fill="url(#maleSkin3d)" stroke="#d99a6a" strokeWidth="1" className="mascot-hand-tap-r" />
                </g>
              </svg>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export const AuthLayout: React.FC<AuthLayoutProps> = ({ role, children }) => {
  const location = useLocation();
  const navigate = useNavigate();
  const pathLower = (location.pathname || "").toLowerCase();
  const isRegisterPage = pathLower.includes("/register");
  const isForgotPage = pathLower.includes("/forgot");
  const pageGroup = isRegisterPage ? 'register' : isForgotPage ? 'forgot' : 'login';

  // Auto-redirect to Login if user switches URL between Admin <-> Instructor while on Create/Forgot
  const shouldRedirectCrossRole = useMemo(() => {
    if (!isRegisterPage && !isForgotPage) return false;
    try {
      const prevRole = sessionStorage.getItem(AUTH_LAST_ROLE_KEY);
      return Boolean(prevRole && prevRole !== role);
    } catch {
      return false;
    }
  }, [isRegisterPage, isForgotPage, role]);

  useEffect(() => {
    if (shouldRedirectCrossRole) {
      try {
        sessionStorage.removeItem(AUTH_ORIGIN_KEY);
        sessionStorage.removeItem(AUTH_GREETED_KEY);
        sessionStorage.setItem(AUTH_LAST_ROLE_KEY, role);
      } catch {}
      navigate(`/login/${role}`, { replace: true });
      return;
    }

    try {
      const prevRole = sessionStorage.getItem(AUTH_LAST_ROLE_KEY);
      if (prevRole && prevRole !== role) {
        sessionStorage.removeItem(AUTH_ORIGIN_KEY);
        sessionStorage.removeItem(AUTH_GREETED_KEY);
      }
      sessionStorage.setItem(AUTH_LAST_ROLE_KEY, role);
    } catch {}
  }, [shouldRedirectCrossRole, role, navigate]);

  const formAreaRef = useRef<HTMLDivElement | null>(null);
  const [detectedPhase, setDetectedPhase] = useState<AuthScreenPhase>(() =>
    isRegisterPage ? 'register_id' : isForgotPage ? 'forgot_email' : 'login'
  );

  // Live DOM stage observer across ALL flows: Login, Register, and Forgot Password
  useEffect(() => {
    if (shouldRedirectCrossRole) return;

    const inspectStage = () => {
      const container = formAreaRef.current;
      if (!container) return;

      const text = (container.textContent || '').toLowerCase();
      const hasPasswordInput = Boolean(
        container.querySelector('input[type="password"]:not([aria-label*="PIN" i]):not([maxlength="6"])')
      );
      const hasPasswordToggle = Boolean(
        container.querySelector('button[aria-label*="password" i]')
      );
      const hasPinInput = Boolean(
        container.querySelector('input[aria-label*="PIN" i], input[aria-label="6-digit Security PIN"]')
      );
      const hasOtpInput = Boolean(
        container.querySelector('input[aria-label="6-Digit Verification Code"], input[autocomplete="one-time-code"]')
      );

      // 1. FORGOT PASSWORD STAGES
      if (isForgotPage) {
        if (text.includes('password updated') || text.includes('go to sign in now')) {
          setDetectedPhase('forgot_success');
        } else if (
          text.includes('set new password') ||
          text.includes('save new password') ||
          text.includes('confirm new password') ||
          hasPasswordInput ||
          hasPasswordToggle
        ) {
          setDetectedPhase('forgot_password');
        } else if (hasOtpInput || text.includes('enter 6-digit code') || text.includes('verify 6-digit code')) {
          setDetectedPhase('forgot_otp');
        } else {
          setDetectedPhase('forgot_email');
        }
        return;
      }

      // 2. CREATE ACCOUNT / REGISTER STAGES
      if (isRegisterPage) {
        const headingText = Array.from(container.querySelectorAll('h1, h2, h3'))
          .map((el) => el.textContent || '')
          .join(' ')
          .toLowerCase();

        const formLabelText = Array.from(container.querySelectorAll('form label'))
          .map((el) => el.textContent || '')
          .join(' ')
          .toLowerCase();

        const hasActivePasswordField =
          Boolean(
            container.querySelector(
              'form input[type="password"]:not([aria-label*="PIN" i]):not([maxlength="6"]), form input[autocomplete="new-password"], form input[placeholder*="password" i], form button[aria-label*="password" i]'
            )
          ) || formLabelText.includes('password');

        const hasActivePinField =
          Boolean(
            container.querySelector(
              'form input[aria-label*="PIN" i], form input[placeholder*="PIN" i], form input[maxlength="6"][inputmode="numeric"]:not([autocomplete="one-time-code"]):not([aria-label*="Verification" i])'
            )
          ) ||
          formLabelText.includes('security pin') ||
          formLabelText.includes('6-digit pin');

        const hasActiveOtpField =
          Boolean(
            container.querySelector(
              'form input[aria-label="6-Digit Verification Code"], form input[autocomplete="one-time-code"]'
            )
          ) ||
          headingText.includes('verify email') ||
          headingText.includes('enter 6-digit code');

        if (
          headingText.includes('registration complete') ||
          headingText.includes('account created') ||
          headingText.includes('account activated') ||
          text.includes('registration complete') ||
          text.includes('account created') ||
          text.includes('account activated') ||
          text.includes('successfully registered') ||
          text.includes('redirecting to sign in') ||
          text.includes('go to sign in')
        ) {
          setDetectedPhase('register_success');
        } else if (hasActiveOtpField) {
          setDetectedPhase('register_otp');
        } else if (hasActivePasswordField && hasActivePinField) {
          setDetectedPhase('register_password_pin');
        } else if (hasActivePinField) {
          setDetectedPhase('register_pin');
        } else if (hasActivePasswordField) {
          setDetectedPhase('register_password');
        } else {
          setDetectedPhase('register_id');
        }
        return;
      }

      // 3. LOGIN STAGES (Login -> PIN -> Verified)
      if (
        text.includes('identity verified') ||
        text.includes('access granted') ||
        text.includes('unlocking your workspace') ||
        text.includes('pin verified') ||
        text.includes('login successful')
      ) {
        setDetectedPhase('verified');
      } else if (hasPinInput || text.includes('enter security pin')) {
        setDetectedPhase('pin');
      } else {
        setDetectedPhase('login');
      }
    };

    inspectStage();
    const container = formAreaRef.current;
    if (!container || typeof MutationObserver === 'undefined') return;

    const observer = new MutationObserver(inspectStage);
    observer.observe(container, { childList: true, subtree: true, characterData: true, attributes: true });
    return () => observer.disconnect();
  }, [isRegisterPage, isForgotPage, location.pathname, shouldRedirectCrossRole]);

  // Prevent stale phase flicker when switching routes
  const activePhase: AuthScreenPhase = isRegisterPage
    ? (detectedPhase.startsWith('register_') ? detectedPhase : 'register_id')
    : isForgotPage
      ? (detectedPhase.startsWith('forgot_') ? detectedPhase : 'forgot_email')
      : (detectedPhase === 'login' || detectedPhase === 'pin' || detectedPhase === 'verified' ? detectedPhase : 'login');

  const content = ROLE_CONTENT[role] || ROLE_CONTENT.admin;
  const textLines = useMemo(
    () => [content.title, content.subtitle, content.aiLine, content.tagline],
    [content.title, content.subtitle, content.aiLine, content.tagline]
  );
  const [typedTitle, typedSubtitle, typedAiLine, typedTagline] = useSequentialTypewriter(textLines);

  const handleBackToLanding = () => {
    try {
      sessionStorage.removeItem(AUTH_ORIGIN_KEY);
      sessionStorage.removeItem(AUTH_LAST_ROLE_KEY);
      sessionStorage.removeItem(AUTH_GREETED_KEY);
    } catch {}
  };

  if (shouldRedirectCrossRole) {
    return null;
  }

  return (
    <div className="min-h-[100dvh] w-full flex flex-col md:flex-row relative font-sans overflow-hidden bg-slate-950">
      <style>{`
        @keyframes labtrack-train-marquee {
          0% { transform: translateX(0%); }
          100% { transform: translateX(-50%); }
        }
        .labtrack-train-text {
          display: flex;
          width: max-content;
          animation: labtrack-train-marquee 24s linear infinite;
          font-size: clamp(10.5px, 2.2vw, 12.5px);
        }
        .labtrack-train-mask {
          -webkit-mask-image: linear-gradient(to right, transparent 0%, black 6%, black 94%, transparent 100%);
          mask-image: linear-gradient(to right, transparent 0%, black 6%, black 94%, transparent 100%);
        }
        .no-scrollbar::-webkit-scrollbar {
          display: none;
        }
        .no-scrollbar {
          -ms-overflow-style: none;
          scrollbar-width: none;
        }
        @keyframes dev-mascot-float {
          0%, 100% { transform: translateY(0px); }
          50% { transform: translateY(-5px); }
        }
        @keyframes dev-create-float {
          0%, 100% { transform: translateY(0px) rotate(0deg) scale(1); }
          40% { transform: translateY(-5.5px) rotate(-1.5deg) scale(1.02); }
          75% { transform: translateY(-2.5px) rotate(1.5deg) scale(1.01); }
        }
        @keyframes dev-create-celebrate {
          0%, 100% { transform: translateY(0px) scale(1); }
          35% { transform: translateY(-8px) scale(1.05) rotate(-2deg); }
          65% { transform: translateY(-2px) scale(0.99) rotate(1.5deg); }
        }
        @keyframes dev-create-invite {
          0%, 100% { transform: translate(0px, 0px) rotate(0deg); }
          45% { transform: translate(-3px, -4.5px) rotate(-10deg); }
        }
        @keyframes dev-hit-recoil {
          0% { transform: scale(1) rotate(0deg); }
          20% { transform: scale(0.92, 1.06) translateX(6px) rotate(8deg); }
          45% { transform: scale(1.04, 0.96) translateX(-5px) rotate(-6deg); }
          70% { transform: translateX(3px) rotate(3deg); }
          100% { transform: scale(1) translateX(0px) rotate(0deg); }
        }
        @keyframes dev-angry-shake {
          0%, 100% { transform: translate(0px, 0px) rotate(0deg); }
          20% { transform: translate(-4px, -2px) rotate(-5deg); }
          40% { transform: translate(4px, 1px) rotate(5deg); }
          60% { transform: translate(-3px, -1px) rotate(-4deg); }
          80% { transform: translate(3px, 1px) rotate(4deg); }
        }
        @keyframes dev-hand-wave {
          0%, 100% { transform: rotate(0deg); }
          28% { transform: rotate(-14deg); }
          55% { transform: rotate(9deg); }
          80% { transform: rotate(-9deg); }
        }
        @keyframes dev-point-bounce {
          0%, 100% { transform: translateY(0px) rotate(0deg); }
          50% { transform: translateY(4.5px) rotate(-3.5deg); }
        }
        @keyframes dev-thumbs-pop {
          0%, 100% { transform: translateY(0px) rotate(0deg); }
          50% { transform: translateY(-3.5px) rotate(-6deg); }
        }
        @keyframes dev-gesture-calm {
          0%, 100% { transform: rotate(0deg); }
          50% { transform: rotate(-6deg); }
        }
        @keyframes dev-gesture-explain {
          0%, 100% { transform: translate(0px, 0px) rotate(0deg); }
          50% { transform: translate(-2.5px, -3px) rotate(-7deg); }
        }
        @keyframes dev-angry-fist {
          0%, 100% { transform: translateY(0px) rotate(0deg); }
          50% { transform: translateY(-5px) rotate(-11deg); }
        }
        @keyframes dev-right-arm-work {
          0%, 100% { transform: rotate(0deg); }
          50% { transform: rotate(-4deg); }
        }
        @keyframes dev-right-arm-drag {
          0%, 100% { transform: rotate(-14deg); }
          50% { transform: rotate(-22deg); }
        }
        @keyframes dev-hand-tap {
          0%, 100% { transform: translateY(0px); }
          50% { transform: translateY(-2px); }
        }
        @keyframes dev-head-nod {
          0%, 100% { transform: rotate(0deg); }
          50% { transform: rotate(2deg); }
        }
        @keyframes dev-head-talk {
          0%, 100% { transform: rotate(0deg) translateY(0px); }
          35% { transform: rotate(-2deg) translateY(-0.8px); }
          70% { transform: rotate(2deg) translateY(0.6px); }
        }
        @keyframes dev-eye-blink {
          0%, 92%, 100% { transform: scaleY(1); }
          96% { transform: scaleY(0.1); }
        }
        .mascot-float {
          animation: dev-mascot-float 3.8s ease-in-out infinite;
          will-change: transform;
        }
        .mascot-create-float {
          animation: dev-create-float 3.4s ease-in-out infinite;
          will-change: transform;
        }
        .mascot-create-celebrate {
          animation: dev-create-celebrate 1.8s ease-in-out infinite;
          will-change: transform;
        }
        .mascot-create-invite {
          transform-origin: 52px 98px;
          animation: dev-create-invite 1.6s ease-in-out infinite;
        }
        .mascot-hit-recoil {
          animation: dev-hit-recoil 380ms cubic-bezier(0.22, 1, 0.36, 1) both;
          will-change: transform;
        }
        .mascot-angry-shake {
          animation: dev-angry-shake 320ms ease-in-out 2;
          will-change: transform;
        }
        .mascot-wave-greet {
          transform-origin: 52px 96px;
          animation: dev-hand-wave 1.35s cubic-bezier(0.45, 0.05, 0.55, 0.95) infinite;
        }
        .mascot-point-down {
          transform-origin: 52px 98px;
          animation: dev-point-bounce 1.65s cubic-bezier(0.45, 0.05, 0.55, 0.95) infinite;
        }
        .mascot-thumbs-up {
          transform-origin: 52px 98px;
          animation: dev-thumbs-pop 1.65s ease-in-out infinite;
        }
        .mascot-gesture-calm {
          transform-origin: 52px 96px;
          animation: dev-gesture-calm 2.0s ease-in-out infinite;
        }
        .mascot-gesture-explain {
          transform-origin: 52px 98px;
          animation: dev-gesture-explain 1.6s ease-in-out infinite;
        }
        .mascot-defensive-arm {
          transform-origin: 52px 96px;
          animation: dev-gesture-calm 0.55s ease-in-out infinite;
        }
        .mascot-angry-fist {
          transform-origin: 52px 96px;
          animation: dev-angry-fist 0.45s ease-in-out infinite;
        }
        .mascot-right-arm-work {
          transform-origin: 116px 102px;
          animation: dev-right-arm-work 2.0s ease-in-out infinite;
        }
        .mascot-right-arm-drag {
          transform-origin: 116px 102px;
          animation: dev-right-arm-drag 0.35s ease-in-out infinite;
        }
        .mascot-hand-tap-r {
          animation: dev-hand-tap 1.2s ease-in-out infinite 0.5s;
        }
        .mascot-head-nod {
          transform-origin: 85px 80px;
          animation: dev-head-nod 4.4s ease-in-out infinite;
        }
        .mascot-head-talk {
          transform-origin: 85px 80px;
          animation: dev-head-talk 1.6s ease-in-out infinite;
        }
        .mascot-eye {
          animation: dev-eye-blink 4.5s infinite;
        }
      `}</style>

      {/* EXACT TOP-LEFT CIRCULAR BACK ARROW */}
      <Link
        to="/"
        onClick={handleBackToLanding}
        title="Back to Landing Page"
        className="fixed top-4 left-4 sm:top-6 sm:left-6 z-[9999] w-10 h-10 sm:w-11 sm:h-11 flex items-center justify-center bg-slate-900/65 hover:bg-slate-900/90 backdrop-blur-md border border-white/20 rounded-full text-white transition-all duration-300 shadow-[0_8px_25px_rgba(0,0,0,0.5)] hover:-translate-x-1 active:scale-95 cursor-pointer"
      >
        <ArrowLeft className="w-4 h-4 sm:w-5 sm:h-5" />
      </Link>

      <div
        className="absolute inset-0 z-0 bg-cover bg-center bg-no-repeat"
        style={{
          backgroundImage: "url('/assets/images/sami.jpg')",
          filter: 'saturate(1.15) contrast(1.05)',
          transform: 'translateZ(0)',
          backfaceVisibility: 'hidden',
          willChange: 'transform',
        }}
      ></div>
      <div className="absolute inset-0 z-0 bg-gradient-to-r from-slate-950/85 via-slate-900/45 to-slate-950/55"></div>

      {/* LEFT SIDE (PC / Desktop Branding) */}
      <div className="hidden md:flex md:w-1/2 relative z-10 items-center justify-center p-12">
        <div className="text-white max-w-lg w-full space-y-6 overflow-hidden">
          <div className="flex items-center gap-4">
            <div className="p-3.5 bg-white/10 rounded-2xl border border-white/20 shadow-2xl backdrop-blur-md">
              <Monitor className={`w-8 h-8 ${content.accent}`} />
            </div>
            <h1 className="text-3xl font-black tracking-widest drop-shadow-lg min-h-[40px]">
              {typedTitle}
              {typedTitle.length > 0 && <span className="animate-pulse text-blue-400">|</span>}
            </h1>
          </div>
          <div className="space-y-3">
            <h2 className="text-xl md:text-2xl font-bold leading-tight text-white drop-shadow-md min-h-[64px]">
              {typedSubtitle}
              {typedSubtitle.length > 0 && typedSubtitle.length < content.subtitle.length && (
                <span className="animate-pulse text-blue-400">|</span>
              )}
            </h2>
            <p className="text-sm md:text-base font-semibold text-cyan-300/95 drop-shadow min-h-[24px]">
              {typedAiLine}
              {typedAiLine.length > 0 && typedAiLine.length < content.aiLine.length && (
                <span className="animate-pulse text-cyan-300">|</span>
              )}
            </p>
            <p className={`text-sm font-sans tracking-[0.2em] uppercase font-bold ${content.accent} min-h-[20px]`}>
              {typedTagline}
              {typedTagline.length > 0 && typedTagline.length < content.tagline.length && (
                <span className="animate-pulse text-blue-400">|</span>
              )}
            </p>
          </div>
          <div className="pt-4 flex items-center gap-2 text-white/60 text-xs font-sans">
            <ShieldCheck className="w-4 h-4" />
            <span>Secured by JRMSU IT Infrastructure</span>
          </div>
        </div>

        {/* NASA BABA NG SCREEN SA PC / DESKTOP */}
        <div className="absolute bottom-5 left-10 right-10 overflow-hidden labtrack-train-mask select-none pointer-events-none">
          <TeamTrainMarquee />
        </div>
      </div>

      {/* RIGHT SIDE (Form Area) */}
      <div className="w-full md:w-1/2 relative z-10 flex flex-1 flex-col items-center justify-center p-4 sm:p-8 pt-14 sm:pt-12 md:pt-8 overflow-y-auto no-scrollbar">
        <div
          className={`w-full ${
            isRegisterPage ? 'max-w-lg' : 'max-w-md'
          } my-auto py-2 md:py-0 animate-in fade-in zoom-in-95 duration-700 flex flex-col items-center`}
        >
          <AnimatedDeveloperMascot
            key={`${role}:${pageGroup}`}
            role={role}
            phase={activePhase}
          />

          <div ref={formAreaRef} className="w-full relative z-10">
            {children}
          </div>

          {/* MOBILE / IBANG GADGET */}
          <div className="md:hidden w-full max-w-[92vw] overflow-hidden mt-4 mb-6 labtrack-train-mask select-none pointer-events-none">
            <TeamTrainMarquee />
          </div>
        </div>
      </div>
    </div>
  );
};

export default AuthLayout;