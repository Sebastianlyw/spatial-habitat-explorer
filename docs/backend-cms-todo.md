# Future TODO — Backend & CMS (not part of the MVP)

The MVP is a static front end. Nothing in this list is implemented or deployed. The front end is prepared for it in three ways:

- `ContentRepository` is an interface. `HttpContentRepository` in `packages/content/src/repository.ts` already calls the planned endpoints and applies the same Zod validation as the static repository.
- Manifests are versioned (`schemaVersion: 1`) and validated on load, so CMS-published JSON can replace the static files.
- `pnpm-workspace.yaml` contains a commented-out `services/*` entry for the API workspace.

| ID | Task | Planned implementation |
| --- | --- | --- |
| F-01 | API | Separate Node.js / Express service. Read endpoints `GET /api/experiences`, `GET /api/experiences/:id/scenes`, `GET /api/scenes/:id`. Switch the web app to `HttpContentRepository` behind a build flag, keeping the static manifests as a fallback. |
| F-02 | Database | PostgreSQL + Prisma. Tables: Experience, Scene, Asset, POI (hotspot), License, with foreign keys, a version column, migrations and automated backups. |
| F-03 | Asset storage | S3 + CloudFront: signed uploads, checksum verification (the same SHA-256 recorded in `licenses.json`), CORS, `Range` support, immutable cache headers for versioned files. Public assets are read-only. |
| F-04 | CMS | Separate `/admin` route or admin app: scene, asset and licence editing, camera bookmarks, POI placement in the viewers, preview, draft → publish. Publishing writes versioned manifests and keeps a static fallback. |
| F-05 | Security | Admin authentication, RBAC, authorisation on every write, server-side validation (reusing the Zod schemas), rate limiting and an audit log. The public API is read-only. |
| F-06 | Deployment | Docker Compose for local development. API and database hosted separately with HTTPS, environment-based configuration, health checks and their own CI/CD. |

The management API (`POST` / `PATCH` / `DELETE` for scenes and hotspots) belongs to F-01 and F-05. The Seb Portal still only links to the demo. If a CMS entry point is ever shown, it links to the CMS, which handles its own authentication.
