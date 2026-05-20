# Infrastructure: 配置 PostgreSQL 连接到 k8s 集群

> **For agentic workers:** REQUIRED SUB-SKILL: `superpowers:subagent-driven-development`
> Steps use checkbox (`- [ ]`) syntax.

**Goal:** 将 stranger-air-sensor-api 部署到 k8s 集群，连接到 `database` namespace 下的共享 PostgreSQL 服务，清理遗留配置问题。

**Architecture:** Flask API → ConfigMap 读取 DB_HOST/DB_PORT/DB_USER/DB_NAME → Secret 读取 DB_PASSWORD → 拼接 DATABASE_URL 连接到 `postgres.database.svc.cluster.local:5432`。选择拆分凭据而非内联 DATABASE_URL，与 tradermoney/token-unlock 等项目保持一致。

**Tech Stack:** Python 3.9, Flask 3.0, SQLAlchemy 2.0, PostgreSQL (k8s 共享), Docker, k8s

**Scope:** Small

**Risk:** Medium（k8s 配置错误可能导致服务不可用，但无生产流量）

**Risks:**
- Task 2 需要推送镜像到私有仓库，仓库地址可能不对 → 缓解：参考 tradermoney 项目的 `192.168.1.81:5000` 和 aigchub 项目的 `docker.zhaixingren.cn`，先使用 `192.168.1.81:5000`
- 集群中可能不存在 `database` namespace 下的 PostgreSQL Service → 缓解：这是你其他项目通用的模式，应该已存在
- Alembic 迁移需要数据库可达 → 缓解：生成迁移脚本不需要连接数据库，`alembic revision --autogenerate` 仅读取模型元数据

**Autonomy Level:** Full

---

### Task 1: 创建 API Dockerfile — 构建容器镜像

**Depends on:** None
**Files:**
- Create: `stranger-air-sensor-api/Dockerfile`

- [ ] **Step 1: 创建 Dockerfile — 多阶段构建 Flask API 镜像**

```dockerfile
FROM python:3.9-slim AS base

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

EXPOSE 5000

CMD ["python", "-m", "flask", "run", "--host=0.0.0.0", "--port=5000"]
```

- [ ] **Step 2: 创建 .dockerignore — 排除不需要的文件**

```text
__pycache__
*.pyc
*.pyo
.env
*.db
.git
.gitignore
.idea
*.egg-info
dist
build
```

- [ ] **Step 3: 验证 Dockerfile 可构建（不推送）**
Run: `cd /Users/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && docker build -t stranger-air-sensor-api:test . 2>&1 | tail -5`
Expected:
  - Exit code: 0
  - Output contains: "Successfully built" or "Successfully tagged"

- [ ] **Step 4: 提交**
Run: `git add stranger-air-sensor-api/Dockerfile stranger-air-sensor-api/.dockerignore && git commit -m "feat(infra): add Dockerfile for API service"`

---

### Task 2: 创建 k8s 部署清单 — 配置连接到共享 PostgreSQL

**Depends on:** Task 1
**Files:**
- Create: `k8s/namespace.yaml`
- Create: `k8s/configmap.yaml`
- Create: `k8s/secret.yaml`
- Create: `k8s/deployment.yaml`
- Create: `k8s/service.yaml`
- Create: `k8s/ingressroute.yaml`

- [ ] **Step 1: 创建 k8s/namespace.yaml — 命名空间隔离**

```yaml
apiVersion: v1
kind: Namespace
metadata:
  name: stranger-air-sensor
```

- [ ] **Step 2: 创建 k8s/configmap.yaml — 数据库连接参数（非敏感）**

```yaml
apiVersion: v1
kind: ConfigMap
metadata:
  name: stranger-air-sensor-config
  namespace: stranger-air-sensor
data:
  DB_HOST: "postgres.database.svc.cluster.local"
  DB_PORT: "5432"
  DB_USER: "postgres"
  DB_NAME: "stranger_air_sensor"
```

