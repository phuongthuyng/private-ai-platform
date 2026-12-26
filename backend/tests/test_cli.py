from app.cli import DEMO_USERS, create_admin, seed_demo
from tests.conftest import PASSWORD, login


async def test_first_admin_can_log_in(client_for, db):
    await create_admin(db, "Boss@Test.vn", "Boss", PASSWORD)
    async with client_for(None) as client:
        assert (await login(client, "boss")).status_code == 204
        assert (await client.get("/api/admin/users")).status_code == 200


async def test_demo_data_can_be_seeded_twice(db):
    assert await seed_demo(db)
    assert await seed_demo(db) is None
    assert await db.fetchval("SELECT count(*) FROM users") == len(DEMO_USERS)
