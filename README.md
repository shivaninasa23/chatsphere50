<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://ai.google.dev/static/site-assets/images/share-ais-513315318.png" />
</div>

# ChatSphere Production Deployment Guide

This guide details the configurations, architecture, security, and best practices incorporated to prepare ChatSphere for high-concurrency production environments (such as Google Cloud Run, AWS ECS, or Kubernetes).

---

## 🚀 Production Architecture Overview

ChatSphere utilizes a highly optimized, full-stack React + Express architecture designed for modern cloud environments.

1. **Build Optimization**: 
   - **Frontend**: Compiled using Vite into highly optimized, chunk-split, static assets located in `/dist`.
   - **Backend**: Bundled into a single, standalone CommonJS file (`dist/server.cjs`) using `esbuild`. This eliminates ESM file resolution delays, decreases container start-up latency (cold-starts), and ensures compatibility.
2. **Dynamic Process Control**: Automatically binds to standard environment variables (e.g., `PORT`, `NODE_ENV`) to run seamlessly behind dynamic ingress controllers.

---

## 🔒 Security Configuration

### 1. HTTPS Enforcement & Reverse Proxies
- Configured `app.set('trust proxy', 1)` to trust upstream Cloud Run / Load Balancer termination headers.
- Implemented automatic HTTPS redirection middleware in production to guarantee transport-layer security:
  ```typescript
  if (process.env.NODE_ENV === "production" && req.headers["x-forwarded-proto"] !== "https") {
    return res.redirect(`https://${req.headers.host}${req.url}`);
  }
  ```

### 2. Secure HTTP Headers (Helmet)
We integrate `helmet` with custom adjustments to balance robust security with third-party service rendering requirements:
- **XSS, MIME-sniffing, HSTS, and Referrer-Policy**: Fully activated.
- **IFrame Embedding**: Permitted (`frameguard: false`) exclusively to respect dynamic preview environments (such as Google AI Studio’s sandboxed iframe container).
- **Asset/CDN Fetching**: Permitted (`contentSecurityPolicy: false`) to support fast CDN asset fetching (e.g. Unsplash, Google Fonts) and Vite-compiled runtime logic.

### 3. Cross-Origin Resource Sharing (CORS)
- Restricts origin permissions dynamically. Local development origins (`localhost`, `127.0.0.1`), Google Cloud Run services (`*.run.app`), and AI Studio rendering frames (`*.googleusercontent.com`) are securely allowed, preventing general unauthorized cross-origin requests.

---

## 🗄️ Database Transaction Safety & Backup Strategy

Since the application uses a high-performance local file-based database (`database.json`), standard relational connection pools are replaced with **Atomic Write Serialization & Backup Rotations** to ensure absolute data persistence integrity:

### 1. Atomic Writes & Serialization (Replacing Pools)
- Overlapping writes are queued synchronously using a non-blocking queue.
- Writes are performed atomically by saving first to a temporary file (`database.json.tmp`) and then performing an OS-level atomic rename to replace the production database. This prevents database file corruption if a server crash occurs mid-write.

### 2. Automated Backups & Cleanup
- Automated backup routines are initialized on database boot and run recursively according to `BACKUP_INTERVAL_HOURS` (defaults to 24 hours).
- Backups are stored in `data/backups/database_backup_YYYYMMDD_HHMMSS.json`.
- A rotational retention manager automatically prunes older files to **keep only the last 10 backups**, securing history while protecting disk allocations from overflow.

---

## 🩺 Monitoring & Health Checks

ChatSphere features a dedicated monitoring endpoint vital for production health probes (e.g., Google Cloud Run / Kubernetes startup and liveness probes).

- **Endpoint**: `GET /api/health`
- **Output**:
  ```json
  {
    "status": "ok",
    "timestamp": "2026-07-04T22:49:01.000Z",
    "uptime": 240.5,
    "database": "connected",
    "environment": "production"
  }
  ```

---

## 📝 Production Logging

ChatSphere features structured file and standard stdout logs:
- **Files**: Writes separately to `/data/logs/application.log`, `security.log`, and `upload.log` using standard newline-delimited JSON formats (perfect for fluentd, Logstash, or datadog collection).
- **Stdout**: Outputs to standard terminal streams (`console.log`) with unique, searchable transaction IDs (e.g., `[ERROR] [APPLICATION] [ID: err_c23a7e]`) that integrate with Google Cloud Logging out-of-the-box.

---

## ⚙️ Environment Variables

Configure these variables in your target container environment or `.env` file:

| Variable | Description | Required / Default |
| :--- | :--- | :--- |
| `NODE_ENV` | Target environment. Set to `production` in live servers. | `production` |
| `PORT` | Port number the server listens to. | `3000` |
| `GEMINI_API_KEY` | Your Google Gemini API key for smart messaging assistants. | Required for AI Companion |
| `APP_URL` | Fully qualified domain URL where the application is hosted. | Recommended |
| `BACKUP_INTERVAL_HOURS` | Frequency of automated database state rotations. | `24` |
| `SESSION_SECRET` | Cryptographic secret key used to secure signed cookies/actions. | Strongly Recommended |

---

## 🛠️ Deploying ChatSphere

### 1. Local Production Run
```bash
# 1. Install dependencies
npm install

# 2. Compile assets & bundle backend
npm run build

# 3. Start high-performance production server
npm run start
```

### 2. Containerized Deployment (Dockerfile Template)
```dockerfile
FROM node:20-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000

CMD ["npm", "run", "start"]
```
