from __future__ import annotations

import json
from typing import Any, Dict, List

from fastapi import APIRouter, HTTPException, Query
from app.db.postgres import fetch_query, execute_query

router = APIRouter()


@router.get("/telemetry")
async def get_live_db_telemetry() -> Dict[str, Any]:
    """Reads 100% live operational telemetry from PostgreSQL fn_get_live_command_telemetry()."""
    rows = await fetch_query("SELECT labtrack_schema.fn_get_live_command_telemetry()::text AS payload")
    if not rows:
        return {"success": True, "data": {}}
    raw = rows[0].get("payload") if isinstance(rows[0], dict) else rows[0][0]
    parsed = json.loads(raw) if isinstance(raw, str) else (raw or {})
    return {"success": True, "data": parsed}


@router.get("/occupancy")
async def get_lab_occupancy_ranking() -> Dict[str, Any]:
    """Reads CTE + DENSE_RANK() laboratory occupancy metrics directly from PostgreSQL."""
    rows = await fetch_query(
        """
        SELECT laboratory_id::text, laboratory_name, building, room_number, capacity,
               total_workstations, active_sessions, open_issues,
               utilization_pct::float AS utilization_pct, utilization_rank
        FROM labtrack_schema.fn_get_laboratory_occupancy_ranking()
        """
    )
    return {"success": True, "data": [dict(r) for r in rows]}


@router.get("/outbox/health")
async def get_outbox_health() -> Dict[str, Any]:
    """Inspects Transactional Outbox queue health via reporting.vw_outbox_queue_health."""
    rows = await fetch_query(
        """
        SELECT status, event_count, oldest_event_utc, newest_event_utc, avg_attempts::float AS avg_attempts
        FROM reporting.vw_outbox_queue_health
        ORDER BY status
        """
    )
    return {"success": True, "data": [dict(r) for r in rows]}


@router.post("/outbox/process")
async def process_pending_outbox_events(
    batch_size: int = Query(default=20, ge=1, le=100)
) -> Dict[str, Any]:
    """
    Enterprise Transactional Outbox consumer:
    Claims pending events safely using FOR UPDATE SKIP LOCKED via audit.fn_claim_outbox_events()
    and marks them PROCESSED without blocking concurrent workers.
    """
    try:
        claimed = await fetch_query(
            "SELECT event_id, event_type, aggregate_type, aggregate_id, payload::text AS payload FROM audit.fn_claim_outbox_events($1)",
            (batch_size,),
        )
        processed_ids: List[int] = []
        for item in claimed:
            ev = dict(item)
            ev_id = ev["event_id"]
            await execute_query(
                """
                UPDATE audit.outbox_events
                SET status = 'PROCESSED', processed_at = clock_timestamp(), last_error = NULL
                WHERE event_id = $1
                """,
                (ev_id,),
            )
            processed_ids.append(ev_id)

        return {
            "success": True,
            "data": {
                "claimedCount": len(claimed),
                "processedEventIds": processed_ids,
            },
        }
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Outbox worker error: {exc}")