# MongoDB Data Structure

The backend application uses MongoDB to store data. Below is the structure of the collections and documents.

## Collections

### 1. `users`
Stores user account information.

**Fields:**
- `_id`: ObjectId (MongoDB default)
- `user_id`: String (UUID hex) - **Unique Index**
- `email`: String - **Unique Index**
- `hashed_password`: String (Salted PBKDF2 hash)
- `created_at`: DateTime (UTC)

**Example:**
```json
{
  "user_id": "a1b2c3d4e5f6...",
  "email": "user@example.com",
  "hashed_password": "base64encodedhash...",
  "created_at": "2023-10-27T10:00:00Z"
}
```

### 2. `licenses`
Stores license information and current device binding.

**Fields:**
- `_id`: ObjectId
- `license_id`: String (e.g., "LIC-1234ABCD") - **Unique Index**
- `user_id`: String (Reference to `users.user_id`) - **Index**
- `license_type`: String (e.g., "basic", "pro")
- `features`: Array of Strings (e.g., ["basic_sync"])
- `issued_at`: DateTime (UTC)
- `expires_at`: DateTime (UTC) or `null`
- `fingerprint`: Object or `null` (Current device hardware fingerprint)
  - `version`: Integer
  - `hash`: String - **Index**
  - `components`: Object
    - `system_uuid`: String
    - `disk_serial`: String
    - `mac_address`: String
    - `os_install_id`: String
    - `cpu_info`: String
- `match_score`: Float or `null`

**Indexes:**
- `user_id`: Ascending
- `fingerprint.hash`: Ascending

**Example:**
```json
{
  "license_id": "LIC-8F2A9C1D",
  "user_id": "a1b2c3d4e5f6...",
  "license_type": "basic",
  "features": ["basic_sync"],
  "issued_at": "2023-10-27T10:00:00Z",
  "expires_at": null,
  "fingerprint": {
    "version": 1,
    "hash": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    "components": { ... }
  },
  "match_score": 1.0
}
```

### 3. `systems`
Audit log of systems that have activated or attempted to activate a license.

**Fields:**
- `_id`: ObjectId
- `system_id`: String (UUID hex) - **Unique Index**
- `license_id`: String (Reference to `licenses.license_id`) - **Index**
- `system_uuid`: String
- `disk_serial`: String
- `mac_address`: String
- `cpu_info`: String
- `os_install_id`: String
- `fingerprint_hash`: String
- `created_at`: DateTime (UTC)

**Example:**
```json
{
  "system_id": "9876543210...",
  "license_id": "LIC-8F2A9C1D",
  "system_uuid": "UUID-...",
  "disk_serial": "S12345",
  "mac_address": "00:1A:...",
  "created_at": "2023-10-27T10:05:00Z"
}
```

### 4. `sessions`
Active user sessions. Documents automatically expire.

**Fields:**
- `id`: ObjectId
- `token`: String (Secure random token) - **Unique Index**
- `user_id`: String (Reference to `users.user_id`)
- `created_at`: DateTime (UTC) - **TTL Index (expires after 4 hours)**

**Example:**
```json
{
  "token": "secure_random_string...",
  "user_id": "a1b2c3d4e5f6...",
  "created_at": "2023-10-27T12:00:00Z"
}
```

## Relationships

- **User -> Licenses**: One-to-Many (via `user_id`)
- **User -> Sessions**: One-to-Many (via `user_id`)
- **License -> Systems**: One-to-Many (via `license_id`)
