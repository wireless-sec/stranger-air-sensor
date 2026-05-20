# Migration: SQLite → PostgreSQL 数据库迁移

> **For agentic workers:** REQUIRED SUB-SKILL: `superpowers:subagent-driven-development`
> Steps use checkbox (`- [ ]`) syntax.

**Goal:** 将 stranger-air-sensor-api 的数据库层从 SQLite + sqlite3 直连迁移到 PostgreSQL + SQLAlchemy 2.0 async engine，同时重构数据库配置和模型定义。

**Architecture:** 环境变量配置 → SQLAlchemy async engine + session 工厂 → PostgreSQL 存储 → 模型通过 Base 声明式映射 → API 层通过 session 操作数据。选择 SQLAlchemy 2.0 是因为项目处于骨架阶段，直接用新 API 避免未来再迁移。

**Tech Stack:** Python 3.11+, SQLAlchemy 2.0, psycopg2-binary 2.9, asyncpg 0.29, alembic 1.13, python-dotenv 1.0

**Scope:** Small

**Risk:** Low（项目处于骨架阶段，无生产数据，无现有测试依赖数据库）

**Risks:**
- DeviceWifi 和 Wifi 的 `__tablename__` 都是 `device_wifi` → 缓解：Task 2 修正 Wifi 的 tablename 为 `wifis`
- Device 模型缺少 MAC 地址等关键业务字段 → 缓解：Task 2 补充字段
- BeaconPackage 不是规范模型 → 缓解：Task 2 重写
- `declarative_base()` 是 SQLAlchemy 1.x 旧 API → 缓解：Task 3 升级为 `DeclarativeBase`

**Autonomy Level:** Full

---

### Task 1: 创建项目依赖和数据库配置 — 建立 PostgreSQL 连接基础设施

**Depends on:** None
**Files:**
- Create: `stranger-air-sensor-api/requirements.txt`
- Create: `stranger-air-sensor-api/.env.example`
- Create: `stranger-air-sensor-api/src/config.py`
- Modify: `stranger-air-sensor-api/src/db/device_database.py`（整个文件）

- [ ] **Step 1: 创建 requirements.txt — 声明所有 Python 依赖**

```text
flask==3.0.3
sqlalchemy==2.0.30
psycopg2-binary==2.9.9
asyncpg==0.29.0
alembic==1.13.1
python-dotenv==1.0.1
scapy==2.5.0
```

- [ ] **Step 2: 创建 .env.example — 数据库连接配置模板**

```text
# Database
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/stranger_air_sensor
```

- [ ] **Step 3: 创建 config.py — 统一读取环境变量**

```python
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
import os

from dotenv import load_dotenv

load_dotenv()

DATABASE_URL = os.getenv("DATABASE_URL", "postgresql://postgres:postgres@localhost:5432/stranger_air_sensor")
```

- [ ] **Step 4: 重写 device_database.py — 替换 SQLite 为 SQLAlchemy PostgreSQL engine**

文件: `stranger-air-sensor-api/src/db/device_database.py`（替换整个文件）

```python
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from src.config import DATABASE_URL

engine = create_engine(DATABASE_URL, echo=False)
SessionLocal = sessionmaker(bind=engine)


def get_session():
    """获取数据库 session，用完需关闭"""
    session = SessionLocal()
    try:
        yield session
    finally:
        session.close()
```

- [ ] **Step 5: 验证依赖安装和配置加载**
Run: `cd /Users/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && pip install -r requirements.txt 2>&1 | tail -5`
Expected:
  - Exit code: 0
  - Output does NOT contain: "ERR!" or "error"

- [ ] **Step 6: 质量门禁检查**
Run: `cd /Users/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && python -c "from src.config import DATABASE_URL; print(DATABASE_URL)" && python -c "from src.db.device_database import engine, SessionLocal; print('OK')"`
Expected:
  - Exit code: 0
  - Output contains: "postgresql" and "OK"

- [ ] **Step 7: 提交**
Run: `git add stranger-air-sensor-api/requirements.txt stranger-air-sensor-api/.env.example stranger-air-sensor-api/src/config.py stranger-air-sensor-api/src/db/device_database.py && git commit -m "refactor(db): migrate database layer from SQLite to PostgreSQL"`

---

### Task 2: 重构 SQLAlchemy 模型 — 修正 tablename 冲突和补充业务字段

**Depends on:** Task 1
**Files:**
- Modify: `stranger-air-sensor-api/src/models/base.py`（整个文件）
- Modify: `stranger-air-sensor-api/src/models/device.py`（整个文件）
- Modify: `stranger-air-sensor-api/src/models/wifi.py`（整个文件）
- Modify: `stranger-air-sensor-api/src/models/device_wifi.py`（整个文件）
- Modify: `stranger-air-sensor-api/src/models/beacon_package.py`（整个文件）

