Clearer Finnish in the texts for the JSP-IT Business Suite dashboard: a shared checklist is called "Yhteinen tarkistuslista", like "Oma tarkistuslista", and a completed checklist says who completed it as "Kuittasi Maija Virtanen" instead of "Kuittaaja: Maija Virtanen".

Nothing else changes: no new settings and no database changes. Pull the new image and restart the container.

Use `ghcr.io/jsp-it/business-checklists:0.5.1` (or `:0.5`), built for `linux/amd64` and `linux/arm64`. Check the downloads with `sha256sum -c SHA256SUMS --ignore-missing`.
