from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field
from typing import Optional, List, Dict, Any, Tuple
from datetime import datetime, timedelta
from urllib.parse import quote
import ast, asyncio, math, operator, time, uuid, json, logging, re, os, random, xml.etree.ElementTree as ET, httpx
from app.core.config import settings
from app.clients.llm_client import LLMClient, LLMCompletionRequest, LLMMessage
from app.db.postgres import fetch_query, execute_query, resolve_table_fqn, count_rows, introspect_full_database
from app.db.vector_db import ensure_vector_extension
from app.services.classification_service import ClassificationService, AssetClassificationRequestSchema
from app.services.safety_service import SafetyService, SafetyEvaluationRequestSchema

logger = logging.getLogger("LabTrack.Python.AIChat")

_HTTP_CLIENT: Optional[httpx.AsyncClient] = None

def _get_http_client() -> httpx.AsyncClient:
    global _HTTP_CLIENT
    if _HTTP_CLIENT is None or _HTTP_CLIENT.is_closed:
        _HTTP_CLIENT = httpx.AsyncClient(
            timeout=httpx.Timeout(15.0, connect=4.5),
            follow_redirects=True,
            headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) LabTrackAI/9.0"}
        )
    return _HTTP_CLIENT

_FAST_DB_CACHE: Optional[Dict[str, Any]] = None
_FAST_DB_TS: float = 0.0

async def _get_fast_db_state(force: bool = False) -> Dict[str, Any]:
    global _FAST_DB_CACHE, _FAST_DB_TS
    now = time.perf_counter()
    if not force and _FAST_DB_CACHE is not None and (now - _FAST_DB_TS) < 10.0:
        return _FAST_DB_CACHE
    state = await introspect_full_database(force_refresh=force)
    _FAST_DB_CACHE = state
    _FAST_DB_TS = now
    return state

async def _run(sql: str, params: tuple = ()) -> List[Dict[str, Any]]:
    return await fetch_query(sql, params)

async def _resolve_table(table: str) -> Optional[str]:
    return await resolve_table_fqn(table)

async def _count(table: str, where: Optional[str] = None, params: tuple = ()) -> Optional[int]:
    return await count_rows(table, where, params)

class ChatRequest(BaseModel):
    prompt: str = Field(..., min_length=1)
    system_context: Optional[str] = None
    session_id: Optional[str] = None

class ChatResponse(BaseModel):
    session_id: str
    response: str
    processing_time_ms: float = 0.0
    tokens_used: int = 0
    created_at: str
    suggestions: List[str] = []
    actions: List[Dict[str, Any]] = []

class PredictiveMaintenanceRequest(BaseModel):
    asset_id: str
    system_usage_hours: int = 0

class PredictiveMaintenanceResponse(BaseModel):
    asset_id: str
    failure_risk_percentage: float
    recommendation: str
    next_maintenance_due: str

class RepairCostRequest(BaseModel):
    problem_report_id: str
    issue_description: str = ""
    hardware_model: str = ""

class RepairCostResponse(BaseModel):
    problem_report_id: str
    estimated_cost: float
    currency: str
    labor_complexity: str

class DiagnoseRequest(BaseModel):
    asset_id: Optional[str] = None
    error_logs: List[str] = []
    telemetry_summary: Optional[Dict[str, Any]] = None

class DiagnoseResponse(BaseModel):
    asset_id: Optional[str] = None
    diagnosis: str
    recommended_actions: List[str]
    severity: str
    confidence_score: float
    analyzed_at: str

def _norm_role(role_val: Any, path_val: Any = "") -> str:
    p = str(path_val or "").lower().strip()
    if p in ("/", "") or p.startswith("/login") or p.startswith("/register") or p.startswith("/auth") or p.startswith("/forgot"):
        return "GUEST"
    if p.startswith("/student"): return "STUDENT"
    if p.startswith("/instructor"): return "INSTRUCTOR"
    if p.startswith("/admin"): return "ADMIN"
    if not role_val: return "GUEST"
    r = str(role_val).upper().strip()
    if r in ("TECHNICIAN", "ADMIN", "SUPERADMIN", "ADMIN_TECHNICIAN", "TECH"): return "ADMIN"
    if r in ("INSTRUCTOR", "FACULTY", "TEACHER"): return "INSTRUCTOR"
    if r in ("STUDENT", "LEARNER"): return "STUDENT"
    return "GUEST"

# ============================================================================
# 1. SAFE AST MATHEMATICAL & SCIENTIFIC SOLVER
# ============================================================================
_SAFE_OPS = {
    ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul,
    ast.Div: operator.truediv, ast.FloorDiv: operator.floordiv,
    ast.Mod: operator.mod, ast.Pow: operator.pow,
    ast.USub: operator.neg, ast.UAdd: operator.pos,
}
_SAFE_FUNCS = {
    "sqrt": math.sqrt,
    "sin": lambda x: math.sin(math.radians(x)) if abs(x) > 6.28 else math.sin(x),
    "cos": lambda x: math.cos(math.radians(x)) if abs(x) > 6.28 else math.cos(x),
    "tan": lambda x: math.tan(math.radians(x)) if abs(x) > 6.28 else math.tan(x),
    "log": math.log10, "ln": math.log, "abs": abs, "round": round,
    "factorial": math.factorial, "pi": math.pi, "e": math.e,
}

def _eval_ast_node(node: ast.AST) -> float:
    if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
        return float(node.value)
    if isinstance(node, ast.Num):
        return float(node.n)
    if isinstance(node, ast.Name) and node.id in _SAFE_FUNCS:
        val = _SAFE_FUNCS[node.id]
        if isinstance(val, (int, float)): return float(val)
    if isinstance(node, ast.BinOp) and type(node.op) in _SAFE_OPS:
        left, right = _eval_ast_node(node.left), _eval_ast_node(node.right)
        if isinstance(node.op, ast.Pow) and abs(right) > 1000:
            raise ValueError("Exponent too large")
        return float(_SAFE_OPS[type(node.op)](left, right))
    if isinstance(node, ast.UnaryOp) and type(node.op) in _SAFE_OPS:
        return float(_SAFE_OPS[type(node.op)](_eval_ast_node(node.operand)))
    if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in _SAFE_FUNCS:
        return float(_SAFE_FUNCS[node.func.id](*[_eval_ast_node(a) for a in node.args]))
    raise ValueError("Unsupported math node")

def _try_solve_math(prompt: str) -> Optional[str]:
    ql = prompt.strip().lower()
    pct_match = re.search(r"(\d+(?:\.\d+)?)\s*%\s*(?:of|ng|sa|\*)\s*(\d+(?:\.\d+)?)", ql)
    if pct_match:
        pct, total = float(pct_match.group(1)), float(pct_match.group(2))
        res = (pct / 100.0) * total
        fmt = str(int(res)) if res.is_integer() else f"{res:,.4f}".rstrip("0").rstrip(".")
        return f"**{pct:g}%** ng **{total:g}** ay **`{fmt}`**."

    expr = re.sub(r"^(what is|whats|what's|ano ang|ano yung|compute|calculate|solve|sagot sa|ilan ang)\s+", "", ql).strip()
    expr = re.sub(r"[?=]+$", "", expr).strip()
    expr = re.sub(r"\bplus\b", "+", expr)
    expr = re.sub(r"\bminus\b", "-", expr)
    expr = re.sub(r"\b(times|multiplied by)\b", "*", expr)
    expr = re.sub(r"\b(divided by|over)\b", "/", expr)
    expr = re.sub(r"(\d)\s*[xX×]\s*(\d)", r"\1 * \2", expr)
    expr = expr.replace("÷", "/").replace("^", "**")

    if not re.search(r"\d", expr): return None
    allowed_check = re.sub(r"\b(sqrt|sin|cos|tan|log|ln|abs|round|factorial|pi|e)\b", "", expr)
    if not re.fullmatch(r"[\d\s\+\-\*\/\%\(\)\.\,]+", allowed_check): return None
    if not re.search(r"[\+\-\*\/\%]|sqrt|sin|cos|tan|log|ln|factorial", expr): return None

    clean_expr = expr.replace(",", "").strip()
    try:
        tree = ast.parse(clean_expr, mode="eval")
        val = _eval_ast_node(tree.body)
        fmt_val = str(int(val)) if val.is_integer() else f"{val:,.6f}".rstrip("0").rstrip(".")
        return f"Ang sagot sa **`{clean_expr.replace('**', '^')}`** ay **`{fmt_val}`**."
    except Exception:
        return None

# ============================================================================
# 2. COMPLETE LABTRACK SYSTEM ARCHITECTURE & WORKFLOW KNOWLEDGE BASE
# ============================================================================
LABTRACK_SYSTEM_FLOW_KNOWLEDGE = """
COMPLETE JRMSU LABTRACK SYSTEM ARCHITECTURE, FEATURES & WORKFLOW (JRMSU MAIN CAMPUS, DAPITAN CITY):
- INSTITUTION & LOCATION: Jose Rizal Memorial State University (JRMSU) Main Campus, Gate 2, Gov. Guading Adaza St., Sta. Cruz, Dapitan City, Zamboanga del Norte (8.6542 N, 123.4225 E).
- NETWORK & LABORATORIES: CCS Computer Laboratory Complex — ComLab 1 (Room 101, VLAN 10.101.0.0/24, Networking & ICT), ComLab 2 (Room 102, VLAN 10.102.0.0/24, Multimedia & Graphics), ComLab 3 (Room 201, VLAN 10.103.0.0/24, AI & Software Engineering); Core Gateway 10.100.0.1.
- DEVELOPMENT TEAM:
  * Project Manager: Mary Aprilieta Aligato
  * Programmer / Lead Developer: John Sven Morales
  * UI/UX Designer: Dhan Lester Igdao
  * Database Designer: Aviegel Fernandez
  * Business / System Analyst: Cora Cayetano
- TECH STACK: React + TypeScript + Tailwind CSS (Frontend) | C# .NET 8 Web API + SignalR (Port 5000) | Python FastAPI AI Engine (Port 8000) | PostgreSQL 18.3 (`labtrack_db`, `labtrack_schema`).
1. ACCOUNT REGISTRATION, 2-STEP LOGIN & RECOVERY FLOW:
  - Admin / Technician: Verify official Admin ID & Register at `/register/admin` -> Login at `/login/admin` (Step 1: ID/Email + Password -> Step 2: 6-Digit Security PIN) -> Opens `/admin`.
  - Instructor / Faculty: Verify official Faculty ID & Register at `/register/instructor` -> Login at `/login/instructor` (Step 1: ID/Email + Password -> Step 2: 6-Digit Security PIN) -> Opens `/instructor`.
  - Forgot Password: `/forgot-password/admin` or `/forgot-password/instructor` -> Enter registered Gmail -> Receive 6-digit OTP verification code (valid 10 mins) -> Reset Password / PIN.
  - Session Persistence: Admin & Instructor stay logged in across tabs/pages until they explicitly click Logout.
  - Student: Scans Workstation QR Code on the PC monitor (or visits `/student`), enters Student ID & Full Name to auto-claim the PC session.
2. STUDENT QR CHECK-IN & 59-SECOND HEARTBEAT GUARD (`/student`):
  - Scanning QR calls `POST /api/v1/pc-usage/scan-login-auto` binding the student to their exact Workstation & ComLab.
  - Sends live heartbeat pings; away/idle detection triggers a 59-second warning countdown before auto-releasing abandoned PCs.
  - Students can submit Hardware, Software, or Network Problem Reports directly to the Service Desk.
3. INSTRUCTOR PORTAL FLOW (`/instructor`):
  - Overview & Lab Availability: Real-time status of ComLab 1–3 workstations (Available, In Use, Maintenance, Offline).
  - Reservations: Interactive Calendar + Dual Laboratory Room picker (type custom room OR choose synced ComLab) with Admin approval sync and Preventive Maintenance conflict checks.
  - Student Sessions: Live attendance monitoring (Present/Absent, Scan Out, Force Logout).
  - Report a Problem, My Requests, Notifications & Private Instructor AI Assistant.
4. ADMIN & TECHNICIAN COMMAND PORTAL FLOW (`/admin`):
  - Executive Overview HUD: Live Microservice Heartbeats, 3D Orbital Fleet Radar, Hybrid Online/Offline Dapitan Campus Map + Gate 2 & Whole Campus Photo Viewer, Oscilloscope, ComLab 1–3 Telemetry Cards, Real Active User Logins, and Workstation Health Matrix.
  - Campuses & Laboratories, Assets & Workstations, QR Management (persistent printable QR posters), Issue Service Desk, Preventive Maintenance & Reservation Approvals, User & Access Management, Analytics & Financial Ledger, Immutable Audit Logs, and Admin AI Assistant.
"""

_TAGALOG_SIGNAL_WORDS = {
    "paano", "pano", "ano", "anong", "sino", "sinong", "saan", "saang", "nasaan",
    "ilan", "bakit", "kailan", "kumusta", "kamusta", "musta", "magandang", "umaga",
    "hapon", "gabi", "ako", "ikaw", "kayo", "tayo", "natin", "ko", "mo", "mga",
    "yung", "ung", "ang", "ng", "sa", "ba", "po", "opo", "hindi", "hinde", "oo",
    "tama", "mali", "bago", "muna", "nakalimutan", "gumawa", "pumasok", "bigyan",
    "pahingi", "pakita", "larawan", "litrato", "itsura", "patugtog", "kanta",
    "sira", "bakante", "gastos", "tulungan", "tulong", "pwede", "puwede", "gusto",
    "kailangan", "meron", "mayroon", "wala", "walang", "dito", "diyan", "doon",
    "ngayon", "naman", "lang", "talaga", "salamat", "mag", "nag", "naka", "mah",
    "tagalog", "aling", "lalaki", "babae", "aso", "pusa", "kotse", "bahay",
    "bulaklak", "dagat", "bundok", "pagkain"
}