- [ ] **Step 3: 创建 k8s/secret.yaml — 数据库密码（敏感）**

```yaml
apiVersion: v1
kind: Secret
metadata:
  name: stranger-air-sensor-secret
  namespace: stranger-air-sensor
type: Opaque
data:
  DB_PASSWORD: cG9zdGdyZXM=
```

- [ ] **Step 4: 创建 k8s/deployment.yaml — API 服务部署**

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: stranger-air-sensor-api
  namespace: stranger-air-sensor
spec:
  replicas: 1
  selector:
    matchLabels:
      app: stranger-air-sensor-api
  template:
    metadata:
      labels:
        app: stranger-air-sensor-api
    spec:
      containers:
        - name: api
          image: 192.168.1.81:5000/stranger-air-sensor-api:latest
          ports:
            - containerPort: 5000
          envFrom:
            - configMapRef:
                name: stranger-air-sensor-config
            - secretRef:
                name: stranger-air-sensor-secret
          resources:
            requests:
              memory: "128Mi"
              cpu: "100m"
            limits:
              memory: "256Mi"
              cpu: "500m"
```

- [ ] **Step 5: 创建 k8s/service.yaml — ClusterIP 服务暴露**

```yaml
apiVersion: v1
kind: Service
metadata:
  name: stranger-air-sensor-api
  namespace: stranger-air-sensor
spec:
  type: ClusterIP
  ports:
    - port: 5000
      targetPort: 5000
  selector:
    app: stranger-air-sensor-api
```

- [ ] **Step 6: 创建 k8s/ingressroute.yaml — Traefik 入口路由**

```yaml
apiVersion: traefik.io/v1alpha1
kind: IngressRoute
metadata:
  name: stranger-air-sensor-api
  namespace: stranger-air-sensor
spec:
  entryPoints:
    - web
  routes:
    - match: Host(`stranger-air-sensor.local`)
      kind: Rule
      services:
        - name: stranger-air-sensor-api
          port: 5000
