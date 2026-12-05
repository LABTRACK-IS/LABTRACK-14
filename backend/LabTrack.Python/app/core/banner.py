import asyncio
import logging
import os
import sys
from datetime import datetime
from app.core.config import settings
from app.db.connection import check_main_db_health
from app.db.vector_db import (
    ensure_vector_extension,
    check_vector_db_health,
    dispose_vector_db,
)

logger = logging.getLogger("LabTrack.Python.Main")

# ANSI escape styles
RESET = "\033[0m"
BOLD = "\033[1m"
CYAN = "\033[36m"
BRIGHT_CYAN = "\033[1;96m"
BLUE = "\033[34m"
GREEN = "\033[1;92m"
RED = "\033[1;91m"
YELLOW = "\033[1;93m"
WHITE = "\033[97m"
MUTED = "\033[37m"
SHADOW = "\033[90m"

# Pure-ASCII template for 3D ANSI-Shadow "LABTRACK" logo (exact 65 chars per row)
_LOGO_TEMPLATE = [
    "##2      #####2 ######2 ########2######2  #####2  ######2##2  ##2",
    "##|     ##1--##2##1--##23--##1--4##1--##2##1--##2##1----4##| ##14",
    "##|     #######|######14   ##|   ######14#######|##|     #####14 ",
    "##|     ##1--##|##1--##2   ##|   ##1--##2##1--##|##|     ##1-##2 ",
    "#######2##|  ##|######14   ##|   ##|  ##|##|  ##|3######2##|  ##2",
    "3------43-4  3-43-----4    3-4   3-4  3-43-4  3-4 3-----43-4  3-4",
]

_GLYPHS = {
    "#": "\u2588",
    "1": "\u2554",
    "2": "\u2557",
    "3": "\u255a",
    "4": "\u255d",
    "|": "\u2551",
    "-": "\u2550",
}

_CONSOLE_READY = False


def _enable_windows_console() -> None:
    """Enable UTF-8 and ANSI escape rendering in Windows PowerShell / Terminal."""
    global _CONSOLE_READY
    if _CONSOLE_READY:
        return
    _CONSOLE_READY = True

    if os.name == "nt":
        try:
            import ctypes
            kernel32 = ctypes.windll.kernel32
            kernel32.SetConsoleOutputCP(65001)
            handle = kernel32.GetStdHandle(-11)  # STD_OUTPUT_HANDLE
            mode = ctypes.c_ulong()
            if kernel32.GetConsoleMode(handle, ctypes.byref(mode)):
                kernel32.SetConsoleMode(handle, mode.value | 0x0004)
        except Exception:
            pass

    for stream in (sys.stdout, sys.stderr):
        try:
            if hasattr(stream, "reconfigure"):
                stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass


def _render_3d_logo() -> list[str]:
    """Render the 3D LABTRACK block lettering with dual-tone cyan face & deep-blue bevel."""
    lines: list[str] = []
    for raw in _LOGO_TEMPLATE:
        out: list[str] = ["   "]
        for ch in raw:
            if ch == "#":
                out.append(f"{BRIGHT_CYAN}{_GLYPHS[ch]}{RESET}")
            elif ch in _GLYPHS:
                out.append(f"{BLUE}{_GLYPHS[ch]}{RESET}")
            else:
                out.append(" ")
        lines.append("".join(out))
    return lines


def _format_card_row(
    prefix: str,
    value: str,
    value_color: str,
    border_color: str,
    inner_width: int = 59,
) -> str:
    """Format a single card row with exact padding and 3D drop-shadow edge."""
    max_val = max(0, inner_width - len(prefix))
    val = value[:max_val]
    pad = " " * (inner_width - len(prefix) - len(val))
    return (
        f"   {border_color}\u2551{RESET}  "
        f"{MUTED}{prefix}{RESET}{value_color}{val}{RESET}{pad}"
        f"  {border_color}\u2551{SHADOW}\u2593{RESET}"
    )


