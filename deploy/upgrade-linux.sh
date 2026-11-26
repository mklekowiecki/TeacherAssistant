#!/usr/bin/env bash
# Aktualizuje zainstalowaną aplikację Teacher Help: tylko podmienia pliki w /opt/teacherhelp
# na te z folderu paczka/ obok skryptu i restartuje usługę. Nie zmienia żadnych ustawień
# (hasło w appsettings.Production.json, usługa systemd, nginx i zapisy lekcji zostają bez zmian).
# Pierwsza instalacja: install-linux.sh.
#
#   sudo ./upgrade-linux.sh
#
# Restart usługi przerywa trwającą lekcję – jej ostatni stan wczytasz z listy „Zapisane lekcje”.
set -euo pipefail

NAME="teacherhelp"
INSTALL_DIR="/opt/teacherhelp"
SRC="$(cd "$(dirname "$0")" && pwd)/paczka"

die() { echo "BŁĄD: $*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || die "uruchom jako root: sudo $0"
[[ -f "$SRC/TeacherHelp" ]] || die "nie ma folderu z aplikacją: $SRC"
[[ -d "$INSTALL_DIR" ]] || die "aplikacja nie jest zainstalowana ($INSTALL_DIR) – użyj install-linux.sh"

echo "==> Zatrzymywanie usługi $NAME"
systemctl stop "$NAME"

echo "==> Kopiowanie plików do $INSTALL_DIR"
# Wszystko poza appsettings.Production.json (hasło i ustawienia) jest podmieniane.
find "$INSTALL_DIR" -mindepth 1 -maxdepth 1 ! -name appsettings.Production.json -exec rm -rf {} +
cp -a "$SRC/." "$INSTALL_DIR/"
rm -f "$INSTALL_DIR/web.config"   # tylko dla IIS
chmod +x "$INSTALL_DIR/TeacherHelp"
chown -R root:"$NAME" "$INSTALL_DIR"

echo "==> Uruchamianie usługi $NAME"
systemctl start "$NAME"
sleep 2
systemctl is-active --quiet "$NAME" || { journalctl -u "$NAME" -n 30 --no-pager; die "usługa nie wystartowała (logi powyżej)."; }
echo "Gotowe – zaktualizowano."
