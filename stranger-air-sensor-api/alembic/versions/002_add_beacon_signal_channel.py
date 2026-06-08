"""add signal_strength and channel to beacon_packages

Revision ID: 002
Revises: 001
Create Date: 2026-06-09
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = '002'
down_revision: Union[str, None] = '001'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('beacon_packages', sa.Column('signal_strength', sa.Integer(), nullable=True))
    op.add_column('beacon_packages', sa.Column('channel', sa.Integer(), nullable=True))


def downgrade() -> None:
    op.drop_column('beacon_packages', 'channel')
    op.drop_column('beacon_packages', 'signal_strength')
