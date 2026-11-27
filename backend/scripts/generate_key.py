"""Print a new Fernet key for CREDENTIAL_ENCRYPTION_KEYS and a JWT secret."""

import secrets

from cryptography.fernet import Fernet

if __name__ == "__main__":
    print(f"CREDENTIAL_ENCRYPTION_KEYS={Fernet.generate_key().decode()}")
    print(f"JWT_SECRET={secrets.token_urlsafe(48)}")
