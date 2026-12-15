"""add repos.error so a failed index can explain itself

Revision ID: 002
Revises: 001
Create Date: 2026-11-27
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "002"
down_revision: Union[str, None] = "001"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("repos", sa.Column("error", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("repos", "error")
