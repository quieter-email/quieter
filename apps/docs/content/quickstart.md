# Send your first email

Send yourself a test email with curl or [ask a coding agent](#ask-your-coding-agent).

## Before you start

In the [Console](https://quieter.email/console), choose a team on Managed or Pro. Ask an owner or admin to help if you can't access these settings.

1. In **Domains**, [verify your domain](/domains). Wait for **Sending** to show **Ready**.
2. In **API keys**, [create a key](/authentication). Copy it before closing the dialog.

Run this in Bash or Zsh. Paste the key and press Enter. The key stays hidden.

```bash
printf 'API key: '
read -rs QUIETER_API_KEY
echo
export QUIETER_API_KEY
```

## Send an email

Replace both addresses. Use your verified domain for `from` and your own inbox for `to`. This sends real mail.

```bash
curl -i https://quieter.email/api/send \
  -H "Authorization: Bearer $QUIETER_API_KEY" \
  -H 'Quieter-Version: 2026-10' \
  -H 'Idempotency-Key: quickstart-001' \
  -H 'Content-Type: application/json' \
  -d '{
    "from": "hello@example.com",
    "to": "you@example.net",
    "subject": "Hello from quieter",
    "text": "Your first email arrived."
  }'
```

HTTP 201 means quieter accepted the email. Save the `messageId`. For a new email, change `quickstart-001`. For a [retry](/send-status), keep it and the message unchanged.

## Check delivery

Open **Emails** in the Console or [look up the message ID](/messages). `delivered` means the receiving mail server accepted the email.

## Ask your coding agent

Copy this prompt into your editor. Keep the key out of chat.

```prompt
Find the send and retry guides at https://docs.quieter.email/llms.txt and read them. Add a server-side function to send a test email using QUIETER_API_KEY. Use one idempotency key per email and reuse it on retries. Show me how to set the sender and recipient. Don't send mail or print secrets.
```

See the [TypeScript SDK](/sdk) or download the [OpenAPI schema](https://quieter.email/openapi.json).
