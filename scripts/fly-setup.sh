#!/bin/bash
# One-time setup: push secrets from your local .env to Fly.io.
# Run this once after `fly launch` (or `fly apps create sonae-api`).
set -e

echo "Pushing secrets to sonae-api…"

fly secrets set \
  DATABASE_URL="postgresql://..." \
  GOOGLE_CLIENT_ID="$(grep GOOGLE_CLIENT_ID .env | cut -d= -f2-)" \
  GOOGLE_CLIENT_SECRET="$(grep GOOGLE_CLIENT_SECRET .env | cut -d= -f2-)" \
  GOOGLE_REDIRECT_URI="https://sonae.vercel.app/api/auth/google/callback" \
  CORS_ORIGINS='["https://sonae.vercel.app"]' \
  APP_BASE_URL="https://sonae.vercel.app" \
  COOKIE_SECURE="true" \
  COOKIE_SAMESITE="lax" \
  GEMINI_API_KEY="$(grep GEMINI_API_KEY .env | cut -d= -f2-)" \
  LLM_PROVIDER="${LLM_PROVIDER:-gemini}" \
  SMTP_HOST="${SMTP_HOST:-smtp-relay.brevo.com}" \
  SMTP_PORT="${SMTP_PORT:-587}" \
  SMTP_USER="$(grep SMTP_USER .env | cut -d= -f2-)" \
  SMTP_FROM="$(grep SMTP_FROM .env | cut -d= -f2-)" \
  BREVO_API_KEY="$(grep BREVO_API_KEY .env | cut -d= -f2-)" \
  MAPTILER_API_KEY="$(grep MAPTILER_API_KEY .env | cut -d= -f2-)" \
  ADMIN_EMAILS="$(grep ADMIN_EMAILS .env | cut -d= -f2-)"

echo "Done. Verify with: fly secrets list"
