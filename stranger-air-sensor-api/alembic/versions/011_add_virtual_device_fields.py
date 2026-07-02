"""add virtual-device reconciliation fields to device_clusters

Revision ID: 011
Revises: 010
Create Date: 2026-06-16
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = '011'
down_revision: Union[str, None] = '010'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('device_clusters', sa.Column('ie_fingerprint', sa.Text(), nullable=True))
    op.add_column('device_clusters', sa.Column('vendor_guess', sa.String(64), nullable=True))
    op.add_column('device_clusters', sa.Column('confidence', sa.Float(), nullable=False, server_default='1.0'))
    op.add_column('device_clusters', sa.Column('is_known', sa.Boolean(), nullable=False, server_default=sa.text('false')))
    op.add_column('device_clusters', sa.Column('last_sequence_number', sa.Integer(), nullable=True))
    op.add_column('device_clusters', sa.Column('rotation_count', sa.Integer(), nullable=False, server_default='1'))


def downgrade() -> None:
    for col in ('rotation_count', 'last_sequence_number', 'is_known', 'confidence', 'vendor_guess', 'ie_fingerprint'):
        op.drop_column('device_clusters', col)
