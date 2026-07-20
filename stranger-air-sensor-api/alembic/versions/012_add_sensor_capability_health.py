"""add sensor capabilities, heartbeat and version fields

Revision ID: 012
Revises: 011
Create Date: 2026-07-20
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = '012'
down_revision: Union[str, None] = '011'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('sensors', sa.Column('capabilities', sa.Text(), nullable=True,
                                       server_default='[]'))
    op.add_column('sensors', sa.Column('last_heartbeat_at', sa.DateTime(), nullable=True))
    op.add_column('sensors', sa.Column('heartbeat_timeout_sec', sa.Integer(),
                                        nullable=False, server_default='120'))
    op.add_column('sensors', sa.Column('version', sa.String(32), nullable=True))
    op.add_column('sensors', sa.Column('last_seen_sensor_type', sa.String(16), nullable=True))


def downgrade() -> None:
    op.drop_column('sensors', 'last_seen_sensor_type')
    op.drop_column('sensors', 'version')
    op.drop_column('sensors', 'heartbeat_timeout_sec')
    op.drop_column('sensors', 'last_heartbeat_at')
    op.drop_column('sensors', 'capabilities')
