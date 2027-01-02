#!/bin/bash
set -euo pipefail

IDENTITY="${MALEXOS_SIGNING_IDENTITY:-MalexOS Local Signing}"
KEYCHAIN="${MALEXOS_SIGNING_KEYCHAIN:-$HOME/Library/Keychains/login.keychain-db}"
MODE="ensure"
ALLOW_TRUST_PROMPT=1
if [[ ! -t 0 ]]; then
  ALLOW_TRUST_PROMPT=0
fi

for arg in "$@"; do
  case "$arg" in
    --check) MODE="check" ;;
    --recreate) MODE="recreate" ;;
    --trust-prompt) ALLOW_TRUST_PROMPT=1 ;;
    --no-trust-prompt) ALLOW_TRUST_PROMPT=0 ;;
    -h|--help)
      cat <<EOF
Usage: $(basename "$0") [--check | --recreate] [--no-trust-prompt | --trust-prompt]

Creates or verifies the local self-signed Code Signing identity "$IDENTITY"
in $KEYCHAIN so MalexOS.app rebuilds keep a stable macOS designated requirement
and never invalidate Screen Recording / Accessibility TCC grants or Keychain ACLs.

Options:
  --check            Verify whether a usable "$IDENTITY" signing identity exists (exit 0/1).
  --recreate         Generate and import a fresh "$IDENTITY" certificate even if one exists.
  --no-trust-prompt  Skip macOS GUI trust prompt (useful in non-interactive shells).
  --trust-prompt     Invoke security add-trusted-cert (may show macOS password/Touch ID prompt).
EOF
      exit 0
      ;;
    *)
      echo "Unknown argument: $arg" >&2
      exit 2
      ;;
  esac
done

find_valid_identity() {
  security find-identity -v -p codesigning "$KEYCHAIN" 2>/dev/null \
    | grep -F "\"$IDENTITY\"" || true
}

find_any_identity() {
  security find-identity -p codesigning "$KEYCHAIN" 2>/dev/null \
    | grep -F "\"$IDENTITY\"" || true
}

if [[ "$MODE" == "check" ]]; then
  VALID="$(find_valid_identity)"
  if [[ -n "$VALID" ]]; then
    echo "✓ Valid local signing identity found:"
    echo "  $VALID"
    exit 0
  fi
  UNTRUSTED="$(find_any_identity)"
  if [[ -n "$UNTRUSTED" ]]; then
    echo "⚠ Signing identity exists in keychain but is not yet trusted for Code Signing:" >&2
    echo "  $UNTRUSTED" >&2
    echo "  Open Keychain Access → login → \"$IDENTITY\" → Get Info → Trust → Code Signing: Always Trust." >&2
    exit 1
  fi
  echo "✖ No local signing identity \"$IDENTITY\" found in $KEYCHAIN." >&2
  echo "  Run: ./scripts/setup-local-signing.sh" >&2
  exit 1
fi

if [[ "$MODE" == "ensure" ]]; then
  EXISTING_VALID="$(find_valid_identity)"
  if [[ -n "$EXISTING_VALID" ]]; then
    echo "✓ Local signing identity already ready:"
    echo "  $EXISTING_VALID"
    exit 0
  fi
  EXISTING_ANY="$(find_any_identity)"
  if [[ -n "$EXISTING_ANY" ]]; then
    if [[ "$ALLOW_TRUST_PROMPT" -eq 1 ]]; then
      echo "Found existing identity in login keychain (marking trusted for Code Signing)…"
      TMP_EXISTING="$(mktemp -d)"
      trap 'rm -rf "$TMP_EXISTING"' EXIT
      if security find-certificate -c "$IDENTITY" -p "$KEYCHAIN" > "$TMP_EXISTING/existing.pem" 2>/dev/null; then
        if security add-trusted-cert -r trustRoot -p codeSign -k "$KEYCHAIN" "$TMP_EXISTING/existing.pem" >/dev/null 2>&1; then
          echo "✓ Trusted existing \"$IDENTITY\" for Code Signing."
          find_valid_identity
          exit 0
        fi
      fi
    fi
    echo "✓ Signing identity exists in $KEYCHAIN (not yet marked Always Trust for Code Signing):"
    echo "  $EXISTING_ANY"
    echo "  To trust it once in your Mac Terminal (triggers macOS password/Touch ID dialog), run:"
    echo "    ./scripts/setup-local-signing.sh --trust-prompt"
    echo "  Or in Keychain Access → login → Certificates → \"$IDENTITY\" → Get Info → Trust → Code Signing: Always Trust."
    exit 0
  fi
fi

if ! command -v openssl >/dev/null 2>&1; then
  echo "✖ openssl is required to generate a local Code Signing certificate." >&2
  exit 1
fi

TMP_DIR="$(mktemp -d)"
chmod 700 "$TMP_DIR"
cleanup() {
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

OPENSSL_CFG="$TMP_DIR/codesign.cnf"
KEY_PEM="$TMP_DIR/key.pem"
CERT_PEM="$TMP_DIR/cert.pem"
P12_FILE="$TMP_DIR/identity.p12"
P12_PASS="$(openssl rand -hex 16)"

cat > "$OPENSSL_CFG" <<EOF
[req]
distinguished_name = req_dn
x509_extensions = v3_codesign
prompt = no

[req_dn]
CN = $IDENTITY
O = MalexOS Local Dev

[v3_codesign]
basicConstraints = critical, CA:FALSE
keyUsage = critical, digitalSignature
extendedKeyUsage = critical, codeSigning
subjectKeyIdentifier = hash
EOF

echo "Generating 2048-bit RSA local Code Signing certificate \"$IDENTITY\" (10-year validity)…"
openssl req -x509 -newkey rsa:2048 -nodes \
  -keyout "$KEY_PEM" \
  -out "$CERT_PEM" \
  -days 3650 \
  -config "$OPENSSL_CFG" >/dev/null 2>&1

PKCS12_ARGS=(-export -out "$P12_FILE" -inkey "$KEY_PEM" -in "$CERT_PEM" -passout "pass:$P12_PASS" -name "$IDENTITY")
if openssl version 2>/dev/null | grep -qE '^OpenSSL 3\.'; then
  PKCS12_ARGS+=(-legacy)
fi
openssl pkcs12 "${PKCS12_ARGS[@]}" >/dev/null 2>&1

echo "Importing identity into ${KEYCHAIN}…"
security import "$P12_FILE" \
  -k "$KEYCHAIN" \
  -P "$P12_PASS" \
  -T /usr/bin/codesign \
  -T /usr/bin/security >/dev/null

if [[ "$ALLOW_TRUST_PROMPT" -eq 1 ]]; then
  echo "Configuring Code Signing trust for \"$IDENTITY\"…"
  if security add-trusted-cert -r trustRoot -p codeSign -k "$KEYCHAIN" "$CERT_PEM" >/dev/null 2>&1; then
    echo "✓ Local signing identity installed and trusted:"
    find_valid_identity || find_any_identity
    exit 0
  fi
fi

echo "✓ Imported \"$IDENTITY\" into $KEYCHAIN."
find_any_identity || true
echo "  To mark it Always Trust for Code Signing (macOS requires your password/Touch ID once):"
echo "    1. Run in your Mac Terminal: ./scripts/setup-local-signing.sh --trust-prompt"
echo "    2. Or open Keychain Access → login → Certificates → \"$IDENTITY\" → Get Info → Trust → Code Signing: Always Trust"

