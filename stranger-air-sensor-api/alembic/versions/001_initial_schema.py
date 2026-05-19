"""initial schema

Revision ID: 001
Revises:
Create Date: 2026-05-19
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = '001'
down_revision: Union[str, None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'devices',
        sa.Column('id', sa.Integer(), autoincrement=True, nullable=False),
        sa.Column('mac_address', sa.String(length=17), nullable=False),
        sa.Column('create_time', sa.DateTime(), server_default=sa.func.now()),
        sa.Column('update_time', sa.DateTime(), server_default=sa.func.now()),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('mac_address'),
    )
    op.create_index('ix_devices_mac_address', 'devices', ['mac_address'])

    op.create_table(
        'wifis',
        sa.Column('id', sa.Integer(), autoincrement=True, nullable=False),
        sa.Column('ssid', sa.String(), nullable=False),
        sa.Column('last_active_time', sa.DateTime(), server_default=sa.func.now()),
        sa.Column('create_time', sa.DateTime(), server_default=sa.func.now()),
        sa.Column('update_time', sa.DateTime(), server_default=sa.func.now()),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('ssid'),
    )

    op.create_table(
        'beacon_packages',
        sa.Column('id', sa.Integer(), autoincrement=True, nullable=False),
        sa.Column('ssid', sa.String(), nullable=True),
        sa.Column('bssid', sa.String(length=17), nullable=False),
        sa.Column('capabilities', sa.String(), nullable=True),
        sa.Column('timestamp', sa.BigInteger(), nullable=True),
        sa.Column('beacon_interval', sa.Integer(), nullable=True),
        sa.Column('create_time', sa.DateTime(), server_default=sa.func.now()),
        sa.Column('update_time', sa.DateTime(), server_default=sa.func.now()),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index('ix_beacon_packages_bssid', 'beacon_packages', ['bssid'])

    op.create_table(
        'device_wifi',
        sa.Column('id', sa.Integer(), autoincrement=True, nullable=False),
        sa.Column('device_id', sa.Integer(), nullable=False),
        sa.Column('wifi_id', sa.Integer(), nullable=False),
        sa.Column('create_time', sa.DateTime(), server_default=sa.func.now()),
        sa.Column('update_time', sa.DateTime(), server_default=sa.func.now()),
        sa.ForeignKeyConstraint(['device_id'], ['devices.id']),
        sa.ForeignKeyConstraint(['wifi_id'], ['wifis.id']),
        sa.PrimaryKeyConstraint('id'),
    )


def downgrade() -> None:
    op.drop_table('device_wifi')
    op.drop_index('ix_beacon_packages_bssid', table_name='beacon_packages')
    op.drop_table('beacon_packages')
    op.drop_table('wifis')
    op.drop_index('ix_devices_mac_address', table_name='devices')
    op.drop_table('devices')
