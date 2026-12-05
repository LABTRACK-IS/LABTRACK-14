import React, { useState, useRef, useEffect, useId, useCallback } from "react";
import {
  X,
  Send,
  Image as ImageIcon,
  Cpu,
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  Zap,
} from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import { AiApi } from "@/lib/api-client";
import { useAuth } from "@/context/auth-context";
import { AiRichMessageRenderer } from "./AiRichMessageRenderer";

interface Message {
  id: string;
  role: "user" | "bot";
  text: string;
}

interface AuthAutomationState {
  active: boolean;
  step: "IDLE" | "AWAITING_EMAIL" | "AWAITING_PASSWORD" | "AWAITING_PIN";
  targetPortal: "ADMIN" | "INSTRUCTOR" | "AUTO";
  email: string;
  password: string;
  pin: string;
}

const AI_IMAGE = "/assets/images/123.jpg";

// ============================================================================
// REAL DOM, MULTILINGUAL (EN / FIL / TAGLISH / BISAYA) & FUZZY TYPO ENGINE
// ============================================================================
const sleep = (ms: number) =>
  new Promise<void>((resolve) => window.setTimeout(resolve, ms));

const isElementVisible = (el: HTMLElement | null): boolean => {
  if (!el) return false;
  if (el.closest('[data-ai-floating-root="true"]')) return false;
  const style = window.getComputedStyle(el);
  if (
    style.display === "none" ||
    style.visibility === "hidden" ||
    style.opacity === "0"
  ) {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
};

const getExternalElements = <T extends HTMLElement>(selector: string): T[] =>
  Array.from(document.querySelectorAll<T>(selector)).filter((el) =>
    isElementVisible(el)
  );

const setReactInputValue = (
  el: HTMLInputElement | HTMLTextAreaElement,
  value: string
) => {
  const proto =
    el instanceof HTMLTextAreaElement
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) setter.call(el, value);
  else el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
};

const setReactSelectValue = (el: HTMLSelectElement, value: string) => {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLSelectElement.prototype,
    "value"
  )?.set;
  if (setter) setter.call(el, value);
  else el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
};

const animateTypeIntoField = async (
  el: HTMLInputElement | HTMLTextAreaElement,
  value: string
) => {
  el.focus();
  setReactInputValue(el, "");
  let current = "";
  const stepDelay = value.length > 24 ? 8 : 14;
  for (const ch of value) {
    current += ch;
    setReactInputValue(el, current);
    await sleep(stepDelay);
  }
};

// Fast Levenshtein distance for typo & voice-transcription tolerance
const levenshtein = (a: string, b: string): number => {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let currPrev = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const next = Math.min(prev[j] + 1, currPrev + 1, prev[j - 1] + cost);
      prev[j - 1] = currPrev;
      currPrev = next;
    }
    prev[b.length] = currPrev;
  }
  return prev[b.length];
};

const similarityScore = (a: string, b: string): number => {
  const s1 = a.toLowerCase().trim();
  const s2 = b.toLowerCase().trim();
  if (!s1 || !s2) return 0;
  if (s1 === s2) return 1;
  const maxLen = Math.max(s1.length, s2.length);
  return (maxLen - levenshtein(s1, s2)) / maxLen;
};

// Checks if `text` contains any target word/phrase even with spelling mistakes or voice mishearings
const fuzzyContainsPhrase = (text: string, targets: string[], threshold = 0.76): boolean => {
  const norm = text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!norm) return false;
  const words = norm.split(" ");

  for (const rawTarget of targets) {
    const t = rawTarget.toLowerCase().trim();
    if (!t) continue;
    if (norm.includes(t)) return true;

    const tWords = t.split(/\s+/);
    if (tWords.length === 1) {
      if (t.length < 4) continue;
      for (const w of words) {
        if (w.length < 3) continue;
        if (similarityScore(w, t) >= threshold) return true;
      }
    } else {
      const n = tWords.length;
      for (let i = 0; i <= words.length - n; i++) {
        const gram = words.slice(i, i + n).join(" ");
        if (similarityScore(gram, t) >= threshold) return true;
      }
    }
  }
  return false;
};

// Normalize Filipino, Taglish & Bisaya command vocabulary into clean canonical intents
const normalizeMultilingualText = (raw: string): string => {
  return raw
    .replace(/\b(palihug|pakiusap|pwede\s*ba|puwede\s*ba|please|paki)\b/gi, " ")
    .replace(/\b(ablihi|ablihan|abli|buksi|buksan|bukas|punta\s*sa|puntahan|lipat\s*sa|pakibuksan|i[\s-]*open|ipakita)\b/gi, " open ")
    .replace(/\b(gawas\s*na\s*ko|mogawas|mugawas|pahawa|labas\s*na\s*ako|lalabas\s*na|i[\s-]*logout|mag[\s-]*logout|log[\s-]*uot|loguot|lagout)\b/gi, " logout ")
    .replace(/\b(sirado|isira|isara|tak[\s-]*opi|sarado)\b/gi, " close ")
    .replace(/\b(pangitaa|pangita|hanapin|maghanap)\b/gi, " search ")
    .replace(/\b(dugang|idugang|magdugang|dagdag|magdagdag|gumawa|gagawa)\b/gi, " add ")
    .replace(/\b(balhin|ibalhin|ilipat|lipat)\b/gi, " move ")
    .replace(/\b(tangtanga|tangtang|wagtanga|papasa|burahin|tanggalin|i[\s-]*delete)\b/gi, " delete ")
    .replace(/\b(aprubahi|i[\s-]*approve|aprubahan)\b/gi, " approve ")
    .replace(/\b(balibari|i[\s-]*reject|tanggihan)\b/gi, " reject ")
    .replace(/\b(kumpirmaha|kumpirmahin|oo\s*na|sige\s*na)\b/gi, " confirm ")
    .replace(/\b(i[\s-]*save|tipigi|isave)\b/gi, " save ")
    .replace(/\b(i[\s-]*submit|ipasa|isubmit)\b/gi, " submit ")
    .replace(/\b(pindutin|pislita|i[\s-]*click|pindot)\b/gi, " click ")
    .replace(/\b(guba|daot|sira|nasira|nagloko)\b/gi, " broken ")
    .replace(/\s+/g, " ")
    .trim();
};

const SPOKEN_DIGITS: Record<string, string> = {
  zero: "0",
  oh: "0",
  one: "1",
  isa: "1",
  usa: "1",
  two: "2",
  dalawa: "2",
  duha: "2",
  three: "3",
  tatlo: "3",
  tulo: "3",
  four: "4",
  apat: "4",
  upat: "4",
  five: "5",
  lima: "5",
  six: "6",
  anim: "6",
  unom: "6",
  seven: "7",
  pito: "7",
  eight: "8",
  walo: "8",
  nine: "9",
  siyam: "9",
};

const normalizeSpokenEmail = (raw: string): string => {
  let s = raw
    .trim()
    .toLowerCase()
    .replace(/\s+at\s+/g, "@")
    .replace(/\s+dot\s+/g, ".")
    .replace(/\s+underscore\s+/g, "_")
    .replace(/\s+dash\s+/g, "-")
    .replace(/\s*@\s*/g, "@")
    .replace(/\s*\.\s*/g, ".");

  if (
    !s.includes("@") &&
    /\s+(gmail\.com|yahoo\.com|outlook\.com|jrmsu\.edu\.ph)$/i.test(s)
  ) {
    s = s.replace(
      /\s+(gmail\.com|yahoo\.com|outlook\.com|jrmsu\.edu\.ph)$/i,
      "@$1"
    );
  }
  return s.replace(/\s+/g, "");
};

const normalizeSpokenPin = (raw: string): string => {
  const words = raw
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  const converted = words.map((w) => SPOKEN_DIGITS[w] ?? w).join("");
  const digits = converted.replace(/\D/g, "");
  return digits.length >= 4 && digits.length <= 8
    ? digits
    : raw.replace(/\s+/g, "");
};

const extractAuthCredentials = (
  text: string
): { email?: string; password?: string; pin?: string } => {
  const result: { email?: string; password?: string; pin?: string } = {};
  const cleaned = text.trim();

  const directEmail = cleaned.match(
    /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/
  );
  if (directEmail) {
    result.email = directEmail[0].toLowerCase();
  } else {
    const spokenEmail = cleaned.match(
      /(?:gmail|email|e-mail|account)\s*(?:ko\s*ay|nako|is|ay|:|=)?\s*([a-z0-9._%+\-\s]+?(?:\s+at\s+|@)[a-z0-9.\-\s]+(?:\s+dot\s+|\.)[a-z]{2,})/i
    );
    if (spokenEmail) {
      const normalized = normalizeSpokenEmail(spokenEmail[1]);
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
        result.email = normalized;
      }
    }
  }

  const passMatch = cleaned.match(
    /(?:password|pasword|passcode|pass|pw)\s*(?:ko\s*ay|nako|is|ay|:|=)?\s*([^\s,;]+(?:\s+(?!and\b|at\b|pin\b|gmail\b|email\b)[^\s,;]+)?)/i
  );
  if (passMatch) {
    const candidate = passMatch[1].trim().replace(/[.,;!?]+$/, "");
    if (
      candidate &&
      candidate.length >= 3 &&
      !/^(is|ay|ko|my|ang|na|ito|itu|kini)$/i.test(candidate)
    ) {
      result.password = candidate;
    }
  }

  const pinMatch = cleaned.match(
    /(?:security\s*pin|pin\s*code|pin)\s*(?:ko\s*ay|nako|is|ay|:|=)?\s*([a-z0-9\s-]{4,24})/i
  );
  if (pinMatch) {
    const pinVal = normalizeSpokenPin(
      pinMatch[1].split(/\b(?:password|pasword|gmail|email|and)\b/i)[0]
    );
    if (pinVal.length >= 4 && pinVal.length <= 8) {
      result.pin = pinVal;
    }
  }

  return result;
};

const maskSensitiveMessage = (
  raw: string,
  step: AuthAutomationState["step"]
): string => {
  if (step === "AWAITING_PASSWORD") return "•••••••• (Password provided)";
  if (step === "AWAITING_PIN") return "•••• (Security PIN provided)";
  return raw
    .replace(
      /((?:password|pasword|passcode|pass|pw)\s*(?:ko\s*ay|nako|is|ay|:|=)?\s*)([^\s,;]+)/gi,
      "$1••••••••"
    )
    .replace(
      /((?:security\s*pin|pin\s*code|pin)\s*(?:ko\s*ay|nako|is|ay|:|=)?\s*)([0-9]{4,8})/gi,
      "$1••••"
    );
};

const findAuthPageInputs = () => {
  const inputs = getExternalElements<HTMLInputElement>(
    "input:not([disabled]):not([type='hidden'])"
  );

  const emailInput =
    inputs.find((el) => el.type === "email") ||
    inputs.find(
      (el) =>
        el.type !== "password" &&
        /email|gmail|user|username|account|id/i.test(
          `${el.name} ${el.id} ${el.placeholder} ${el.getAttribute("aria-label") || ""}`
        )
    ) ||
    null;

  const pinInput =
    inputs.find((el) =>
      /\bpin\b|otp|security\s*code|passcode/i.test(
        `${el.name} ${el.id} ${el.placeholder} ${el.getAttribute("aria-label") || ""}`
      )
    ) || null;

  const passwordInput =
    inputs.find((el) => el.type === "password" && el !== pinInput) ||
    inputs.find(
      (el) =>
        el !== pinInput &&
        /password|pass\b/i.test(
          `${el.name} ${el.id} ${el.placeholder} ${el.getAttribute("aria-label") || ""}`
        )
    ) ||
    null;

  const submitBtn =
    getExternalElements<HTMLButtonElement>(
      "button[type='submit'], input[type='submit']"
    )[0] ||
    getExternalElements<HTMLButtonElement>("button").find((btn) =>
      /\b(sign\s*in|log\s*in|login|verify|continue|unlock|enter|submit)\b/i.test(
        btn.textContent || ""
      )
    ) ||
    null;

  return { emailInput, passwordInput, pinInput, submitBtn };
};

const readPageAuthError = (): string | null => {
  const candidates = getExternalElements<HTMLElement>(
    '[role="alert"], .text-rose-300, .text-rose-400, .text-rose-600, .text-rose-700, .text-red-400, .text-red-500, .text-red-600, .text-red-700'
  );
  for (const el of candidates) {
    const txt = (el.textContent || "").trim();
    if (
      txt.length >= 6 &&
      txt.length <= 220 &&
      /(invalid|incorrect|wrong|failed|error|unauthorized|mali|denied|not\s*found|locked|expired|bad\s*credentials)/i.test(
        txt
      )
    ) {
      return txt;
    }
  }
  return null;
};