def _is_tagalog_prompt(prompt: str) -> bool:
    ql = (prompt or "").lower().strip()
    tokens = set(re.findall(r"[a-z]+", ql))
    if tokens.intersection(_TAGALOG_SIGNAL_WORDS):
        return True
    return bool(re.search(r"\b(mag|nag|naka|pag|pinag)-[a-z]+", ql))

def _try_answer_system_flow_or_auth_question(prompt: str, path: str, role: str, db_state: Dict[str, Any]) -> Optional[str]:
    ql = prompt.lower().strip()
    p = (path or "/").lower().strip()
    tl = _is_tagalog_prompt(prompt)

    if any(k in ql for k in (
        "sino gumawa", "sino ang gumawa", "sinong gumawa", "developer ng labtrack", "programmer ng labtrack",
        "team ng labtrack", "who made labtrack", "who created labtrack", "creators of labtrack",
        "who built labtrack", "development team", "project manager", "ui/ux designer",
        "database designer", "system analyst", "john sven"
    )):
        footer = (
            "Binuo ito para sa **Jose Rizal Memorial State University (JRMSU) Main Campus — Dapitan City**."
            if tl else
            "Built for **Jose Rizal Memorial State University (JRMSU) Main Campus — Dapitan City**."
        )
        return (
            "**JRMSU LabTrack Development Team:**\n"
            "• **Project Manager**: Mary Aprilieta Aligato\n"
            "• **Programmer / Lead Developer**: John Sven Morales\n"
            "• **UI/UX Designer**: Dhan Lester Igdao\n"
            "• **Database Designer**: Aviegel Fernandez\n"
            "• **Business / System Analyst**: Cora Cayetano\n\n"
            + footer
        )

    if any(k in ql for k in (
        "flow ng system", "flow ng sytem", "system flow", "paano gumagana ang system",
        "paano gumagana ang labtrack", "workflow ng labtrack", "buong flow",
        "architecture ng labtrack", "how does labtrack work", "how the system works", "system workflow"
    )):
        tbls = db_state.get("tables", {})
        labs = tbls.get("Laboratories", 0) or 3
        ws = tbls.get("Workstations", 0) or tbls.get("Workstation", 0) or 6
        if tl:
            return (
                f"**Kumpletong End-to-End System Flow ng JRMSU LabTrack ({labs} Labs, {ws} Workstations):**\n\n"
                "1. **Registration & 2-Step Login**: Admin (`/register/admin` → `/login/admin` + 6-Digit PIN), Instructor (`/register/instructor` → `/login/instructor` + 6-Digit PIN), Student (QR scan sa `/student`).\n"
                "2. **Student QR Session (`/student`)**: Live heartbeat + 59s inactivity guard at direct Problem Reporting.\n"
                "3. **Instructor Portal (`/instructor`)**: Live Lab Availability, Dual Room Reservations, Student Sessions, at Problem Reporting.\n"
                "4. **Admin Command Center (`/admin`)**: Executive Overview HUD, QR Management, Maintenance & Reservation Approvals, Financial Ledger, User Access, at Audit Logs."
            )
        return (
            f"**Complete End-to-End System Flow of JRMSU LabTrack ({labs} Labs, {ws} Workstations):**\n\n"
            "1. **Registration & 2-Step Login**: Admin (`/register/admin` → `/login/admin` + 6-Digit PIN), Instructor (`/register/instructor` → `/login/instructor` + 6-Digit PIN), Student (QR scan at `/student`).\n"
            "2. **Student QR Session (`/student`)**: Live heartbeat + 59s inactivity guard and direct Problem Reporting.\n"
            "3. **Instructor Portal (`/instructor`)**: Real-time Lab Availability, Dual Room Reservations, Student Sessions monitoring, and Problem Reporting.\n"
            "4. **Admin Command Center (`/admin`)**: Executive Overview HUD, QR Management, Maintenance & Reservation Approvals, Financial Ledger, User Access, and Audit Logs."
        )

    auth_patterns = [
        r"\blog\s*-?\s*in\b", r"\blogin\b", r"\bmag\s*-?\s*log", r"\bsign\s*-?\s*in\b", r"\bsignin\b",
        r"\bregister\b", r"\bregster\b", r"\bregester\b", r"\brejister\b", r"\brehistro\b",
        r"\bregistration\b", r"\bsign\s*-?\s*up\b", r"\bsignup\b", r"\bmag\s*-?\s*reg",
        r"\bgumawa\s+ng\s+account\b", r"\bcreate\s+account\b", r"\bpaano\s+pumasok\b", r"\bpano\s+pumasok\b",
        r"\bforgot\s*password\b", r"\breset\s*password\b", r"\bnakalimutan.*password\b",
        r"\bsecurity\s*pin\b", r"\b6[-\s]?digit\s*pin\b"
    ]
    if not any(re.search(pat, ql) for pat in auth_patterns):
        return None

    asks_admin = bool(re.search(r"\b(admin|administrator|technician)\b", ql))
    asks_inst = bool(re.search(r"\b(instructor|faculty|teacher|guro)\b", ql))
    asks_stud = bool(re.search(r"\b(student|estudyante|mag-aaral)\b", ql))

    target: Optional[str] = None
    if asks_admin and not (asks_inst or asks_stud): target = "admin"
    elif asks_inst and not (asks_admin or asks_stud): target = "instructor"
    elif asks_stud and not (asks_admin or asks_inst): target = "student"
    elif not (asks_admin or asks_inst or asks_stud):
        if "/admin" in p: target = "admin"
        elif "/instructor" in p: target = "instructor"
        elif "/student" in p: target = "student"

    meta = {
        "admin": ("Admin", "Admin ID", "ADM-2026-001", "Admin Gmail", "/login/admin", "/register/admin", "/forgot-password/admin", "/admin"),
        "instructor": ("Instructor", "Faculty ID", "FAC-2026-001", "Faculty Gmail", "/login/instructor", "/register/instructor", "/forgot-password/instructor", "/instructor"),
    }

    # A. FORGOT / RESET PASSWORD
    if any(w in ql for w in ("forgot", "reset", "nakalimutan")):
        if target in meta:
            label, _, _, gmail_lbl, login_u, _, forgot_u, _ = meta[target]
            if tl:
                return (
                    f"**Paano Mag-Reset ng {label} Password (`{forgot_u}`):**\n"
                    f"1. Pindutin ang **Forgot Password?** (o pumunta sa `{forgot_u}`).\n"
                    f"2. Ilagay ang rehistrado mong **{gmail_lbl}** at pindutin ang **Send Code**.\n"
                    f"3. I-enter ang **6-digit verification code** mula sa Gmail mo (valid sa loob ng 10 minuto).\n"
                    f"4. Gumawa ng bagong password at i-save, pagkatapos ay mag-login ulit sa `{login_u}`."
                )
            return (
                f"**How to Reset Your {label} Password (`{forgot_u}`):**\n"
                f"1. Click **Forgot Password?** (or open `{forgot_u}`).\n"
                f"2. Enter your registered **{gmail_lbl}** and click **Send Code**.\n"
                f"3. Enter the **6-digit verification code** sent to your Gmail (valid for 10 minutes).\n"
                f"4. Create and save your new password, then sign back in at `{login_u}`."
            )
        if target == "student":
            return (
                "**Walang password reset para sa Student Portal (`/student`):** I-scan lang ang **Workstation QR Code** sa monitor ng PC at ilagay ang iyong **Student ID** at **Full Name**."
                if tl else
                "**No Password Reset Needed for Student Portal (`/student`):** Students do not use passwords — scan the **Workstation QR Code** on the PC monitor and enter your **Student ID** and **Full Name**."
            )
        return (
            "**Paano Mag-Reset ng Password:** Pumunta sa **`/forgot-password/admin`** (Admin) o **`/forgot-password/instructor`** (Instructor), ilagay ang rehistradong Gmail para sa 6-digit code, at mag-set ng bagong password."
            if tl else
            "**How to Reset Your Password:** Go to **`/forgot-password/admin`** (Admin) or **`/forgot-password/instructor`** (Instructor), enter your registered Gmail for the 6-digit code, and set a new password."
        )

    # B. REGISTER FIRST?
    is_reg = any(w in ql for w in ("regster", "regester", "rejister", "rehistro", "register", "registration", "sign up", "signup", "gumawa ng account", "create account"))
    if is_reg and any(w in ql for w in ("bago", "muna", "tama", "first", "before")):
        if target in meta:
            label, id_lbl, _, _, login_u, reg_u, _, _ = meta[target]
            if tl:
                return (
                    f"**Oo, tama ka!** Kailangan munang **mag-register ng {label} account** bago mag-login sa `{login_u}`.\n"
                    f"1. Pumunta sa **`{reg_u}`**, i-verify ang opisyal mong **{id_lbl}**, at ilagay ang Full Name, Email, Password, at **6-Digit Security PIN**.\n"
                    f"2. Pagkatapos mag-register, bumalik sa **`{login_u}`** para mag-sign in."
                )
            return (
                f"**Yes, that's right!** You must **register a {label} account first** before signing in at `{login_u}`.\n"
                f"1. Go to **`{reg_u}`**, verify your official **{id_lbl}**, and enter your Full Name, Email, Password, and **6-Digit Security PIN**.\n"
                f"2. Once registered, return to **`{login_u}`** to sign in."
            )
        if target == "student":
            return (
                "**Hindi kailangan mag-register ng password para sa Student (`/student`)!** I-scan lang ang **QR Code** sa monitor ng PC at ilagay ang **Student ID** at **Full Name**."
                if tl else
                "**No account registration is needed for Students (`/student`)!** Simply scan the **QR Code** on the PC monitor and enter your **Student ID** and **Full Name**."
            )
        return (
            "**Oo!** Kailangan munang mag-register bago mag-login: **Admin** (`/register/admin` → `/login/admin`) o **Instructor** (`/register/instructor` → `/login/instructor`)."
            if tl else
            "**Yes!** Admin and Instructor accounts must register first: **Admin** (`/register/admin` → `/login/admin`) or **Instructor** (`/register/instructor` → `/login/instructor`)."
        )

    # C. REGISTRATION GUIDE
    if is_reg:
        if target in meta:
            label, id_lbl, id_ex, _, login_u, reg_u, _, _ = meta[target]
            if tl:
                return (
                    f"**Paano Mag-Register bilang {label} (`{reg_u}`):**\n"
                    f"1. I-enter at i-verify muna ang opisyal mong **{id_lbl}** (hal. `{id_ex}`).\n"
                    f"2. Ilagay ang iyong **Full Name**, **Official Email**, **Password** (min. 8 characters), at **6-Digit Security PIN**.\n"
                    f"3. Pindutin ang **Create Account / Register**, pagkatapos ay mag-login sa **`{login_u}`**."
                )
            return (
                f"**How to Register as an {label} (`{reg_u}`):**\n"
                f"1. Enter and verify your official **{id_lbl}** (e.g., `{id_ex}`).\n"
                f"2. Fill in your **Full Name**, **Official Email**, **Password** (min. 8 characters), and **6-Digit Security PIN**.\n"
                f"3. Click **Create Account / Register**, then sign in at **`{login_u}`**."
            )
        if target == "student":
            return (
                "**Student Check-In (`/student`):** Hindi kailangan mag-register — i-scan lang ang **QR Code** sa monitor ng PC at ilagay ang **Student ID** at **Full Name**."
                if tl else
                "**Student Check-In (`/student`):** No registration is required — scan the **QR Code** on the workstation monitor and enter your **Student ID** and **Full Name**."
            )
        return (
            f"**Paano Mag-Register sa JRMSU LabTrack (`{path}`):** Piliin ang **`/register/admin`** (Admin) o **`/register/instructor`** (Instructor), i-verify ang opisyal mong ID, at punan ang form."
            if tl else
            f"**How to Register in JRMSU LabTrack (`{path}`):** Choose **`/register/admin`** (Admin) or **`/register/instructor`** (Instructor), verify your official ID, and complete the registration form."
        )

    # D. LOGIN GUIDE (STRICTLY PAGE-SCOPED + LANGUAGE-MATCHED!)
    if target in meta:
        label, id_lbl, id_ex, _, login_u, reg_u, _, portal_u = meta[target]
        if tl:
            already = f"*(Naka-login ka na ngayon sa {label} Portal.)*\n\n" if p.startswith(portal_u) else ""
            return (
                f"{already}**Paano Mag-Log In sa {label} Portal (`{login_u}`):**\n"
                f"1. Ilagay ang iyong **{id_lbl}** (hal. `{id_ex}`) o **Email** at ang iyong **Password**.\n"
                f"2. Pindutin ang **Continue to Security PIN**.\n"
                f"3. I-enter ang iyong **6-Digit Security PIN** at pindutin ang **Unlock Portal** para makapasok sa `{portal_u}`.\n\n"
                f"*(Kung wala ka pang {label} account, pindutin ang **Create Account** sa ibaba para mag-register sa `{reg_u}`.)*"
            )
        already = f"*(You are already signed in to the {label} Portal.)*\n\n" if p.startswith(portal_u) else ""
        return (
            f"{already}**How to Sign In to the {label} Portal (`{login_u}`):**\n"
            f"1. Enter your **{id_lbl}** (e.g., `{id_ex}`) or **Email** and your **Password**.\n"
            f"2. Click **Continue to Security PIN**.\n"
            f"3. Enter your **6-Digit Security PIN** and click **Unlock Portal** to access `{portal_u}`.\n\n"
            f"*(Don't have an {label} account yet? Click **Create Account** below to register at `{reg_u}`.)*"
        )

    if target == "student":
        if tl:
            return (
                "**Paano Mag-Log In sa Student Workstation (`/student`):**\n"
                "1. I-scan ang **QR Code** sa monitor ng PC sa ComLab.\n"
                "2. Ilagay ang iyong **Student ID Number** at **Full Name**.\n"
                "3. Pindutin ang **Start Session** para ma-claim ang workstation."
            )
        return (
            "**How to Sign In to a Student Workstation (`/student`):**\n"
            "1. Scan the **QR Code** posted on your laboratory PC monitor.\n"
            "2. Enter your **Student ID Number** and **Full Name**.\n"
            "3. Click **Start Session** to claim the workstation."
        )

    if tl:
        return (
            "**Paano Mag-Log In sa JRMSU LabTrack System:**\n"
            "• **Admin / Technician (`/login/admin`)**: Admin ID o Email + Password → **6-Digit Security PIN**.\n"
            "• **Instructor / Faculty (`/login/instructor`)**: Faculty ID o Email + Password → **6-Digit Security PIN**.\n"
            "• **Student (`/student`)**: I-scan ang **QR Code** sa PC monitor at ilagay ang **Student ID** at **Full Name**."
        )
    return (
        "**How to Sign In to JRMSU LabTrack:**\n"
        "• **Admin / Technician (`/login/admin`)**: Admin ID or Email + Password → **6-Digit Security PIN**.\n"
        "• **Instructor / Faculty (`/login/instructor`)**: Faculty ID or Email + Password → **6-Digit Security PIN**.\n"
        "• **Student (`/student`)**: Scan the **QR Code** on the PC monitor and enter your **Student ID** and **Full Name**."
    )

