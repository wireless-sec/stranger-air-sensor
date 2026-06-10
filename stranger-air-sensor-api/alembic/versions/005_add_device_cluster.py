# stranger-air-sensor-api/alembic/versions/005_add_device_cluster.py
"""add device_clusters table and cluster_id to devices

Revision ID: 005
Revises: 004
Create Date: 2026-06-11
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = '005'
down_revision: Union[str, None] = '004'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'device_clusters',
        sa.Column('id', sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column('label', sa.String(100), nullable=False, server_default='未命名聚类'),
        sa.Column('ssid_fingerprint', sa.Text(), nullable=False, server_default=''),
        sa.Column('signal_min', sa.Integer(), nullable=True),
        sa.Column('signal_max', sa.Integer(), nullable=True),
        sa.Column('is_confirmed', sa.Boolean(), nullable=False, server_default=sa.text('false')),
        sa.Column('create_time', sa.DateTime(), server_default=sa.func.now()),
        sa.Column('update_time', sa.DateTime(), server_default=sa.func.now()),
    )
    op.add_column('devices', sa.Column(
        'cluster_id', sa.Integer(),
        sa.ForeignKey('device_clusters.id'),
        nullable=True,
    ))
    op.create_index('ix_devices_cluster_id', 'devices', ['cluster_id'])


def downgrade() -> None:
    op.drop_index('ix_devices_cluster_id', table_name='devices')
    op.drop_column('devices', 'cluster_id')
    op.drop_table('device_clusters')
