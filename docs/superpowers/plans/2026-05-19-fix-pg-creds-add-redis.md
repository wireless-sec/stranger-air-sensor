# Infrastructure: 修正 PostgreSQL 凭据 + 添加 Redis 连接配置

> **For agentic workers:** REQUIRED SUB-SKILL: `superpowers:subagent-driven-development`
> Steps use checkbox (`- [ ]`) syntax.

**Goal:** 修正 k8s 配置和代码默认值中的 PostgreSQL 凭据（user: root, password: nopasswd），添加 Redis 连接配置，使项目能正确连接到 k8s 集群中的 PostgreSQL 和 Redis。

**Architecture:** ConfigMap 注入 DB_HOST/DB_PORT/DB_USER/DB_NAME + REDIS_HOST/REDIS_PORT → Secret 注入 DB_PASSWORD → 应用层拼装连接字符串。集群内 PG Service: `postgres.database.svc.cluster.local:5432`，Redis Service: `redis.database.svc.cluster.local:6379`。

**Tech Stack:** Python 3.9, Flask 3.0, SQLAlchemy 2.0, PostgreSQL 15.15 (k8s), Redis 7.4.6 (k8s)

**Scope:** Small

**Risk:** Medium（凭据错误导致服务无法启动）

**Risks:**
- PostgreSQL 集群中的 `stranger_air_sensor` 数据库可能尚未创建 → 缓解：需要在首次部署前手动创建数据库
- Redis 目前无业务使用场景 → 缓解：只添加连接配置，不添加业务代码

**Autonomy Level:** Full

---

### Task 1: 修正 PostgreSQL 凭据 — 对齐集群实际参数

**Depends on:** None
**Files:**
- Modify: `k8s/configmap.yaml`（DB_USER: postgres → root）
- Modify: `k8s/secret.yaml`（DB_PASSWORD: cG9zdGdyZXM= → bm9wYXNzd2Q=）
- Modify: `stranger-air-sensor-api/src/config.py`（默认 DB_USER/DB_PASSWORD）
- Modify: `stranger-air-sensor-api/.env.example`（所有凭据引用）

- [ ] **Step 1: 修改 k8s/configmap.yaml — DB_USER 从 postgres 改为 root**

文件: `k8s/configmap.yaml:9`

```yaml
  DB_USER: "root"
```

- [ ] **Step 2: 修改 k8s/secret.yaml — DB_PASSWORD 从 postgres 改为 nopasswd**

文件: `k8s/secret.yaml:8`

```yaml
  DB_PASSWORD: bm9wYXNzd2Q=
```

- [ ] **Step 3: 修改 config.py — 更新默认值匹配集群凭据**

文件: `stranger-air-sensor-api/src/config.py:17-19`（替换 _build_database_url 函数中的默认值）

```python
    user = os.getenv("DB_USER", "root")
    password = os.getenv("DB_PASSWORD", "nopasswd")
```

- [ ] **Step 4: 更新 .env.example — 所有凭据改为集群实际值**

文件: `stranger-air-sensor-api/.env.example`（替换整个文件）

```text
# 方式一：直接指定 DATABASE_URL（本地开发推荐）
DATABASE_URL=postgresql://root:nopasswd@localhost:5432/stranger_air_sensor

# 方式二：独立环境变量（k8s 部署推荐，由 ConfigMap + Secret 注入）
# DB_HOST=localhost
# DB_PORT=5432
# DB_USER=root
# DB_PASSWORD=nopasswd
# DB_NAME=stranger_air_sensor
```

- [ ] **Step 5: 验证 config.py 生成的 DATABASE_URL 包含正确的凭据**
Run: `cd /Users/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && DATABASE_URL="" python3 -c "from src.config import DATABASE_URL; print(DATABASE_URL)"`
Expected:
  - Exit code: 0
  - Output contains: "postgresql://root:nopasswd@localhost:5432"

