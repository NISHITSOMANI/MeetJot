# MeetJot Licensing Architecture

This document outlines the architecture and workflows of the MeetJot licensing system. The system is designed to potential offline usage while ensuring secure, hardware-bound license enforcement.

## 1. Architecture Overview

 The licensing system consists of three main components:

1.  **Portal Backend (`/portal/backend`)**: The central authority that manages users, generates licenses, and issues signed activation tokens.
2.  **Local Licensing Service (`/app/license_service`)**: A Python-based sidecar service running on the user's machine. It handles hardware fingerprinting, local validation, and securely stores the license.
3.  **Desktop Application (`/app`)**: The Electron frontend that interfaces with the user and coordinates the activation process between the Local Service and the Portal.

### High-Level Flow

```mermaid
sequenceDiagram
    participant User
    participant Desktop as Desktop App
    participant Local as Local Service (Python)
    participant Portal as Portal Backend (FastAPI)

    User->>Desktop: Enters Credentials
    Desktop->>Local: Request System Token (Fingerprint)
    Local-->>Desktop: Returns System Token
    Desktop->>Portal: POST /license/activate (Token + Creds)
    Portal->>Portal: Validate Creds & features
    Portal->>Portal: Bind Fingerprint to License
    Portal->>Portal: Sign License Payload (RSA)
    Portal-->>Desktop: Returns Signed License Token
    Desktop->>Local: POST /license/apply (Signed Token)
    Local->>Local: Verify Signature & Hardware Match
    Local-->>Desktop: Activation Success
```

---

## 2. Components

### A. Portal Backend (Central Authority)
*   **Role**: Source of truth for all licenses and user accounts.
*   **Tech**: FastAPI, MongoDB.
*   **Responsibilities**:
    *   User Authentication (Registration, Login).
    *   License Generation & Management.
    *   **Hardware Binding**: Tracks which device fingerprints are associated with a license.
    *   **Signing**: Uses a **Private Key** (RSA-2048) to cryptographically sign license tokens.

### B. Local Licensing Service (Offline Validator)
*   **Role**: Enforces licensing rules on the client machine without continuous internet access.
*   **Tech**: Python (FastAPI), PyInstaller (for distribution).
*   **Responsibilities**:
    *   **Hardware Fingerprinting**: Collects CPU ID, Disk Serial, MAC Address, and OS UUID to create a unique device fingerprint.
    *   **Signature Verification**: Uses a **Public Key** to verify that the license token was issued by the valid Portal.
    *   **Storage**: Persists the signed token to `onboarding.json`.
    *   **Audio**: Also manages microphone and system audio recording (dual responsibility).

### C. Desktop Application (UI)
*   **Role**: User interface for activation and status display.
*   **Tech**: Electron, React.
*   **Responsibilities**:
    *   Prompting for login/activation.
    *   Displaying license status (Basic/Pro, Expiry).
    *   Handling "Download" and update checks.

---

## 3. Security Mechanisms

### Hardware Binding
To prevent license sharing, licenses are bound to a specific device's hardware fingerprint.
*   **Components**: CPU Info, Disk Serial Number, MAC Address, Windows Machine GUID.
*   **Logic**:
    *   During activation, the Portal records the fingerprint.
    *   If a different device tries to use the same license key, the Portal rejects it (unless a reset is performed).
    *   The Local Service constantly compares the current hardware fingerprint against the one embedded in the signed license token. If they mismatch (e.g., copied `onboarding.json` to another PC), the license becomes invalid.

### Digital Signatures (RSA)
*   **Algorithm**: RSA-2048 with SHA-256.
*   **Private Key**: Held securely by the Portal Backend. Used to sign the license payload.
*   **Public Key**: Distributed with the Desktop App (Local Service). Used to verify the signature.
*   **Anti-Tamper**: Any manual modification to `onboarding.json` invalidates the signature, causing the Local Service to reject the license.

### Offline Capability
Once activated, the Desktop App **does not** need internet access to validate the license. The Local Service performs all checks locally using the signed token and the embedded public key.

### Device Fingerprinting Details
The system uses a weighted multi-component fingerprinting strategy to robustly identify devices while tolerating minor hardware changes.

#### 1. Components & weights
Evaluating a machine's identity involves capturing specific hardware and OS identifiers. Each component is hashed (SHA-256) for privacy before being sent to the server.

