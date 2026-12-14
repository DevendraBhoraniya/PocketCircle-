import asyncio
import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from models.user import User
from services.notification_service import NotificationService
from services.realtime_bus import realtime_bus


@pytest.mark.asyncio
async def test_realtime_stream_requires_authentication(client: AsyncClient):
    res = await client.get("/notifications/stream")
    assert res.status_code == 401


@pytest.mark.asyncio
async def test_realtime_bus_dispatches_only_after_commit(db_session: AsyncSession):
    recipient_id = uuid.uuid4()
    actor_id = uuid.uuid4()
    user_r = User(
        id=recipient_id,
        email=f"sse_r_{recipient_id.hex[:6]}@example.com",
        name="SSE Recipient",
        pocket_id=f"{recipient_id.int % 10**10:010d}",
        is_email_verified=True,
    )
    user_a = User(
        id=actor_id,
        email=f"sse_a_{actor_id.hex[:6]}@example.com",
        name="SSE Actor",
        pocket_id=f"{actor_id.int % 10**10:010d}",
        is_email_verified=True,
    )
    db_session.add_all([user_r, user_a])
    await db_session.commit()

    queue = realtime_bus.subscribe(recipient_id)
    try:
        await NotificationService.create_notification(
            db=db_session,
            recipient_id=recipient_id,
            actor_id=actor_id,
            event_type="SETTLEMENT_CONFIRMED",
            payload="Actor confirmed your payment of ₹100.00",
        )
        # Must NOT dispatch before commit
        assert queue.empty()

        await db_session.commit()
        event = await asyncio.wait_for(queue.get(), timeout=1.0)
        assert event["type"] == "SETTLEMENT_CONFIRMED"
        assert "confirmed your payment" in event["payload"]
    finally:
        realtime_bus.unsubscribe(recipient_id, queue)


@pytest.mark.asyncio
async def test_realtime_bus_discards_on_rollback(db_session: AsyncSession):
    recipient_id = uuid.uuid4()
    queue = realtime_bus.subscribe(recipient_id)
    try:
        realtime_bus.queue_after_commit(
            db_session,
            [recipient_id],
            {"type": "EXPENSE_ADDED", "payload": "Should be rolled back"},
        )
        await db_session.rollback()
        assert queue.empty()
    finally:
        realtime_bus.unsubscribe(recipient_id, queue)
