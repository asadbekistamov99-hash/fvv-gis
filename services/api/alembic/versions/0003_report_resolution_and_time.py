"""add the staff answer and the time of writing to citizen reports

Revision ID: 0003
Revises: 0002
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = '0003'
down_revision: Union[str, None] = '0002'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('citizen_reports', sa.Column('resolution', sa.Text(), nullable=True))
    op.add_column('citizen_reports', sa.Column('reported_at', sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column('citizen_reports', 'reported_at')
    op.drop_column('citizen_reports', 'resolution')