| Component | Source (Windows/Linux/Mac) | Weight | Description |
| :--- | :--- | :--- | :--- |
| **System UUID** | `wmic csproduct` / `/sys/class/dmi` / `ioreg` | **30%** | The motherboard's unique universal identifier. Highly stable. |
| **Disk Serial** | `wmic diskdrive` / `lsblk` / `system_profiler` | **25%** | Serial number of the primary boot drive. |
| **MAC Address** | Network Interface | **20%** | Hardware address of the primary network adapter. |
| **OS Install ID** | Registry `MachineGuid` / `machine-id` | **20%** | Unique ID generated by the OS upon installation. |
| **CPU Info** | Processor Name / Architecture | **5%** | Processor model string (e.g., "Intel Core i9..."). |

#### 2. Fingerprint Generation (Double Hashing)
The system employs a **double-hashing strategy** to ensure privacy and deterministic verification. No raw hardware identifiers (like actual serial numbers) ever leave the user's machine.

1.  **Step 1: Raw Collection & Normalization**
    *   The Local Service queries the OS for hardware IDs.
    *   Values are lowercased and stripped of non-alphanumeric characters (e.g., `00-1A` becomes `001a`) to handle minor formatting differences.

2.  **Step 2: Component Hashing (Privacy Layer)**
    *   Each normalized component string is individually hashed using **SHA-256**.
    *   *Example:* `mac_address` raw value `001a...` -> becomes `e3b0c442...` (SHA-256 hash).
    *   This ensures the Portal never sees the actual hardware serial numbers, only their cryptographic hashes.

3.  **Step 3: Composite Master Hash**
    *   The **already hashed** component strings from Step 2 are sorted alphabetically by key (e.g., `cpu_info`, `disk_serial`...).
    *   They are joined into a single string using a colon separator:
        `cpu_info:e3b0...:disk_serial:a1b2...:mac_address:c3d4...`
    *   This entire concatenated string is **hashed again** using SHA-256.
    *   **Result**: A single, unique "Master Fingerprint Hash" representing the device state.

#### 3. Matching Logic & Tolerance
To handle minor upgrades (e.g., swapping a hard drive), the system calculates a **Match Score** (0.0 to 1.0) instead of requiring a perfect match.

*   **Formula**: $\frac{\sum (Matching\ Component\ Weights)}{\sum (Total\ Valid\ Component\ Weights)}$
*   **Threshold**: A match score of **$\ge$ 0.7 (70%)** is required for the license to remain valid.
*   **Example**:
    *   System UUID (30) + MAC Address (20) + OS ID (20) + CPU (5) = **75** (PASS)
    *   If only Disk Serial (25) changes, the score remains 75/100, so the license holds.
    *   If Motherboard (UUID) and Disk both change, score drops below 70, requiring a license reset.

---

## 4. Key Workflows

### 1. Account Creation & Initial License
1.  User registers on the Web Portal (`/auth/register`).
2.  Backend creates a User record and specific "Basic" License record.
3.  No hardware is bound yet.

### 2. Device Activation
1.  User logs into the Desktop App.
2.  Desktop App calls Local Service (`GET /system-token`) to generate a hardware fingerprint.
3.  Desktop App sends credentials and system token to Portal (`POST /license/activate`).
4.  Portal verifies the license is valid and not bound to too many other devices.
5.  Portal updates the License record with the new fingerprint.
6.  Portal signs a payload containing: `{ license_id, features, fingerprint, expires_at }`.
7.  Portal returns the **License Token**.
8.  Desktop App sends this token to Local Service (`POST /license/apply`).
9.  Local Service saves it to `onboarding.json`.

### 3. Startup Validation
1.  Desktop App launches.
2.  It polls Local Service (`GET /license/status`).
3.  Local Service reads `onboarding.json`.
4.  It verifies:
    *   **Signature**: Is valid?
    *   **Integrity**: Has file been tampered with?
    *   **Hardware**: Does current machine match the fingerprint in the token?
    *   **Expiry**: Is `expires_at` in the future (if set)?
5.  If all pass, returns `activated: true`.

### 4. License Reset (Migration)
1.  User wants to move license to a new PC.
2.  User logs into Web Portal.
3.  User clicks "Reset License".
4.  Portal clears the stored fingerprint hash for that license.
5.  User can now activate on a new machine.

---

## 5. File Locations

| File | Location | Purpose |
| :--- | :--- | :--- |
| **License Storage** | `app/license_service/data/onboarding.json` | Stores the active, signed license token. |
| **Public Key** | `app/license_service/keys/public_key.pem` | Used by Local Service to verify signatures. |
| **Private Key** | `portal/backend/keys/private_key.pem` | Used by Portal Backend to sign tokens. **NEVER DISTRIBUTED.** |
| **Database** | MongoDB (`users`, `licenses`, `systems`) | Persistent storage for the Portal Backend. |
