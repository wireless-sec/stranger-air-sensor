"""add ble_devices table

Revision ID: 004
Revises: 003
Create Date: 2026-06-11
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = '004'
down_revision: Union[str, None] = '003'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'ble_devices',
        sa.Column('id', sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column('mac_address', sa.String(17), unique=True, nullable=False),
        sa.Column('name', sa.String(200), nullable=True),
        sa.Column('device_type', sa.String(50), nullable=True),
        sa.Column('is_known', sa.Boolean(), nullable=False, server_default=sa.text('false')),
        sa.Column('is_random_mac', sa.Boolean(), nullable=False, server_default=sa.text('false')),
        sa.Column('last_signal_strength', sa.Integer(), nullable=True),
        sa.Column('create_time', sa.DateTime(), server_default=sa.func.now()),
        sa.Column('update_time', sa.DateTime(), server_default=sa.func.now()),
    )
    op.create_index('ix_ble_devices_mac_address', 'ble_devices', ['mac_address'])


def downgrade() -> None:
    op.drop_index('ix_ble_devices_mac_address', table_name='ble_devices')
    op.drop_table('ble_devices')
