import pytest

from tests.conftest import PASSWORD, login

NEW_PASSWORD = "a-brand-new-password"


async def test_login_sets_a_protected_cookie_and_logout_ends_the_session(client_for):
    async with client_for(None) as client:
        r = await login(client, "user")
        cookie = r.headers["set-cookie"].lower()
        assert "httponly" in cookie and "samesite=strict" in cookie
        assert (await client.get("/api/me")).json()["department"] == "HR"
        token = client.cookies["session"]
        assert (await client.post("/api/auth/logout")).status_code == 204
        # The old token must be dead on the server, not only removed from the browser.
        client.cookies.set("session", token)
        assert (await client.get("/api/me")).status_code == 401


async def test_wrong_password_and_unknown_user_look_the_same(client_for):
    async with client_for(None) as client:
        wrong = await login(client, "user", "wrong-password")
        unknown = await login(client, "nobody")
        assert wrong.status_code == unknown.status_code == 401
        assert wrong.json() == unknown.json()


async def test_repeated_failures_block_only_that_address(client_for):
    async with client_for(None, ip="10.0.0.66") as attacker:
        for _ in range(5):
            assert (await login(attacker, "user", "guess")).status_code == 401
        assert (await login(attacker, "user")).status_code == 429
    async with client_for("user", ip="10.0.0.2") as client:
        assert (await client.get("/api/me")).status_code == 200


async def test_successful_login_resets_the_failure_count(client_for):
    async with client_for(None) as client:
        for _ in range(2):
            for _ in range(4):
                await login(client, "user", "guess")
            assert (await login(client, "user")).status_code == 204


async def test_session_token_is_not_stored(client_for, db):
    async with client_for("user") as client:
        stored = await db.fetchval("SELECT token_hash FROM sessions")
        assert client.cookies["session"].encode() != stored


@pytest.mark.parametrize("column", ["expires_at", "last_seen_at"])
async def test_expired_or_idle_session_is_rejected(client_for, db, column):
    async with client_for("user") as client:
        await db.execute(f"UPDATE sessions SET {column} = now() - interval '2 hours'")
        assert (await client.get("/api/me")).status_code == 401


async def test_temporary_password_must_be_changed_first(client_for, db, people):
    await db.execute("UPDATE users SET must_change_password = true WHERE id = $1", people["user"])
    async with client_for("user") as client:
        assert (await client.get("/api/me")).json()["must_change_password"] is True
        blocked = await client.get("/api/me/sessions")
        assert blocked.json()["detail"]["code"] == "password_change_required"
        body = {"current_password": PASSWORD, "new_password": NEW_PASSWORD}
        assert (await client.post("/api/me/password", json=body)).status_code == 204
        assert (await client.get("/api/me/sessions")).status_code == 200


async def test_password_change_signs_out_other_devices(client_for):
    async with client_for("user") as laptop, client_for("user") as phone:
        wrong = {"current_password": "nope", "new_password": NEW_PASSWORD}
        assert (await laptop.post("/api/me/password", json=wrong)).status_code == 400
        body = {"current_password": PASSWORD, "new_password": NEW_PASSWORD}
        assert (await laptop.post("/api/me/password", json=body)).status_code == 204
        assert (await laptop.get("/api/me")).status_code == 200
        assert (await phone.get("/api/me")).status_code == 401
        assert (await login(phone, "user")).status_code == 401
        assert (await login(phone, "user", NEW_PASSWORD)).status_code == 204


async def test_user_cannot_revoke_someone_elses_session(client_for, db, people):
    async with client_for("user") as victim, client_for("seller") as other:
        session_id = await db.fetchval(
            "SELECT id FROM sessions WHERE user_id = $1", people["user"]
        )
        assert (await other.delete(f"/api/me/sessions/{session_id}")).status_code == 404
        assert (await victim.get("/api/me")).status_code == 200
