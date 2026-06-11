"""add cell_towers table

Revision ID: 007
Revises: 006
Create Date: 2026-06-11
"""
from alembic import op
import sqlalchemy as sa

revision = '007'
down_revision = '006'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        'cell_towers',
        sa.Column('id', sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column('mcc', sa.Integer(), nullable=True),
        sa.Column('mnc', sa.Integer(), nullable=True),
        sa.Column('lac', sa.Integer(), nullable=True),
        sa.Column('cell_id', sa.Integer(), nullable=True),
        sa.Column('arfcn', sa.Integer(), nullable=True),
        sa.Column('pci', sa.Integer(), nullable=True),
        sa.Column('band', sa.String(20), nullable=True),
        sa.Column('frequency_hz', sa.Integer(), nullable=True),
        sa.Column('signal_strength', sa.Integer(), nullable=True),
        sa.Column('network_type', sa.String(10), nullable=True),
        sa.Column('is_known', sa.Boolean(), default=False, nullable=False),
        sa.Column('source', sa.String(20), nullable=True),
        sa.Column('create_time', sa.DateTime(), nullable=True),
        sa.Column('update_time', sa.DateTime(), nullable=True),
    )


def downgrade() -> None:
    op.drop_table('cell_towers')