// Smart Fuzzy DOM Button/Tab Clicker (Handles typos, Taglish, Bisaya & partial labels)
const clickExternalButtonByKeywords = (
  keywords: string[],
  preferModalScope = false
): string | null => {
  const scopeSelector = preferModalScope
    ? '[role="dialog"] button, .fixed button, button, a, [role="tab"], [role="menuitem"]'
    : 'button, a, [role="tab"], [role="menuitem"]';

  const clickables = getExternalElements<HTMLElement>(scopeSelector);
  let bestMatch: { el: HTMLElement; label: string; score: number } | null = null;

  for (const el of clickables) {
    if ((el as HTMLButtonElement).disabled) continue;
    const labelParts = [
      el.getAttribute("aria-label") || "",
      el.getAttribute("title") || "",
      el.textContent || "",
    ]
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();

    const displayLabel = (
      el.textContent ||
      el.getAttribute("title") ||
      el.getAttribute("aria-label") ||
      ""
    )
      .replace(/\s+/g, " ")
      .trim();

    if (!labelParts || labelParts.length > 110) continue;
    const lower = labelParts.toLowerCase();
    const displayLower = displayLabel.toLowerCase();
    const displayWords = displayLower.replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);

    for (const kw of keywords) {
      const k = kw.toLowerCase().trim();
      if (!k) continue;

      if (displayLower === k || lower === k) {
        const score = 130 - displayLabel.length * 0.15;
        if (!bestMatch || score > bestMatch.score) {
          bestMatch = { el, label: displayLabel || k, score };
        }
      } else if (lower.includes(k)) {
        const score = 80 + k.length * 1.4 - displayLabel.length * 0.25;
        if (!bestMatch || score > bestMatch.score) {
          bestMatch = { el, label: displayLabel || k, score };
        }
      } else if (k.length >= 4) {
        const fullSim = similarityScore(displayLower, k);
        let wordSim = 0;
        for (const w of displayWords) {
          if (w.length >= 3) wordSim = Math.max(wordSim, similarityScore(w, k));
        }
        const bestSim = Math.max(fullSim, wordSim);
        if (bestSim >= 0.78) {
          const score = bestSim * 72 - displayLabel.length * 0.15;
          if (!bestMatch || score > bestMatch.score) {
            bestMatch = { el, label: displayLabel || k, score };
          }
        }
      }
    }
  }

  if (bestMatch) {
    bestMatch.el.click();
    return bestMatch.label;
  }
  return null;
};

// Smart Select Dropdown Automation (selects matching option by label or fuzzy text)
const selectExternalDropdownOption = (targetText: string): string | null => {
  const selects = getExternalElements<HTMLSelectElement>("select:not([disabled])");
  const cleanTarget = targetText.toLowerCase().trim();
  if (!cleanTarget) return null;

  let best: { select: HTMLSelectElement; value: string; label: string; score: number } | null = null;

  for (const sel of selects) {
    for (const opt of Array.from(sel.options)) {
      const optLabel = (opt.text || "").trim();
      const optVal = (opt.value || "").trim();
      const l = optLabel.toLowerCase();
      const v = optVal.toLowerCase();

      if (l === cleanTarget || v === cleanTarget) {
        best = { select: sel, value: opt.value, label: optLabel, score: 120 };
        break;
      }
      if (l.includes(cleanTarget) || v.includes(cleanTarget)) {
        const sc = 85 - optLabel.length * 0.2;
        if (!best || sc > best.score) {
          best = { select: sel, value: opt.value, label: optLabel, score: sc };
        }
      } else {
        const sim = Math.max(similarityScore(l, cleanTarget), similarityScore(v, cleanTarget));
        if (sim >= 0.76) {
          const sc = sim * 70;
          if (!best || sc > best.score) {
            best = { select: sel, value: opt.value, label: optLabel, score: sc };
          }
        }
      }
    }
    if (best && best.score >= 120) break;
  }

  if (best) {
    setReactSelectValue(best.select, best.value);
    return best.label;
  }
  return null;
};

// Smart Input Filler for Open Modals / Forms (Budget, PC Tag, Title, Description, Amount, etc.)
const fillVisibleFormField = async (
  fieldHintKeywords: string[],
  value: string,
  preferNumeric = false
): Promise<boolean> => {
  const modalFields = getExternalElements<HTMLInputElement | HTMLTextAreaElement>(
    '.fixed input:not([type="hidden"]):not([type="file"]):not([disabled]), .fixed textarea:not([disabled]), [role="dialog"] input:not([type="hidden"]):not([disabled]), [role="dialog"] textarea:not([disabled])'
  );
  const allFields =
    modalFields.length > 0
      ? modalFields
      : getExternalElements<HTMLInputElement | HTMLTextAreaElement>(
          'input:not([type="hidden"]):not([type="file"]):not([disabled]), textarea:not([disabled])'
        );

  if (allFields.length === 0) return false;

  const matched =
    allFields.find((el) => {
      if (preferNumeric && el instanceof HTMLInputElement && el.type === "number") {
        return true;
      }
      const labelText = el.closest("div")?.querySelector("label")?.textContent || "";
      const meta = `${el.name} ${el.id} ${el.placeholder} ${el.getAttribute("aria-label") || ""} ${labelText}`.toLowerCase();
      return fieldHintKeywords.some((k) => meta.includes(k.toLowerCase()));
    }) || (preferNumeric ? allFields.find((el) => el instanceof HTMLInputElement && el.type === "number") : null);

  if (!matched) return false;
  await animateTypeIntoField(matched, value);
  return true;
};