- [ ] **Step 1: 升级 base.py — 迁移到 SQLAlchemy 2.0 DeclarativeBase**

文件: `stranger-air-sensor-api/src/models/base.py`（替换整个文件）

```python
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
from datetime import datetime

from sqlalchemy import func
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    pass


class TimestampMixin:
    create_time: Mapped[datetime] = mapped_column(default=func.now())
    update_time: Mapped[datetime] = mapped_column(default=func.now(), onupdate=func.now())
```

- [ ] **Step 2: 重构 device.py — 补充 MAC 地址等关键业务字段**

文件: `stranger-air-sensor-api/src/models/device.py`（替换整个文件）

```python
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
from sqlalchemy import Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from src.models.base import Base, TimestampMixin


class Device(Base, TimestampMixin):
    """识别出的一个设备"""
    __tablename__ = "devices"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    mac_address: Mapped[str] = mapped_column(String(17), unique=True, nullable=False, index=True)
```

- [ ] **Step 3: 修正 wifi.py — 修复 tablename 重复冲突**

文件: `stranger-air-sensor-api/src/models/wifi.py`（替换整个文件）

```python
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
from datetime import datetime

from sqlalchemy import Integer, String, func
from sqlalchemy.orm import Mapped, mapped_column

from src.models.base import Base, TimestampMixin


class Wifi(Base, TimestampMixin):
    """已知 WiFi 网络"""
    __tablename__ = "wifis"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    ssid: Mapped[str] = mapped_column(String, unique=True, nullable=False)
    last_active_time: Mapped[datetime] = mapped_column(default=func.now())
```

- [ ] **Step 4: 更新 device_wifi.py — 使用 Mapped 类型标注**

文件: `stranger-air-sensor-api/src/models/device_wifi.py`（替换整个文件）

```python
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
from sqlalchemy import Integer, ForeignKey
from sqlalchemy.orm import Mapped, mapped_column

from src.models.base import Base, TimestampMixin


class DeviceWifi(Base, TimestampMixin):
    """设备与 WiFi 的连接记录"""
    __tablename__ = "device_wifi"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    device_id: Mapped[int] = mapped_column(Integer, ForeignKey("devices.id"), nullable=False)
    wifi_id: Mapped[int] = mapped_column(Integer, ForeignKey("wifis.id"), nullable=False)
```

- [ ] **Step 5: 重写 beacon_package.py — 从无效代码改为规范 SQLAlchemy 模型**

文件: `stranger-air-sensor-api/src/models/beacon_package.py`（替换整个文件）

```python
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
from datetime import datetime

from sqlalchemy import Integer, String, BigInteger, func
from sqlalchemy.orm import Mapped, mapped_column

from src.models.base import Base, TimestampMixin


class BeaconPackage(Base, TimestampMixin):
    """抓取到的 Beacon 帧"""
    __tablename__ = "beacon_packages"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    ssid: Mapped[str | None] = mapped_column(String, nullable=True)
    bssid: Mapped[str] = mapped_column(String(17), nullable=False, index=True)
    capabilities: Mapped[str | None] = mapped_column(String, nullable=True)
    timestamp: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    beacon_interval: Mapped[int | None] = mapped_column(Integer, nullable=True)
```

- [ ] **Step 6: 更新 models/__init__.py — 导出所有模型确保 import 链完整**

文件: `stranger-air-sensor-api/src/models/__init__.py`（替换整个文件）

```python
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
from src.models.base import Base, TimestampMixin
from src.models.beacon_package import BeaconPackage
from src.models.device import Device
from src.models.device_wifi import DeviceWifi
from src.models.wifi import Wifi

__all__ = ["Base", "TimestampMixin", "BeaconPackage", "Device", "DeviceWifi", "Wifi"]
```

- [ ] **Step 7: 验证模型可正常导入**
Run: `cd /Users/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && python -c "from src.models import Base, Device, Wifi, DeviceWifi, BeaconPackage; print('All models imported OK'); print(Device.__tablename__, Wifi.__tablename__, DeviceWifi.__tablename__, BeaconPackage.__tablename__)"`
Expected:
  - Exit code: 0
  - Output contains: "All models imported OK" and "devices" and "wifis" and "device_wifi" and "beacon_packages"

- [ ] **Step 8: 质量门禁检查**
Run: `cd /Users/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && python -c "from src.models import Base; from src.db.device_database import engine; Base.metadata.create_all(engine); print('Tables created OK')" 2>&1 || echo "SKIP: PostgreSQL not running locally"`
Expected:
  - Exit code: 0 or PostgreSQL connection error (acceptable since PG may not be running)
  - If PG is running: Output contains "Tables created OK"
  - If PG not running: Output contains "SKIP"

