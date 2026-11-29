# Prescription upload scanner: proposed deployment

Status: design for review; not implemented or deployed. Existing production uploads remain fail-closed. No database or reminder schedule changes are required.

## Recommendation

Run a dedicated Render Docker web service with an authenticated HTTPS scanning endpoint and a local ClamAV daemon. Use Render's 2 CPU / 4 GB instance initially: $85/month at the published rate, before taxes and usage overages. ClamAV recommends at least 3 GiB, preferably 4 GiB, and notes that signature reloads can temporarily use over 2.4 GiB. The service also needs memory for the gateway and files, so load-test this size before relying on it. A 1 GB persistent signature database disk adds approximately $0.25/month if used. Disk sizing and workspace allowances must be verified before provisioning.

Sources: https://render.com/pricing ; https://docs.clamav.net/manual/Installing/Docker.html ; https://render.com/docs/disks

## Data path and safeguards

1. The existing backend downloads the pending Cloudinary object over HTTPS, with a strict byte limit and timeout.
2. The backend sends the file bytes over HTTPS to the scanner endpoint using a long random bearer secret stored as a Cloudflare secret and Render environment secret. Do not send signed Cloudinary URLs to the scanner.
3. The gateway checks authentication in constant time, enforces size and concurrency limits, and forwards bytes via ClamAV INSTREAM to a loopback or Unix-domain socket. Never expose clamd's unauthenticated, unencrypted TCP port.
4. The gateway returns only a bounded, structured clean/infected/error verdict. No patient content or signed URLs appear in logs.
5. The backend marks an upload ready only for an authenticated, valid clean verdict. Timeouts, unavailable scanner, oversized input, bad status, malformed verdict, stale definitions, or missing configuration reject the upload. Existing deletion/quarantine handling remains in force.
6. FreshClam updates signatures; readiness requires a running daemon and sufficiently fresh signatures. Scanner outage or startup keeps uploads unavailable. Configure lifecycle, resource limits, a health endpoint without sensitive output, and alerting.

ClamAV itself does not authenticate or encrypt its TCP protocol: https://docs.clamav.net/manual/Usage/Scanning.html

## Work required before deployment

- Implement and test the authenticated gateway, local ClamAV lifecycle, updating, bounded request streaming, and readiness checks.
- Add a Worker-compatible HTTPS scanner client while retaining the current fail-closed ClamAV path; configure the secret without committing it. Confirm Cloudflare request size and timeout constraints for all allowed attachments.
- Run clean-file, EICAR, malformed-file, over-limit, invalid-authentication, stale-definition, unavailable-service, and timeout tests. Verify no unscanned file becomes READY, and check infected assets are removed.
- Build and run the container, measure memory during updates and concurrent scans, and test the HTTPS service end to end with disposable synthetic files. Docker Desktop is currently installed but its Linux engine is not running here, so container verification has not yet happened.
- Review the exact Render plan, any persistent disk, deployment settings, and cost. Provision only the scanner service, not a database; deploy the backend separately without altering existing Cron triggers or secrets. Verify reminders remain operational.
- Test a synthetic prescription image through the deployed attachment lifecycle and clean up its account, records, and Cloudinary asset. Monitor scanner health and errors.

## Rollback

If verification fails, remove or disable scanner configuration and retain the production default rejecting unscanned uploads. Restore the prior Worker version without changing the scheduled triggers. Do not set ALLOW_UNSCANNED_UPLOADS=true. Stop the scanner service separately after checking that uploads are failing closed.