# ============================================================================
# 3. PAGE & PC SESSION HELPERS
# ============================================================================
def _describe_current_page(path: str, page_title: str, role: str) -> str:
    p = (path or "/").lower().strip()
    route_map = {
        "/": "Public Landing & Portal Selection Page (`/`) [Not Logged In]",
        "/laboratories": "Public Computer Laboratories Overview (`/laboratories`)",
        "/features": "LabTrack Features Page (`/features`)",
        "/about": "About JRMSU LabTrack Page (`/about`)",
        "/login": "Main Login Selection Page (`/login`) [Not Logged In]",
        "/login/admin": "Admin & Technician Login Page (`/login/admin`) [Not Logged In]",
        "/login/instructor": "Faculty / Instructor Login Page (`/login/instructor`) [Not Logged In]",
        "/register": "Account Registration Page (`/register`) [Not Logged In]",
        "/register/admin": "Admin Account Registration Page (`/register/admin`) [Not Logged In]",
        "/register/instructor": "Instructor Account Registration Page (`/register/instructor`) [Not Logged In]",
        "/forgot-password/admin": "Admin Password Recovery Page (`/forgot-password/admin`)",
        "/forgot-password/instructor": "Instructor Password Recovery Page (`/forgot-password/instructor`)",
        "/student": "Student Workstation & QR Session Portal (`/student`)",
        "/admin": "Administrator & Technician Command Portal (`/admin`)",
        "/admin/overview": "Admin Executive Overview Dashboard (`/admin/overview`)",
        "/admin/ai-assistant": "Admin AI Diagnostic & Command Center (`/admin/ai-assistant`)",
        "/instructor": "Faculty & Instructor Laboratory Portal (`/instructor`)",
        "/instructor/ai-assistant": "Instructor AI Diagnostic Assistant (`/instructor/ai-assistant`)",
    }
    base_desc = route_map.get(p)
    if not base_desc:
        if p.startswith("/register"): base_desc = f"Account Registration Page (`{path}`) [Not Logged In]"
        elif p.startswith("/login"): base_desc = f"Login Portal (`{path}`) [Not Logged In]"
        elif p.startswith("/forgot"): base_desc = f"Password Recovery Page (`{path}`) [Not Logged In]"
        elif p.startswith("/admin"): base_desc = f"Administrator Portal (`{path}`)"
        elif p.startswith("/instructor"): base_desc = f"Instructor Portal (`{path}`)"
        elif p.startswith("/student"): base_desc = f"Student Workstation Portal (`{path}`)"
        else: base_desc = f"LabTrack System Page (`{path}`)"
    if page_title and page_title.lower() not in base_desc.lower() and len(page_title) < 60:
        return f"**{base_desc}** — *{page_title}*"
    return f"**{base_desc}**"

async def _get_live_active_pc_session_details(context: Dict[str, Any], db_state: Dict[str, Any]) -> Dict[str, str]:
    role = _norm_role(context.get("role"), context.get("path"))
    path = str(context.get("path") or "/").lower().strip()

    if role == "GUEST" or path in ("/", "") or path.startswith("/login") or path.startswith("/register") or path.startswith("/forgot"):
        return {
            "isLoggedIn": "false",
            "workstationCode": "Hindi pa naka-login (No Active Workstation)",
            "laboratoryName": "N/A (Public / Auth Page)",
            "sessionId": "NONE",
            "userName": "",
            "studentIdNumber": "",
        }

    ws_code = str(context.get("workstationCode") or "").strip()
    lab_name = str(context.get("laboratoryName") or "").strip()
    sess_id = str(context.get("pcSessionId") or "").strip()
    user_name = str(context.get("userName") or "").strip()
    if user_name.lower() in ("xc", "labtrack user", "guest", "admin", "instructor", "student"):
        user_name = ""
    stud_id = str(context.get("studentIdNumber") or "").strip()

    # Check live snapshot QR sessions if student PC wasn't explicitly set
    snap = context.get("liveSnapshot") if isinstance(context.get("liveSnapshot"), dict) else {}
    qr_snap = snap.get("qrSessions") if isinstance(snap, dict) else {}
    if not ws_code and isinstance(qr_snap, dict) and qr_snap.get("activeUsers"):
        first_u = qr_snap["activeUsers"][0]
        if role == "STUDENT":
            ws_code = str(first_u.get("pc") or "")
            lab_name = lab_name or str(first_u.get("lab") or "")

    return {
        "isLoggedIn": "true",
        "workstationCode": ws_code or ("Command Console" if role in ("ADMIN", "INSTRUCTOR") else "Unassigned"),
        "laboratoryName": lab_name or "ComLab 1–3 (JRMSU Dapitan Main Campus)",
        "sessionId": sess_id or "ACTIVE-SESSION",
        "userName": user_name,
        "studentIdNumber": stud_id,
    }

def _summarize_sample_rows(rows: List[Dict[str, Any]], max_items: int = 8) -> str:
    if not rows: return ""
    items = []
    for r in rows[:max_items]:
        fname = str(r.get("FirstName") or r.get("firstName") or "")
        lname = str(r.get("LastName") or r.get("lastName") or "")
        combined_name = f"{fname} {lname}".strip()
        label = (
            r.get("FullName") or combined_name or r.get("LabName") or r.get("Name")
            or r.get("WorkstationCode") or r.get("Code") or r.get("Title")
            or r.get("AssetTag") or r.get("Username") or r.get("Email") or r.get("Description")
        )
        extra = r.get("Role") or r.get("Status") or r.get("RoomNumber") or r.get("Category") or r.get("Priority") or ""
        if label:
            items.append(f"{label} ({extra})" if extra else str(label))
    return ", ".join(items)

def _filter_db_state_for_role(role: str, db_state: Dict[str, Any]) -> Dict[str, Any]:
    tbls = db_state.get("tables", {})
    samples = db_state.get("samples", {})
    total_labs = tbls.get("Laboratories", 0) or tbls.get("Laboratory", 0)
    total_ws = tbls.get("Workstations", 0) or tbls.get("Workstation", 0)
    total_assets = tbls.get("Assets", 0) or tbls.get("Asset", 0)
    total_reports = tbls.get("ProblemReports", 0) or tbls.get("ProblemReport", 0)
    total_repairs = tbls.get("RepairTickets", 0) or tbls.get("RepairTicket", 0)
    total_sessions = tbls.get("PcUsageLogs", 0) or tbls.get("PcUsageLog", 0)
    total_reservations = tbls.get("Reservations", 0) or tbls.get("Reservation", 0)
    total_notifs = tbls.get("Notifications", 0) or tbls.get("Notification", 0)
    total_audit = tbls.get("AuditLogs", 0) or tbls.get("AuditLog", 0)
    total_users = tbls.get("Users", 0) or tbls.get("User", 0)

    base = {
        "laboratories_count": total_labs,
        "workstations_count": total_ws,
        "laboratories_list": _summarize_sample_rows(samples.get("Laboratories", [])),
        "workstations_list": _summarize_sample_rows(samples.get("Workstation", []) or samples.get("Workstations", [])),
    }
    if role == "GUEST": return {"role_scope": "GUEST (Unauthenticated Public Page)", "laboratories_count": total_labs}
    if role == "STUDENT": return {"role_scope": "STUDENT", **base, "active_pc_sessions": total_sessions}
    if role == "INSTRUCTOR":
        return {
            "role_scope": "INSTRUCTOR", **base,
            "active_pc_sessions": total_sessions,
            "reservations_count": total_reservations,
            "problem_reports_count": total_reports,
        }
    return {
        "role_scope": "ADMIN_TECHNICIAN", **base,
        "assets_count": total_assets,
        "users_count": total_users,
        "roles_breakdown": db_state.get("roles", {}),
        "problem_reports_count": total_reports,
        "repair_tickets_count": total_repairs,
        "pc_usage_sessions_count": total_sessions,
        "reservations_count": total_reservations,
        "notifications_count": total_notifs,
        "audit_logs_count": total_audit,
        "financial_totals": db_state.get("financial_totals", {}),
    }

def _get_role_suggestions(role: str) -> List[str]:
    if role == "GUEST":
        return [
            "Ano ang buong flow ng LabTrack system?",
            "Paano mag-register at mag-log in?",
            "Bigyan mo ako ng pic ng JRMSU Dapitan campus",
        ]
    if role == "STUDENT":
        return [
            "Saang PC at page ako naka-login ngayon?",
            "Aling mga PC ang available ngayon?",
            "Bigyan mo ako ng pic ng motherboard",
        ]
    if role == "INSTRUCTOR":
        return [
            "Ano ang status ng ComLab 1, 2 at 3 ngayon?",
            "Ilan ang active student sessions at reservations?",
            "Bigyan mo ako ng pic ng UI/UX ng page na ito",
        ]
    return [
        "Full system status ng ComLab 1, 2 at 3 ngayon",
        "Magkano ang budget, gastos, at open problem reports?",
        "Bigyan mo ako ng pic ng UI/UX ng page na ito",
    ]