def log_status_box(db_health: dict, vector_health: dict, event_label: str = "") -> None:
    """Print a 3D-styled live status banner showing genuine CONNECTED / DISCONNECTED PostgreSQL state."""
    _enable_windows_console()

    main_ok = db_health.get("status") == "connected"
    vec_ok = vector_health.get("status") == "connected"

    main_db = db_health.get("database") or settings.DB_NAME
    main_user = db_health.get("user") or settings.DB_USER
    vec_version = vector_health.get("pgvector_version") or "unavailable"

    if main_ok and vec_ok:
        border_color = CYAN
        status_color = GREEN
        status_text = "\u2605 READY"
    elif not main_ok and not vec_ok:
        border_color = RED
        status_color = RED
        status_text = "\u2716 DISCONNECTED (PostgreSQL is OFF)"
    else:
        border_color = YELLOW
        status_color = YELLOW
        status_text = "\u25b2 DEGRADED"

    main_color = GREEN if main_ok else RED
    vec_color = GREEN if vec_ok else RED

    main_value = (
        f"\u25cf CONNECTED  - {main_db} @ {main_user}"
        if main_ok
        else f"\u25cf DISCONNECTED - {settings.DB_HOST}:{settings.DB_PORT} offline"
    )
    vec_value = (
        f"\u25cf CONNECTED  - pgvector {vec_version}"
        if vec_ok
        else f"\u25cf DISCONNECTED - pgvector {vec_version}"
    )

    now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    title = (
        "\u25c6 LABTRACK.PYTHON  //  AI DIAGNOSTIC ENGINE"
        if not event_label
        else f"\u25c6 LABTRACK.PYTHON  //  {event_label}"
    )

    inner = 59
    rule = "\u2550" * (inner + 4)

    lines: list[str] = [""]
    if not event_label:
        lines.extend(_render_3d_logo())

    lines.append(f"   {border_color}\u2554{rule}\u2557{RESET}")
    title_pad = " " * max(0, inner - len(title))
    lines.append(
        f"   {border_color}\u2551{RESET}  "
        f"{BRIGHT_CYAN if (main_ok and vec_ok) else status_color}{title[:inner]}{RESET}{title_pad}"
        f"  {border_color}\u2551{SHADOW}\u2593{RESET}"
    )
    lines.append(f"   {border_color}\u2560{rule}\u2563{SHADOW}\u2593{RESET}")
    lines.append(_format_card_row("Date        : ", now, WHITE, border_color, inner))
    lines.append(_format_card_row("App         : ", settings.APP_NAME, BRIGHT_CYAN, border_color, inner))
    lines.append(_format_card_row("Environment : ", settings.ENVIRONMENT, YELLOW, border_color, inner))
    lines.append(_format_card_row("MAIN DB     : ", main_value, main_color, border_color, inner))
    lines.append(_format_card_row("VECTOR DB   : ", vec_value, vec_color, border_color, inner))
    lines.append(_format_card_row("Status      : ", status_text, status_color, border_color, inner))
    lines.append(f"   {border_color}\u255a{rule}\u255d{SHADOW}\u2593{RESET}")
    lines.append(f"    {SHADOW}" + ("\u2593" * (inner + 6)) + f"{RESET}")
    lines.append("")

    for line in lines:
        logger.info(line)


async def db_connection_watcher(initial_state: tuple[bool, bool], interval_sec: float = 4.0) -> None:
    """Continuously monitors PostgreSQL & pgvector; prints an updated 3D card on ON/OFF transitions."""
    last_state = initial_state
    while True:
        await asyncio.sleep(interval_sec)
        try:
            db_health = await check_main_db_health(silent=True)
            main_ok = db_health.get("status") == "connected"

            if main_ok:
                if not last_state[0]:
                    await ensure_vector_extension()
                vector_health = await check_vector_db_health(silent=True)
            else:
                await dispose_vector_db()
                vector_health = {"status": "disconnected", "pgvector_version": "unavailable"}

            vec_ok = vector_health.get("status") == "connected"
            current_state = (main_ok, vec_ok)

            if current_state != last_state:
                label = "DB RECONNECTED" if (main_ok and vec_ok) else "DB DISCONNECTED"
                log_status_box(db_health, vector_health, event_label=label)
                last_state = current_state
        except asyncio.CancelledError:
            raise
        except Exception:
            pass