const stripMarkdownForSpeech = (text: string): string =>
  text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[#*_`>~|]/g, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 320);

// Strictly select a MALE voice (avoids female voices like Zira, Aria, Jenny, Samantha, Blessica, etc.)
const MALE_VOICE_REGEX =
  /\b(male|angelo|david|mark|guy|christopher|eric|andrew|brian|roger|steffan|george|ryan|james|william|liam|daniel|alex|aaron|arthur|oliver|thomas|richard|paul|fred|sean|connor|mitchell|wayne|prabhat|ravi|sam)\b/i;
const FEMALE_VOICE_REGEX =
  /\b(female|zira|aria|jenny|samantha|hazel|susan|victoria|eva|heera|blessica|rosa|michelle|ana|emma|sonia|libby|clara|natasha|karen|moira|tessa|fiona|catherine|martha|nicky|sara|linda|ava)\b/i;

const pickPreferredMaleVoice = (
  voices: SpeechSynthesisVoice[]
): { voice: SpeechSynthesisVoice | null; isConfirmedMale: boolean } => {
  if (!voices || voices.length === 0) {
    return { voice: null, isConfirmedMale: false };
  }

  const nonFemale = voices.filter((v) => !FEMALE_VOICE_REGEX.test(v.name));

  const phMale = nonFemale.find(
    (v) => /en-PH|fil-PH|tl-PH/i.test(v.lang) && MALE_VOICE_REGEX.test(v.name)
  );
  if (phMale) return { voice: phMale, isConfirmedMale: true };

  const naturalEnMale = nonFemale.find(
    (v) =>
      /^en/i.test(v.lang) &&
      MALE_VOICE_REGEX.test(v.name) &&
      /online|natural|google|microsoft/i.test(v.name)
  );
  if (naturalEnMale) return { voice: naturalEnMale, isConfirmedMale: true };

  const anyEnMale = nonFemale.find(
    (v) => /^en/i.test(v.lang) && MALE_VOICE_REGEX.test(v.name)
  );
  if (anyEnMale) return { voice: anyEnMale, isConfirmedMale: true };

  const anyMale = nonFemale.find((v) => MALE_VOICE_REGEX.test(v.name));
  if (anyMale) return { voice: anyMale, isConfirmedMale: true };

  const fallbackEn =
    nonFemale.find((v) => /^en/i.test(v.lang)) ||
    voices.find((v) => /^en/i.test(v.lang)) ||
    voices[0];
  return { voice: fallbackEn || null, isConfirmedMale: false };
};

// Accurate Futuristic AI Neural Core Icon
const AiCoreIcon = ({ className = "w-4 h-4" }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none">
    <path
      d="M12 2.2L19.8 6.7V15.7L12 20.2L4.2 15.7V6.7L12 2.2Z"
      stroke="#38bdf8"
      strokeWidth="1.6"
      fill="rgba(14, 165, 233, 0.14)"
    />
    <path
      d="M12 2.2V5.4M19.8 6.7L17 8.3M19.8 15.7L17 14.1M12 20.2V17M4.2 15.7L7 14.1M4.2 6.7L7 8.3"
      stroke="#67e8f9"
      strokeWidth="1.35"
      strokeLinecap="round"
    />
    <path
      d="M12 6.6L16.2 11.2L12 15.8L7.8 11.2L12 6.6Z"
      fill="#22d3ee"
      stroke="#e0f2fe"
      strokeWidth="1"
    />
    <circle cx="12" cy="11.2" r="1.7" fill="#ffffff" />
  </svg>
);

// 3D Metallic Shaded Robot Head with Safe Unique SVG Gradients
const RobotHead = ({
  className,
  animated = false,
}: {
  className?: string;
  animated?: boolean;
}) => {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const shellGradId = `rh-shell-${uid}`;
  const visorGradId = `rh-visor-${uid}`;
  const eyeGlowId = `rh-eye-${uid}`;

  return (
    <svg className={className} viewBox="0 0 36 36" fill="none">
      <defs>
        <linearGradient
          id={shellGradId}
          x1="6"
          y1="7"
          x2="30"
          y2="30"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#334155" />
          <stop offset="45%" stopColor="#0f172a" />
          <stop offset="100%" stopColor="#020617" />
        </linearGradient>
        <linearGradient
          id={visorGradId}
          x1="9"
          y1="12"
          x2="27"
          y2="22"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#082f49" />
          <stop offset="50%" stopColor="#020617" />
          <stop offset="100%" stopColor="#0c4a6e" />
        </linearGradient>
        <radialGradient id={eyeGlowId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="55%" stopColor="#22d3ee" />
          <stop offset="100%" stopColor="#0284c7" />
        </radialGradient>
      </defs>

      <rect x="16.6" y="3.2" width="2.8" height="4.4" rx="1.4" fill="#38bdf8" />
      <circle
        cx="18"
        cy="3"
        r="2.4"
        fill="#67e8f9"
        className={animated ? "ai-antenna-pulse" : ""}
      />
      <circle cx="17.3" cy="2.3" r="0.8" fill="#ffffff" />

      <rect
        x="2.2"
        y="14.5"
        width="3.6"
        height="9"
        rx="1.8"
        fill="#0369a1"
        stroke="#38bdf8"
        strokeWidth="0.8"
      />
      <rect
        x="30.2"
        y="14.5"
        width="3.6"
        height="9"
        rx="1.8"
        fill="#0369a1"
        stroke="#38bdf8"
        strokeWidth="0.8"
      />

      <rect x="6" y="9" width="24" height="22" rx="7.5" fill="#020617" opacity="0.7" />
      <rect
        x="6"
        y="7.5"
        width="24"
        height="21.5"
        rx="7.5"
        fill={`url(#${shellGradId})`}
        stroke="#38bdf8"
        strokeWidth="1.75"
      />
      <path
        d="M11.5 9.8H24.5"
        stroke="rgba(255,255,255,0.55)"
        strokeWidth="1.6"
        strokeLinecap="round"
      />

      <rect
        x="9.2"
        y="12.2"
        width="17.6"
        height="9.4"
        rx="3.8"
        fill={`url(#${visorGradId})`}
        stroke="rgba(56,189,248,0.55)"
        strokeWidth="1.1"
      />
      <path
        d="M11.5 13.4L14.5 13.4L12.2 20.4L10.4 20.4Z"
        fill="rgba(255,255,255,0.08)"
      />

      <g className={animated ? "ai-eye-blink" : ""}>
        <circle cx="14.2" cy="16.9" r="2.3" fill={`url(#${eyeGlowId})`} />
        <circle cx="14.9" cy="16.1" r="0.7" fill="#ffffff" />
        <circle cx="21.8" cy="16.9" r="2.3" fill={`url(#${eyeGlowId})`} />
        <circle cx="22.5" cy="16.1" r="0.7" fill="#ffffff" />
      </g>

      <path
        d="M14 24.6C15.4 25.9 20.6 25.9 22 24.6"
        stroke="#67e8f9"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
    </svg>
  );
};

export default function GlobalAiChatbot() {
  const location = useLocation();
  const navigate = useNavigate();
  const auth = useAuth() as any;

  const [isOpen, setIsOpen] = useState(false);
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [isTyping, setIsTyping] = useState(false);
  const [isAutomating, setIsAutomating] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const [userName, setUserName] = useState("");

  // Alexa-Style Voice Recognition + Strictly Male TTS (ONLY speaks when user uses Mic!)
  const [voiceEnabled, setVoiceEnabled] = useState<boolean>(true);
  const [speechLang, setSpeechLang] = useState<"en-PH" | "fil-PH">("en-PH");
  const [isListening, setIsListening] = useState<boolean>(false);
  const [isSpeaking, setIsSpeaking] = useState<boolean>(false);
  const [voiceStatusText, setVoiceStatusText] = useState<string>("");
  const recognitionRef = useRef<any>(null);
  const lastInputWasVoiceRef = useRef<boolean>(false);
  const cachedVoicesRef = useRef<SpeechSynthesisVoice[]>([]);
  const silenceTimerRef = useRef<number | null>(null);
  const latestTranscriptRef = useRef<string>("");
  const submittedVoiceRef = useRef<boolean>(false);
  const userCancelledMicRef = useRef<boolean>(false);
  const retriedLangFallbackRef = useRef<boolean>(false);

  // Interactive Auth / Login Automation State (in-memory only — zero localStorage)
  const [authFlow, setAuthFlow] = useState<AuthAutomationState>({
    active: false,
    step: "IDLE",
    targetPortal: "AUTO",
    email: "",
    password: "",
    pin: "",
  });
  const authFlowRef = useRef<AuthAutomationState>(authFlow);
  useEffect(() => {
    authFlowRef.current = authFlow;
  }, [authFlow]);

  const speechSupported =
    typeof window !== "undefined" &&
    Boolean(
      (window as any).SpeechRecognition ||
        (window as any).webkitSpeechRecognition
    );

  // Preload browser voices so the male voice is immediately ready
  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const loadVoices = () => {
      try {
        const list = window.speechSynthesis.getVoices();
        if (list && list.length > 0) cachedVoicesRef.current = list;
      } catch {}
    };
    loadVoices();
    window.speechSynthesis.addEventListener?.("voiceschanged", loadVoices);
    return () => {
      window.speechSynthesis.removeEventListener?.("voiceschanged", loadVoices);
    };
  }, []);

  const getRole = useCallback(() => {
    const path = (location.pathname || "").toLowerCase();
    if (
      path === "/" ||
      path.startsWith("/login") ||
      path.startsWith("/register") ||
      path.startsWith("/auth") ||
      path.startsWith("/forgot")
    ) {
      return "GUEST";
    }
    if (path.startsWith("/admin")) return "ADMIN";
    if (path.startsWith("/instructor") || path.startsWith("/faculty")) {
      return "INSTRUCTOR";
    }
    if (path.startsWith("/student")) return "STUDENT";
    return "GUEST";
  }, [location.pathname]);

  const currentRole = getRole();
  const currentPathRef = useRef<string>(location.pathname);
  useEffect(() => {
    currentPathRef.current = location.pathname;
  }, [location.pathname]);

  const clearSilenceTimer = useCallback(() => {
    if (silenceTimerRef.current !== null) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
  }, []);

  const stopSpeaking = useCallback(() => {
    try {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    } catch {}
    setIsSpeaking(false);
  }, []);

  const stopListening = useCallback(
    (cancelWithoutSending = false) => {
      clearSilenceTimer();
      userCancelledMicRef.current = cancelWithoutSending;
      if (cancelWithoutSending) {
        latestTranscriptRef.current = "";
      }
      try {
        if (cancelWithoutSending) {
          recognitionRef.current?.abort();
        } else {
          recognitionRef.current?.stop();
        }
      } catch {}
      setIsListening(false);
      setVoiceStatusText("");
    },
    [clearSilenceTimer]
  );

  // Re-evaluate user identity on route change (strictly sessionStorage/auth — zero localStorage)
  useEffect(() => {
    if (currentRole === "GUEST") {
      setUserName("");
      return;
    }
    try {
      const authUser = auth?.user;
      if (authUser) {
        const full = `${authUser.firstName || ""} ${authUser.lastName || ""}`.trim();
        const resolved =
          full || authUser.fullName || authUser.name || authUser.username || "";
        if (resolved && resolved.toLowerCase() !== "xc") {
          setUserName(resolved);
          return;
        }
      }
      const token = sessionStorage.getItem("labtrack_token");
      const raw = sessionStorage.getItem("labtrack_user");
      if (raw && (token || currentRole === "STUDENT")) {
        const parsed = JSON.parse(raw);
        const name =
          parsed.fullName ||
          parsed.name ||
          `${parsed.firstName || ""} ${parsed.lastName || ""}`.trim() ||
          parsed.username ||
          parsed.email?.split("@")[0] ||
          "";
        setUserName(name && name.toLowerCase() !== "xc" ? name : "");
      } else {
        setUserName("");
      }
    } catch {
      setUserName("");
    }
  }, [location.pathname, currentRole, auth?.user]);

  // Reset conversation per page so each role/page stays strictly private
  useEffect(() => {
    const path = (location.pathname || "/").toLowerCase();
    const nameStr = currentRole !== "GUEST" && userName ? ` ${userName}` : "";
    let greeting = "";

    if (path.startsWith("/register/admin")) {
      greeting =
        "Hi! Welcome to Admin Registration. Mag-type o pindutin ang Mic kung gusto mo ng tulong.";
    } else if (path.startsWith("/register/instructor")) {
      greeting =
        "Hi! Welcome to Instructor Registration. Mag-type o magsalita sa Mic kung kailangan mo ng tulong.";
    } else if (path.startsWith("/login/admin")) {
      greeting =
        'Hi! Welcome to Admin Login. Sabihin lang sa Mic "Open my account" kasama ang Gmail, password, at PIN — ako na ang mag-a-auto login para sa iyo.';
    } else if (path.startsWith("/login/instructor")) {
      greeting =
        'Hi! Welcome to Instructor Login. Sabihin lang sa Mic "Open my account" kasama ang Gmail at password — ako na ang bahala mag-sign in.';
    } else if (path.startsWith("/forgot-password")) {
      greeting =
        "Hi! Welcome to Password Recovery. Sabihin o i-type kung paano kita matutulungan.";
    } else if (path.startsWith("/register")) {
      greeting =
        "Hi! Welcome to Registration. Mag-type o pindutin ang Mic para tulungan kita.";
    } else if (path.startsWith("/login")) {
      greeting =
        'Hi! Welcome to JRMSU LabTrack Login. Sabihin sa Mic "Open my Admin account" o "Open my Instructor account" para sa automatic login.';
    } else if (currentRole === "ADMIN") {
      greeting = `Hi Admin${nameStr}! Private Admin Automation ready. Utusan mo ako sa English, Tagalog, o Bisaya — kahit multi-step (e.g. "Open Usage Analytics tapos Set Budget 200000", "Open Inventory tapos filter Pending", "Logout").`;
    } else if (currentRole === "INSTRUCTOR") {
      greeting = `Hi Instructor${nameStr}! Private Faculty Automation ready. Utusan mo ako sa English, Tagalog, o Bisaya (e.g. "Open Reservations", "Lab Availability", "Search ComLab 1", "Log out mo ako").`;
    } else if (currentRole === "STUDENT") {
      greeting = `Hi Student${nameStr}! Private Student Automation ready. Utusan mo ako (e.g. "Report a problem keyboard broken tapos submit", "Open History", "Show QR ID", "Logout").`;
    } else {
      greeting =
        "Hi! Welcome to JRMSU LabTrack. Pindutin ang Mic para sa voice command, o mag-type sa ibaba.";
    }

    if (!authFlowRef.current.active) {
      setMessages([{ id: "init-" + path, role: "bot", text: greeting }]);
    }
  }, [location.pathname, currentRole, userName]);

  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    } else {
      stopSpeaking();
      stopListening(true);
    }
  }, [messages, isTyping, isAutomating, isOpen, stopSpeaking, stopListening]);

  const startListeningRef = useRef<(langOverride?: string) => void>(() => {});

  // SPEAK ONLY WHEN USER USED THE MIC — STRICTLY MALE VOICE
  const speakResponse = useCallback(
    (rawText: string, autoReopenMicAfter = false) => {
      if (!lastInputWasVoiceRef.current) return;

      if (
        !voiceEnabled ||
        typeof window === "undefined" ||
        !("speechSynthesis" in window)
      ) {
        if (autoReopenMicAfter) {
          window.setTimeout(() => startListeningRef.current(), 220);
        }
        return;
      }

      const cleanSpeech = stripMarkdownForSpeech(rawText);
      if (!cleanSpeech) return;

      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(cleanSpeech);
        const liveVoices = window.speechSynthesis.getVoices();
        const voices =
          liveVoices && liveVoices.length > 0
            ? liveVoices
            : cachedVoicesRef.current;

        const { voice: maleVoice, isConfirmedMale } =
          pickPreferredMaleVoice(voices);
        if (maleVoice) {
          utter.voice = maleVoice;
          utter.lang = maleVoice.lang || speechLang;
        } else {
          utter.lang = speechLang;
        }

        utter.pitch = isConfirmedMale ? 0.90 : 0.76;
        utter.rate = 1.03;
        utter.volume = 1.0;

        utter.onstart = () => setIsSpeaking(true);
        utter.onend = () => {
          setIsSpeaking(false);
          if (autoReopenMicAfter && lastInputWasVoiceRef.current) {
            window.setTimeout(() => startListeningRef.current(), 240);
          }
        };
        utter.onerror = () => setIsSpeaking(false);

        window.speechSynthesis.speak(utter);
      } catch {
        setIsSpeaking(false);
      }
    },
    [voiceEnabled, speechLang]
  );

  const pushBotReply = useCallback(
    (text: string, autoReopenMic = false) => {
      setMessages((prev) => [
        ...prev,
        {
          id: `bot-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          role: "bot",
          text,
        },
      ]);
      if (lastInputWasVoiceRef.current) {
        speakResponse(text, autoReopenMic);
      }
    },
    [speakResponse]
  );

  // ============================================================================
  // GUARANTEED REAL LOGOUT AUTOMATION (ADMIN / INSTRUCTOR / FACULTY / STUDENT)
  // ============================================================================
  const performRealLogout = useCallback(async () => {
    if (currentRole === "GUEST") {
      pushBotReply("Naka-logout ka na.");
      return;
    }

    setIsAutomating(true);
    stopListening(true);

    const roleBefore = currentRole;
    const beforePath = window.location.pathname;

    try {
      if (roleBefore === "STUDENT") {
        const directLeave = clickExternalButtonByKeywords([
          "leave workstation & logout",
          "leave workstation",
          "logout",
        ]);
        if (!directLeave) {
          clickExternalButtonByKeywords(["profile"]);
          await sleep(260);
          clickExternalButtonByKeywords([
            "leave workstation & logout",
            "leave workstation",
            "logout",
            "leave",
          ]);
        }
      } else {
        let clickedLogout = clickExternalButtonByKeywords([
          "logout",
          "log out",
          "sign out",
          "signout",
          "exit portal",
          "disconnect",
        ]);

        if (!clickedLogout) {
          const openedMenu = clickExternalButtonByKeywords([
            "account",
            "profile",
            "menu",
            userName || "instructor",
          ]);
          if (openedMenu) {
            await sleep(240);
            clickedLogout = clickExternalButtonByKeywords([
              "logout",
              "log out",
              "sign out",
              "signout",
            ]);
          }
        }

        if (clickedLogout) {
          await sleep(250);
          clickExternalButtonByKeywords(
            ["confirm logout", "yes, logout", "yes, log out", "confirm", "yes"],
            true
          );
        }
      }

      await sleep(360);

      const stillInsidePortal =
        window.location.pathname.toLowerCase() === beforePath.toLowerCase() &&
        (window.location.pathname.toLowerCase().startsWith("/admin") ||
          window.location.pathname.toLowerCase().startsWith("/instructor") ||
          window.location.pathname.toLowerCase().startsWith("/faculty") ||
          window.location.pathname.toLowerCase().startsWith("/student"));

      if (stillInsidePortal) {
        try {
          if (typeof auth?.logout === "function") {
            await Promise.resolve(auth.logout());
          }
        } catch {}

        try {
          sessionStorage.removeItem("labtrack_token");
          sessionStorage.removeItem("labtrack_user");
          if (roleBefore === "STUDENT") {
            sessionStorage.setItem("labtrack_logged_out_v1", "1");
            sessionStorage.removeItem("labtrack_active_entry_v1");
            sessionStorage.removeItem("labtrack_claimed_pc");
            sessionStorage.removeItem("labtrack_session_uuid");
          }
        } catch {}

        const targetLogin =
          roleBefore === "INSTRUCTOR"
            ? "/login/instructor"
            : roleBefore === "ADMIN"
            ? "/login/admin"
            : "/student";
        navigate(targetLogin, { replace: true });
      }

      pushBotReply(
        roleBefore === "INSTRUCTOR"
          ? "Okay, na-log out na kita sa Faculty account mo."
          : roleBefore === "ADMIN"
          ? "Okay, na-log out na kita sa Admin account mo."
          : "Okay, na-log out at na-release na ang workstation mo."
      );
    } finally {
      setIsAutomating(false);
    }
  }, [currentRole, userName, auth, navigate, stopListening, pushBotReply]);

  // ============================================================================
  // REAL LOGIN FORM AUTOMATION (TYPES INTO REAL FORM & VALIDATES REAL RESULT)
  // ============================================================================
  const executeRealLoginAutomation = useCallback(
    async (flow: AuthAutomationState): Promise<void> => {
      setIsAutomating(true);
      try {
        const path = (currentPathRef.current || "").toLowerCase();
        const isOnLogin = path.startsWith("/login") || path === "/";

        if (!isOnLogin) {
          const dest =
            flow.targetPortal === "INSTRUCTOR"
              ? "/login/instructor"
              : flow.targetPortal === "ADMIN"
              ? "/login/admin"
              : "/login";
          navigate(dest);
          await sleep(420);
        } else if (flow.targetPortal === "ADMIN" && path.includes("instructor")) {
          navigate("/login/admin");
          await sleep(420);
        } else if (flow.targetPortal === "INSTRUCTOR" && path.includes("admin")) {
          navigate("/login/instructor");
          await sleep(420);
        }

        let { emailInput, passwordInput, pinInput, submitBtn } =
          findAuthPageInputs();

        if (!emailInput && !passwordInput && !pinInput) {
          const targetLabel =
            flow.targetPortal === "INSTRUCTOR"
              ? ["instructor login", "faculty login", "instructor"]
              : ["admin login", "administrator", "admin"];
          const clicked = clickExternalButtonByKeywords(targetLabel);
          if (clicked) {
            await sleep(420);
            ({ emailInput, passwordInput, pinInput, submitBtn } =
              findAuthPageInputs());
          }
        }

        if (emailInput && flow.email) {
          await animateTypeIntoField(emailInput, flow.email);
        }

        if (passwordInput && flow.password) {
          await animateTypeIntoField(passwordInput, flow.password);
        }

        if (pinInput && !flow.pin) {
          setAuthFlow({ ...flow, active: true, step: "AWAITING_PIN" });
          pushBotReply(
            "Nailagay ko na ang email at password mo. Pakisabi ang Security PIN mo.",
            true
          );
          return;
        }

        if (pinInput && flow.pin) {
          await animateTypeIntoField(pinInput, flow.pin);
        }

        if (!submitBtn) {
          setAuthFlow({
            active: false,
            step: "IDLE",
            targetPortal: "AUTO",
            email: "",
            password: "",
            pin: "",
          });
          pushBotReply(
            "Walang Login button sa page na ito. Sabihin lang kung Admin Login o Instructor Login ang bubuksan."
          );
          return;
        }

        const beforePath = currentPathRef.current;
        submitBtn.click();

        let navigatedToPortal = false;
        let appearedPinInput: HTMLInputElement | null = null;
        let detectedError: string | null = null;

        for (let i = 0; i < 18; i++) {
          await sleep(180);
          const nowPath = window.location.pathname.toLowerCase();
          if (
            nowPath !== beforePath.toLowerCase() &&
            (nowPath.startsWith("/admin") ||
              nowPath.startsWith("/instructor") ||
              nowPath.startsWith("/faculty") ||
              nowPath.startsWith("/student"))
          ) {
            navigatedToPortal = true;
            break;
          }

          const latestFields = findAuthPageInputs();
          if (latestFields.pinInput && !pinInput) {
            appearedPinInput = latestFields.pinInput;
            break;
          }

          const errMsg = readPageAuthError();
          if (errMsg) {
            detectedError = errMsg;
            break;
          }
        }

        if (navigatedToPortal) {
          setAuthFlow({
            active: false,
            step: "IDLE",
            targetPortal: "AUTO",
            email: "",
            password: "",
            pin: "",
          });
          pushBotReply("Done! Bukas na ang account mo.");
          return;
        }

        if (appearedPinInput) {
          if (flow.pin) {
            await animateTypeIntoField(appearedPinInput, flow.pin);
            const pinSubmit = findAuthPageInputs().submitBtn;
            if (pinSubmit) pinSubmit.click();
            await sleep(1500);
            const afterPinPath = window.location.pathname.toLowerCase();
            if (
              afterPinPath.startsWith("/admin") ||
              afterPinPath.startsWith("/instructor") ||
              afterPinPath.startsWith("/faculty") ||
              afterPinPath.startsWith("/student")
            ) {
              setAuthFlow({
                active: false,
                step: "IDLE",
                targetPortal: "AUTO",
                email: "",
                password: "",
                pin: "",
              });
              pushBotReply("Verified ang PIN at bukas na ang account mo!");
              return;
            }
            const pinErr = readPageAuthError();
            setAuthFlow({ ...flow, active: true, step: "AWAITING_PIN", pin: "" });
            pushBotReply(
              `Mali ang PIN mo${pinErr ? ` (${pinErr})` : ""}. Pakisabi ulit ang tamang PIN.`,
              true
            );
            return;
          }

          setAuthFlow({ ...flow, active: true, step: "AWAITING_PIN" });
          pushBotReply(
            "Tama ang password! Pakisabi ang Security PIN mo para makapasok.",
            true
          );
          return;
        }

        const finalError = detectedError || readPageAuthError();
        if (pinInput && flow.pin) {
          setAuthFlow({ ...flow, active: true, step: "AWAITING_PIN", pin: "" });
          pushBotReply(
            `Hindi ito ang tamang PIN o password${finalError ? ` (${finalError})` : ""}. Ulitin natin — pakisabi ang tamang PIN.`,
            true
          );
        } else {
          setAuthFlow({
            ...flow,
            active: true,
            step: "AWAITING_PASSWORD",
            password: "",
          });
          pushBotReply(
            `Hindi ito ang tamang password mo${finalError ? ` (${finalError})` : ""}. Ulitin mo ulit ang tamang password, o sabihing "palit email" kung mali ang Gmail.`,
            true
          );
        }
      } finally {
        setIsAutomating(false);
      }
    },
    [navigate, pushBotReply]
  );

  // ============================================================================
  // SINGLE-STEP AUTOMATION EXECUTOR (MULTILINGUAL + FUZZY TYPO-TOLERANT)
  // ============================================================================
  const executeSingleStepCommand = useCallback(
    async (rawSegment: string): Promise<string | null> => {
      const text = rawSegment.trim();
      const norm = normalizeMultilingualText(text);
      const lower = norm.toLowerCase();

      // 1. PRIORITY: REAL LOGOUT (Any language / spelling)
      if (
        !authFlowRef.current.active &&
        (fuzzyContainsPhrase(lower, ["logout", "log out", "sign out", "signout", "leave workstation"], 0.8) ||
          /\b(exit\s*(my\s*)?account)\b/i.test(lower))
      ) {
        await performRealLogout();
        return "__HANDLED_WITH_REPLY__";
      }

      // 2. Strict Cross-Role Privacy Protection
      if (
        currentRole === "STUDENT" &&
        /\bopen\b/i.test(lower) &&
        fuzzyContainsPhrase(lower, ["admin", "instructor", "faculty", "audit", "financial", "budget", "inventory"], 0.8)
      ) {
        return "Private Student Mode. Student Portal actions lang ang puwede dito.";
      }
      if (
        currentRole === "INSTRUCTOR" &&
        /\bopen\b/i.test(lower) &&
        fuzzyContainsPhrase(lower, ["admin portal", "audit logs", "user management", "campuses"], 0.8)
      ) {
        return "Private Faculty Mode. Instructor Portal features lang ang puwede dito.";
      }
      if (
        currentRole === "GUEST" &&
        fuzzyContainsPhrase(lower, ["inventory", "analytics", "audit logs", "maintenance", "service desk", "dashboard"], 0.8)
      ) {
        return 'Mag-login muna bago buksan ang dashboard. Sabihin lang "Open my account".';
      }

      // 3. Guest Auth Navigation
      if (currentRole === "GUEST") {
        if (fuzzyContainsPhrase(lower, ["register", "sign up", "create account"], 0.78)) {
          const dest = fuzzyContainsPhrase(lower, ["instructor", "faculty"], 0.78)
            ? "/register/instructor"
            : fuzzyContainsPhrase(lower, ["admin"], 0.8)
            ? "/register/admin"
            : "/register";
          navigate(dest);
          return "Binuksan ko na ang Registration page.";
        }
        if (fuzzyContainsPhrase(lower, ["forgot password", "reset password", "nakalimutan"], 0.78)) {
          const dest = fuzzyContainsPhrase(lower, ["instructor", "faculty"], 0.78)
            ? "/forgot-password/instructor"
            : "/forgot-password/admin";
          navigate(dest);
          return "Binuksan ko na ang Password Recovery page.";
        }
        return null;
      }

      // 4. Universal Modal / Form / Scroll Controls
      if (fuzzyContainsPhrase(lower, ["close modal", "close popup", "close window", "close"], 0.85) && lower.split(" ").length <= 3) {
        const closed = clickExternalButtonByKeywords(
          ["close inspector", "close badge", "close details", "close", "cancel"],
          true
        );
        if (closed) return "Isinara ko na.";
      }

      if (/\b(scroll\s*down|ibaba|ubos)\b/i.test(lower)) {
        window.scrollBy({ top: 480, behavior: "smooth" });
        return "Nag-scroll down na ako.";
      }
      if (/\b(scroll\s*up|itaas|taas)\b/i.test(lower)) {
        window.scrollBy({ top: -480, behavior: "smooth" });
        return "Nag-scroll up na ako.";
      }

      // 5. Direct Form Submit / Confirm / Save in Active Modal
      if (
        lower.split(" ").length <= 4 &&
        fuzzyContainsPhrase(lower, ["submit", "save changes", "save", "confirm", "dispatch ticket", "commit audit"], 0.82)
      ) {
        const clicked = clickExternalButtonByKeywords(
          [
            "submit ticket",
            "save & lock pcs",
            "save & sync",
            "save changes",
            "save budget",
            "dispatch ticket",
            "commit audit log",
            "confirm delete",
            "confirm",
            "submit",
            "save",
          ],
          true
        );
        if (clicked) return `Done! Na-${clicked} ko na.`;
      }

      // 6. Search Automation on Any Page
      const searchMatch = norm.match(/^(?:search|find)\s+(?:for\s+|mo\s+|ang\s+|yung\s+)?(.+)$/i);
      if (searchMatch) {
        const queryVal = searchMatch[1].trim();
        const searchInputs = getExternalElements<HTMLInputElement>(
          'input[type="search"], input[placeholder*="Search" i], input[placeholder*="Hanapin" i]'
        );
        if (searchInputs.length > 0) {
          await animateTypeIntoField(searchInputs[0], queryVal);
          return `Ni-search ko na ang "${queryVal}".`;
        }
      }

      // 7. Smart Filter / Dropdown Automation
      const filterMatch = norm.match(
        /^(?:filter|select|status|priority|category|choose|piliin)\s+(?:by\s+|to\s+|ang\s+|yung\s+)?(.+)$/i
      );
      if (filterMatch) {
        const targetOpt = filterMatch[1].trim();
        const selected = selectExternalDropdownOption(targetOpt);
        if (selected) return `Na-filter ko na sa "${selected}".`;
        const clickedFilterBtn = clickExternalButtonByKeywords([targetOpt]);
        if (clickedFilterBtn) return `Na-select ko na ang "${clickedFilterBtn}".`;
      }

      // 8. Admin Smart Budget Automation
      if (
        currentRole === "ADMIN" &&
        fuzzyContainsPhrase(lower, ["set budget", "edit budget", "update budget", "budget"], 0.8) &&
        /\d/.test(lower)
      ) {
        const numMatch = text.replace(/,/g, "").match(/\b(\d{3,9})\b/);
        if (numMatch) {
          const amount = numMatch[1];
          clickExternalButtonByKeywords(["set budget", "edit budget", "budget"]);
          await sleep(280);
          const filled = await fillVisibleFormField(["budget", "amount", "fund", "allocated", "peso"], amount, true);
          if (filled) {
            await sleep(160);
            clickExternalButtonByKeywords(["save budget", "save", "confirm", "update"], true);
            return `Na-update ko na ang Allocated Budget sa ₱${Number(amount).toLocaleString()}.`;
          }
        }
      }

      // 9. Smart Fill Any Open Form Field
      const directFillMatch = norm.match(
        /^(?:type|input|enter|fill|set|title|description|notes|workstation|pc|lab|laboratory|amount|cost|price)\s+(?:is\s+|to\s+|ng\s+|ang\s+)?(.+)$/i
      );
      if (directFillMatch) {
        const fieldWord = norm.split(/\s+/)[0].toLowerCase();
        const fieldVal = directFillMatch[1].trim();
        const keyMap: Record<string, string[]> = {
          title: ["title", "reason", "name"],
          description: ["description", "details", "issue", "notes"],
          notes: ["notes", "details", "description"],
          workstation: ["workstation", "pc", "tag"],
          pc: ["workstation", "pc", "tag"],
          lab: ["lab", "laboratory", "room"],
          laboratory: ["lab", "laboratory", "room"],
          amount: ["amount", "cost", "price", "budget"],
          cost: ["cost", "price", "amount"],
          price: ["price", "cost", "amount"],
        };
        const filled = await fillVisibleFormField(
          keyMap[fieldWord] || ["description", "title", "details", "name", "search"],
          fieldVal,
          fieldWord === "amount" || fieldWord === "cost" || fieldWord === "price"
        );
        if (filled) return `Nai-type ko na ang "${fieldVal}".`;
      }

      // 10. Student Portal Full-Flow Automation
      if (currentRole === "STUDENT") {
        if (fuzzyContainsPhrase(lower, ["report", "broken", "issue", "problem", "ticket"], 0.78)) {
          const clicked = clickExternalButtonByKeywords([
            "report a problem",
            "report equipment",
          ]);
          if (clicked) {
            const issueDetail = text
              .replace(
                /^(?:please\s+|palihug\s+)?(?:open\s+|file\s+|submit\s+|mag[\s-]*)?(?:report\s*(?:a\s*)?(?:problem|issue|ka)?\s*(?:about|that|:|-)?\s*)/i,
                ""
              )
              .trim();
            if (
              issueDetail.length >= 5 &&
              !/^(report|problem|issue|broken)$/i.test(issueDetail)
            ) {
              await sleep(280);
              const ta = getExternalElements<HTMLTextAreaElement>("textarea")[0];
              if (ta) {
                await animateTypeIntoField(ta, issueDetail);
                return `Binuksan ko ang Report form at nilagay ang "${issueDetail}".`;
              }
            }
            return "Binuksan ko na ang Report a Problem.";
          }
        }
        if (fuzzyContainsPhrase(lower, ["history", "usage history"], 0.76)) {
          if (clickExternalButtonByKeywords(["usage history", "history"])) {
            return "Binuksan ko na ang Usage History mo.";
          }
        }
        if (fuzzyContainsPhrase(lower, ["notifications", "notification", "alerts", "updates"], 0.76)) {
          if (clickExternalButtonByKeywords(["notifications", "reports & updates"])) {
            return "Binuksan ko na ang Notifications mo.";
          }
        }
        if (fuzzyContainsPhrase(lower, ["qr id", "digital pass", "student qr"], 0.78)) {
          clickExternalButtonByKeywords(["profile"]);
          await sleep(240);
          if (clickExternalButtonByKeywords(["show personal student qr id"])) {
            return "Heto na ang Personal Student QR ID mo.";
          }
        }
        if (fuzzyContainsPhrase(lower, ["receipt", "lab receipt"], 0.78)) {
          clickExternalButtonByKeywords(["profile"]);
          await sleep(240);
          if (clickExternalButtonByKeywords(["download lab receipt"])) {
            return "Binuksan ko na ang Lab Receipt mo.";
          }
        }
        if (fuzzyContainsPhrase(lower, ["workstation details", "my workstation"], 0.78)) {
          clickExternalButtonByKeywords(["profile"]);
          await sleep(240);
          if (clickExternalButtonByKeywords(["my workstation details"])) {
            return "Binuksan ko na ang Workstation Details mo.";
          }
        }
        if (fuzzyContainsPhrase(lower, ["profile", "credentials"], 0.78)) {
          if (clickExternalButtonByKeywords(["profile"])) {
            return "Binuksan ko na ang Profile mo.";
          }
        }
        if (fuzzyContainsPhrase(lower, ["guidelines", "rules"], 0.78)) {
          if (clickExternalButtonByKeywords(["lab guidelines"])) {
            return "Binuksan ko na ang Lab Guidelines.";
          }
        }
        if (fuzzyContainsPhrase(lower, ["home", "dashboard"], 0.8)) {
          if (clickExternalButtonByKeywords(["home"])) {
            return "Binalik na kita sa Home.";
          }
        }
      }

      // 11. Admin & Instructor/Faculty Full-Flow Automation
      if (currentRole === "ADMIN" || currentRole === "INSTRUCTOR") {
        const smartRoutes: Array<{
          triggers: string[];
          keywords: string[];
          reply: string;
          adminOnly?: boolean;
          autoFillTicket?: boolean;
        }> = [
          {
            triggers: ["overview", "command hud", "main dashboard", "home", "dashboard"],
            keywords: ["overview", "dashboard", "home"],
            reply: "Binuksan ko na ang Overview.",
          },
          {
            triggers: ["usage analytics", "analytics", "financial", "critical replacements", "budget command"],
            keywords: ["usage analytics", "analytics", "financial", "critical replacements"],
            reply: "Binuksan ko na ang Usage Analytics.",
            adminOnly: true,
          },
          {
            triggers: ["inventory transfer", "inventory", "logistics", "asset transfer"],
            keywords: ["inventory transfer", "inventory", "logistics"],
            reply: "Binuksan ko na ang Inventory Transfer.",
            adminOnly: true,
          },
          {
            triggers: ["service desk", "issue desk", "issues", "fault dispatch", "active sessions", "sessions"],
            keywords: ["issue & service desk", "service desk", "issues", "active sessions", "sessions"],
            reply: "Binuksan ko na ang Issue & Service Desk.",
          },
          {
            triggers: ["add maintenance", "new maintenance", "schedule maintenance"],
            keywords: ["add maintenance task"],
            reply: "Binuksan ko na ang Add Maintenance Task.",
            adminOnly: true,
          },
          {
            triggers: ["add workstation", "register workstation", "new pc", "add pc"],
            keywords: ["add / register workstation"],
            reply: "Binuksan ko na ang Register Workstation.",
            adminOnly: true,
          },
          {
            triggers: ["maintenance", "preventive maintenance", "work orders"],
            keywords: ["maintenance", "preventive maintenance", "maintenance work orders"],
            reply: "Binuksan ko na ang Maintenance.",
          },
          {
            triggers: ["reservations", "reservation", "instructor requests", "bookings", "book lab"],
            keywords: ["instructor requests", "reservations", "lab reservations", "book lab"],
            reply: "Binuksan ko na ang Reservations.",
          },
          {
            triggers: ["lab availability", "availability", "available labs"],
            keywords: ["lab availability", "availability"],
            reply: "Binuksan ko na ang Lab Availability.",
          },
          {
            triggers: ["audit logs", "audit trail", "security logs", "audit"],
            keywords: ["audit logs", "audit trail", "audit"],
            reply: "Binuksan ko na ang Audit Logs.",
            adminOnly: true,
          },
          {
            triggers: ["campuses", "laboratories", "campus labs"],
            keywords: ["campuses & labs", "campuses", "laboratories"],
            reply: "Binuksan ko na ang Campuses & Labs.",
            adminOnly: true,
          },
          {
            triggers: ["user management", "users", "accounts"],
            keywords: ["user management", "users"],
            reply: "Binuksan ko na ang User Management.",
            adminOnly: true,
          },
          {
            triggers: ["file ticket", "file fault", "new ticket", "report issue", "report problem"],
            keywords: ["file fault ticket", "report issue", "report a problem"],
            reply: "Binuksan ko na ang Fault Ticket form.",
            autoFillTicket: true,
          },
          {
            triggers: ["request new transfer", "new transfer", "add transfer"],
            keywords: ["request new transfer"],
            reply: "Binuksan ko na ang Request New Transfer.",
            adminOnly: true,
          },
          {
            triggers: ["add expense", "financial expense", "new expense"],
            keywords: ["add financial expense"],
            reply: "Binuksan ko na ang Add Financial Expense.",
            adminOnly: true,
          },
          {
            triggers: ["set budget", "edit budget", "update budget"],
            keywords: ["set budget"],
            reply: "Binuksan ko na ang Set Budget modal.",
            adminOnly: true,
          },
          {
            triggers: ["move to inventory", "move inventory"],
            keywords: ["move to inventory"],
            reply: "Na-click ko na ang Move to Inventory.",
            adminOnly: true,
          },
          {
            triggers: ["pc rigs", "floor matrix"],
            keywords: ["pc rigs"],
            reply: "Binuksan ko na ang PC Rigs view.",
            adminOnly: true,
          },
          {
            triggers: ["workstation table"],
            keywords: ["workstation table"],
            reply: "Binuksan ko na ang Workstation Table.",
            adminOnly: true,
          },
          {
            triggers: ["sync live", "sync nodes", "sync ledger", "sync trail", "sync all", "sync", "refresh"],
            keywords: ["sync live", "sync nodes", "sync ledger", "sync trail", "sync all portals", "sync"],
            reply: "Na-sync ko na ang live data.",
          },
          {
            triggers: ["export csv", "download csv", "csv"],
            keywords: ["export csv", "export fleet csv", "csv"],
            reply: "Ini-export ko na ang CSV.",
          },
          {
            triggers: ["print qr", "print trail", "print gate pass", "print", "export pdf"],
            keywords: ["print qr tags", "print trail", "print gate pass", "pdf", "print"],
            reply: "Binuksan ko na ang Print view.",
          },
          {
            triggers: ["approve booking", "approve"],
            keywords: ["approve booking", "approve"],
            reply: "Na-approve ko na.",
          },
          {
            triggers: ["reject"],
            keywords: ["reject"],
            reply: "Na-reject ko na.",
          },
          {
            triggers: ["add new log", "new log"],
            keywords: ["add new log"],
            reply: "Binuksan ko na ang Add New Audit Log form.",
            adminOnly: true,
          },
        ];

        const wordCount = lower.split(/\s+/).filter(Boolean).length;
        const hasActionVerb =
          wordCount <= 6 ||
          /\b(open|click|move|add|sync|export|print|approve|reject|delete|save|submit|set|file|report|search|filter|select|show|switch|run)\b/i.test(
            lower
          );

        if (hasActionVerb) {
          for (const route of smartRoutes) {
            if (route.adminOnly && currentRole !== "ADMIN") continue;
            if (fuzzyContainsPhrase(lower, route.triggers, 0.77)) {
              const clicked = clickExternalButtonByKeywords(route.keywords);
              if (clicked) {
                if (route.autoFillTicket) {
                  const pcTagMatch = text.match(/\b(PC-?\d+|WS-?\d+)\b/i);
                  if (pcTagMatch) {
                    await sleep(280);
                    await fillVisibleFormField(["workstation", "tag", "pc"], pcTagMatch[1].toUpperCase());
                  }
                }
                return route.reply;
              }
            }
          }

          // 12. Universal Fuzzy DOM Button/Tab Matcher
          const genericCmd = norm.match(
            /^(?:open|click|press|tap|show|go\s*to)\s+(?:mo\s+)?(?:yung\s+|ang\s+|the\s+)?(.+)$/i
          );
          if (genericCmd) {
            const targetPhrase = genericCmd[1].trim().replace(/[?.!]+$/, "");
            if (targetPhrase.length >= 2) {
              const matchedLabel = clickExternalButtonByKeywords([targetPhrase]);
              if (matchedLabel) {
                return `Done! Na-click ko na ang "${matchedLabel}".`;
              }
            }
          }
        }
      }

      return null;
    },
    [currentRole, navigate, performRealLogout]
  );

  // ============================================================================
  // MASTER AUTONOMOUS ORCHESTRATOR (AUTH FLOW + MULTI-STEP CHAINING)
  // ============================================================================
  const tryExecuteAutomationCommand = useCallback(
    async (rawPrompt: string): Promise<boolean> => {
      const text = rawPrompt.trim();
      const norm = normalizeMultilingualText(text);
      const lower = norm.toLowerCase();

      // 0. Cancel active login flow anytime (manual takeover)
      if (
        authFlowRef.current.active &&
        fuzzyContainsPhrase(lower, ["cancel", "stop", "tigil", "ayaw", "wag na", "huwag na", "manual"], 0.8)
      ) {
        setAuthFlow({
          active: false,
          step: "IDLE",
          targetPortal: "AUTO",
          email: "",
          password: "",
          pin: "",
        });
        pushBotReply("Cancelled. Puwede ka nang mag-manual o mag-utos ng iba.");
        return true;
      }

      // 1. Continue active step-by-step Login Automation
      if (authFlowRef.current.active) {
        const cur = authFlowRef.current;

        if (fuzzyContainsPhrase(lower, ["palit email", "change email", "wrong email", "mali email", "ilis email"], 0.78)) {
          setAuthFlow({
            ...cur,
            step: "AWAITING_EMAIL",
            email: "",
            password: "",
          });
          pushBotReply("Sige, pakisabi ang tamang Gmail mo.", true);
          return true;
        }

        const extracted = extractAuthCredentials(text);

        if (cur.step === "AWAITING_EMAIL") {
          const emailVal = extracted.email || normalizeSpokenEmail(text);
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailVal)) {
            pushBotReply(
              "Hindi kumpleto ang Gmail format. Pakisabi ulit ang buong Gmail mo.",
              true
            );
            return true;
          }

          const { emailInput } = findAuthPageInputs();
          if (emailInput) await animateTypeIntoField(emailInput, emailVal);

          const nextFlow: AuthAutomationState = {
            ...cur,
            email: emailVal,
            password: extracted.password || cur.password,
            pin: extracted.pin || cur.pin,
            step:
              extracted.password || cur.password ? "IDLE" : "AWAITING_PASSWORD",
          };
          setAuthFlow(nextFlow);

          if (!nextFlow.password) {
            pushBotReply(`Okay, ${emailVal}. Ano ang password mo?`, true);
            return true;
          }
          await executeRealLoginAutomation(nextFlow);
          return true;
        }

        if (cur.step === "AWAITING_PASSWORD") {
          const passVal = extracted.password || text.trim();
          if (passVal.length < 3) {
            pushBotReply("Masyadong maikli. Pakisabi ulit ang password mo.", true);
            return true;
          }
          const nextFlow: AuthAutomationState = {
            ...cur,
            email: extracted.email || cur.email,
            password: passVal,
            pin: extracted.pin || cur.pin,
            step: "IDLE",
          };
          setAuthFlow(nextFlow);
          await executeRealLoginAutomation(nextFlow);
          return true;
        }

        if (cur.step === "AWAITING_PIN") {
          const pinVal = extracted.pin || normalizeSpokenPin(text);
          if (!pinVal || pinVal.length < 4) {
            pushBotReply(
              "Pakibigay ang tamang Security PIN (at least 4 digits).",
              true
            );
            return true;
          }
          const nextFlow: AuthAutomationState = {
            ...cur,
            pin: pinVal,
            step: "IDLE",
          };
          setAuthFlow(nextFlow);
          await executeRealLoginAutomation(nextFlow);
          return true;
        }
      }

      // 2. Trigger Login Automation
      const wantsLoginAutomation =
        /\b(open\s*(mo\s*(yung|ang|akong)?\s*)?(my\s*)?(admin\s*|instructor\s*|faculty\s*)?account|log\s*in|login|sign\s*in|pasok\s*sa\s*account|sulod\s*sa\s*account)\b/i.test(
          lower
        ) ||
        (currentRole === "GUEST" &&
          /(?:gmail|email)/i.test(lower) &&
          /(?:password|pasword|pass|pin)/i.test(lower));

      if (wantsLoginAutomation) {
        if (currentRole !== "GUEST") {
          pushBotReply(
            `Naka-login ka na sa ${currentRole} account mo. Utusan mo lang ako kung anong section o action ang gagawin.`
          );
          return true;
        }

        const targetPortal: AuthAutomationState["targetPortal"] =
          fuzzyContainsPhrase(lower, ["instructor", "faculty", "teacher"], 0.78)
            ? "INSTRUCTOR"
            : fuzzyContainsPhrase(lower, ["admin", "administrator"], 0.8)
            ? "ADMIN"
            : "AUTO";

        const extracted = extractAuthCredentials(text);

        const curPath = (currentPathRef.current || "").toLowerCase();
        if (targetPortal === "ADMIN" && !curPath.startsWith("/login/admin")) {
          navigate("/login/admin");
          await sleep(380);
        } else if (
          targetPortal === "INSTRUCTOR" &&
          !curPath.startsWith("/login/instructor")
        ) {
          navigate("/login/instructor");
          await sleep(380);
        } else if (!curPath.startsWith("/login")) {
          navigate("/login");
          await sleep(380);
        }

        if (extracted.email && extracted.password) {
          const readyFlow: AuthAutomationState = {
            active: true,
            step: "IDLE",
            targetPortal,
            email: extracted.email,
            password: extracted.password,
            pin: extracted.pin || "",
          };
          setAuthFlow(readyFlow);
          await executeRealLoginAutomation(readyFlow);
          return true;
        }

        if (extracted.email && !extracted.password) {
          const { emailInput } = findAuthPageInputs();
          if (emailInput) await animateTypeIntoField(emailInput, extracted.email);
          setAuthFlow({
            active: true,
            step: "AWAITING_PASSWORD",
            targetPortal,
            email: extracted.email,
            password: "",
            pin: extracted.pin || "",
          });
          pushBotReply(
            `Nailagay ko na ang ${extracted.email}. Ano ang password mo?`,
            true
          );
          return true;
        }

        setAuthFlow({
          active: true,
          step: "AWAITING_EMAIL",
          targetPortal,
          email: "",
          password: "",
          pin: "",
        });
        pushBotReply("Sige, pakisabi ang Gmail o email address mo.", true);
        return true;
      }

      // 3. Multi-Step Chained Workflow Support
      const segments = text
        .split(/\s+(?:and\s+then|tapos|pagkatapos|then|dayon|unya|nya)\s+/i)
        .map((s) => s.trim())
        .filter(Boolean);

      if (segments.length > 1) {
        setIsAutomating(true);
        const stepReplies: string[] = [];
        try {
          for (let i = 0; i < segments.length; i++) {
            const res = await executeSingleStepCommand(segments[i]);
            if (res === "__HANDLED_WITH_REPLY__") return true;
            if (res) {
              stepReplies.push(res);
              if (i < segments.length - 1) await sleep(340);
            }
          }
        } finally {
          setIsAutomating(false);
        }

        if (stepReplies.length > 0) {
          pushBotReply(stepReplies.join(" "));
          return true;
        }
        return false;
      }

      // 4. Single-Step Autonomous Command
      setIsAutomating(true);
      try {
        const result = await executeSingleStepCommand(text);
        if (result === "__HANDLED_WITH_REPLY__") return true;
        if (result) {
          pushBotReply(result);
          return true;
        }
      } finally {
        setIsAutomating(false);
      }

      return false;
    },
    [
      currentRole,
      navigate,
      executeRealLoginAutomation,
      executeSingleStepCommand,
      pushBotReply,
    ]
  );

  // ============================================================================
  // MASTER PROMPT DISPATCHER (TYPED = SILENT TEXT | VOICE MIC = MALE ALEXA VOICE)
  // ============================================================================
  const sendPromptText = useCallback(
    async (promptText: string, viaVoice = false) => {
      if (!promptText.trim() || isTyping || isAutomating) return;
      const cleanPrompt = promptText.trim();
      lastInputWasVoiceRef.current = viaVoice;

      if (!viaVoice) {
        stopSpeaking();
      }

      const displayUserText = maskSensitiveMessage(
        cleanPrompt,
        authFlowRef.current.step
      );
      const userMsg: Message = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        role: "user",
        text: displayUserText,
      };
      setMessages((prev) => [...prev, userMsg]);
      setInput("");

      const handledByAutomation = await tryExecuteAutomationCommand(cleanPrompt);
      if (handledByAutomation) return;

      setIsTyping(true);
      try {
        const safePathKey = (location.pathname || "/").replace(
          /[^a-zA-Z0-9]/g,
          "_"
        );
        const storageKey = `labtrack_ai_sid_${currentRole}_${safePathKey}`;
        let sid = sessionStorage.getItem(storageKey);
        if (!sid) {
          sid = `private-${currentRole.toLowerCase()}-${safePathKey}-${Date.now()}`;
          sessionStorage.setItem(storageKey, sid);
        }

        let botResponseText = "";
        try {
          const aiResult = await AiApi.chat({
            prompt: cleanPrompt,
            sessionId: sid,
            role: currentRole,
            userName: currentRole === "GUEST" ? "" : userName,
            path: location.pathname,
            history: messages.map((m) => ({ role: m.role, text: m.text })),
          });
          botResponseText =
            aiResult.response || "I have processed your request.";
        } catch {
          botResponseText =
            "Hindi maka-connect sa AI server ngayon. Paki-check kung naka-run ang backend.";
        }

        pushBotReply(botResponseText, false);
      } catch (error) {
        console.error(error);
      } finally {
        setIsTyping(false);
      }
    },
    [
      isTyping,
      isAutomating,
      stopSpeaking,
      tryExecuteAutomationCommand,
      location.pathname,
      currentRole,
      userName,
      messages,
      pushBotReply,
    ]
  );

  const sendPromptRef = useRef(sendPromptText);
  useEffect(() => {
    sendPromptRef.current = sendPromptText;
  }, [sendPromptText]);

  // ============================================================================
  // RELIABLE MICROPHONE WAKE-UP + CONTINUOUS SPEECH CAPTURE + SILENCE AUTO-SEND
  // Fixes silent mic drops, Windows audio sleep, interim loss & language fallback
  // ============================================================================
  const startListening = useCallback(
    async (langOverride?: string) => {
      if (!speechSupported) {
        lastInputWasVoiceRef.current = false;
        pushBotReply(
          "Hindi suportado ang browser mic sa device na ito. Gumamit ng Chrome o Edge, o mag-type sa chat."
        );
        return;
      }

      // Clicking the red MicOff button while listening finishes & sends captured speech
      if (isListening && !langOverride) {
        stopListening(false);
        return;
      }

      if (typeof window !== "undefined" && !window.isSecureContext) {
        lastInputWasVoiceRef.current = false;
        pushBotReply(
          "Naka-block ang microphone sa non-HTTPS IP address. Buksan ang site gamit ang http://localhost o https:// para gumana ang mic."
        );
        return;
      }

      stopSpeaking();
      clearSilenceTimer();

      // Abort any previous lingering SpeechRecognition session cleanly
      if (recognitionRef.current) {
        try {
          recognitionRef.current.onend = null;
          recognitionRef.current.onerror = null;
          recognitionRef.current.onresult = null;
          recognitionRef.current.abort();
        } catch {}
        recognitionRef.current = null;
      }

      setIsListening(true);
      setVoiceStatusText("Activating microphone...");

      // 1. Pre-warm & verify real OS Microphone via getUserMedia, then release stream before SpeechRecognition
      if (!langOverride && navigator.mediaDevices?.getUserMedia) {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
          });
          // Release tracks immediately so SpeechRecognition gets clean uncontested audio access
          stream.getTracks().forEach((track) => track.stop());
          await sleep(80);
        } catch (err: any) {
          setIsListening(false);
          setVoiceStatusText("");
          lastInputWasVoiceRef.current = false;
          const errName = String(err?.name || "");
          if (errName === "NotAllowedError" || errName === "PermissionDeniedError") {
            pushBotReply(
              "Naka-block ang microphone permission sa browser. I-click ang lock/site icon sa tabi ng URL at i-Allow ang Microphone."
            );
          } else if (errName === "NotFoundError" || errName === "DevicesNotFoundError") {
            pushBotReply(
              "Walang nakitang microphone sa device mo. Paki-check kung nakakabit o naka-enable ang mic sa Sound Settings."
            );
          } else if (errName === "NotReadableError" || errName === "AbortError") {
            pushBotReply(
              "Ginagamit ng ibang app ang microphone mo ngayon. Isara muna ang ibang app na gumagamit ng mic at subukan ulit."
            );
          } else {
            pushBotReply(
              "Hindi ma-access ang microphone. Paki-check ang browser at Windows microphone permissions."
            );
          }
          return;
        }
      }

      const SpeechRec =
        (window as any).SpeechRecognition ||
        (window as any).webkitSpeechRecognition;

      try {
        const recognition = new SpeechRec();
        recognitionRef.current = recognition;
        const activeLang = langOverride || speechLang;
        recognition.lang = activeLang;
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.maxAlternatives = 3;

        latestTranscriptRef.current = "";
        submittedVoiceRef.current = false;
        userCancelledMicRef.current = false;
        if (!langOverride) retriedLangFallbackRef.current = false;

        let gotAnySpeech = false;

        recognition.onstart = () => {
          setIsListening(true);
          setVoiceStatusText(
            activeLang === "fil-PH"
              ? "Mic ON (Tagalog/Bisaya/EN) — magsalita na..."
              : "Mic ON (EN/Taglish) — magsalita na..."
          );
        };

        recognition.onaudiostart = () => {
          setVoiceStatusText("Mic ready — naka-on na, magsalita na...");
        };

        recognition.onsoundstart = () => {
          if (!latestTranscriptRef.current) {
            setVoiceStatusText("Nakakarinig ng tunog...");
          }
        };

        recognition.onspeechstart = () => {
          if (!latestTranscriptRef.current) {
            setVoiceStatusText("Nakakarinig ng boses...");
          }
        };

        recognition.onresult = (event: any) => {
          let fullCombined = "";
          for (let i = 0; i < event.results.length; i++) {
            const chunk = event.results[i]?.[0]?.transcript || "";
            if (chunk) {
              fullCombined += `${chunk} `;
            }
          }
          const liveText = fullCombined.replace(/\s+/g, " ").trim();
          if (liveText) {
            gotAnySpeech = true;
            latestTranscriptRef.current = liveText;
            setInput(liveText);
            setVoiceStatusText(liveText);

            // Auto-submit cleanly 1.6s after the user finishes speaking
            clearSilenceTimer();
            silenceTimerRef.current = window.setTimeout(() => {
              try {
                recognition.stop();
              } catch {}
            }, 1600);
          }
        };

        recognition.onerror = (event: any) => {
          clearSilenceTimer();
          const code = String(event?.error || "");

          if (code === "aborted" && userCancelledMicRef.current) {
            setIsListening(false);
            setVoiceStatusText("");
            return;
          }

          // Auto-fallback to en-US if browser lacks en-PH / fil-PH speech pack
          if (
            (code === "language-not-supported" || code === "service-not-allowed") &&
            activeLang !== "en-US" &&
            !retriedLangFallbackRef.current
          ) {
            retriedLangFallbackRef.current = true;
            setIsListening(false);
            window.setTimeout(() => {
              void startListeningRef.current("en-US");
            }, 120);
            return;
          }

          setIsListening(false);
          setVoiceStatusText("");
          lastInputWasVoiceRef.current = false;

          if (code === "not-allowed" || code === "service-not-allowed") {
            pushBotReply(
              "Naka-block ang microphone permission sa browser. I-allow muna ang mic sa address bar."
            );
          } else if (code === "audio-capture") {
            pushBotReply(
              "Walang tunog na nakuha mula sa microphone. Paki-check ang Windows Sound Input / mic mute switch mo."
            );
          } else if (code === "network") {
            pushBotReply(
              "Hindi maka-connect ang browser speech recognition (network error). Siguraduhing may internet at gumamit ng Google Chrome o Microsoft Edge."
            );
          } else if (code === "no-speech" && !gotAnySpeech && !latestTranscriptRef.current) {
            pushBotReply(
              "Walang narinig na boses. Pindutin ulit ang Mic at magsalita nang malinaw malapit sa microphone."
            );
          }
        };

        recognition.onend = () => {
          clearSilenceTimer();
          setIsListening(false);
          setVoiceStatusText("");
          if (recognitionRef.current === recognition) {
            recognitionRef.current = null;
          }

          if (userCancelledMicRef.current || submittedVoiceRef.current) {
            return;
          }

          const captured = latestTranscriptRef.current.trim();
          if (captured) {
            submittedVoiceRef.current = true;
            latestTranscriptRef.current = "";
            void sendPromptRef.current(captured, true);
          }
        };

        recognition.start();
      } catch {
        clearSilenceTimer();
        setIsListening(false);
        setVoiceStatusText("");
      }
    },
    [
      speechSupported,
      speechLang,
      isListening,
      stopListening,
      stopSpeaking,
      clearSilenceTimer,
      pushBotReply,
    ]
  );

  useEffect(() => {
    startListeningRef.current = (langOverride?: string) => {
      void startListening(langOverride);
    };
  }, [startListening]);

  useEffect(() => {
    return () => {
      stopSpeaking();
      stopListening(true);
    };
  }, [stopSpeaking, stopListening]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    await sendPromptText(input, false);
  };

  const handleQuickImageRequest = () => {
    const trimmed = input.trim();
    if (trimmed) {
      void sendPromptText("Show me a picture of " + trimmed, false);
    } else {
      void sendPromptText(
        "Bigyan mo ako ng pic ng UI/UX ng system page kung saan ako ngayon",
        false
      );
    }
  };

  return (
    <>
      <style>{`
        @keyframes ai3dLevitate {
          0%, 100% { transform: translate3d(0, 0px, 0) rotateX(0deg) rotateY(0deg); }
          50% { transform: translate3d(0, -9px, 10px) rotateX(8deg) rotateY(-5deg); }
        }
        @keyframes ai3dGroundShadow {
          0%, 100% { transform: translateX(-50%) scale(1); opacity: 0.65; }
          50% { transform: translateX(-50%) scale(0.72); opacity: 0.28; }
        }
        @keyframes ai3dOrbitA {
          0% { transform: rotateX(70deg) rotateY(16deg) rotateZ(0deg); }
          100% { transform: rotateX(70deg) rotateY(16deg) rotateZ(360deg); }
        }
        @keyframes ai3dOrbitB {
          0% { transform: rotateX(62deg) rotateY(-30deg) rotateZ(360deg); }
          100% { transform: rotateX(62deg) rotateY(-30deg) rotateZ(0deg); }
        }
        @keyframes ai3dOrbitC {
          0% { transform: rotateX(48deg) rotateY(46deg) rotateZ(0deg); }
          100% { transform: rotateX(48deg) rotateY(46deg) rotateZ(360deg); }
        }
        @keyframes ai3dPulseAura {
          0% { transform: scale(0.95); opacity: 0.72; }
          100% { transform: scale(1.75); opacity: 0; }
        }
        @keyframes aiHoloSheen {
          0% { transform: translateX(-160%) skewX(-24deg); }
          100% { transform: translateX(300%) skewX(-24deg); }
        }
        @keyframes aiLaserLine {
          0% { transform: translateX(-100%); opacity: 0.35; }
          50% { opacity: 1; }
          100% { transform: translateX(220%); opacity: 0.35; }
        }
        @keyframes aiMsgPop3d {
          0% { opacity: 0; transform: perspective(800px) translate3d(0, 14px, -28px) rotateX(14deg) scale(0.95); }
          100% { opacity: 1; transform: perspective(800px) translate3d(0, 0, 0) rotateX(0deg) scale(1); }
        }
        @keyframes aiEqualizerBar {
          0%, 100% { transform: scaleY(0.35); opacity: 0.55; }
          50% { transform: scaleY(1.2); opacity: 1; }
        }
        @keyframes aiEyeBlink {
          0%, 44%, 48%, 94%, 100% { transform: scaleY(1); }
          46%, 96% { transform: scaleY(0.1); }
        }
        @keyframes aiAntennaGlow {
          0%, 100% { opacity: 0.75; }
          50% { opacity: 1; }
        }
        @keyframes aiCoreSpin {
          0% { transform: rotate(0deg); }
          100% { transform: rotate(360deg); }
        }

        .ai-3d-stage { perspective: 1400px; }
        .ai-3d-panel {
          transform-origin: bottom right;
          transform-style: preserve-3d;
          transition: transform 460ms cubic-bezier(0.16, 1, 0.3, 1), opacity 300ms cubic-bezier(0.22, 1, 0.36, 1), visibility 460ms ease;
          will-change: transform, opacity;
        }
        .ai-3d-panel-open {
          opacity: 1; visibility: visible; pointer-events: auto;
          transform: perspective(1400px) translate3d(0, 0, 0) rotateX(0deg) rotateY(0deg) scale(1);
        }
        .ai-3d-panel-closed {
          opacity: 0; visibility: hidden; pointer-events: none;
          transform: perspective(1400px) translate3d(0, 34px, -85px) rotateX(16deg) rotateY(-8deg) scale(0.86);
        }
        .ai-3d-card-shell {
          box-shadow: 0 7px 0 #091326, 0 30px 70px rgba(2, 6, 23, 0.85), 0 0 0 1.5px rgba(56, 189, 248, 0.38), 0 0 36px rgba(37, 99, 235, 0.28), inset 0 1.5px 0 rgba(255, 255, 255, 0.25);
        }
        .ai-3d-launcher-wrap {
          perspective: 950px; transform-style: preserve-3d;
          animation: ai3dLevitate 3.4s ease-in-out infinite;
        }
        .ai-3d-ground-shadow {
          position: absolute; left: 50%; bottom: -11px; width: 44px; height: 10px; border-radius: 9999px;
          background: radial-gradient(ellipse at center, rgba(6, 182, 212, 0.65) 0%, rgba(2, 6, 23, 0.7) 52%, transparent 80%);
          pointer-events: none; animation: ai3dGroundShadow 3.4s ease-in-out infinite;
        }
        .ai-3d-launcher-btn {
          transform-style: preserve-3d;
          background: radial-gradient(circle at 28% 20%, rgba(186, 230, 253, 0.6) 0%, transparent 42%), radial-gradient(circle at 75% 82%, rgba(6, 182, 212, 0.4) 0%, transparent 48%), linear-gradient(145deg, #2563eb 0%, #3730a3 52%, #020617 100%);
          box-shadow: 0 6px 0 #172554, 0 16px 32px rgba(2, 6, 23, 0.72), 0 0 28px rgba(56, 189, 248, 0.52), inset 0 2px 3px rgba(255, 255, 255, 0.55), inset 0 -6px 12px rgba(2, 6, 23, 0.68);
          transition: transform 320ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 320ms ease;
        }
        .ai-3d-launcher-btn:hover {
          transform: translate3d(0, -4px, 16px) rotateX(12deg) rotateY(-10deg) scale(1.08);
          box-shadow: 0 8px 0 #172554, 0 22px 42px rgba(2, 6, 23, 0.78), 0 0 42px rgba(34, 211, 238, 0.8), inset 0 2px 5px rgba(255, 255, 255, 0.68), inset 0 -6px 14px rgba(2, 6, 23, 0.7);
        }
        .ai-3d-launcher-btn:active {
          transform: translate3d(0, 3px, 0) scale(0.94);
          box-shadow: 0 2px 0 #172554, 0 8px 16px rgba(2, 6, 23, 0.65);
        }
        .ai-orbit-ring-a {
          position: absolute; inset: -8px; border-radius: 9999px; border: 1.5px solid rgba(56, 189, 248, 0.85);
          box-shadow: 0 0 12px rgba(56, 189, 248, 0.55); pointer-events: none; animation: ai3dOrbitA 4.8s linear infinite;
        }
        .ai-orbit-ring-a::after {
          content: ""; position: absolute; top: -3px; left: 50%; width: 6px; height: 6px; border-radius: 9999px;
          background: #e0f2fe; box-shadow: 0 0 10px #38bdf8, 0 0 16px #38bdf8;
        }
        .ai-orbit-ring-b {
          position: absolute; inset: -12px; border-radius: 9999px; border: 1.5px solid rgba(99, 102, 241, 0.7);
          box-shadow: 0 0 10px rgba(99, 102, 241, 0.45); pointer-events: none; animation: ai3dOrbitB 6.4s linear infinite;
        }
        .ai-orbit-ring-c {
          position: absolute; inset: -16px; border-radius: 9999px; border: 1px dashed rgba(251, 191, 36, 0.58);
          pointer-events: none; animation: ai3dOrbitC 8.5s linear infinite;
        }
        .ai-orbit-ring-c::after {
          content: ""; position: absolute; bottom: -2.5px; left: 50%; width: 5px; height: 5px; border-radius: 9999px;
          background: #fde68a; box-shadow: 0 0 10px #fbbf24;
        }
        .ai-pulse-aura {
          position: absolute; inset: 0; border-radius: 9999px; border: 2px solid rgba(56, 189, 248, 0.58);
          pointer-events: none; animation: ai3dPulseAura 2.4s cubic-bezier(0.22, 1, 0.36, 1) infinite;
        }
        .ai-header-sheen::after {
          content: ""; position: absolute; inset: 0; width: 34%;
          background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.14), transparent);
          pointer-events: none; animation: aiHoloSheen 6s ease-in-out infinite;
        }
        .ai-top-laser {
          position: absolute; top: 0; left: 0; width: 45%; height: 2px;
          background: linear-gradient(90deg, transparent, #38bdf8, #e0f2fe, #38bdf8, transparent);
          box-shadow: 0 0 12px #38bdf8; pointer-events: none; animation: aiLaserLine 3.8s ease-in-out infinite;
        }
        .ai-msg-pop { animation: aiMsgPop3d 360ms cubic-bezier(0.16, 1, 0.3, 1) both; }
        .ai-bubble-user {
          background: linear-gradient(135deg, #2563eb 0%, #4f46e5 55%, #0284c7 100%);
          box-shadow: 0 4px 0 #1e3a8a, 0 10px 22px rgba(37, 99, 235, 0.38), inset 0 1.5px 1px rgba(255, 255, 255, 0.38);
          transition: transform 200ms ease;
        }
        .ai-bubble-user:hover { transform: translate3d(0, -1px, 6px); }
        .ai-bubble-bot {
          background: linear-gradient(155deg, rgba(15, 23, 42, 0.9), rgba(2, 6, 23, 0.94));
          box-shadow: 0 4px 0 rgba(2, 6, 23, 0.85), 0 10px 24px rgba(2, 6, 23, 0.52), inset 0 1px 0 rgba(56, 189, 248, 0.28);
          transition: transform 200ms ease;
        }
        .ai-bubble-bot:hover { transform: translate3d(0, -1px, 6px); }
        .ai-3d-send-btn {
          box-shadow: 0 4px 0 #1e3a8a, 0 8px 18px rgba(37, 99, 235, 0.45), inset 0 1.5px 1px rgba(255, 255, 255, 0.4);
          transition: transform 160ms ease, box-shadow 160ms ease, filter 160ms ease;
        }
        .ai-3d-send-btn:hover:not(:disabled) { filter: brightness(1.1); transform: translateY(-1.5px); }
        .ai-3d-send-btn:active:not(:disabled) { transform: translateY(2.5px); box-shadow: 0 1px 0 #1e3a8a, 0 3px 8px rgba(37, 99, 235, 0.35); }
        .ai-3d-icon-btn {
          box-shadow: 0 4px 0 #020617, inset 0 1px 0 rgba(255, 255, 255, 0.18);
          transition: transform 160ms ease, box-shadow 160ms ease, background-color 160ms ease;
        }
        .ai-3d-icon-btn:hover:not(:disabled) { transform: translateY(-1px); }
        .ai-3d-icon-btn:active:not(:disabled) { transform: translateY(2.5px); box-shadow: 0 1px 0 #020617; }
        .ai-eye-blink { transform-origin: center 16.9px; animation: aiEyeBlink 5s ease-in-out infinite; }
        .ai-antenna-pulse { animation: aiAntennaGlow 1.9s ease-in-out infinite; }
        .ai-core-spin { animation: aiCoreSpin 14s linear infinite; }
        .ai-eq-bar { transform-origin: center bottom; animation: aiEqualizerBar 0.95s ease-in-out infinite; }
        .ai-3d-scroll::-webkit-scrollbar { width: 5px; }
        .ai-3d-scroll::-webkit-scrollbar-track { background: transparent; }
        .ai-3d-scroll::-webkit-scrollbar-thumb { background: rgba(56, 189, 248, 0.38); border-radius: 9999px; }
        .ai-3d-scroll::-webkit-scrollbar-thumb:hover { background: rgba(56, 189, 248, 0.65); }
      `}</style>

      <div
        data-ai-floating-root="true"
        className={`ai-3d-stage pointer-events-none fixed z-[9999] flex flex-col items-end gap-3.5 right-4 sm:right-6 ${
          currentRole === "STUDENT" ? "bottom-16 sm:bottom-6" : "bottom-6"
        }`}
      >
        {/* 3D EXTRUDED CHAT PANEL */}
        <div
          aria-hidden={!isOpen}
          className={`ai-3d-panel ${
            isOpen
              ? "ai-3d-panel-open pointer-events-auto"
              : "ai-3d-panel-closed pointer-events-none"
          } ai-3d-card-shell w-[calc(100vw-2rem)] sm:w-[405px] max-w-[420px] h-[540px] max-h-[calc(100dvh-145px)] sm:max-h-[590px] rounded-[28px] overflow-hidden flex flex-col relative bg-slate-950`}
        >
          <div
            className="absolute inset-0 bg-cover bg-center"
            style={{ backgroundImage: `url('${AI_IMAGE}')` }}
          />
          <div className="absolute inset-0 bg-gradient-to-b from-slate-950/75 via-slate-950/68 to-slate-950/85" />

          <span aria-hidden="true" className="pointer-events-none absolute top-2.5 left-2.5 z-20 w-3.5 h-3.5 border-t-2 border-l-2 border-cyan-400/75 rounded-tl-md" />
          <span aria-hidden="true" className="pointer-events-none absolute top-2.5 right-2.5 z-20 w-3.5 h-3.5 border-t-2 border-r-2 border-cyan-400/75 rounded-tr-md" />
          <span aria-hidden="true" className="pointer-events-none absolute bottom-2.5 left-2.5 z-20 w-3.5 h-3.5 border-b-2 border-l-2 border-cyan-400/60 rounded-bl-md" />
          <span aria-hidden="true" className="pointer-events-none absolute bottom-2.5 right-2.5 z-20 w-3.5 h-3.5 border-b-2 border-r-2 border-cyan-400/60 rounded-br-md" />
          <span aria-hidden="true" className="ai-top-laser z-30" />

          <div className="relative z-10 flex flex-col h-full w-full">
            {/* 3D HOLOGRAPHIC HEADER + LANGUAGE & MALE VOICE CONTROLS */}
            <div className="ai-header-sheen relative overflow-hidden shrink-0 bg-gradient-to-r from-slate-950/92 via-blue-950/85 to-slate-950/92 px-4 py-3.5 flex items-center justify-between border-b border-cyan-400/30 shadow-[0_6px_18px_rgba(2,6,23,0.55)]">
              <div className="flex items-center gap-3 min-w-0">
                <div className="relative w-11 h-11 rounded-2xl border border-cyan-400/60 bg-gradient-to-br from-slate-800 via-slate-900 to-blue-950 flex items-center justify-center shadow-[0_4px_0_#020617,0_8px_18px_rgba(6,182,212,0.35),inset_0_1px_1px_rgba(255,255,255,0.32)] shrink-0">
                  <RobotHead className="w-8 h-8" animated />
                  <span
                    className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-slate-950 ${
                      isListening
                        ? "bg-rose-500 shadow-[0_0_10px_#f43f5e] animate-ping"
                        : isSpeaking
                        ? "bg-cyan-400 shadow-[0_0_10px_#22d3ee]"
                        : "bg-emerald-400 shadow-[0_0_8px_#34d399]"
                    }`}
                  />
                </div>
                <div className="min-w-0">
                  <p className="text-white font-black text-sm tracking-tight flex items-center gap-1.5 leading-tight truncate">
                    <span>LabTrack AI Voice</span>
                    <AiCoreIcon className="w-4 h-4 ai-core-spin shrink-0 drop-shadow-[0_0_6px_rgba(34,211,238,0.85)]" />
                  </p>
                  <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-400/35 text-cyan-200 text-[10px] font-bold tracking-wide shadow-inner">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                      {currentRole === "GUEST"
                        ? "Guest / Auto-Login"
                        : `${currentRole} Private Auto`}
                    </span>
                    {isAutomating && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-300 text-[9.5px] font-mono font-black">
                        <Zap className="w-2.5 h-2.5" /> EXECUTING
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    setSpeechLang((prev) => (prev === "en-PH" ? "fil-PH" : "en-PH"))
                  }
                  title={
                    speechLang === "fil-PH"
                      ? "Voice Language: Filipino / Tagalog / Bisaya (Click for English-PH)"
                      : "Voice Language: English-PH / Taglish (Click for Filipino/Bisaya)"
                  }
                  className="ai-3d-icon-btn px-2 py-1.5 rounded-xl border bg-slate-800/90 hover:bg-slate-700 text-cyan-300 border-cyan-400/35 text-[10px] font-mono font-black cursor-pointer"
                >
                  {speechLang === "fil-PH" ? "PH" : "EN"}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (voiceEnabled) stopSpeaking();
                    setVoiceEnabled((v) => !v);
                  }}
                  aria-label={voiceEnabled ? "Mute AI Voice" : "Enable AI Voice"}
                  title={
                    voiceEnabled
                      ? "Male Voice Reply ON (Speaks only on Mic)"
                      : "Voice Reply OFF (Click to Enable)"
                  }
                  className={`ai-3d-icon-btn p-2 rounded-xl border transition-all cursor-pointer ${
                    voiceEnabled
                      ? "bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 border-cyan-400/45"
                      : "bg-slate-800/90 hover:bg-slate-700 text-slate-400 border-slate-600"
                  }`}
                >
                  {voiceEnabled ? (
                    <Volume2 className="w-4 h-4" />
                  ) : (
                    <VolumeX className="w-4 h-4" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  aria-label="Close AI Assistant"
                  className="ai-3d-icon-btn text-slate-200 hover:text-white p-2 rounded-xl bg-slate-800/90 hover:bg-slate-700 border border-cyan-400/30 transition-all duration-200 hover:rotate-90 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* LIVE ALEXA-STYLE VOICE LISTENING STATUS BAR */}
            {isListening && (
              <div className="shrink-0 px-3.5 py-2 bg-gradient-to-r from-rose-950/90 via-slate-950/90 to-cyan-950/90 border-b border-rose-400/40 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="flex items-end gap-0.5 h-3.5 shrink-0">
                    <span className="ai-eq-bar w-1 h-2.5 rounded-full bg-rose-400" style={{ animationDelay: "0ms" }} />
                    <span className="ai-eq-bar w-1 h-3.5 rounded-full bg-cyan-400" style={{ animationDelay: "120ms" }} />
                    <span className="ai-eq-bar w-1 h-2 rounded-full bg-amber-300" style={{ animationDelay: "240ms" }} />
                    <span className="ai-eq-bar w-1 h-3.5 rounded-full bg-rose-400" style={{ animationDelay: "360ms" }} />
                  </div>
                  <span className="text-[10.5px] font-mono font-bold text-rose-200 truncate">
                    {voiceStatusText || "Listening..."}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => stopListening(true)}
                  className="text-[9.5px] font-mono font-black px-2 py-0.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white cursor-pointer shrink-0"
                >
                  CANCEL
                </button>
              </div>
            )}

            {/* MESSAGES FEED */}
            <div className="ai-3d-scroll flex-1 overflow-y-auto p-3.5 sm:p-4 space-y-3.5">
              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`ai-msg-pop flex items-end gap-2 ${
                    m.role === "user" ? "justify-end" : "justify-start"
                  }`}
                >
                  {m.role === "bot" && (
                    <div className="w-8 h-8 rounded-xl shrink-0 mb-1 border border-cyan-400/45 bg-gradient-to-b from-slate-800 to-slate-950 flex items-center justify-center shadow-[0_3px_0_#020617,0_6px_12px_rgba(0,0,0,0.55),inset_0_1px_0_rgba(255,255,255,0.22)]">
                      <RobotHead className="w-6 h-6" />
                    </div>
                  )}

                  <div
                    className={`max-w-[84%] sm:max-w-[80%] px-3.5 py-2.5 text-[11.5px] sm:text-xs leading-relaxed ${
                      m.role === "user"
                        ? "ai-bubble-user text-white rounded-2xl rounded-br-sm border border-cyan-300/35"
                        : "ai-bubble-bot text-slate-100 rounded-2xl rounded-bl-sm border border-cyan-400/30"
                    }`}
                  >
                    <AiRichMessageRenderer text={m.text} />
                  </div>
                </div>
              ))}

              {(isTyping || isAutomating) && (
                <div className="ai-msg-pop flex items-end gap-2 justify-start">
                  <div className="w-8 h-8 rounded-xl shrink-0 mb-1 border border-cyan-400/55 bg-gradient-to-b from-slate-800 to-slate-950 flex items-center justify-center shadow-[0_3px_0_#020617,0_6px_14px_rgba(6,182,212,0.3)]">
                    <RobotHead className="w-6 h-6" animated />
                  </div>
                  <div className="ai-bubble-bot border border-cyan-400/35 rounded-2xl rounded-bl-sm px-4 py-3 flex items-center gap-2.5">
                    <div className="flex items-end gap-1 h-4">
                      <span className="ai-eq-bar w-1 h-2.5 rounded-full bg-cyan-400 shadow-[0_0_8px_#22d3ee]" style={{ animationDelay: "0ms" }} />
                      <span className="ai-eq-bar w-1 h-4 rounded-full bg-blue-400 shadow-[0_0_8px_#60a5fa]" style={{ animationDelay: "120ms" }} />
                      <span className="ai-eq-bar w-1 h-3 rounded-full bg-cyan-300 shadow-[0_0_8px_#67e8f9]" style={{ animationDelay: "240ms" }} />
                      <span className="ai-eq-bar w-1 h-4 rounded-full bg-amber-300 shadow-[0_0_8px_#fcd34d]" style={{ animationDelay: "360ms" }} />
                      <span className="ai-eq-bar w-1 h-2.5 rounded-full bg-cyan-400 shadow-[0_0_8px_#22d3ee]" style={{ animationDelay: "480ms" }} />
                    </div>
                    <span className="text-[10px] font-mono uppercase tracking-widest text-cyan-300/90">
                      {isAutomating ? "Automating" : "Processing"}
                    </span>
                  </div>
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>

            {/* 3D RECESSED HARDWARE INPUT DOCK WITH ALEXA-STYLE MIC BUTTON */}
            <form
              onSubmit={(e) => void handleSend(e)}
              className="shrink-0 p-2.5 sm:p-3 bg-slate-950/92 border-t border-cyan-400/30 flex items-center gap-1.5 sm:gap-2 shadow-[0_-6px_20px_rgba(2,6,23,0.55)]"
            >
              <button
                type="button"
                onClick={handleQuickImageRequest}
                disabled={isTyping || isAutomating}
                title="Capture UI/UX or Request Picture"
                className="ai-3d-icon-btn p-2.5 bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-cyan-400/35 rounded-2xl flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50"
              >
                <ImageIcon className="w-4 h-4" />
              </button>

              <div className="relative flex-1 flex items-center">
                <input
                  type={
                    authFlow.step === "AWAITING_PASSWORD" ||
                    authFlow.step === "AWAITING_PIN"
                      ? "password"
                      : "text"
                  }
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder={
                    isListening
                      ? "Listening to your voice..."
                      : authFlow.step === "AWAITING_EMAIL"
                      ? "Say or type your Gmail..."
                      : authFlow.step === "AWAITING_PASSWORD"
                      ? "Say or type your password..."
                      : authFlow.step === "AWAITING_PIN"
                      ? "Say or type your Security PIN..."
                      : "Speak (Mic) or type a command..."
                  }
                  className="w-full bg-slate-900 border border-slate-700 text-white text-[16px] sm:text-xs rounded-2xl px-3.5 py-2.5 outline-none focus:border-cyan-400 focus:ring-2 focus:ring-cyan-400/30 transition-all placeholder-slate-400 shadow-[inset_0_3px_7px_rgba(0,0,0,0.72)]"
                />
              </div>

              {/* ALEXA-STYLE VOICE MICROPHONE BUTTON */}
              <button
                type="button"
                onClick={() => void startListening()}
                disabled={isTyping || isAutomating}
                aria-label={isListening ? "Finish & Send Voice Command" : "Speak Voice Command"}
                title={
                  isListening
                    ? "Listening... Click to Finish & Send"
                    : "Voice Command (Male Alexa-Style Auto Control)"
                }
                className={`ai-3d-icon-btn p-2.5 rounded-2xl border flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50 transition-all ${
                  isListening
                    ? "bg-rose-600 hover:bg-rose-500 text-white border-rose-300 shadow-[0_0_18px_rgba(244,63,94,0.85)] animate-pulse"
                    : "bg-slate-800 hover:bg-cyan-600 text-cyan-300 hover:text-white border-cyan-400/45"
                }`}
              >
                {isListening ? (
                  <MicOff className="w-4 h-4" />
                ) : (
                  <Mic className="w-4 h-4" />
                )}
              </button>

              <button
                type="submit"
                disabled={!input.trim() || isTyping || isAutomating}
                className="ai-3d-send-btn p-2.5 bg-gradient-to-r from-blue-600 via-indigo-500 to-cyan-500 text-white rounded-2xl font-bold disabled:opacity-45 disabled:cursor-not-allowed flex items-center justify-center shrink-0 cursor-pointer"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </div>
        </div>

        {/* TRIPLE-AXIS 3D GYROSCOPE LAUNCHER BUTTON */}
        <div className="flex items-center gap-3 group pointer-events-auto">
          {!isOpen && (
            <button
              type="button"
              onClick={() => setIsOpen(true)}
              className="hidden sm:flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-slate-950/95 border border-cyan-400/45 text-cyan-100 text-[11px] font-bold tracking-wide shadow-[0_4px_0_#020617,0_12px_26px_rgba(2,6,23,0.65),0_0_16px_rgba(56,189,248,0.25)] opacity-0 translate-x-2 group-hover:opacity-100 group-hover:translate-x-0 transition-all duration-300 cursor-pointer"
            >
              <Cpu className="w-3.5 h-3.5 text-cyan-400" />
              <span>Ask LabTrack AI</span>
            </button>
          )}

          <div className="relative pb-2">
            <span className="ai-3d-ground-shadow" aria-hidden="true" />

            <div className="ai-3d-launcher-wrap relative">
              {!isOpen && <span className="ai-pulse-aura" aria-hidden="true" />}
              <span className="ai-orbit-ring-a" aria-hidden="true" />
              <span className="ai-orbit-ring-b" aria-hidden="true" />
              <span className="ai-orbit-ring-c" aria-hidden="true" />

              <button
                type="button"
                onClick={() => setIsOpen((prev) => !prev)}
                aria-label={
                  isOpen
                    ? "Close LabTrack AI Assistant"
                    : "Ask LabTrack AI Assistant"
                }
                title="Ask LabTrack AI Assistant"
                className="ai-3d-launcher-btn relative w-14 h-14 sm:w-16 sm:h-16 rounded-full flex items-center justify-center text-white border-2 border-cyan-300/65 cursor-pointer overflow-visible"
              >
                <span
                  aria-hidden="true"
                  className="absolute top-1.5 left-2.5 w-6 h-2.5 rounded-full bg-white/35 pointer-events-none -rotate-12"
                />

                <span
                  className={`relative z-20 flex items-center justify-center transition-all duration-300 ${
                    isOpen ? "rotate-180 scale-90" : "rotate-0 scale-100"
                  }`}
                >
                  {isOpen ? (
                    <X className="w-6 h-6 sm:w-7 sm:h-7 text-cyan-100 drop-shadow-[0_2px_8px_rgba(56,189,248,0.85)]" />
                  ) : (
                    <RobotHead
                      className="w-9 h-9 sm:w-10 sm:h-10 drop-shadow-[0_5px_10px_rgba(2,6,23,0.75)]"
                      animated
                    />
                  )}
                </span>

                <span className="absolute -top-0.5 -right-0.5 z-30 flex h-3.5 w-3.5">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-3.5 w-3.5 bg-emerald-400 border-2 border-slate-950 shadow-[0_0_8px_#34d399]" />
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}