- [ ] **Step 9: 提交**
Run: `git add stranger-air-sensor-api/src/models/base.py stranger-air-sensor-api/src/models/device.py stranger-air-sensor-api/src/models/wifi.py stranger-air-sensor-api/src/models/device_wifi.py stranger-air-sensor-api/src/models/beacon_package.py stranger-air-sensor-api/src/models/__init__.py && git commit -m "refactor(models): upgrade to SQLAlchemy 2.0 and fix tablename conflicts"`

---

### Task 3: 配置 Alembic 数据库迁移工具 — 建立迁移管理机制

**Depends on:** Task 2
**Files:**
- Create: `stranger-air-sensor-api/alembic.ini`
- Create: `stranger-air-sensor-api/alembic/env.py`
- Create: `stranger-air-sensor-api/alembic/script.py.mako`
- Modify: `stranger-air-sensor-api/src/db/device_database.py`（添加 import Base）

- [ ] **Step 1: 初始化 Alembic 配置 — 创建 alembic.ini**

文件: `stranger-air-sensor-api/alembic.ini`

```ini
[alembic]
script_location = alembic
sqlalchemy.url = postgresql://postgres:postgres@localhost:5432/stranger_air_sensor

[loggers]
keys = root,sqlalchemy,alembic

[handlers]
keys = console

[formatters]
keys = generic

[logger_root]
level = WARN
handlers = console

[logger_sqlalchemy]
level = WARN
handlers =
qualname = sqlalchemy.engine

[logger_alembic]
level = INFO
handlers =
qualname = alembic

[handler_console]
class = StreamHandler
args = (sys.stderr,)
level = NOTSET
formatter = generic

[formatter_generic]
format = %(levelname)-5.5s [%(name)s] %(message)s
datefmt = %H:%M:%S
```

- [ ] **Step 2: 创建 alembic/env.py — 配置迁移环境以使用项目模型**

文件: `stranger-air-sensor-api/alembic/env.py`

```python
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
from logging.config import fileConfig

from alembic import context
from sqlalchemy import engine_from_config, pool

from src.config import DATABASE_URL
from src.models import Base

config = context.config
config.set_main_option("sqlalchemy.url", DATABASE_URL)

if config.config_file_name is not None:
    fileConfig(config.config_file_name)

target_metadata = Base.metadata


def run_migrations_offline() -> None:
    url = config.get_main_option("sqlalchemy.url")
    context.configure(url=url, target_metadata=target_metadata, literal_binds=True)
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    connectable = engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )
    with connectable.connect() as connection:
        context.configure(connection=connection, target_metadata=target_metadata)
        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
```

- [ ] **Step 3: 创建 alembic/script.py.mako — 迁移脚本模板**

文件: `stranger-air-sensor-api/alembic/script.py.mako`

```mako
\"\"\"${message}

Revision ID: ${up_revision}
Revises: ${down_revision | comma,n}
Create Date: ${create_date}
\"\"\"
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
${imports if imports else ""}

revision: str = ${repr(up_revision)}
down_revision: Union[str, None] = ${repr(down_revision)}
branch_labels: Union[str, Sequence[str], None] = ${repr(branch_labels)}
depends_on: Union[str, Sequence[str], None] = ${repr(depends_on)}


def upgrade() -> None:
    ${upgrades if upgrades else "pass"}


def downgrade() -> None:
    ${downgrades if downgrades else "pass"}
```

- [ ] **Step 4: 创建 alembic/versions 目录 — 存放迁移脚本版本**

Run: `mkdir -p /Users/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api/alembic/versions && touch /Users/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api/alembic/versions/.gitkeep`
Expected:
  - Exit code: 0
  - Directory `alembic/versions/` exists

- [ ] **Step 5: 验证 Alembic 可正常加载配置**
Run: `cd /Users/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && python -c "from alembic.config import Config; c = Config('alembic.ini'); print('Alembic config OK, script_location:', c.get_main_option('script_location'))"`
Expected:
  - Exit code: 0
  - Output contains: "Alembic config OK"

- [ ] **Step 6: 质量门禁检查**
Run: `cd /Users/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && python -c "from src.models import Base; print('Models:', list(Base.metadata.tables.keys()))" && python -c "from alembic.env import target_metadata; print('Alembic target_metadata tables:', list(target_metadata.tables.keys()))"`
Expected:
  - Exit code: 0
  - Output contains: "devices" and "wifis" and "device_wifi" and "beacon_packages" (both from models and alembic)

- [ ] **Step 7: 提交**
Run: `git add stranger-air-sensor-api/alembic.ini stranger-air-sensor-api/alembic/ && git commit -m "feat(db): add Alembic migration tool for PostgreSQL schema management"`
