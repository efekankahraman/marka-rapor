#!/bin/bash
# Haftalık Yönetici Özeti PDF'inin başlığındaki marka logosunu SummaryLogos.js'e gömer.
# PDF dönüştürücüsü dış görsel / SVG / WebP yüklemediği için logo base64 PNG olarak dosyada durur.
# Kullanım (rapor klasöründen):  /bin/bash tools/logo-b64.sh "<logo URL ya da dosya yolu>"
# macOS'ta sips ile PNG'ye çevirir (yükseklik 160 px). Sonra: /bin/bash tools/deploy.sh vN
set -e
SRC="$1"
[ -z "$SRC" ] && { echo "Kullanım: tools/logo-b64.sh <logo URL ya da dosya>"; exit 1; }
TMP=$(mktemp -d)
if [[ "$SRC" =~ ^https?:// ]]; then curl -sL "$SRC" -o "$TMP/in"; else cp "$SRC" "$TMP/in"; fi
if command -v sips >/dev/null; then
  sips -s format png --resampleHeight 160 "$TMP/in" --out "$TMP/logo.png" >/dev/null
else
  cp "$TMP/in" "$TMP/logo.png"   # sips yoksa dosyanın zaten PNG olması gerekir
fi
B64=$(base64 < "$TMP/logo.png" | tr -d '\n')
FILE="$(dirname "$0")/../apps-script/SummaryLogos.js"
node -e "
const fs=require('fs');const f=process.argv[1];let s=fs.readFileSync(f,'utf8');
s=s.replace(/var SUM_LOGO_BRAND = '[^']*';[^\n]*/, \"var SUM_LOGO_BRAND = 'data:image/png;base64,\"+process.argv[2]+\"';\");
fs.writeFileSync(f,s);" "$FILE" "$B64"
rm -rf "$TMP"
echo "Logo SummaryLogos.js'e yazıldı ($(( ${#B64} / 1024 )) KB)."
