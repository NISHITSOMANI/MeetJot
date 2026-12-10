# PostgreSQL Setup Guide

## Overview
The portal backend has been migrated from JSON file storage to PostgreSQL database for production use.

## Database Schema

### Tables Created Automatically

#### users
- `user_id` VARCHAR(255) PRIMARY KEY
- `email` VARCHAR(255) UNIQUE NOT NULL
- `hashed_password` VARCHAR(255) NOT NULL
- `created_at` TIMESTAMP
- `updated_at` TIMESTAMP

#### licenses
- `license_id` VARCHAR(255) PRIMARY KEY
- `user_id` VARCHAR(255) FOREIGN KEY → users(user_id)
- `license_type` VARCHAR(50)
- `features` TEXT[]
- `fingerprint` VARCHAR(255)
- `issued_at` TIMESTAMP
- `expires_at` TIMESTAMP
- `is_active` BOOLEAN
- `last_match_score` FLOAT

#### systems
- `system_id` VARCHAR(255) PRIMARY KEY
- `license_id` VARCHAR(255) FOREIGN KEY → licenses(license_id)
- `system_uuid` VARCHAR(255)
- `disk_serial` VARCHAR(255)
- `mac_address` VARCHAR(255)
- `cpu_info` VARCHAR(500)
- `os_install_id` VARCHAR(255)
- `fingerprint_hash` VARCHAR(64)
- `last_verified` TIMESTAMP
- `created_at` TIMESTAMP

## Setup Instructions

### 1. Install PostgreSQL
Download and install PostgreSQL 15 from: https://www.postgresql.org/download/windows/

During installation:
- Set a password for the `postgres` user
- Default port: 5432
- Create database: `meetjot_db`

### 2. Create Database
Open pgAdmin or psql and run:
```sql
CREATE DATABASE meetjot_db;
```

### 3. Configure Environment
Edit `portal/backend/.env`:
```
DATABASE_URL=postgresql://postgres:YOUR_PASSWORD@localhost:5432/meetjot_db
```
Replace `YOUR_PASSWORD` with your actual PostgreSQL password.

### 4. Install Dependencies
```bash
cd portal/backend
pip install -r requirements.txt
```

### 5. Start Backend
The database tables will be created automatically on first startup:
```bash
cd portal
npm run portal
```

You should see logs like:
```
[DB] Connecting to database...
[DB] ✓ Database connection pool created
[DB] Creating table: users
[DB] ✓ Table 'users' created
[DB] Creating table: licenses
[DB] ✓ Table 'licenses' created
[DB] Creating table: systems
[DB] ✓ Table 'systems' created
[DB] ✓ All tables ready
```

## Migration from JSON

All endpoints have been updated:

### `/auth/register`
- ✅ Creates user in PostgreSQL
- ✅ Creates license in PostgreSQL
- ✅ Returns session token

### `/auth/login`
- ✅ Queries user from PostgreSQL
- ✅ Verifies password
- ✅ Returns session token

### `/dashboard`
- ✅ Fetches licenses from PostgreSQL
- ✅ Returns user email and licenses

### `/license/activate`
- ✅ Updates fingerprint in PostgreSQL
- ✅ Creates system record in PostgreSQL
- ✅ Returns signed license token

### `/license/reset`
- ✅ Clears fingerprint in PostgreSQL
- ✅ Allows reactivation on new machine

## Database Operations

All database operations are in `portal/backend/database.py`:

### Connection Management
- Connection pooling (1-10 connections)
- Automatic connection acquire/release
- Error handling and logging

### CRUD Functions
- `create_user(user_id, email, hashed_password)`
- `get_user_by_email(email)`
- `get_user_by_id(user_id)`
- `create_license(license_id, user_id, license_type, features, expires_at)`
- `get_licenses_by_user(user_id)`
- `get_license_by_id(license_id, user_id)`
- `update_license_fingerprint(license_id, fingerprint, match_score)`
- `reset_license_fingerprint(license_id)`
- `create_system(system_id, license_id, ...)`
- `get_systems_by_license(license_id)`

## Testing

1. Start the backend: `npm run portal`
2. Open frontend: http://localhost:9101
3. Register a new user
4. Login
5. View dashboard
6. Activate license
7. Check PostgreSQL tables to verify data

## Troubleshooting

### Connection Error
```
✗ Database initialization error: could not connect to server
```
**Solution**: Make sure PostgreSQL service is running
```bash
# Windows: Check Services → PostgreSQL
# Or restart service
net start postgresql-x64-15
```

### Authentication Failed
```
✗ Database initialization error: password authentication failed
```
**Solution**: Update DATABASE_URL in `.env` with correct password

### Database Does Not Exist
```
✗ Database initialization error: database "meetjot_db" does not exist
```
**Solution**: Create database in pgAdmin or psql:
```sql
CREATE DATABASE meetjot_db;
```

## Production Considerations

For production deployment:

1. **Environment Variables**: Use secure `.env` file, never commit to git
2. **Connection Pooling**: Already configured (10 max connections)
3. **Indexes**: Created automatically on user_id, license_id, fingerprint_hash
4. **Backups**: Set up automated PostgreSQL backups
5. **SSL**: Enable SSL for database connections in production
6. **Migrations**: For schema changes, use migration tools like Alembic
