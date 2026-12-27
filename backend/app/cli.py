"""Setup commands, run inside the backend container.

python -m app.cli create-admin --email it@example.com --name "IT Admin"
python -m app.cli seed-demo
"""
import argparse
import asyncio
import getpass
import sys

import asyncpg

from . import audit, db
from .config import settings
from .security import hash_password, temporary_password

# name, monthly tokens, requests per user per day
DEMO_DEPARTMENTS = [
    ("Nhân sự", 4_000_000, 100),
    ("Kế toán", 4_000_000, 100),
    ("Kinh doanh", 6_500_000, 100),
    ("IT", 6_000_000, 200),
    ("Ban giám đốc", 2_000_000, None),
]
# email, name, role, department
DEMO_USERS = [
    ("trang.nguyen@congty.vn", "Nguyễn Thu Trang", "dept_manager", "Nhân sự"),
    ("an.nguyen@congty.vn", "Nguyễn Văn An", "user", "Nhân sự"),
    ("minh.hoang@congty.vn", "Hoàng Đức Minh", "dept_manager", "Kế toán"),
    ("ha.le@congty.vn", "Lê Thu Hà", "user", "Kế toán"),
    ("long.pham@congty.vn", "Phạm Hoàng Long", "dept_manager", "Kinh doanh"),
    ("khoa.tran@congty.vn", "Trần Minh Khoa", "user", "Kinh doanh"),
    ("duy.vo@congty.vn", "Võ Quốc Duy", "user", "IT"),
]
# folder below SOURCES_PATH, department, company-wide, confidentiality
DEMO_SOURCES = [
    ("chung", "Nhân sự", True, "internal"),
    ("cntt", "IT", True, "internal"),
    ("nhan-su", "Nhân sự", False, "confidential"),
    ("ke-toan", "Kế toán", False, "internal"),
]
# department, apps it runs
DEMO_APPS = [
    ("Nhân sự", ["hr", "onboarding"]),
    ("Kế toán", ["invoices", "sheets"]),
    ("IT", ["helpdesk"]),
]


async def create_admin(pool: asyncpg.Pool, email: str, name: str, password: str) -> None:
    email = email.strip().lower()
    password_hash = await hash_password(password)
    async with pool.acquire() as conn, conn.transaction():
        await conn.execute("INSERT INTO departments (name) VALUES ('IT') ON CONFLICT DO NOTHING")
        await conn.execute(
            "INSERT INTO department_apps SELECT id, 'helpdesk' FROM departments WHERE name = 'IT'"
            " ON CONFLICT DO NOTHING"
        )
        await conn.execute(
            "INSERT INTO users"
            " (email, full_name, password_hash, role, department_id, must_change_password)"
            " SELECT $1, $2, $3, 'admin', id, false FROM departments WHERE name = 'IT'",
            email, name, password_hash,
        )
        await audit.record(conn, "user.create", target=email, role="admin", via="cli")


async def seed_demo(pool: asyncpg.Pool) -> str | None:
    """Adds sample departments and users. Returns their shared temporary password."""
    password = temporary_password()
    password_hash = await hash_password(password)
    created = 0
    async with pool.acquire() as conn, conn.transaction():
        for department in DEMO_DEPARTMENTS:
            await conn.execute(
                "INSERT INTO departments (name, monthly_token_quota, daily_requests_per_user)"
                " VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
                *department,
            )
        for department, apps in DEMO_APPS:
            await conn.execute(
                "INSERT INTO department_apps SELECT id, unnest($2::text[]) FROM departments"
                " WHERE name = $1 ON CONFLICT DO NOTHING",
                department, apps,
            )
        for email, name, role, department in DEMO_USERS:
            user_id = await conn.fetchval(
                "INSERT INTO users (email, full_name, password_hash, role, department_id)"
                " SELECT $1, $2, $3, $4, id FROM departments WHERE name = $5"
                " ON CONFLICT DO NOTHING RETURNING id",
                email, name, password_hash, role, department,
            )
            if user_id:
                created += 1
                await audit.record(conn, "user.create", target=email, role=role, via="seed-demo")
        for source in DEMO_SOURCES:
            await conn.execute(
                "INSERT INTO document_sources (path, department_id, company_wide, confidentiality)"
                " SELECT $1, id, $3, $4 FROM departments WHERE name = $2 ON CONFLICT DO NOTHING",
                *source,
            )
    return password if created else None


async def run(args: argparse.Namespace, password: str) -> None:
    pool = await db.connect(settings.database_url)
    try:
        if args.command == "create-admin":
            await create_admin(pool, args.email, args.name, password)
            print(f"Created admin {args.email}")
        elif shared := await seed_demo(pool):
            print("Demo users created: " + ", ".join(u[0] for u in DEMO_USERS))
            print(f"Temporary password, changed at first login: {shared}")
        else:
            print("Demo users already exist")
    except asyncpg.UniqueViolationError:
        sys.exit(f"{args.email} already exists")
    finally:
        await pool.close()


def main() -> None:
    parser = argparse.ArgumentParser(prog="app.cli")
    commands = parser.add_subparsers(dest="command", required=True)
    admin = commands.add_parser("create-admin")
    admin.add_argument("--email", required=True)
    admin.add_argument("--name", required=True)
    admin.add_argument("--password-stdin", action="store_true")
    commands.add_parser("seed-demo")
    args = parser.parse_args()

    password = ""
    if args.command == "create-admin":
        if args.password_stdin:
            password = sys.stdin.readline().rstrip("\r\n")
        else:
            password = getpass.getpass("Password (at least 12 characters): ")
            if password != getpass.getpass("Repeat password: "):
                sys.exit("Passwords do not match")
        if len(password) < 12:
            sys.exit("Password needs at least 12 characters")
    asyncio.run(run(args, password))


if __name__ == "__main__":
    main()