# ============================================================================
# 4. 7-TIER PRECISION PICTURE ENGINE (EXACT SUBJECTS, ZERO ADJECTIVE DRIFT!)
# ============================================================================
# Exact clean noun translations (NEVER add fluff adjectives like "cute"/"modern" that poison Wikipedia search!)
_TAGALOG_EXACT_NOUN_MAP = {
    # Animals
    "aso": "Dog", "tuta": "Puppy", "pusa": "Cat", "kuting": "Kitten",
    "ibon": "Bird", "agila": "Philippine eagle", "isda": "Fish",
    "kabayo": "Horse", "kalabaw": "Carabao", "baka": "Cattle", "baboy": "Pig",
    "manok": "Chicken", "pato": "Duck", "kambing": "Goat", "tupa": "Sheep",
    "leon": "Lion", "tigre": "Tiger", "elepante": "Elephant", "unggoy": "Monkey",
    "ahas": "Snake", "buwaya": "Crocodile", "pating": "Shark", "balyena": "Whale",
    "dolphin": "Dolphin", "pagong": "Turtle", "palaka": "Frog", "paruparo": "Butterfly",
    "bubuyog": "Bee", "kuneho": "Rabbit", "oso": "Bear", "lobo": "Wolf",
    # Vehicles & Tech
    "kotse": "Car", "sasakyan": "Car", "motor": "Motorcycle", "motorsiklo": "Motorcycle",
    "bisikleta": "Bicycle", "eroplano": "Airplane", "barko": "Ship", "tren": "Train",
    "jeep": "Jeepney", "jeepney": "Jeepney", "tricycle": "Motorized tricycle",
    "kompyuter": "Desktop computer", "computer": "Desktop computer", "pc": "Desktop computer",
    "laptop": "Laptop", "loptop": "Laptop", "monitor": "Computer monitor",
    "keyboard": "Computer keyboard", "mouse": "Computer mouse", "motherboard": "Motherboard",
    "cpu": "Central processing unit", "processor": "Central processing unit",
    "ram": "Random-access memory", "gpu": "Graphics processing unit", "video card": "Graphics card",
    "ssd": "Solid-state drive", "hard drive": "Hard disk drive", "hdd": "Hard disk drive",
    "psu": "Power supply unit (computer)", "power supply": "Power supply unit (computer)",
    "router": "Router (computing)", "switch": "Network switch", "server": "Server rack",
    "network": "Computer network", "ethernet": "Ethernet", "lan cable": "Ethernet",
    "rj45": "Modular connector", "printer": "Printer (computing)", "projector": "Projector",
    "cellphone": "Smartphone", "selpon": "Smartphone", "telepono": "Smartphone",
    "tablet": "Tablet computer", "robot": "Robot", "camera": "Camera", "headset": "Headphones",
    # Places & Nature
    "bahay": "House", "paaralan": "University", "eskwelahan": "School",
    "simbahan": "Church", "ospital": "Hospital", "tulay": "Bridge", "lungsod": "City",
    "bulaklak": "Flower", "rosas": "Rose", "sampaguita": "Jasminum sambac",
    "sunflower": "Common sunflower", "puno": "Tree", "gubat": "Forest",
    "bundok": "Mountain", "bulkan": "Volcano", "mayon": "Mayon", "taal": "Taal Volcano",
    "dagat": "Beach", "karagatan": "Ocean", "ilog": "River", "talon": "Waterfall",
    "ulap": "Cloud", "bahaghari": "Rainbow", "araw": "Sun", "buwan": "Moon",
    "bituin": "Star", "kalawakan": "Outer space", "planeta": "Planet", "mundo": "Earth",
    "pilipinas": "Philippines", "dapitan": "Dapitan", "boracay": "Boracay", "palawan": "Palawan",
    "manila": "Manila", "cebu": "Cebu", "baguio": "Baguio", "bohol": "Chocolate Hills",
    # Food & Fruits
    "pagkain": "Filipino cuisine", "adobo": "Philippine adobo", "sinigang": "Sinigang",
    "lechon": "Lechon", "lumpia": "Lumpia", "pancit": "Pancit", "sisig": "Sisig",
    "kare-kare": "Kare-kare", "halo-halo": "Halo-halo", "balut": "Balut (food)",
    "kape": "Coffee", "tinapay": "Bread", "pizza": "Pizza", "burger": "Hamburger",
    "mansanas": "Apple", "saging": "Banana", "mangga": "Mango", "niyog": "Coconut",
    "pakwan": "Watermelon", "ubas": "Grape", "pinya": "Pineapple", "dalanghita": "Orange (fruit)",
    # People & Historical
    "jose rizal": "Jose Rizal", "rizal": "Jose Rizal", "andres bonifacio": "Andres Bonifacio",
    "lapu-lapu": "Lapulapu", "manny pacquiao": "Manny Pacquiao",
    "tao": "Human", "babae": "Woman", "lalaki": "Man", "puso": "Heart",
    "guitar": "Guitar", "gitara": "Guitar", "piano": "Piano", "basketball": "Basketball",
}

_NON_PHOTO_URL_HINTS = (
    ".svg", ".pdf", ".ogg", ".webm", ".tif", ".tiff", ".ogv", ".flac",
    "flag_of_", "coat_of_arms", "seal_of_", "location_map", "locator_map",
    "ambox", "question_book", "wiki_letter", "disambig", "commons-logo", "padlock", "crystal_clear"
)

def _is_asking_where_logged_in_or_page(prompt: str) -> bool:
    ql = prompt.lower()
    patterns = [
        r"saan\s+ako\s+naka\s*log", r"saang\s+pc", r"anong\s+pc\s+ako", r"ano\s+pc\s+ko",
        r"anong\s+workstation\s+ako", r"saan\s+page\s+ako", r"saang\s+page\s+ako",
        r"anong\s+page\s+ako", r"anong\s+page\s+ito", r"nasaan\s+ako", r"nasaang\s+page",
        r"where\s+am\s+i\s+logged", r"what\s+pc\s+am\s+i", r"which\s+pc\s+am\s+i",
        r"which\s+workstation", r"what\s+page\s+am\s+i", r"current\s+page",
        r"saan\s+ako\s+ngayon", r"sino\s+ang\s+naka\s*log", r"naka\s*log\s*in\s+ba\s+ako"
    ]
    return any(re.search(pat, ql) for pat in patterns)

def _wants_image(prompt: str) -> bool:
    return any(re.search(p, prompt.lower()) for p in [
        r"\bpic\b", r"\bpics\b", r"\bpicture\b", r"\bpictures\b", r"\bimage\b", r"\bimages\b",
        r"\bphoto\b", r"\bphotos\b", r"\blarawan\b", r"\blitrato\b", r"\bdiagram\b",
        r"\bscreenshot\b", r"\bsnapshot\b", r"\bpakita\s+mo\b", r"\bitsura\s+ng\b",
        r"\bpahingi\s+ng\s+pic", r"\bbigyan.*pic\b", r"\bdraw\b", r"\billustration\b"
    ])

def _is_system_page_image_request(prompt: str) -> bool:
    ql = prompt.lower()
    ui_ux_phrases = [
        r"\bui\b", r"\bux\b", r"\bui/ux\b", r"\bsystem\s+page\b", r"\bsytem\s+page\b",
        r"\bpage\s+na\s+ito\b", r"\bthis\s+page\b", r"\bcurrent\s+page\b",
        r"\bportal\b", r"\bdashboard\b", r"\bscreenshot\b", r"\bscreen\b",
        r"\bsaan\s+ako\s+naka\s*log", r"\blabtrack\s+ui\b", r"\badmin\s+page\b",
        r"\binstructor\s+page\b", r"\bstudent\s+page\b", r"\blogin\s+page\b", r"\bregister\s+page\b"
    ]
    return any(re.search(pat, ql) for pat in ui_ux_phrases)

def _wants_music(prompt: str) -> bool:
    ql = prompt.lower()
    if any(w in ql for w in ("play lest", "play list", "playlist", "dugs", "dugss", "dugdug", "budots", "tiktok trend", "tiktok music", "tiktok sound", "soundtrip", "sound trip")):
        return True
    return any(re.search(p, ql) for p in [
        r"\bmusic\b", r"\bmusik\b", r"\bsong\b", r"\bsongs\b", r"\bkanta\b", r"\bkantahan\b",
        r"\bpatugtog\b", r"\btugtog\b", r"\baudio\b", r"\bsoundtrack\b", r"\bmp3\b",
        r"\bopm\b", r"\bremix\b", r"\bphonk\b", r"\bdisco\b", r"\blisten\b", r"\bplay\b"
    ])

def _wants_video(prompt: str) -> bool:
    return any(re.search(p, prompt.lower()) for p in [
        r"\bvideo\b", r"\bvideos\b", r"\bvedio\b", r"\bvid\b", r"\bvids\b", r"\bwatch\b",
        r"\bpanoorin\b", r"\bmovie\b", r"\bclip\b", r"\bmv\b", r"\btutorial video\b"
    ])

def _wants_pdf(prompt: str) -> bool:
    return any(re.search(p, prompt.lower()) for p in [
        r"\bpdf\b", r"\bdocument\b", r"\bdokumento\b", r"\breviewer\b",
        r"\bdownloadable\b", r"\bexport pdf\b", r"\bgenerate pdf\b", r"\bhandout\b"
    ])

def _extract_subject(prompt: str, default_val: str) -> str:
    # 1. Extract directly after "pic ng / picture of / larawan ng / itsura ng / ..."
    m = re.search(
        r"(?:pictures?|pics?|photos?|images?|larawan|litrato|itsura|diagram|screenshot|videos?|vedio|music|songs?|kanta|pdf|reviewer)\s+(?:of|ng|ni|sa|for|about|tungkol\s+sa)?\s*(?:a|an|the|ang|mga|yung|ung|isang|totoong|real|accurate)?\s*([a-zA-Z0-9\s\-\.\'\u00f1\u00d1]{2,70})",
        prompt,
        flags=re.IGNORECASE,
    )
    if m:
        cand = m.group(1).strip()
        cand = re.sub(
            r"\b(and|at|tapos|please|pls|po|naman|sana|dito|ngayon|nga|lang|ba|ha|yung|accurate|tama|real)\b.*$",
            "",
            cand,
            flags=re.IGNORECASE,
        ).strip(" ?!.,;:-")
        if len(cand) >= 2:
            return cand

    # 2. Strip request verbs & filler words cleanly
    cleaned = re.sub(
        r"\b(pwede\s+ba|pwede\s+mo\s+ba|bigyan\s+mo\s+ako\s+ng|bigyan\s+mo\s+ko\s+ng|pahingi\s+ng|pahingi|hingi\s+ng|hingi|bigyan|magbigay|pakita\s+mo|pakita\s+ng|pakita|show\s+me\s+a|show\s+me|give\s+me\s+a|give\s+me|generate\s+a|generate|create\s+a|provide\s+a|send\s+a|send\s+me|magpatugtog|patugtog\s+ka\s+ng|patugtog\s+ng|patugtog|play\s+list|playlist|play|listen\s+to|watch|download|pdf|videos?|vedio|music|musik|songs?|kantang|kanta|tugtog|audio|mp3|pictures?|pics?|photos?|images?|larawan|litrato|itsura|screenshot|uso\s+ngayon|ngayon|akong|ako|mo|ko|yung|ung|mga|isang|na|sa|ng|ni|by|of|the|a|an|please|pls|po|naman|dito|nga|lang|totoong|real|accurate)\b",
        " ",
        prompt,
        flags=re.IGNORECASE,
    )
    cleaned = re.sub(r"[^\w\s\-\']", " ", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" -")
    return cleaned if len(cleaned) >= 2 else default_val

def _translate_subject_for_search(raw_subject: str) -> str:
    sub_low = re.sub(r"\s+", " ", raw_subject.lower().strip())
    if sub_low in _TAGALOG_EXACT_NOUN_MAP:
        return _TAGALOG_EXACT_NOUN_MAP[sub_low]
    # Check multi-word phrase matches inside subject
    for tg, en in sorted(_TAGALOG_EXACT_NOUN_MAP.items(), key=lambda x: -len(x[0])):
        if " " in tg and tg in sub_low:
            return en
    words = sub_low.split()
    mapped = [_TAGALOG_EXACT_NOUN_MAP.get(w, w) for w in words]
    return " ".join(mapped).strip()

def _is_clean_photo_url(url: str, allow_diagram: bool = False) -> bool:
    if not url or not url.startswith("http"):
        return False
    low = url.lower()
    if any(bad in low for bad in _NON_PHOTO_URL_HINTS):
        return False
    if not allow_diagram and any(w in low for w in ("diagram", "schema", "chart", "logo", "icon", "wordmark", "signature")):
        return False
    return True

