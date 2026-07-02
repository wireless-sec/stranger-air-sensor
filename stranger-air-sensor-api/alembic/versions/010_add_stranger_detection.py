"""add stranger detection fields and stranger_alerts table

Revision ID: 010
Revises: 009
Create Date: 2026-06-15
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = '010'
down_revision: Union[str, None] = '009'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # --- devices: recurrence / dwell-time / cooldown tracking ---
    op.add_column('devices', sa.Column('seen_count', sa.Integer(), nullable=False, server_default='0'))
    op.add_column('devices', sa.Column('seen_days', sa.Integer(), nullable=False, server_default='0'))
    op.add_column('devices', sa.Column('last_seen_date', sa.Date(), nullable=True))
    op.add_column('devices', sa.Column('last_alerted_at', sa.DateTime(), nullable=True))
    op.add_column('devices', sa.Column('is_auto_whitelisted', sa.Boolean(), nullable=False, server_default=sa.text('false')))

    # --- stranger_alerts: persistent, deduped alert log ---
    op.create_table(
        'stranger_alerts',
        sa.Column('id', sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column('device_type', sa.String(16), nullable=False),
        sa.Column('device_mac', sa.String(64), nullable=True),
        sa.Column('alert_level', sa.String(16), nullable=False),
        sa.Column('risk_score', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('message', sa.Text(), nullable=True),
        sa.Column('ssid', sa.String(128), nullable=True),
        sa.Column('signal_strength', sa.Integer(), nullable=True),
        sa.Column('cluster_id', sa.Integer(), nullable=True),
        sa.Column('is_resolved', sa.Boolean(), nullable=False, server_default=sa.text('false')),
        sa.Column('resolved_at', sa.DateTime(), nullable=True),
        sa.Column('create_time', sa.DateTime(), nullable=True),
        sa.Column('update_time', sa.DateTime(), nullable=True),
    )
    op.create_index('ix_stranger_alerts_mac', 'stranger_alerts', ['device_mac'])
    op.create_index('ix_stranger_alerts_unresolved', 'stranger_alerts', ['is_resolved'])


def downgrade() -> None:
    op.drop_index('ix_stranger_alerts_unresolved', table_name='stranger_alerts')
    op.drop_index('ix_stranger_alerts_mac', table_name='stranger_alerts')
    op.drop_table('stranger_alerts')
    op.drop_column('devices', 'is_auto_whitelisted')
    op.drop_column('devices', 'last_alerted_at')
    op.drop_column('devices', 'last_seen_date')
    op.drop_column('devices', 'seen_days')
    op.drop_column('devices', 'seen_count')
