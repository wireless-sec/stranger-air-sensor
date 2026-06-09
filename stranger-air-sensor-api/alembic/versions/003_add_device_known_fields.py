"""add is_known and is_random_mac to devices

Revision ID: 003
Revises: 002
Create Date: 2026-06-09
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = '003'
down_revision: Union[str, None] = '002'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('devices', sa.Column('is_known', sa.Boolean(), nullable=False, server_default=sa.text('false')))
    op.add_column('devices', sa.Column('is_random_mac', sa.Boolean(), nullable=False, server_default=sa.text('false')))


def downgrade() -> None:
    op.drop_column('devices', 'is_random_mac')
    op.drop_column('devices', 'is_known')
