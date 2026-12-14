import asyncio
import json
import uuid
from typing import Any

from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session


class RealtimeEventBus:
    """In-memory per-user asyncio pub/sub bus for Server-Sent Events (SSE)."""

    def __init__(self) -> None:
        self._subscribers: dict[uuid.UUID, set[asyncio.Queue[dict[str, Any]]]] = {}

    def subscribe(self, user_id: uuid.UUID) -> asyncio.Queue[dict[str, Any]]:
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=100)
        self._subscribers.setdefault(user_id, set()).add(queue)
        return queue

    def unsubscribe(self, user_id: uuid.UUID, queue: asyncio.Queue[dict[str, Any]]) -> None:
        queues = self._subscribers.get(user_id)
        if not queues:
            return
        queues.discard(queue)
        if not queues:
            self._subscribers.pop(user_id, None)

    def publish(self, user_id: uuid.UUID, payload: dict[str, Any]) -> None:
        queues = self._subscribers.get(user_id)
        if not queues:
            return
        for queue in list(queues):
            if queue.full():
                try:
                    queue.get_nowait()
                except asyncio.QueueEmpty:
                    pass
            try:
                queue.put_nowait(payload)
            except asyncio.QueueFull:
                pass

    def queue_after_commit(
        self,
        db: AsyncSession,
        recipient_ids: list[uuid.UUID],
        payload: dict[str, Any],
    ) -> None:
        """Buffer events on the session so they only dispatch after DB commit succeeds."""
        if not recipient_ids:
            return
        pending: list[tuple[list[uuid.UUID], dict[str, Any]]] = db.info.setdefault(
            "_realtime_events", []
        )
        pending.append((recipient_ids, payload))


realtime_bus = RealtimeEventBus()


@event.listens_for(Session, "after_commit")
def _flush_realtime_events_after_commit(session: Session) -> None:
    pending = session.info.pop("_realtime_events", None)
    if not pending:
        return
    for recipient_ids, payload in pending:
        for uid in recipient_ids:
            realtime_bus.publish(uid, payload)


@event.listens_for(Session, "after_rollback")
def _clear_realtime_events_after_rollback(session: Session) -> None:
    session.info.pop("_realtime_events", None)


def format_sse_event(payload: dict[str, Any]) -> str:
    return f"data: {json.dumps(payload)}\n\n"