async def _search_accurate_picture(prompt: str, context: Dict[str, Any], pc_details: Dict[str, str]) -> str:
    ql = prompt.lower()
    role = _norm_role(context.get("role"), context.get("path"))
    path = str(context.get("path") or "/").strip()
    page_title = str(context.get("pageTitle") or "LabTrack Portal").replace("|", "-")
    ws_code = pc_details.get("workstationCode", "GUEST")
    lab_name = pc_details.get("laboratoryName", "Portal")

    # TIER 1: Explicit QR Code Picture Request (binds to requested PC/Lab if mentioned!)
    if re.search(r"\bqr\b|\bqr\s*code\b", ql):
        pc_m = re.search(r"\b(WS-\d+|PC-\d+)\b", prompt, flags=re.IGNORECASE)
        lab_m = re.search(r"\b(ComLab\s*[1-3])\b", prompt, flags=re.IGNORECASE)
        q_pc = pc_m.group(1).upper() if pc_m else (ws_code if re.match(r"^(WS|PC)-\d+", ws_code, re.I) else "WS-01")
        q_lab = lab_m.group(1).title() if lab_m else "ComLab 1"
        qr_target = f"http://localhost:3000/student?lab={quote(q_lab)}&pc={quote(q_pc)}"
        qr_url = f"https://api.qrserver.com/v1/create-qr-code/?size=360x360&data={quote(qr_target)}"
        return f"\n\n![JRMSU LabTrack QR Code - {q_lab} {q_pc}]({qr_url})"

    # TIER 2: Live UI/UX / System Page Screenshot Request
    if _is_system_page_image_request(prompt):
        return f"\n\n[SYSTEM_PAGE_PIC:{path}|{page_title}|{role}|{ws_code}|{lab_name}]"

    # TIER 3: Real Local JRMSU & LabTrack Official Assets
    if any(k in ql for k in ("jrmsu", "dapitan campus", "main campus", "gate 2", "jose rizal memorial state")):
        return "\n\n![JRMSU Dapitan Main Campus](/assets/images/jrmsu.jpg)"
    if any(k in ql for k in ("john sven", "sven morales", "developer ng labtrack", "programmer ng labtrack", "sven")):
        return "\n\n![John Sven Morales - LabTrack Lead Developer](/assets/images/sven.jpg)"
    if "labtrack background" in ql or "sami" in ql:
        return "\n\n![JRMSU LabTrack Campus Visual](/assets/images/sami.jpg)"

    # TIER 4: Exact Subject Extraction & Bilingual Normalization
    raw_subject = _extract_subject(prompt, "Desktop computer")
    search_subject = _translate_subject_for_search(raw_subject)
    allow_diagram = any(w in ql for w in ("diagram", "chart", "map", "mapa", "logo", "topology", "architecture"))
    wants_creative_scene = len(search_subject.split()) >= 5 or any(
        w in ql for w in ("cyberpunk", "anime", "cartoon", "3d render", "fantasy", "futuristic", "holding", "wearing", "nag-", "drawing")
    )

    client = _get_http_client()
    wiki_headers = {"User-Agent": "JRMSULabTrackAI/10.0 (https://jrmsu.edu.ph; labtrack@jrmsu.edu.ph)"}

    if not wants_creative_scene:
        # TIER 5A: Exact Wikipedia REST Summary Lookup (fastest & highest accuracy for exact nouns!)
        try:
            exact_slug = quote(search_subject.replace(" ", "_"))
            sum_resp = await client.get(
                f"https://en.wikipedia.org/api/rest_v1/page/summary/{exact_slug}",
                headers=wiki_headers,
                timeout=3.5,
            )
            if sum_resp.status_code == 200:
                sdata = sum_resp.json()
                if sdata.get("type") != "disambiguation":
                    title = sdata.get("title") or raw_subject.title()
                    img_src = (sdata.get("thumbnail") or {}).get("source") or (sdata.get("originalimage") or {}).get("source")
                    if img_src and _is_clean_photo_url(img_src, allow_diagram=allow_diagram):
                        # Upscale Wikipedia thumb width cleanly if possible
                        img_src = re.sub(r"/\d+px-", "/800px-", img_src)
                        return f"\n\n![{raw_subject.title()} ({title})]({img_src})"
        except Exception:
            pass

        # TIER 5B: Strict Multi-Token Scored Wikipedia Search (fixes single-word false matches!)
        try:
            w_search = await client.get(
                f"https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch={quote(search_subject)}&gsrlimit=6&prop=pageimages|description&piprop=original|thumbnail&pithumbsize=800&format=json",
                headers=wiki_headers,
                timeout=4.0,
            )
            if w_search.status_code == 200:
                pages = (w_search.json().get("query") or {}).get("pages") or {}
                sub_tokens = [t for t in re.findall(r"[a-z0-9]+", search_subject.lower()) if len(t) >= 2 and t not in ("of", "the", "in", "on", "for", "and")]
                best_score = -1
                best_match: Optional[Tuple[str, str]] = None

                for pinfo in pages.values():
                    title = str(pinfo.get("title") or "")
                    desc = str(pinfo.get("description") or "")
                    title_low = title.lower()
                    combined_low = f"{title_low} {desc.lower()}"

                    # Skip disambiguation, songs, albums, films unless requested
                    if "disambiguation" in combined_low:
                        continue
                    if not any(w in ql for w in ("song", "album", "movie", "film", "band", "kanta", "pelikula")):
                        if any(bad in combined_low for bad in ("(song)", "(album)", "(film)", "studio album", "single by", "television series")):
                            continue

                    img_src = (pinfo.get("thumbnail") or {}).get("source") or (pinfo.get("original") or {}).get("source")
                    if not img_src or not _is_clean_photo_url(img_src, allow_diagram=allow_diagram):
                        continue

                    if not sub_tokens:
                        continue
                    # ALL core tokens must appear in title or title+description
                    title_hits = sum(1 for tok in sub_tokens if tok in title_low)
                    comb_hits = sum(1 for tok in sub_tokens if tok in combined_low)
                    if comb_hits < len(sub_tokens):
                        continue

                    score = title_hits * 10 + comb_hits * 3
                    if title_low == search_subject.lower():
                        score += 25
                    elif title_low.startswith(search_subject.lower()):
                        score += 12
                    score -= abs(len(title) - len(search_subject)) * 0.1

                    if score > best_score:
                        best_score = score
                        best_match = (title, img_src)

                if best_match:
                    title, img_src = best_match
                    return f"\n\n![{raw_subject.title()} ({title})]({img_src})"
        except Exception:
            pass

        # TIER 6: Wikimedia Commons Direct Real-Photo Search (JPEG/PNG only)
        try:
            c_resp = await client.get(
                f"https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch={quote(search_subject)}&gsrlimit=6&prop=imageinfo&iiprop=url|mime&iiurlwidth=800&format=json",
                headers=wiki_headers,
                timeout=4.0,
            )
            if c_resp.status_code == 200:
                cpages = (c_resp.json().get("query") or {}).get("pages") or {}
                sub_tokens = [t for t in re.findall(r"[a-z0-9]+", search_subject.lower()) if len(t) >= 3]
                for pinfo in cpages.values():
                    ctitle = str(pinfo.get("title") or "").lower()
                    iinfo = (pinfo.get("imageinfo") or [{}])[0]
                    mime = str(iinfo.get("mime") or "").lower()
                    url = str(iinfo.get("thumburl") or iinfo.get("url") or "")
                    if mime not in ("image/jpeg", "image/png", "image/webp"):
                        continue
                    if not _is_clean_photo_url(url, allow_diagram=allow_diagram):
                        continue
                    if sub_tokens and all(tok in ctitle for tok in sub_tokens[:2]):
                        return f"\n\n![{raw_subject.title()}]({url})"
        except Exception:
            pass

    # TIER 7: High-Precision Flux HD AI Photo Generation (for custom scenes or when no encyclopedia photo fits)
    seed = abs(hash(search_subject.lower())) % 89999 + 1000
    flux_prompt = quote(f"clear realistic photograph of {search_subject}, natural lighting, crisp detail, centered subject")
    ai_url = f"https://image.pollinations.ai/prompt/{flux_prompt}?width=800&height=480&model=flux&nologo=true&seed={seed}"
    return f"\n\n![{raw_subject.title()}]({ai_url})"

# ============================================================================
# 5. MUSIC, TIKTOK DUGSS/BUDOTS & VIDEO ENGINE
# ============================================================================
async def _fetch_tracks_for_term(term: str, limit: int = 3) -> List[Dict[str, str]]:
    client = _get_http_client()
    tracks: List[Dict[str, str]] = []
    try:
        resp = await client.get(
            f"https://itunes.apple.com/search?term={quote(term)}&country=PH&media=music&entity=song&limit={limit + 2}",
            timeout=4.5
        )
        if resp.status_code == 200:
            for item in (json.loads(resp.text).get("results") or []):
                preview = (item.get("previewUrl") or "").strip()
                if not preview.startswith("http"): continue
                tracks.append({
                    "title": (item.get("trackName") or "Track").replace("|", "-").replace("[", "(").replace("]", ")"),
                    "artist": (item.get("artistName") or "Artist").replace("|", "-").replace("[", "(").replace("]", ")"),
                    "preview": preview,
                    "art": (item.get("artworkUrl100") or "").replace("100x100bb", "300x300bb"),
                })
                if len(tracks) >= limit: return tracks
    except Exception:
        pass

    try:
        dz_resp = await client.get(f"https://api.deezer.com/search?q={quote(term)}&limit={limit + 2}", timeout=4.5)
        if dz_resp.status_code == 200:
            for item in (dz_resp.json().get("data") or []):
                preview = (item.get("preview") or "").strip()
                if not preview.startswith("http"): continue
                tracks.append({
                    "title": (item.get("title") or "Track").replace("|", "-"),
                    "artist": (item.get("artist", {}).get("name") or "Artist").replace("|", "-"),
                    "preview": preview,
                    "art": (item.get("album", {}).get("cover_medium") or "/assets/images/jrmsu.jpg").strip(),
                })
                if len(tracks) >= limit: return tracks
    except Exception:
        pass
    return tracks

async def _search_music_tracks(prompt: str) -> Tuple[str, str]:
    ql = prompt.lower()
    wants_playlist = any(k in ql for k in ("playlist", "play lest", "play list", "mga kanta", "compilation", "lahat", "top songs", "chart", "charts"))
    wants_dugss_tiktok = any(k in ql for k in ("dugs", "dugss", "dugdug", "budots", "disco", "club", "bass", "remix", "phonk", "hataw", "sayaw"))
    wants_trending = any(k in ql for k in ("uso", "trend", "trending", "sikat", "viral", "tiktok", "ngayon", "nagyu", "ngayun", "top", "hit", "hits"))

    user_subject = _extract_subject(prompt, "")
    specific_cleaned = re.sub(
        r"\b(uso|trend|trending|tiktok|dugs|dugss|dugdug|budots|playlist|play|lest|list|viral|sikat|opm|top|hits|hit|remix)\b",
        " ", user_subject, flags=re.IGNORECASE
    )
    specific_cleaned = re.sub(r"\s+", " ", specific_cleaned).strip()

    collected: List[Dict[str, str]] = []
    playlist_label = ""

    if wants_dugss_tiktok and len(specific_cleaned) < 3:
        playlist_label = "TikTok Viral Dugss / Budots / Bass Remix Playlist"
        dugss_queries = ["DJ Love Budots", "Budots TikTok Remix", "Brazilian Phonk TikTok", "Alan Walker All Falls Down", "BINI Pantropiko"]
        results = await asyncio.gather(*[_fetch_tracks_for_term(q, limit=1) for q in dugss_queries], return_exceptions=True)
        for r in results:
            if isinstance(r, list) and r: collected.extend(r)
        collected.append({
            "title": "TikTok Dugss Club Bass Boost (Live Beat)",
            "artist": "LabTrack Dugss Bass Engine",
            "preview": "synth://dugss-bass",
            "art": "/assets/images/jrmsu.jpg",
        })
    elif (wants_trending or wants_playlist) and len(specific_cleaned) < 3:
        playlist_label = "Top Trending TikTok & OPM Hits Playlist"
        trending_queries = ["Dionela Marilag", "Cup of Joe Multo", "TJ Monterde Palagi", "BINI Salamin Salamin", "Maki Dilaw", "Hev Abi Alam Mo Ba Girl"]
        selected_q = trending_queries[:5] if wants_playlist else random.sample(trending_queries, 4)
        results = await asyncio.gather(*[_fetch_tracks_for_term(q, limit=1) for q in selected_q], return_exceptions=True)
        for r in results:
            if isinstance(r, list) and r: collected.extend(r)
    else:
        search_q = specific_cleaned if len(specific_cleaned) >= 2 else (user_subject or "OPM Trending Hits")
        playlist_label = f"'{search_q.title()}'"
        collected = await _fetch_tracks_for_term(search_q, limit=5 if wants_playlist else 3)

    unique_tracks: List[Dict[str, str]] = []
    seen = set()
    for t in collected:
        k = f"{t['title'].lower()}_{t['artist'].lower()}"
        if k not in seen:
            seen.add(k)
            unique_tracks.append(t)

    if not unique_tracks:
        unique_tracks.append({
            "title": f"{(specific_cleaned or 'TikTok Dugss Remix').title()}",
            "artist": "LabTrack Studio Synth",
            "preview": "synth://dugss-bass" if wants_dugss_tiktok else "synth://lofi-beats",
            "art": "/assets/images/jrmsu.jpg",
        })

    cards = [f"[AUDIO:{t['title']}|{t['artist']}|{t['preview']}|{t['art']}]" for t in unique_tracks[:6]]
    names = [f"**{t['title']}** (*{t['artist']}*)" for t in unique_tracks[:6]]
    yt_query = specific_cleaned or ("TikTok Dugss Budots Remix PH" if wants_dugss_tiktok else "Trending OPM TikTok Playlist Philippines")
    return (f"**{playlist_label}**: " + ", ".join(names), "\n\n" + "\n".join(cards) + f"\n[YOUTUBE:{yt_query}|Open '{yt_query}' Full Playlist on YouTube]")

async def _search_video_clips(prompt: str) -> str:
    query = _extract_subject(prompt, "BINI Pantropiko")
    client = _get_http_client()
    try:
        resp = await client.get(f"https://itunes.apple.com/search?term={quote(query)}&country=PH&entity=musicVideo&limit=2", timeout=4.5)
        if resp.status_code == 200:
            results = json.loads(resp.text).get("results") or []
            if results:
                v = results[0]
                title = f"{v.get('trackName', query.title())} - {v.get('artistName', 'Official Video')}".replace("|", "-")
                v_url = (v.get("previewUrl") or "").strip()
                art = (v.get("artworkUrl100") or "").replace("100x100bb", "600x400bb")
                if v_url.startswith("http"):
                    return f"\n\n[VIDEO:{title}|{v_url}|{art}]\n[YOUTUBE:{query}|Watch Full Video '{query}' on YouTube]"
    except Exception:
        pass
    sample_mp4 = "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4"
    return f"\n\n[VIDEO:{query.title()} (Video Stream)|{sample_mp4}|/assets/images/jrmsu.jpg]\n[YOUTUBE:{query}|Watch '{query}' on YouTube]"