- [ ] **Step 6: 验证 k8s YAML 语法**
Run: `cd /Users/cc11001100/github/wireless-sec/stranger-air-sensor && for f in k8s/*.yaml; do python3 -c "import yaml; d=yaml.safe_load(open('$f')); print('$f:', 'OK')"; done`
Expected:
  - Exit code: 0
  - All files print OK

- [ ] **Step 7: 提交**
Run: `git add k8s/configmap.yaml k8s/secret.yaml stranger-air-sensor-api/src/config.py stranger-air-sensor-api/.env.example && git commit -m "fix(infra): correct PostgreSQL credentials to match k8s cluster (root/nopasswd)"`

---

### Task 2: 添加 Redis 连接配置 — 对齐集群 Redis 服务

**Depends on:** Task 1
**Files:**
- Modify: `k8s/configmap.yaml`（添加 REDIS_HOST/REDIS_PORT）
- Modify: `stranger-air-sensor-api/src/config.py`（添加 REDIS_URL 构建）
- Modify: `stranger-air-sensor-api/.env.example`（添加 Redis 变量）
- Modify: `stranger-air-sensor-api/requirements.txt`（添加 redis）

- [ ] **Step 1: 修改 k8s/configmap.yaml — 添加 Redis 连接参数**

文件: `k8s/configmap.yaml`（在 data 块末尾添加 Redis 条目）

```yaml
  REDIS_HOST: "redis.database.svc.cluster.local"
  REDIS_PORT: "6379"
```

- [ ] **Step 2: 修改 config.py — 添加 REDIS_URL 构建逻辑**

文件: `stranger-air-sensor-api/src/config.py`（在 DATABASE_URL 之后添加 REDIS_URL 构建函数）

```python
def _build_redis_url() -> str:
    """从独立环境变量拼装 REDIS_URL，优先使用 REDIS_URL 直接传入"""
    direct_url = os.getenv("REDIS_URL")
    if direct_url:
        return direct_url

    host = os.getenv("REDIS_HOST", "localhost")
    port = os.getenv("REDIS_PORT", "6379")
    return f"redis://{host}:{port}/0"


REDIS_URL = _build_redis_url()
```

- [ ] **Step 3: 添加 redis 依赖到 requirements.txt**

文件: `stranger-air-sensor-api/requirements.txt`（添加 redis 行）

```text
redis==5.0.7
```

- [ ] **Step 4: 更新 .env.example — 添加 Redis 变量**

文件: `stranger-air-sensor-api/.env.example`（在文件末尾添加）

```text

# Redis
REDIS_URL=redis://localhost:6379/0
# REDIS_HOST=localhost
# REDIS_PORT=6379
```

- [ ] **Step 5: 安装 redis 依赖并验证配置**
Run: `pip3 install redis==5.0.7 -q 2>&1 | tail -2 && cd /Users/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && python3 -c "from src.config import DATABASE_URL, REDIS_URL; print('DB:', DATABASE_URL); print('Redis:', REDIS_URL)" && REDIS_HOST=redis.database.svc.cluster.local REDIS_PORT=6379 REDIS_URL="" python3 -c "from src.config import REDIS_URL; print('Redis (k8s):', REDIS_URL)"`
Expected:
  - Exit code: 0
  - First REDIS_URL contains: "redis://localhost:6379"
  - Second REDIS_URL contains: "redis://redis.database.svc.cluster.local:6379"

- [ ] **Step 6: 质量门禁检查**
Run: `cd /Users/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && python3 -c "from src.config import DATABASE_URL, REDIS_URL; print('DB:', DATABASE_URL); print('Redis:', REDIS_URL)" && python3 -c "from src.models import Base; print('Models:', list(Base.metadata.tables.keys()))" && python3 -c "from src.db.device_database import engine; print('Engine OK')"`
Expected:
  - Exit code: 0
  - All imports succeed

- [ ] **Step 7: 提交**
Run: `git add k8s/configmap.yaml stranger-air-sensor-api/src/config.py stranger-air-sensor-api/requirements.txt stranger-air-sensor-api/.env.example && git commit -m "feat(infra): add Redis connection config for k8s cluster (redis.database.svc.cluster.local:6379)"`
