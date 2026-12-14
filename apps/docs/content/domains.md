# Verify a sending domain

Verify the exact domain after `@`. For `hello@news.example.com`, use `news.example.com`.

## Register your domain

As a team owner or admin on Managed or Pro, open [Console](https://quieter.email/console), then **Domains** and **Register**. Enter the domain and choose a mode.

- **Send only** keeps incoming mail with your current provider.
- **Send and receive** routes incoming mail to quieter once you switch the domain's MX records.

Select **Register domain**. For [agent inboxes](/agent-inboxes), choose **Send and receive** and leave catch-all delivery off.

## Add DNS records

Copy each required row from **DNS setup** into your DNS provider.

- Add the ownership TXT and DKIM CNAME records.
- Add the MX and SPF TXT records for the `bounce` subdomain, even in **Send only** mode.
- For **Send only**, leave the main domain's MX records unchanged.

The DMARC row is optional. If you already have a record at `_dmarc`, keep it and skip that row.

## Check verification

Select **Verify now**. For failed checks, look for duplicate domain suffixes and missing MX priorities. Once **Sending** shows **Ready**, [send your first email](/).
