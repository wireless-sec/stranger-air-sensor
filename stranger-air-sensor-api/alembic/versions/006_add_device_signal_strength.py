"""add last_signal_strength to devices

Revision ID: 006
Revises: 005
Create Date: 2026-06-11
"""
from alembic import op
import sqlalchemy as sa

revision = '006'
down_revision = '005'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('devices', sa.Column('last_signal_strength', sa.Integer(), nullable=True))


def downgrade() -> None:
    op.drop_column('devices', 'last_signal_strength')
