---
title: "Hetzner deployment"
sidebar:
  label: "Hetzner"
  hidden: true
---

Production runs on a single Hetzner host. The [operations guide](./operations) covers host
preparation, backups, automated releases, recovery, and moving to a replacement host. The
[incident response guide](./incident-response) covers containment, credential rotation, and
notification after a suspected compromise.

The deployment source is `deploy/hetzner/` on `release`. Keep cloud deployment changes on that branch.
