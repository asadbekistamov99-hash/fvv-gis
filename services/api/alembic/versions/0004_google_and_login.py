"""sign in with Google or a login and password instead of SMS codes

Employees keep their phone number as their login until an administrator gives them a password.
Citizens who had registered by phone cannot be matched to a Google account; their records stay.

Revision ID: 0004
Revises: 0003
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = '0004'
down_revision: Union[str, None] = '0003'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('users', sa.Column('login', sa.String(length=80), nullable=True))
    op.add_column('users', sa.Column('google_sub', sa.String(length=255), nullable=True))
    op.add_column('users', sa.Column('email', sa.String(length=320), nullable=True))
    # The number is now an optional, unverified contact detail, so two people may give the same one.
    op.alter_column('users', 'phone', existing_type=sa.String(length=80), nullable=True)
    op.execute("UPDATE users SET phone = NULL WHERE phone LIKE 'deleted:%'")
    op.execute("UPDATE users SET login = phone WHERE role <> 'citizen'")
    op.create_index('ix_users_login', 'users', ['login'], unique=True)
    op.create_index('ix_users_google_sub', 'users', ['google_sub'], unique=True)
    op.drop_index('ix_users_phone', table_name='users')
    op.drop_column('users', 'phone_verified_at')

    op.drop_table('otp_challenges')
    op.create_table(
        'mfa_challenges',
        sa.Column('id', sa.String(length=36), nullable=False),
        sa.Column('user_id', sa.String(length=36), nullable=False),
        sa.Column('attempts', sa.Integer(), nullable=False),
        sa.Column('expires_at', sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(['user_id'], ['users.id']),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index('ix_mfa_challenges_user_id', 'mfa_challenges', ['user_id'], unique=False)
    op.execute('GRANT SELECT, INSERT, UPDATE, DELETE ON mfa_challenges TO fvv_runtime')


def downgrade() -> None:
    op.drop_table('mfa_challenges')
    op.create_table(
        'otp_challenges',
        sa.Column('phone', sa.String(length=20), nullable=False),
        sa.Column('purpose', sa.String(length=20), nullable=False),
        sa.Column('code_hash', sa.String(length=64), nullable=False),
        sa.Column('registration_data', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column('attempts', sa.Integer(), nullable=False),
        sa.Column('expires_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('consumed_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('id', sa.String(length=36), nullable=False),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index('ix_otp_challenges_phone', 'otp_challenges', ['phone'], unique=False)
    op.execute('GRANT SELECT, INSERT, UPDATE, DELETE ON otp_challenges TO fvv_runtime')
    op.add_column('users', sa.Column('phone_verified_at', sa.DateTime(timezone=True), nullable=True))
    # Missing and repeated numbers cannot be kept under the old unique, mandatory column.
    op.execute("""
        UPDATE users SET phone = 'none:' || id
        WHERE phone IS NULL OR id NOT IN (SELECT min(id) FROM users WHERE phone IS NOT NULL GROUP BY phone)
    """)
    op.create_index('ix_users_phone', 'users', ['phone'], unique=True)
    op.alter_column('users', 'phone', existing_type=sa.String(length=80), nullable=False)
    op.drop_index('ix_users_google_sub', table_name='users')
    op.drop_index('ix_users_login', table_name='users')
    op.drop_column('users', 'email')
    op.drop_column('users', 'google_sub')
    op.drop_column('users', 'login')