# ============================================================================
# 6. BUILT-IN GENERAL & HUMAN CONVERSATIONAL KNOWLEDGE (LOVE, LIFE, CODE, ETC.)
# ============================================================================
def _try_answer_general_human_or_coding_topic(prompt: str) -> Optional[str]:
    ql = prompt.lower().strip()

    # 1. Love, Relationships & Psychology (e.g., "paano ma inlove ang lalaki", "paano malalaman kung crush ka", "love advice")
    if any(k in ql for k in ("inlove", "in love", "ma-inlove", "mainlove", "mahulog ang loob", "paano magmahal", "crush", "ligaw", "relasyon", "boyfriend", "girlfriend", "pag-ibig")):
        if "lalaki" in ql or "guy" in ql or "man" in ql or "boys" in ql:
            return (
                "**Paano Nga Ba Na-i-inlove ang Isang Lalaki? (Psychological & Real-Life Insights):**\n\n"
                "1. **Kapag Nakakaramdam Siya ng Peace of Mind at Appreciation**:\n"
                "   • Madalas mahulog ang loob ng lalaki sa taong nagbibigay sa kanya ng kapanatagan—yung tipong naa-appreciate ang maliliit niyang efforts at hindi siya hinuhusgahan.\n"
                "2. **Authentic Connection at Masayang Kasama (Vibe & Humor)**:\n"
                "   • Nagsisimula sa pisikal na atraksyon, pero tumatagal at lumalalim kapag komportable siyang magpakatotoo, tumawa, at magkwento ng mga pangarap niya sa iyo.\n"
                "3. **Respect at Support sa Kanyang Goals**:\n"
                "   • Malaking bagay sa lalaki kapag nararamdaman niyang naniniwala ka sa kakayahan niya at sinusuportahan mo siya sa pag-aaral o career.\n"
                "4. **Consistency at Care**:\n"
                "   • Yung simpleng pagtatanong kung nakauwi na siya, kumain na ba, o pakikinig kapag pagod siya ay tumatatak nang malalim sa puso ng lalaki.\n\n"
                "💡 **Signs na Inlove na ang Lalaki sa Iyo**: Naglalaan siya ng oras kahit busy, tinatandaan niya ang maliliit na detalye tungkol sa iyo, proud siyang ipakilala ka sa iba, at gumagawa siya ng paraan para maprotektahan at mapasaya ka."
            )
        return (
            "**Tungkol sa Pag-ibig at Relasyon:**\n\n"
            "Ang tunay na pag-ibig o pagkahulog ng loob ay nabubuo sa tatlong pangunahing bagay:\n"
            "1. **Emotional Safety & Trust**: Yung pakiramdam na ligtas kang magpakatotoo nang walang takot na mahusgahan.\n"
            "2. **Consistency & Effort**: Hindi lang sa salita kundi sa araw-araw na pagpapakita ng malasakit, oras, at respeto.\n"
            "3. **Shared Values & Growth**: Sabay kayong nagpapalago sa isa't isa sa pag-aaral, pangarap, at buhay."
        )

    return None

