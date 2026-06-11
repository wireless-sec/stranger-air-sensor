"""add signal_readings table

Revision ID: 009
Revises: 008
Create Date: 2026-06-12
"""
from alembic import op
import sqlalchemy as sa

revision = '009'
down_revision = '008'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        'signal_readings',
        sa.Column('id', sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column('sensor_id', sa.String(64), nullable=False),
        sa.Column('device_mac', sa.String(17), nullable=False),
        sa.Column('signal_strength', sa.Integer(), nullable=True),
        sa.Column('distance', sa.Float(), nullable=True),
        sa.Column('create_time', sa.DateTime(), nullable=True),
        sa.Column('update_time', sa.DateTime(), nullable=True),
    )
    op.create_index('ix_signal_readings_sensor_device', 'signal_readings', ['sensor_id', 'device_mac'])


def downgrade() -> None:
    op.drop_index('ix_signal_readings_sensor_device')
    op.drop_table('signal_readings')
