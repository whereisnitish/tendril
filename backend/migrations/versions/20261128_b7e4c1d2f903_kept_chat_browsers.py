"""keep chat browsers open between messages: idle status, conversation link, idle deadline

Revision ID: b7e4c1d2f903
Revises: 9d3f6b2e8a41
Create Date: 2026-11-28 20:10:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'b7e4c1d2f903'
down_revision: Union[str, Sequence[str], None] = '9d3f6b2e8a41'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    # A new enum value can't be used in the transaction that adds it.
    with op.get_context().autocommit_block():
        op.execute("ALTER TYPE browser_session_status ADD VALUE IF NOT EXISTS 'idle'")
    op.add_column('browser_sessions', sa.Column('conversation_id', sa.UUID(), nullable=True))
    op.add_column('browser_sessions', sa.Column('idle_until', sa.DateTime(timezone=True), nullable=True))
    op.create_foreign_key(
        op.f('fk_browser_sessions_conversation_id_conversations'), 'browser_sessions', 'conversations', ['conversation_id'], ['id'], ondelete='SET NULL'
    )
    op.create_index('ix_browser_sessions_conversation_status', 'browser_sessions', ['conversation_id', 'status'], unique=False)


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index('ix_browser_sessions_conversation_status', table_name='browser_sessions')
    op.drop_constraint(op.f('fk_browser_sessions_conversation_id_conversations'), 'browser_sessions', type_='foreignkey')
    op.drop_column('browser_sessions', 'idle_until')
    op.drop_column('browser_sessions', 'conversation_id')
    # Postgres can't drop an enum value: rebuild the type without 'idle'.
    op.execute("UPDATE browser_sessions SET status = 'closed' WHERE status = 'idle'")
    op.execute("ALTER TYPE browser_session_status RENAME TO browser_session_status_old")
    op.execute("CREATE TYPE browser_session_status AS ENUM ('starting', 'ready', 'paused', 'takeover', 'closed', 'error')")
    op.execute(
        "ALTER TABLE browser_sessions ALTER COLUMN status TYPE browser_session_status "
        "USING status::text::browser_session_status"
    )
    op.execute("DROP TYPE browser_session_status_old")