```

- [ ] **Step 7: 验证 k8s 清单 YAML 语法**
Run: `cd /Users/cc11001100/github/wireless-sec/stranger-air-sensor && for f in k8s/*.yaml; do python3 -c "import yaml; yaml.safe_load(open('$f'))" && echo "$f: OK"; done`
Expected:
  - Exit code: 0
  - Output contains: "OK" for each file

- [ ] **Step 8: 提交**
Run: `git add k8s/ && git commit -m "feat(infra): add k8s manifests for API deployment with shared PostgreSQL"`

---

### Task 3: 更新配置层 — 支持从独立环境变量拼装 DATABASE_URL

**Depends on:** Task 2
**Files:**
- Modify: `stranger-air-sensor-api/src/config.py`（整个文件）
- Modify: `stranger-air-sensor-api/.env.example`（整个文件）
- Modify: `stranger-air-sensor-api/requirements.txt`（移除 asyncpg）
- Modify: `stranger-air-sensor-api/alembic.ini`（移除硬编码 URL）

- [ ] **Step 1: 更新 config.py — 支持两种配置模式：DATABASE_URL 直接传入或从 DB_HOST/DB_PORT/DB_USER/DB_PASSWORD/DB_NAME 拼装**

文件: `stranger-air-sensor-api/src/config.py`（替换整个文件）

```python
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
import os

from dotenv import load_dotenv

load_dotenv()


def _build_database_url() -> str:
    """从独立环境变量拼装 DATABASE_URL，优先使用 DATABASE_URL 直接传入"""
    direct_url = os.getenv("DATABASE_URL")
    if direct_url:
        return direct_url

    host = os.getenv("DB_HOST", "localhost")
    port = os.getenv("DB_PORT", "5432")
    user = os.getenv("DB_USER", "postgres")
    password = os.getenv("DB_PASSWORD", "postgres")
    name = os.getenv("DB_NAME", "stranger_air_sensor")
    return f"postgresql://{user}:{password}@{host}:{port}/{name}"


DATABASE_URL = _build_database_url()
```

- [ ] **Step 2: 更新 .env.example — 展示两种配置模式**

文件: `stranger-air-sensor-api/.env.example`（替换整个文件）

```text
# 方式一：直接指定 DATABASE_URL（本地开发推荐）
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/stranger_air_sensor

# 方式二：独立环境变量（k8s 部署推荐，由 ConfigMap + Secret 注入）
# DB_HOST=localhost
# DB_PORT=5432
# DB_USER=postgres
# DB_PASSWORD=postgres
# DB_NAME=stranger_air_sensor
```

- [ ] **Step 3: 移除未使用的 asyncpg 依赖**

文件: `stranger-air-sensor-api/requirements.txt`

移除行: `asyncpg==0.29.0`

修改后完整文件:

```text
flask==3.0.3
sqlalchemy==2.0.30
psycopg2-binary==2.9.9
alembic==1.13.1
python-dotenv==1.0.1
scapy==2.5.0
```

- [ ] **Step 4: 清理 alembic.ini — 移除硬编码 URL，仅保留占位**

文件: `stranger-air-sensor-api/alembic.ini`（仅修改 `sqlalchemy.url` 行）

替换行: `sqlalchemy.url = postgresql://postgres:postgres@localhost:5432/stranger_air_sensor`
为: `sqlalchemy.url = driver://user:pass@localhost/dbname`

- [ ] **Step 5: 验证 config.py 两种模式都能正常工作**
Run: `cd /Users/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && python3 -c "from src.config import DATABASE_URL; print('Mode 1 (DATABASE_URL):', DATABASE_URL)" && DB_HOST=postgres.database.svc.cluster.local DB_PORT=5432 DB_USER=postgres DB_PASSWORD=mypassword DB_NAME=stranger_air_sensor DATABASE_URL="" python3 -c "from src.config import DATABASE_URL; print('Mode 2 (component vars):', DATABASE_URL)"`
Expected:
  - Exit code: 0
  - First output contains: "postgresql://postgres:postgres@localhost:5432"
  - Second output contains: "postgresql://postgres:mypassword@postgres.database.svc.cluster.local:5432"

- [ ] **Step 6: 质量门禁检查**
Run: `cd /Users/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && python3 -c "from src.config import DATABASE_URL; print(DATABASE_URL)" && python3 -c "from src.models import Base; print('Models:', list(Base.metadata.tables.keys()))" && python3 -c "from src.db.device_database import engine; print('Engine URL:', engine.url)"`
Expected:
  - Exit code: 0
  - All three imports succeed

- [ ] **Step 7: 提交**
Run: `git add stranger-air-sensor-api/src/config.py stranger-air-sensor-api/.env.example stranger-air-sensor-api/requirements.txt stranger-air-sensor-api/alembic.ini && git commit -m "refactor(config): support DATABASE_URL from component env vars for k8s, remove unused asyncpg"`

---

### Task 4: 生成 Alembic 初始迁移 — 创建数据库 schema

**Depends on:** Task 3
**Files:**
- Create: `stranger-air-sensor-api/alembic/versions/001_initial_schema.py`

- [ ] **Step 1: 生成初始 Alembic 迁移脚本（离线模式，不需要数据库连接）**
Run: `cd /Users/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && python3 -m alembic -c alembic.ini revision --autogenerate -m "initial schema" 2>&1`
Expected:
  - Exit code: 0
  - Output contains: "Generating" and "revision"
  - A new file created in `alembic/versions/`

- [ ] **Step 2: 验证生成的迁移文件包含所有表**
Run: `cd /Users/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && cat alembic/versions/*.py | grep -E "create_table|def upgrade" | head -20`
Expected:
  - Output contains: "devices", "wifis", "device_wifi", "beacon_packages"
  - Exit code: 0

- [ ] **Step 3: 提交**
Run: `git add stranger-air-sensor-api/alembic/versions/ && git commit -m "feat(db): generate initial Alembic migration for PostgreSQL schema"`
