#!/bin/sh
# Makes a self-signed HTTPS certificate for https://localhost so you can run the app with TLS
# on your own computer (for the demo). It writes certs/key.pem and certs/cert.pem.
#
#   npm run cert
#
# A self-signed certificate is encrypted but not trusted by browsers, so the first visit shows a
# warning you must accept. For a warning-free certificate use mkcert instead (see docs/DEPLOYMENT.md).
set -e

cd "$(dirname "$0")/.."
mkdir -p certs

CONF=$(mktemp)
trap 'rm -f "$CONF"' EXIT
cat > "$CONF" <<'EOF'
[req]
distinguished_name = dn
x509_extensions = v3
prompt = no
[dn]
CN = localhost
[v3]
subjectAltName = DNS:localhost,IP:127.0.0.1
basicConstraints = CA:FALSE
keyUsage = digitalSignature,keyEncipherment
extendedKeyUsage = serverAuth
EOF

openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 30 \
  -keyout certs/key.pem -out certs/cert.pem -config "$CONF"
chmod 600 certs/key.pem

echo
echo "Created certs/key.pem and certs/cert.pem (valid 30 days)."
echo "Add these two lines to your .env, then run  npm start :"
echo "  TLS_KEY_FILE=certs/key.pem"
echo "  TLS_CERT_FILE=certs/cert.pem"
echo "Then open https://localhost:3000"
