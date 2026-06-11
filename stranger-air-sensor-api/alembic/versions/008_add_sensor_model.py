"""add sensors table

Revision ID: 008
Revises: 007
Create Date: 2026-06-12
"""
from alembic import op
import sqlalchemy as sa

revision = '008'
down_revision = '007'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        'sensors',
        sa.Column('id', sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column('sensor_id', sa.String(64), unique=True, nullable=False),
        sa.Column('name', sa.String(100), nullable=True),
        sa.Column('pos_x', sa.Float(), nullable=True),
        sa.Column('pos_y', sa.Float(), nullable=True),
        sa.Column('is_active', sa.Boolean(), default=True, nullable=False),
        sa.Column('create_time', sa.DateTime(), nullable=True),
        sa.Column('update_time', sa.DateTime(), nullable=True),
    )


def downgrade() -> None:
    op.drop_table('sensors')