async def _search_web_and_trends(query: str) -> str:
    ql = query.lower().strip()
    if any(k in ql for k in ("log in", "login", "register", "regster", "sign in", "signup", "labtrack", "labtarck", "password", "tama ba", "tama bah", "paano mag", "inlove", "in love", "mainlove")):
        return ""

    is_trend = any(k in ql for k in ("uso", "trending", "trend", "trends", "balita", "news", "latest", "sikat", "bago ngayon", "top hits", "viral"))
    cleaned = re.sub(
        r"\b(ano ang|ano yung|sino si|sino ang|saan ang|kailan|what is|who is|where is|when was|tell me about|explain|define|meaning of|kahulugan ng|ang|mga|sa|ng|the|a|an|of|in|please|po)\b",
        " ", query, flags=re.IGNORECASE
    )
    cleaned = re.sub(r"[^\w\s\-]", " ", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    if len(cleaned) < 2 and not is_trend:
        return ""

    search_term = "Philippines viral TikTok music tech trends" if (is_trend and len(cleaned) < 4) else cleaned
    client = _get_http_client()
    snippets: List[str] = []

    try:
        if is_trend:
            rss_url = f"https://news.google.com/rss/search?q={quote(search_term)}&hl=en-PH&gl=PH&ceid=PH:en"
            r_resp = await client.get(rss_url, timeout=3.8)
            if r_resp.status_code == 200:
                root = ET.fromstring(r_resp.text)
                headlines = [f"• {item.find('title').text.strip()}" for item in root.findall(".//item")[:4] if item.find("title") is not None and item.find("title").text]
                if headlines:
                    snippets.append("**Live Trending Updates (PH & Global):**\n" + "\n".join(headlines))

        w_url = f"https://en.wikipedia.org/w/api.php?action=query&prop=extracts&exintro=1&explaintext=1&exchars=520&generator=search&gsrsearch={quote(search_term)}&gsrlimit=1&format=json"
        ddg_url = f"https://api.duckduckgo.com/?q={quote(search_term)}&format=json&no_html=1&skip_disambig=1"
        res_list = await asyncio.gather(client.get(w_url, timeout=3.8), client.get(ddg_url, timeout=3.5), return_exceptions=True)

        if not isinstance(res_list[0], Exception) and res_list[0].status_code == 200:
            pages = res_list[0].json().get("query", {}).get("pages", {})
            for _, pdata in pages.items():
                extract = (pdata.get("extract") or "").strip()
                if extract:
                    snippets.append(f"**{pdata.get('title', '')}**: {extract}")

        if not isinstance(res_list[1], Exception) and res_list[1].status_code == 200:
            abstract = (res_list[1].json().get("AbstractText") or "").strip()
            if abstract and not any(abstract[:50] in s for s in snippets):
                snippets.append(abstract)
    except Exception:
        pass
    return "\n\n".join(snippets[:2])

def _sanitize_branding(text: str) -> str:
    if not text: return text
    cleaned = re.sub(
        r"\b(Google\s+Gemini|Gemini\s*2\.5\s*Pro|Gemini\s*2\.5\s*Flash|Gemini\s*AI|Gemini|ChatGPT|OpenAI|Pollinations)\b",
        "LabTrack AI Assistant", text, flags=re.IGNORECASE
    )
    return re.sub(r"(LabTrack AI Assistant\s*)+", "LabTrack AI Assistant ", cleaned).strip()

async def _query_live_db_breakdowns(role: str) -> Dict[str, Any]:
    """Runs fast, read-only live PostgreSQL breakdowns so AI always reports exact real counts & items."""
    out: Dict[str, Any] = {}
    try:
        ws_tbl = await _resolve_table("Workstations") or await _resolve_table("Workstation")
        if ws_tbl:
            rows = await _run(f'SELECT "Status", COUNT(*) AS cnt FROM {ws_tbl} GROUP BY "Status"')
            out["ws_status_counts"] = {str(r.get("Status") or "Unknown"): int(r.get("cnt") or 0) for r in rows}

        if role in ("ADMIN", "INSTRUCTOR"):
            pr_tbl = await _resolve_table("ProblemReports") or await _resolve_table("ProblemReport")
            if pr_tbl:
                rows = await _run(f'SELECT "Status", COUNT(*) AS cnt FROM {pr_tbl} GROUP BY "Status"')
                out["report_status_counts"] = {str(r.get("Status") or "Unknown"): int(r.get("cnt") or 0) for r in rows}

            res_tbl = await _resolve_table("Reservations") or await _resolve_table("Reservation")
            if res_tbl:
                rows = await _run(f'SELECT "Status", COUNT(*) AS cnt FROM {res_tbl} GROUP BY "Status"')
                out["reservation_status_counts"] = {str(r.get("Status") or "Unknown"): int(r.get("cnt") or 0) for r in rows}
    except Exception:
        pass
    return out


async def _build_accurate_system_facts(
    role: str,
    campus: str,
    db_state: Dict[str, Any],
    context: Dict[str, Any],
    prompt: str,
    force_full: bool = False,
) -> str:
    ql = prompt.lower()
    ql_without_brand = re.sub(r"\b(labtrack|jrmsu|lab\s*track)\b", "", ql)
    tbls = db_state.get("tables", {})
    samples = db_state.get("samples", {})
    roles_map = db_state.get("roles", {})
    fins = db_state.get("financial_totals", {})
    snap = context.get("liveSnapshot") if isinstance(context.get("liveSnapshot"), dict) else {}

    db_live = await _query_live_db_breakdowns(role)

    total_labs = tbls.get("Laboratories", 0) or tbls.get("Laboratory", 0) or 3
    total_ws = tbls.get("Workstations", 0) or tbls.get("Workstation", 0)
    total_assets = tbls.get("Assets", 0) or tbls.get("Asset", 0)
    total_reports = tbls.get("ProblemReports", 0) or tbls.get("ProblemReport", 0)
    total_repairs = tbls.get("RepairTickets", 0) or tbls.get("RepairTicket", 0)
    total_sessions = tbls.get("PcUsageLogs", 0) or tbls.get("PcUsageLog", 0)
    total_reservations = tbls.get("Reservations", 0) or tbls.get("Reservation", 0)
    total_audit = tbls.get("AuditLogs", 0) or tbls.get("AuditLog", 0)
    total_users = tbls.get("Users", 0) or sum(roles_map.values())
    total_fin = sum(fins.values())

    admin_cnt = sum(v for k, v in roles_map.items() if k in ("ADMIN", "TECHNICIAN", "SUPERADMIN", "ADMIN_TECHNICIAN"))
    inst_cnt = roles_map.get("INSTRUCTOR", 0)
    stud_cnt = roles_map.get("STUDENT", 0)

    ws_snap = snap.get("workstations") if isinstance(snap.get("workstations"), dict) else None
    res_snap = snap.get("reservations") if isinstance(snap.get("reservations"), dict) else None
    maint_snap = snap.get("maintenanceTasks") if isinstance(snap.get("maintenanceTasks"), dict) else None
    qr_snap = snap.get("qrSessions") if isinstance(snap.get("qrSessions"), dict) else None
    fin_snap = snap.get("financials") if isinstance(snap.get("financials"), dict) else None

    lab_names = _summarize_sample_rows(samples.get("Laboratories", [])) or "ComLab 1, ComLab 2, ComLab 3"
    ws_names = _summarize_sample_rows(samples.get("Workstation", []) or samples.get("Workstations", []))

    wants_ws = force_full or any(k in ql_without_brand for k in (
        "lab", "labs", "laboratory", "laboratories", "comlab", "room", "workstation", "workstations",
        "pc", "pcs", "available", "bakante", "status", "overview", "summary", "ilan", "online", "operational", "offline"
    ))
    wants_users = force_full or any(k in ql_without_brand for k in (
        "user", "users", "account", "student", "instructor", "admin", "technician", "role", "sino", "ilan", "active"
    ))
    wants_issues = force_full or any(k in ql_without_brand for k in (
        "problem", "report", "reports", "issue", "ticket", "repair", "maintenance", "sira", "asset", "assets", "preventive"
    ))
    wants_bookings = force_full or any(k in ql_without_brand for k in (
        "session", "sessions", "active", "reservation", "reservations", "schedule", "booking", "usage", "qr", "attendance"
    ))
    wants_fin = force_full or any(k in ql_without_brand for k in (
        "audit", "log", "financial", "budget", "cost", "expense", "gastos", "pondo", "pera", "summary"
    ))

    facts: List[str] = []

    if wants_ws:
        if role == "GUEST":
            facts.append(f"• Ang JRMSU LabTrack ({campus}) ay may **{total_labs} Computer Laboratories** (ComLab 1, ComLab 2, ComLab 3) at **{ws_snap.get('total') if ws_snap else total_ws} Workstations**.")
        elif ws_snap:
            by_lab_parts = []
            for lname, linfo in (ws_snap.get("byLab") or {}).items():
                by_lab_parts.append(
                    f"{lname}: {linfo.get('available', 0)} Available, {linfo.get('inUse', 0)} In Use, {linfo.get('maintenance', 0)} Maint ({linfo.get('total', 0)} total)"
                )
            facts.append(
                f"• **Live Workstations ({ws_snap.get('total', 0)} Total)**: "
                f"**{ws_snap.get('available', 0)} Available**, **{ws_snap.get('inUse', 0)} In Use**, "
                f"**{ws_snap.get('maintenance', 0)} Under Maintenance**, **{ws_snap.get('offline', 0)} Offline**"
            )
            if by_lab_parts:
                facts.append(f"• **Per-Lab Breakdown**: {' | '.join(by_lab_parts)}")
            if ws_snap.get("maintenanceList"):
                facts.append(f"• **Units Under Maintenance / Offline**: {', '.join(ws_snap['maintenanceList'])}")
        else:
            st_breakdown = ", ".join(f"{k}: {v}" for k, v in (db_live.get("ws_status_counts") or {}).items())
            facts.append(f"• **Laboratories ({total_labs})**: {lab_names}")
            facts.append(f"• **Workstations ({total_ws})**: {st_breakdown or ws_names or 'Synced in PostgreSQL'}")

    if role == "ADMIN" and wants_users:
        facts.append(f"• **Registered Users ({total_users})**: {admin_cnt} Admin/Technicians, {inst_cnt} Instructors, {stud_cnt} Students")

    if role in ("ADMIN", "INSTRUCTOR") and wants_issues:
        rep_st = ", ".join(f"{k}: {v}" for k, v in (db_live.get("report_status_counts") or {}).items())
        facts.append(
            f"• **Service Desk & Assets**: {total_reports} Problem Reports"
            + (f" ({rep_st})" if rep_st else "")
            + f", {total_repairs} Repair Tickets, {total_assets} Hardware Assets"
        )
        if maint_snap and maint_snap.get("activeCount", 0) > 0:
            active_m = "; ".join(
                f"{m.get('title')} ({m.get('lab')} {m.get('pcRange')}, {m.get('date')})"
                for m in (maint_snap.get("active") or [])[:4]
            )
            facts.append(f"• **Active Preventive Maintenance ({maint_snap['activeCount']})**: {active_m}")

    if role != "GUEST" and wants_bookings:
        if qr_snap:
            active_u_str = ", ".join(
                f"{u.get('student')} @ {u.get('pc')} ({u.get('lab')})"
                for u in (qr_snap.get("activeUsers") or [])[:6]
            )
            facts.append(
                f"• **Live QR Student Sessions**: {qr_snap.get('activeCount', 0)} active right now ({qr_snap.get('totalLogs', 0)} total logs)"
                + (f" — {active_u_str}" if active_u_str else "")
            )
        else:
            facts.append(f"• **PC Usage Sessions (PostgreSQL)**: {total_sessions} logged sessions")

        if role in ("ADMIN", "INSTRUCTOR"):
            if res_snap:
                recent_r = "; ".join(
                    f"{r.get('title')} ({r.get('lab')}, {r.get('date')} {r.get('time')}, {r.get('status')})"
                    for r in (res_snap.get("recent") or [])[:4]
                )
                facts.append(
                    f"• **Lab Reservations ({res_snap.get('total', 0)} Total)**: "
                    f"{res_snap.get('pending', 0)} Pending, {res_snap.get('approved', 0)} Approved, {res_snap.get('inProgress', 0)} In Progress"
                    + (f" — {recent_r}" if recent_r else "")
                )
            else:
                res_st = ", ".join(f"{k}: {v}" for k, v in (db_live.get("reservation_status_counts") or {}).items())
                facts.append(f"• **Lab Reservations**: {total_reservations} total" + (f" ({res_st})" if res_st else ""))

    if role == "ADMIN" and wants_fin:
        if fin_snap:
            facts.append(
                f"• **Financial Ledger**: Fund Pool ₱{float(fin_snap.get('allocatedBudget', 150000)):,.2f} | "
                f"Spent ₱{float(fin_snap.get('recordedExpenses', 0)):,.2f} | "
                f"Remaining ₱{float(fin_snap.get('remainingBudget', 0)):,.2f}"
            )
        else:
            facts.append(f"• **Financials & Audit**: {total_audit} Audit Log entries, ₱{total_fin:,.2f} recorded expenses")

    return "\n".join(facts)


def _is_direct_labtrack_data_query(prompt: str) -> bool:
    ql = prompt.lower()
    system_terms = (
        "comlab", "workstation", "workstations", "labtrack", "jrmsu", "reservation", "reservations",
        "maintenance", "problem report", "repair ticket", "audit log", "budget", "financial",
        "active session", "active student", "active user", "ilan ang pc", "aling pc", "bakante",
        "status ng lab", "status ng pc", "system status", "full status", "overview"
    )
    return any(t in ql for t in system_terms)


def _get_page_scoped_knowledge(path: str, prompt: str) -> str:
    """Strictly filters LabTrack knowledge sent to LLM so auth/portal pages NEVER leak other roles' instructions."""
    p = (path or "/").lower().strip()
    ql = prompt.lower()
    asks_global = any(w in ql for w in ("all roles", "lahat ng role", "buong flow", "system flow", "flow ng system"))

    if not asks_global:
        if "/admin" in p and not any(w in ql for w in ("student", "estudyante", "instructor", "faculty", "teacher")):
            return (
                "STRICT CURRENT PAGE SCOPE: ADMIN ONLY (JRMSU LabTrack, Dapitan Main Campus).\n"
                "- Admin Registration (`/register/admin`): Verify official Admin ID -> Full Name, Official Email, Password (min 8 chars), 6-Digit Security PIN.\n"
                "- Admin Login (`/login/admin`): Step 1: Admin ID or Email + Password -> Step 2: 6-Digit Security PIN -> Unlocks `/admin` Command Portal (stays logged in until manual Logout).\n"
                "- Admin Password Recovery (`/forgot-password/admin`): Registered Admin Gmail -> 6-digit OTP (10 mins) -> Reset Password.\n"
                "- Admin Portal (`/admin`): Executive Overview HUD, ComLab 1-3 Workstations, QR Management, Service Desk, Preventive Maintenance & Reservation Approvals, Financial Ledger, User Access, Audit Logs.\n"
                "DO NOT mention Student or Instructor login/registration steps."
            )
        if "/instructor" in p and not any(w in ql for w in ("student", "estudyante", "admin", "technician")):
            return (
                "STRICT CURRENT PAGE SCOPE: INSTRUCTOR ONLY (JRMSU LabTrack, Dapitan Main Campus).\n"
                "- Instructor Registration (`/register/instructor`): Verify official Faculty ID -> Full Name, Official Email, Password (min 8 chars), 6-Digit Security PIN.\n"
                "- Instructor Login (`/login/instructor`): Step 1: Faculty ID or Email + Password -> Step 2: 6-Digit Security PIN -> Unlocks `/instructor` Faculty Portal (stays logged in until manual Logout).\n"
                "- Instructor Password Recovery (`/forgot-password/instructor`): Registered Faculty Gmail -> 6-digit OTP (10 mins) -> Reset Password.\n"
                "- Instructor Portal (`/instructor`): Overview, Lab Availability (ComLab 1-3), Dual Room Reservations, Student Sessions Monitor, Problem Reporting, Notifications.\n"
                "DO NOT mention Admin or Student login/registration steps."
            )
        if "/student" in p and not any(w in ql for w in ("admin", "technician", "instructor", "faculty", "teacher")):
            return (
                "STRICT CURRENT PAGE SCOPE: STUDENT ONLY (JRMSU LabTrack, Dapitan Main Campus).\n"
                "- Student Check-In (`/student`): Scan Workstation QR Code on the PC monitor -> enter Student ID Number & Full Name -> Start Session (no password required).\n"
                "- Active Session Guard: Live heartbeat + 59-second away/inactivity warning before auto-releasing abandoned PCs; students can submit Hardware/Software/Network Problem Reports.\n"
                "DO NOT mention Admin or Instructor login/registration steps."
            )

    return LABTRACK_SYSTEM_FLOW_KNOWLEDGE


def _get_page_suggestions(role: str, path: str, is_tl: bool = False) -> List[str]:
    p = (path or "/").lower().strip()
    if p.startswith("/login/admin"):
        return ["Paano mag-log in sa Admin Portal?", "Nakalimutan ko ang Admin password ko", "Paano mag-register ng Admin account?"] if is_tl else ["How do I sign in to the Admin Portal?", "I forgot my Admin password", "How do I register an Admin account?"]
    if p.startswith("/register/admin"):
        return ["Paano mag-register bilang Admin?", "Paano ma-verify ang Admin ID?", "Paano mag-log in pagkatapos mag-register?"] if is_tl else ["How do I register as an Admin?", "How do I verify my Admin ID?", "How do I sign in after registering?"]
    if p.startswith("/forgot-password/admin"):
        return ["Paano mag-reset ng Admin password?", "Gaano katagal valid ang 6-digit code?", "Paano mag-log in sa Admin Portal?"] if is_tl else ["How do I reset my Admin password?", "How long is the 6-digit code valid?", "How do I sign in to the Admin Portal?"]
    if p.startswith("/login/instructor"):
        return ["Paano mag-log in sa Instructor Portal?", "Nakalimutan ko ang Instructor password ko", "Paano mag-register ng Instructor account?"] if is_tl else ["How do I sign in to the Instructor Portal?", "I forgot my Instructor password", "How do I register an Instructor account?"]
    if p.startswith("/register/instructor"):
        return ["Paano mag-register bilang Instructor?", "Paano ma-verify ang Faculty ID?", "Paano mag-log in pagkatapos mag-register?"] if is_tl else ["How do I register as an Instructor?", "How do I verify my Faculty ID?", "How do I sign in after registering?"]
    if p.startswith("/forgot-password/instructor"):
        return ["Paano mag-reset ng Instructor password?", "Gaano katagal valid ang 6-digit code?", "Paano mag-log in sa Instructor Portal?"] if is_tl else ["How do I reset my Instructor password?", "How long is the 6-digit code valid?", "How do I sign in to the Instructor Portal?"]
    if is_tl:
        return _get_role_suggestions(role)
    if role == "GUEST":
        return ["How does JRMSU LabTrack work?", "How do I register and sign in?", "Show me a picture of JRMSU Dapitan campus"]
    if role == "STUDENT":
        return ["Which PC and page am I logged in to?", "Which PCs are available right now?", "Show me a picture of a motherboard"]
    if role == "INSTRUCTOR":
        return ["What is the live status of ComLab 1, 2, and 3?", "How many active student sessions and reservations?", "Show me a UI/UX screenshot of this page"]
    return ["Full system status of ComLab 1, 2, and 3", "Show budget, expenses, and open problem reports", "Show me a UI/UX screenshot of this page"]

# ============================================================================
# 7. MULTI-PROVIDER CLOUD LLM CASCADE (UNTRUNCATED CONTEXT + ANTI-HALLUCINATION)
# ============================================================================
async def _call_cloud_llm(api_key: str, system_instruction: str, history: List[Dict[str, Any]], prompt: str) -> Optional[str]:
    client = _get_http_client()

    # 1. Official Google Gemini API if AIza key is configured
    if api_key and api_key.startswith("AIza"):
        contents = []
        for h in history[-6:]:
            if h.get("q"):
                contents.append({"role": "user", "parts": [{"text": str(h["q"])[:600]}]})
            if h.get("a"):
                contents.append({"role": "model", "parts": [{"text": str(h["a"])[:800]}]})
        contents.append({"role": "user", "parts": [{"text": prompt}]})

        payload = {
            "systemInstruction": {"parts": [{"text": system_instruction[:7500]}]},
            "contents": contents,
            "generationConfig": {"temperature": 0.25, "maxOutputTokens": 1200},
        }
        for model_name in ("gemini-2.5-flash", "gemini-2.0-flash", "gemini-1.5-flash"):
            try:
                resp = await client.post(
                    f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={api_key}",
                    json=payload,
                    timeout=11.0,
                )
                if resp.status_code == 200:
                    cands = resp.json().get("candidates") or []
                    if cands:
                        txt = cands[0].get("content", {}).get("parts", [{}])[0].get("text", "")
                        if txt:
                            return _sanitize_branding(txt.strip())
            except Exception:
                pass

    # 2. Pollinations OpenAI-Compatible Chat Completions (FULL untruncated system prompt up to 5800 chars!)
    messages = [{"role": "system", "content": system_instruction[:5800]}]
    for h in history[-5:]:
        if "q" in h and "a" in h:
            messages.append({"role": "user", "content": str(h["q"])[:450]})
            messages.append({"role": "assistant", "content": str(h["a"])[:550]})
    messages.append({"role": "user", "content": prompt})

    for model_name in ("openai", "openai-large", "openai-fast", "qwen-coder", "mistral"):
        try:
            resp = await client.post(
                "https://text.pollinations.ai/openai",
                json={"model": model_name, "messages": messages, "temperature": 0.25},
                timeout=10.0,
            )
            if resp.status_code == 200:
                raw_txt = resp.text.strip()
                if raw_txt.startswith("{"):
                    data = resp.json()
                    choices = data.get("choices") or []
                    if choices:
                        content = choices[0].get("message", {}).get("content", "").strip()
                        if content and len(content) > 2:
                            return _sanitize_branding(content)
                elif len(raw_txt) > 2 and not raw_txt.startswith("<!DOCTYPE"):
                    return _sanitize_branding(raw_txt)
        except Exception:
            pass

    # 3. Direct Pollinations Root POST Fallback
    try:
        resp_root = await client.post(
            "https://text.pollinations.ai/",
            json={"messages": messages, "model": "openai"},
            timeout=9.0,
        )
        if resp_root.status_code == 200 and len(resp_root.text.strip()) > 2 and not resp_root.text.strip().startswith("<!DOCTYPE"):
            return _sanitize_branding(resp_root.text.strip())
    except Exception:
        pass

    return None


async def _generate_ai_response(prompt: str, context: Dict[str, Any], db_state: Dict[str, Any], history: List[Dict[str, Any]]) -> Tuple[str, List[str], List[Dict[str, Any]]]:
    current_path = str(context.get("path") or "/").strip()
    role = _norm_role(context.get("role"), current_path)
    raw_name = str(context.get("userName") or "").strip()
    user_name = "" if (role == "GUEST" or raw_name.lower() in ("xc", "admin", "instructor", "student", "guest", "technician", "labtrack user", "")) else raw_name.split("@")[0]

    campus = context.get("campus") or "JRMSU Dapitan Main Campus"
    page_title = str(context.get("pageTitle") or "").strip()
    pc_details = await _get_live_active_pc_session_details(context, db_state)
    page_description = _describe_current_page(current_path, page_title, role)
    scoped_data = _filter_db_state_for_role(role, db_state)

    api_key = (os.getenv("GEMINI_API_KEY") or os.getenv("LLM_API_KEY") or settings.GEMINI_API_KEY or settings.LLM_API_KEY or "").strip()
    ql = prompt.strip().lower()
    words = set(re.findall(r"[a-z0-9_]+", ql))
    tl = _is_tagalog_prompt(prompt)
    sugg = _get_page_suggestions(role, current_path, tl)

    # 1. EXACT MATH SOLVER
    math_ans = _try_solve_math(prompt)
    if math_ans:
        if not tl:
            math_ans = re.sub(r"^Ang sagot sa ", "The answer to ", math_ans).replace(" ay ", " is ").replace(" ng ", " of ")
        return (math_ans, sugg, [])

    wants_pic, wants_mus, wants_vid, wants_pdf_doc = _wants_image(prompt), _wants_music(prompt), _wants_video(prompt), _wants_pdf(prompt)

    # 2. PAGE-STRICT & LANGUAGE-MATCHED SYSTEM FLOW / AUTH GUIDE
    flow_or_auth = _try_answer_system_flow_or_auth_question(prompt, current_path, role, db_state)
    if flow_or_auth and not (wants_pic or wants_mus or wants_vid):
        return (flow_or_auth, sugg, [])

    # 3. CURRENT PAGE & ACTIVE PC LOCATION
    if _is_asking_where_logged_in_or_page(prompt):
        if role == "GUEST":
            ans = (
                f"**Live Page & Auth Status ({campus}):**\n• **Kasalukuyang Page**: {page_description}\n• **Login Status**: **Hindi ka pa naka-login (`GUEST Mode`)**\n• **Active Workstation**: Wala pa."
                if tl else
                f"**Live Page & Auth Status ({campus}):**\n• **Current Page**: {page_description}\n• **Login Status**: **Not signed in yet (`GUEST Mode`)**\n• **Active Workstation**: None."
            )
        elif role == "STUDENT":
            stud_num = f" (ID: `{pc_details['studentIdNumber']}`)" if pc_details.get("studentIdNumber") else ""
            ans = (
                f"**Live Session & Page Location ({campus}):**\n• **Kasalukuyang Page**: {page_description}\n• **PC / Workstation**: **{pc_details['workstationCode']}** ({pc_details['laboratoryName']})\n• **Active User**: **{user_name or 'Student'}**{stud_num} (`STUDENT Mode`)\n• **Session Status**: `ACTIVE` (59s Heartbeat Guard Enabled)"
                if tl else
                f"**Live Session & Page Location ({campus}):**\n• **Current Page**: {page_description}\n• **Assigned Workstation**: **{pc_details['workstationCode']}** ({pc_details['laboratoryName']})\n• **Active User**: **{user_name or 'Student'}**{stud_num} (`STUDENT Mode`)\n• **Session Status**: `ACTIVE` (59s Heartbeat Guard Enabled)"
            )
        elif role == "INSTRUCTOR":
            ans = f"**Live Page & Portal Location ({campus}):**\n• **{'Kasalukuyang Page' if tl else 'Current Page'}**: {page_description}\n• **Active Account**: **Instructor {user_name or 'Faculty'}** (`INSTRUCTOR Mode`)\n• **Monitored Scope**: ComLab 1–3 ({scoped_data.get('workstations_count', 6)} Workstations)"
        else:
            ans = f"**Live Command Page & System Context ({campus}):**\n• **{'Kasalukuyang Page' if tl else 'Current Page'}**: {page_description}\n• **Active Account**: **Admin/Technician {user_name or 'Admin'}** (`ADMIN Mode`)\n• **System Coverage**: {scoped_data.get('workstations_count', 6)} Workstations across {scoped_data.get('laboratories_count', 3)} Laboratories"
        if wants_pic:
            ans += await _search_accurate_picture(prompt, context, pc_details)
        return (ans, sugg, [])

    # 4. STRICT ROLE PRIVACY GUARD
    admin_only_terms = {"audit", "auditlogs", "financial", "financials", "budget", "expenditure", "ledger", "password", "hash", "token"}
    if role in ("STUDENT", "GUEST") and (words.intersection(admin_only_terms) or any(t in ql for t in ("audit log", "financial", "user role", "lahat ng user", "list of users", "gastos", "budget"))):
        priv_msg = (
            f"Paumanhin, naka-private ang **{role} Mode**. Ang Admin Audit Logs, User Accounts, at Financial Ledgers ay para lamang sa Authorized Laboratory Administrators."
            if tl else
            f"For security and privacy, **{role} Mode** does not have access to Admin Audit Logs, User Account registries, or Financial Ledgers."
        )
        return (priv_msg, sugg, [])

    # 5. SIMPLE LANGUAGE-MATCHED GREETINGS (NO MORNING/AFTERNOON/EVENING)
    greeting_triggers = {"hi", "hello", "hey", "yo", "sup", "hola", "kamusta", "kumusta", "musta"}
    clean_ql = re.sub(r"[!?.]+$", "", ql).strip()
    if clean_ql in greeting_triggers:
        if role == "GUEST":
            if tl:
                return (
                    f"Hello! Welcome sa **JRMSU LabTrack** ({campus}). Ako ang iyong **LabTrack AI Assistant**.\n"
                    f"• **Current Page**: {page_description}\n"
                    f"• **Status**: Hindi ka pa naka-login (`Guest Mode`).\n\n"
                    "Paano kita matutulungan?",
                    sugg, []
                )
            return (
                f"Hi there! Welcome to **JRMSU LabTrack** ({campus}). I am your **LabTrack AI Assistant**.\n"
                f"• **Current Page**: {page_description}\n"
                f"• **Status**: Not signed in (`Guest Mode`).\n\n"
                "How can I help you today?",
                sugg, []
            )
        name_part = f" {user_name}" if user_name else ""
        ws_info = f"\n• **Active Workstation**: **{pc_details['workstationCode']}** ({pc_details['laboratoryName']})" if role == "STUDENT" else ""
        if tl:
            return (
                f"Hello{name_part}! Ako ang iyong **LabTrack AI Assistant** ({role} Mode).\n"
                f"• **Current Page**: {page_description}{ws_info}\n\n"
                "Paano kita matutulungan?",
                sugg, []
            )
        return (
            f"Hi{name_part}! I am your **LabTrack AI Assistant** ({role} Mode).\n"
            f"• **Current Page**: {page_description}{ws_info}\n\n"
            "How can I help you today?",
            sugg, []
        )

    # 6. PURE PICTURE FAST PATH
    if wants_pic and not (wants_mus or wants_vid or wants_pdf_doc):
        pic_tag = await _search_accurate_picture(prompt, context, pc_details)
        if _is_system_page_image_request(prompt):
            msg = f"Narito ang **live UI/UX screenshot** ng kasalukuyan mong page ({page_description}):{pic_tag}" if tl else f"Here is the **live UI/UX screenshot** of your current LabTrack page ({page_description}):{pic_tag}"
            return (msg, sugg, [])
        subj_label = _extract_subject(prompt, "Requested Image").title()
        msg = f"Narito ang tumpak na larawan para sa **\"{subj_label}\"**:{pic_tag}" if tl else f"Here is the picture for **\"{subj_label}\"**:{pic_tag}"
        return (msg, sugg, [])

    # 7. PURE MUSIC FAST PATH
    if wants_mus and not (wants_pic or wants_vid or wants_pdf_doc):
        mus_summary, mus_cards = await _search_music_tracks(prompt)
        msg = (
            f"Narito ang playable tracks — {mus_summary} (pindutin ang **Play Audio**):{mus_cards}"
            if tl else
            f"Here are your playable tracks — {mus_summary} (click **Play Audio**):{mus_cards}"
        )
        return (msg, sugg, [])

    # 8. PARALLEL DEEP LIVE DB + SNAPSHOT + MEDIA + WEB + CLOUD LLM
    is_labtrack_query = _is_direct_labtrack_data_query(prompt)
    pic_task = asyncio.create_task(_search_accurate_picture(prompt, context, pc_details)) if wants_pic else None
    mus_task = asyncio.create_task(_search_music_tracks(prompt)) if wants_mus else None
    vid_task = asyncio.create_task(_search_video_clips(prompt)) if wants_vid else None
    facts_task = asyncio.create_task(_build_accurate_system_facts(role, campus, db_state, context, prompt, force_full=is_labtrack_query))
    web_task = asyncio.create_task(_search_web_and_trends(prompt)) if not is_labtrack_query else None

    exact_db_facts = await facts_task
    general_human_ans = _try_answer_general_human_or_coding_topic(prompt)
    web_facts = (await web_task) if web_task is not None else ""

    auth_status_str = "NOT LOGGED IN (Guest)" if role == "GUEST" else f"Logged in as {role} ({user_name or role})"
    target_lang_rule = "Tagalog / Taglish" if tl else "PURE ENGLISH ONLY (do NOT reply in Tagalog)"
    system_instruction = (
        f"You are the official **LabTrack AI Assistant** at {campus}.\n"
        f"USER AUTH STATUS: {auth_status_str} | CURRENT PAGE: {page_description} (Route: {current_path})\n"
        f"REQUIRED RESPONSE LANGUAGE: {target_lang_rule}\n"
        f"{_get_page_scoped_knowledge(current_path, prompt)}\n"
        f"VERIFIED LIVE SYSTEM & DATABASE FACTS:\n{exact_db_facts or 'None needed for this general question.'}\n"
        f"WEB & ENCYCLOPEDIA FACTS:\n{web_facts or 'None'}\n"
        "CRITICAL RULES:\n"
        "1. Your name is strictly LabTrack AI Assistant (never mention Gemini, OpenAI, or Pollinations).\n"
        "2. Strictly match the user's language: if the user writes in English, reply 100% in English; if in Tagalog/Taglish, reply in Tagalog/Taglish.\n"
        "3. Do NOT add time-of-day greetings like Good morning/afternoon/evening unless the user says it first.\n"
        "4. For JRMSU LabTrack questions, rely ONLY on VERIFIED LIVE SYSTEM & DATABASE FACTS above and NEVER fabricate numbers or names.\n"
        "5. STRICT PAGE-SCOPED ANSWERS: On a specific role page (`/login/admin`, `/register/admin`, `/admin`, `/login/instructor`, `/instructor`, `/student`), answer strictly for that page's role ONLY—never mix instructions for other roles unless asked."
    )

    cloud_reply = await _call_cloud_llm(api_key, system_instruction, history, prompt)

    pic_md = (await pic_task) if pic_task is not None else ""
    mus_info = (await mus_task) if mus_task is not None else ("", "")
    vid_md = (await vid_task) if vid_task is not None else ""
    pdf_md = f"\n\n[PDF:{_extract_subject(prompt, 'LabTrack Official Report').title()}|Generated by LabTrack AI Assistant]" if wants_pdf_doc else ""

    if cloud_reply:
        if pic_md: cloud_reply = re.sub(r"!\[[^\]]*\]\([^)]+\)", "", cloud_reply).strip() + pic_md
        if mus_info[1]: cloud_reply = re.sub(r"\[AUDIO:[^\]]+\]", "", cloud_reply).strip() + mus_info[1]
        if vid_md: cloud_reply += vid_md
        if pdf_md: cloud_reply += pdf_md
        return (cloud_reply, sugg, [])

    segments: List[str] = []
    if exact_db_facts and is_labtrack_query:
        segments.append(f"**Verified Live LabTrack System Status ({campus}):**\n{exact_db_facts}")
    if general_human_ans and tl:
        segments.append(general_human_ans)
    if exact_db_facts and not is_labtrack_query:
        segments.append(f"**Live LabTrack System Info:**\n{exact_db_facts}")
    if web_facts:
        segments.append(web_facts)
    if wants_pic and pic_md: segments.append(pic_md.strip())
    if wants_vid and vid_md: segments.append(("Narito ang playable video stream:" if tl else "Here is your playable video stream:") + vid_md)
    if wants_mus and mus_info[1]: segments.append((f"Narito ang playable audio tracks ({mus_info[0]}):" if tl else f"Here are your playable audio tracks ({mus_info[0]}):") + mus_info[1])
    if wants_pdf_doc and pdf_md: segments.append(pdf_md.strip())

    if not segments:
        segments.append(
            f"Narito ang live summary mula sa **LabTrack AI Assistant** ({page_description}). Tanungin mo lang ako tungkol sa status ng laboratories, workstations, reservations, o anumang tulong na kailangan mo."
            if tl else
            f"Here is your **LabTrack AI Assistant** ({page_description}). Ask me anything about laboratory status, workstations, reservations, sign-in help, or any general question."
        )

    return ("\n\n".join(segments), sugg, [])

_SESSIONS: Dict[str, Dict[str, Any]] = {}
_TTL = timedelta(minutes=60)

def _get_session(sid: str) -> Dict[str, Any]:
    now = datetime.utcnow()
    s = _SESSIONS.get(sid)
    if s and now - s.get("last_active", now) < _TTL:
        s["last_active"] = now
        return s
    s = {"history": [], "last_active": now}
    _SESSIONS[sid] = s
    return s

async def _persist_session(sid: str, role: str, session: Dict[str, Any]) -> None:
    try:
        hist_str = json.dumps(session.get("history", [])[-20:], default=str)
        await execute_query(
            """INSERT INTO ai.ai_chat_sessions (session_id, role, history_json, last_active)
               VALUES ($1, $2, $3, NOW())
               ON CONFLICT (session_id) DO UPDATE SET role = EXCLUDED.role, history_json = EXCLUDED.history_json, last_active = NOW()""",
            (sid, role, hist_str)
        )
    except Exception:
        pass

async def _build_response(query: str, context: Dict[str, Any], session: Dict[str, Any], sid: str = "default") -> Tuple[str, List[str], List[Dict[str, Any]]]:
    db_state = await _get_fast_db_state()
    current_path = str(context.get("path") or "/").lower().strip()
    role = _norm_role(context.get("role"), current_path)
    scoped_sid = f"{sid}::{current_path}"
    scoped_session = _get_session(scoped_sid)
    text, sugg, acts = await _generate_ai_response(query, context, db_state, scoped_session.get("history", []))
    scoped_session["history"].append({"q": query, "a": text, "ts": datetime.utcnow().isoformat()})
    asyncio.create_task(_persist_session(scoped_sid, role, scoped_session))
    return (text, sugg, acts)
