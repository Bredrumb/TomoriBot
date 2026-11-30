---
title: "Hetzner deployment"
sidebar:
  label: "Hetzner"
  hidden: true
---

Production runs on a single Hetzner host. The [migration runbook](./migration) records the
staging, restore, backup, and callback checks that moved production off Azure.

The deployment source is `deploy/hetzner/` on `release`. Keep cloud deployment changes on that branch.
