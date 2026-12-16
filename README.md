# WhatToCook

Web tìm món theo nguyên liệu đang có (VI/EN), kèm trang admin cho PO.
Stack: Next.js + TypeScript (`apps/web`), Spring Boot 3 + JPA + Flyway (`apps/api`), PostgreSQL.
Kiến trúc: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Yêu cầu

- JDK 21+
- Node 24
- Docker (PostgreSQL local, Testcontainers)

## Chạy local

1. **Khởi động PostgreSQL** (từ thư mục gốc repo):

```sh
cp .env.example .env                    # tùy chọn; mặc định :5432, compose + BE profile local tự đọc
docker compose up -d db                 # PostgreSQL :5432 (db/user/pass: whattocook)
docker compose ps                       # chờ trạng thái healthy
psql postgresql://whattocook:whattocook@localhost:5432/whattocook -c 'select 1'
```

2. **Chạy Backend** (terminal 1, từ thư mục gốc repo):

```sh
cd apps/api && ./mvnw spring-boot:run   # BE :8080 (profile local tự đọc ../../.env)
```

3. **Chạy Frontend** (terminal 2, từ thư mục gốc repo):

```sh
cd apps/web && npm ci && npm run dev    # FE :3000 (cài dependencies từ lockfile trước khi chạy)
```

> Ghi chú: `docker compose` và BE (`profile local`) đọc `.env` ở thư mục gốc; FE mặc định gọi `API_BASE_URL=http://localhost:8080` (nếu đổi URL API cho FE, đặt biến môi trường `API_BASE_URL` hoặc tạo `apps/web/.env.local`). Lệnh BE/FE phụ thuộc nền tảng T02/T03.

- **Kiểm tra** (mỗi lệnh chạy từ thư mục gốc repo):
  - BE: `cd apps/api && ./mvnw verify`
  - FE: `cd apps/web && npm ci && npm run lint && npm run typecheck && npm test`
- **Cổng 5432 bị chiếm** (đã có Postgres khác trên máy): sửa `DB_PORT=5433` và `DATABASE_URL=jdbc:postgresql://localhost:5433/whattocook` trong `.env` (hoặc truyền qua biến môi trường), chạy `docker compose up -d db`, kiểm với `localhost:5433` trong `psql`, rồi chạy BE như trên.
- **Dừng DB:** `docker compose down` (thêm `-v` để xóa dữ liệu).

## Tài liệu

- Nghiệp vụ: [docs/FEATURE-SPEC.md](docs/FEATURE-SPEC.md), [specs/admin-scope.md](specs/admin-scope.md), [docs/MVP-PLAN.md](docs/MVP-PLAN.md)
- Build specs và theo dõi task: [specs/build/README.md](specs/build/README.md), [TRACKER](specs/build/TRACKER.md)
- Quy ước code: [specs/build/CONVENTIONS.md](specs/build/CONVENTIONS.md)
- Dữ liệu mẫu: [data/README.md](data/README.md)

# WhatToCoook
